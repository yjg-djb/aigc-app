"""Test adapters only. Real systemd/Notifier/runner flow; databases are markers."""
import fcntl
import importlib.util
import json
import os
from pathlib import Path
import signal
import sys
import threading
import time
import types

ROOT = Path(sys.argv[1])
CASE, ROLE = sys.argv[2:4]
assert ROOT.parent == Path('/run') and ROOT.name.startswith('ido-staged-manager-test-')
assert CASE in ('graceful', 'watchdog', 'exit') and ROLE in ('main', 'post', 'failure')
HERE = ROOT / CASE


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, ROOT/file)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


R = load('fixture_runner', 'staged-runner.py')
O = R.load_owner()
# Explicit test-time interval substitution; original source bytes stay unchanged.
R.WATCHDOG_SECONDS = 2


def event(kind):
    record = dict(event=kind, role=ROLE, pid=os.getpid(), monotonic=time.monotonic())
    fd = os.open(HERE/'events.jsonl', os.O_WRONLY | os.O_APPEND | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        os.write(fd, (json.dumps(record, sort_keys=True)+'\n').encode())
        os.fsync(fd)
    finally:
        os.close(fd)


def write(name, value):
    path = HERE/name
    tmp = HERE/(name+'.tmp')
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, 'w') as stream:
        json.dump(value, stream, sort_keys=True)
        stream.flush()
        os.fsync(stream.fileno())
    os.replace(tmp, path)


def read(name):
    return json.loads((HERE/name).read_bytes())


def stopped_state():
    return dict(status='stopped', runtimeTemplateSha256='b'*64, pending=None,
                resources=dict(container={}, network={}, volume={role:'ido-mobile-candidate-v1-'+R.ID+'-'+role
                    for role in ('app-db', 'identity-db')}))


class Journal:
    def __init__(self, *_):
        self.fd = os.open(HERE/'owner.lock', os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
        fcntl.flock(self.fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        self.snapshot = read('state.json')

    def close(self):
        os.close(self.fd)


class Phase:
    def __init__(self, *_):
        self.value = read('phase.json')


class Owner:
    serve = O.DbOnlyOwner.serve

    def __init__(self, inputs, journal, *_args, **kwargs):
        self.journal = journal
        self.phase = Phase()
        self.attachments = {}
        self.kwargs = kwargs
        self.ticks = 0

    def start(self):
        self.kwargs['operation_guard']('run')
        event('synthetic-start-dispatched')
        time.sleep(.8)  # Initialization intentionally lags Type=exec activation.
        self.journal.snapshot = stopped_state()
        self.journal.snapshot['status'] = 'starting'
        self.journal.snapshot['resources']['container'] = {'app-db':'1'*64, 'identity-db':'2'*64}
        write('state.json', self.journal.snapshot)
        self.phase.value = {'phase':'db-ready'}
        write('phase.json', self.phase.value)
        event('synthetic-db-ready')
        self.healthy()

    def healthy(self):
        event('synthetic-health-check-passed')
        self.kwargs['lifecycle_callback']({'status':'synthetic-db-ready'})

    def check(self):
        self.kwargs['operation_guard']('run')
        self.ticks += 1
        if self.ticks == 2 and CASE == 'watchdog':
            event('synthetic-health-check-stalled-no-callback')
            time.sleep(8)
            raise RuntimeError('FIXTURE_STALL_UNEXPECTEDLY_RETURNED')
        if self.ticks == 2 and CASE == 'exit':
            event('synthetic-process-crash')
            os._exit(23)
        self.healthy()

    def stop(self):
        self.kwargs['operation_guard']('stop')
        event('stop-only-already-stopped' if self.phase.value and self.phase.value['phase'] == 'stopped' else 'stop-only-owned-markers')
        self.journal.snapshot = stopped_state()
        write('state.json', self.journal.snapshot)
        self.phase.value = {'phase':'stopped'}
        write('phase.json', self.phase.value)
        return dict(status='staged-stopped', databaseStopConfirmed=True, attachmentsClosed=True)

    def close(self):
        if self.phase.value is not None and self.phase.value['phase'] != 'stopped':
            self.stop()


class FastStop(threading.Event):
    def wait(self, timeout=None):
        # Explicit synthetic check cadence accompanies the 2-second watchdog.
        return super().wait(.2 if timeout is None else min(.2, timeout))


class Notify(R.Notifier):
    def send(self, value):
        super().send(value)
        event('notify-'+value)


def guard(action, snapshot):
    assert action in ('run', 'stop')
    assert ROLE == 'main' or action == 'stop'
    event('guard-'+action)
    return True  # Synthetic adapter, never an actual host authorization claim.


plan = dict(format='ido-launch0149-staged-plan-v1', executionId=R.ID,
    operationId='2fce23b3-f571-4bbd-812e-c5928a0f6b67', authoritySha256='a'*64,
    sourceCommit=R.SOURCE, runtimeDirectory=R.ROOT, runtimeTemplateSha256='b'*64,
    parentManifestSha256='c'*64, baselineManifestSha256='d'*64, baselineTemplateSha256='e'*64,
    credentialPaths=R.CREDENTIALS, startupTimeoutSeconds=180, maintenanceWindowSeconds=1800,
    externalControlImplemented=False, promotionImplemented=False)
inputs = types.SimpleNamespace(root=R.ROOT, pins={'manifest':'c'*64, 'template':'b'*64}, recheck=lambda: None)
adapter = types.SimpleNamespace(DbOnlyOwner=Owner, P=types.SimpleNamespace(digest=O.P.digest, PhaseStore=Phase))
event('entry')
if ROLE == 'main':
    stop = FastStop()
    for number in (signal.SIGTERM, signal.SIGINT):
        signal.signal(number, lambda *_: stop.set())
    result = R.run_owned(adapter, inputs, plan, stop, external_guard=guard,
        notifier_factory=Notify, journal_factory=Journal, owner_factory=Owner)
else:
    result = R.recover_owned(adapter, inputs, plan, external_guard=guard,
        journal_factory=Journal, owner_factory=Owner)
write(ROLE+'-result.json', result)
event('entry-complete')
sys.exit(0 if result['stopConfirmed'] and not result['errors'] else 1)
