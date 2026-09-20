"""Isolated Linux process rehearsal; requires /work tmpfs and no network.

Uses the pinned deployed file/lease helpers and actual renewal orchestration.
Database, credentials, runtime identity and provider are synthetic test adapters.
Never mounts a Docker socket or contacts a service. Not a deployment executor.
"""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import time
from types import SimpleNamespace

BASE = Path('/work')
SRC = BASE / 'src'
HELPER_SHA = '4aebcbbdb1115a3f9cce3cc706c9dfe484897dd4ccfb644f833d9a5e9adb64d6'


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def modules():
    assert sys.platform == 'linux' and os.geteuid() == 0
    assert not Path('/var/run/docker.sock').exists()
    helper = SRC / 'deployment-common.py'
    assert hashlib.sha256(helper.read_bytes()).hexdigest() == HELPER_SHA
    return load('deployed_helpers', helper), load('renew', SRC / 'renew-session-review.py')


def case_path(name):
    assert name.isalnum()
    path = BASE / 'cases' / name
    assert path.resolve().parent == BASE / 'cases'
    return path


def setup(name):
    C, R = modules()
    path = case_path(name)
    path.mkdir(mode=0o700)
    deployment = path / 'deployment'
    deployment.mkdir(mode=0o700)
    progress = {'format': 'ido-ai-deployment-progress-v1', 'executionId': C.ID,
                'manifestSha256': 'a' * 64, 'phase': 'opened', 'revision': 214}
    C.write_new(deployment / 'progress.json', C.canonical(progress), 0o600)
    snapshot = {'maxCalls': 18, 'otherCount': 12, 'unresolved': 2, 'used': 12,
                'newState': None, 'newAllowed': False, 'newFresh': False,
                'scopeHash': R.SCOPE, 'acceptanceId': R.sha(json.dumps(
                    {'scopeHash': R.SCOPE, 'probeId': R.NEW_PROBE}, separators=(',', ':')).encode()),
                'historySha256': 'b' * 64, 'budgetsSha256': 'c' * 64}
    C.write_new(path / 'before.json', C.canonical(snapshot), 0o400)
    return path


def child(name, mode, fault):
    C, R = modules()
    path = case_path(name)
    C.PRIVATE = path / 'deployment'
    R.DIRECTORY = path / 'review'
    progress_raw = C.read(C.PRIVATE / 'progress.json', mode=0o600)
    R.PROGRESS_SHA = C.sha(C.canonical(json.loads(progress_raw)))
    # Linux UID, permissions, file I/O and locks are real; hostname is simulated.
    R.socket.gethostname = lambda: 'ido-staging-app-01'
    real_write = C.write_new

    def snapshot(op):
        file = path / 'after.json' if (path / 'after.json').exists() else path / 'before.json'
        return json.loads(C.read(file, mode=0o400))

    class Operator:
        def __init__(self):
            self.C = C
            self.progress = None
            self.after = Path('/srv/ido-mobile-candidate-v1/management-20260913-v2')

        def acquire(self):
            self.progress = C.Progress('a' * 64)

        def assert_lease(self):
            import fcntl
            fcntl.flock(self.progress.fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            held, current = os.fstat(self.progress.fd), (C.PRIVATE / 'lock').lstat()
            assert (held.st_dev, held.st_ino) == (current.st_dev, current.st_ino), 'LEASE_REPLACED'
            assert C.read(C.PRIVATE / 'progress.json', mode=0o600) == progress_raw

        def state(self):
            return {'status': 'ready', 'pending': None, 'runtimeTemplateSha256': R.TEMPLATE_SHA,
                    'resources': {'container': {'api': 'd' * 64}}}, self.after

        def database(self, sql):
            assert 'app_schema_migrations' in sql
            return json.loads((SRC / 'expected-management-ledger.json').read_text(encoding='utf-8-sig'))

    def write(path_arg, raw, mode_arg=0o644):
        real_write(path_arg, raw, mode_arg)
        if path_arg.name == 'intent.json':
            if fault == 'killintent':
                os.kill(os.getpid(), signal.SIGKILL)
            if fault == 'replacelease':
                (C.PRIVATE / 'lock').rename(C.PRIVATE / 'prior.lock')
                real_write(C.PRIVATE / 'lock', b'replacement', 0o600)
            if fault == 'hold':
                real_write(path / 'holding', b'ready', 0o400)
                deadline = time.monotonic() + 10
                while not (path / 'release').exists():
                    assert time.monotonic() < deadline, 'HOLD_TIMEOUT'
                    time.sleep(0.02)

    def credentials():
        # The marker proves this sensitive stage was not reached after failures.
        real_write(path / 'credentials-read', b'synthetic-only', 0o400)
        return SimpleNamespace(frame=lambda role: bytearray(b'synthetic-only'), close=lambda: None)

    def transient(*args, **kwargs):
        # O_EXCL creation detects any second dispatch across separate processes.
        fd = os.open(path / 'dispatch', os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o400)
        with os.fdopen(fd, 'wb') as stream:
            stream.write(b'one synthetic dispatch'); stream.flush(); os.fsync(stream.fileno())
        C.fsync_directory(path)
        value = snapshot(None)
        value.update(used=13, newState='completed', newAllowed=True, newFresh=True)
        real_write(path / 'after.json', C.canonical(value), 0o400)
        if fault == 'killaccepted':
            os.kill(os.getpid(), signal.SIGKILL)
        return json.dumps({'status': 'accepted', 'moderationPosts': 1, 'modelCalls': 0,
                           'scopeHash': R.SCOPE, 'acceptanceId': value['acceptanceId']})

    C.write_new = write
    C.credentials = credentials
    C.transient = transient
    C.inspect = lambda *args: {'Image': R.API_IMAGE, 'Id': 'd' * 64, 'State': {'Running': True},
        'Config': {'Labels': {'io.ido.mobile-candidate-deployment': R.ID, 'io.ido.mobile-candidate-role': 'api'}}}
    R.load_control = Operator
    R.snapshot = snapshot
    result = R.run(mode, (SRC / 'renew-session-review.mjs').read_text())
    print(json.dumps({'status': result['status']}))


def command(name, mode, fault='none'):
    return [sys.executable, '-I', '-B', __file__, '--child', name, mode, fault]


def run(name, mode, fault='none', expected=0, refusal=None):
    result = subprocess.run(command(name, mode, fault), capture_output=True, text=True, timeout=15)
    assert result.returncode == expected, (name, mode, result.returncode, result.stdout, result.stderr)
    if refusal:
        report = json.loads(result.stdout)
        assert refusal in (report.get('code'), report.get('exceptionType')), report
    return result


def rehearse():
    modules()
    (BASE / 'cases').mkdir(mode=0o700)
    results = []
    path = setup('success')
    run('success', 'renew'); receipt = (path / 'review/receipt.json').read_bytes()
    run('success', 'reconcile'); run('success', 'renew', expected=2, refusal='SESSION_REVIEW_USE_RECONCILE')
    assert (path / 'review/receipt.json').read_bytes() == receipt
    assert (path / 'review/intent.json').stat().st_mode & 0o777 == 0o400
    results.append('success-and-reconcile-no-second-dispatch')

    path = setup('killintent')
    run('killintent', 'renew', 'killintent', expected=-signal.SIGKILL)
    intent = (path / 'review/intent.json').read_bytes()
    run('killintent', 'reconcile', expected=2, refusal='MANAGEMENT_REVIEW_NEW_PROOF_REQUIRED')
    run('killintent', 'renew', expected=2, refusal='SESSION_REVIEW_USE_RECONCILE')
    assert (path / 'review/intent.json').read_bytes() == intent
    assert not (path / 'credentials-read').exists() and not (path / 'dispatch').exists()
    results.append('sigkill-after-intent-no-dispatch-on-restart')

    path = setup('killaccepted')
    run('killaccepted', 'renew', 'killaccepted', expected=-signal.SIGKILL)
    assert not (path / 'review/receipt.json').exists()
    run('killaccepted', 'reconcile'); run('killaccepted', 'renew', expected=2, refusal='SESSION_REVIEW_USE_RECONCILE')
    assert (path / 'review/receipt.json').exists()
    results.append('sigkill-after-synthetic-acceptance-reconciles')

    path = setup('concurrent')
    process = subprocess.Popen(command('concurrent', 'renew', 'hold'), stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        deadline = time.monotonic() + 5
        while not (path / 'holding').exists():
            assert process.poll() is None and time.monotonic() < deadline
            time.sleep(0.02)
        run('concurrent', 'renew', expected=2, refusal='BlockingIOError')
        (path / 'release').write_bytes(b'release')
        output = process.communicate(timeout=15)
        assert process.returncode == 0, output
        run('concurrent', 'reconcile')
    finally:
        if process.poll() is None:
            process.kill(); process.wait(timeout=5)
    results.append('real-flock-excludes-concurrent-process')

    path = setup('replacelease')
    run('replacelease', 'renew', 'replacelease', expected=2, refusal='LEASE_REPLACED')
    assert not (path / 'credentials-read').exists() and not (path / 'dispatch').exists()
    results.append('replaced-lock-inode-blocks-dispatch')

    path = setup('symlink')
    (path / 'review').mkdir(mode=0o700)
    (path / 'review/intent.json').symlink_to(path / 'before.json')
    run('symlink', 'reconcile', expected=2, refusal='OSError')
    assert not (path / 'credentials-read').exists() and not (path / 'dispatch').exists()
    results.append('symlink-intent-refused')
    print(json.dumps({'status': 'isolated-linux-rehearsal-passed', 'cases': results,
                      'realFileLocks': True, 'realSigkill': True, 'providerCalls': 0,
                      'database': 'synthetic-file-adapter', 'serviceSwitchTested': False,
                      'productionModified': False, 'helperSha256': HELPER_SHA}, sort_keys=True))


if __name__ == '__main__':
    if len(sys.argv) == 5 and sys.argv[1] == '--child':
        try:
            child(*sys.argv[2:])
        except Exception as error:
            code = str(error) if re.fullmatch('[A-Z_]{1,100}', str(error)) else None
            print(json.dumps({'status': 'isolated-child-refused', 'exceptionType': type(error).__name__, 'code': code}))
            sys.exit(2)
    elif len(sys.argv) == 1:
        rehearse()
    else:
        raise SystemExit('INVALID_REHEARSAL_ARGUMENTS')
