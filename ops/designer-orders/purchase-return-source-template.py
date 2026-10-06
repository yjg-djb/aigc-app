"""Fixed incident: stop failed supervisor, verify source DB, restore original APP."""
import gzip
import hashlib
import json
import os
from pathlib import Path
import socket
import stat
import subprocess
import sys
import time
import types

RECOVERY = None
SOURCE_COMMIT = None
CONTROLLER = 'b3df393d9735b4cca916ba89f59cfbb481433d05'
UNIT = 'ido-purchase-next-b3df393d9735.service'
ENTRY = '/var/tmp/ido-purchase-next-b3df393d9735/purchase-next.py'
ENTRY_SHA = 'a939e9a010038876dc8506fab079416614ce485fe3cd5118f91c41cf307b5bde'


def require(ok, code='PURCHASE_SOURCE_RETURN_REFUSED'):
    if ok is not True: raise ValueError(code)


def read(path, limit):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        info = os.fstat(fd)
        require(stat.S_ISREG(info.st_mode) and 0 < info.st_size <= limit)
        with os.fdopen(fd, 'rb', closefd=False) as stream: return stream.read(limit+1)
    finally: os.close(fd)


def unpack(path, size, packed_sha, raw_sha):
    packed = read(path, size)
    require(len(packed) == size and hashlib.sha256(packed).hexdigest() == packed_sha)
    raw = gzip.decompress(packed)
    require(hashlib.sha256(raw).hexdigest() == raw_sha)
    return raw


def module(name, raw, path):
    value = types.ModuleType(name); value.__file__ = str(path)
    exec(compile(raw, str(path), 'exec'), value.__dict__)
    return value


def prepare():
    raw = unpack('/home/ecs-user/purchase-next.py.gz', 153290,
        '004b91c673943daaa7fbe6ee0ed5dbd3fe11c2344a3b1e6c40e2e3bca542d67f', ENTRY_SHA)
    package = module('next_source_only', raw, 'purchase-next.py')
    _, current = package.sources()
    require(package.SOURCE_COMMIT == current.SOURCE_COMMIT == CONTROLLER)
    root, verify = current.stage()
    require(str(root) == '/srv/ido-mobile-candidate-v1/purchase-controller-b3df393d9735')
    old = unpack('/home/ecs-user/purchase-retry.py.gz', 297205,
        '1cff92cf8578bd74f309749a2f9f4949430aa19fd2ac6d617950ae4a639bf033',
        '0f93af0e60fc7854855103e02076ded4279d8221e0fc600060ca2bfff6838883')
    prior = module('prior_source_only', old, 'purchase-retry.py')
    require(hashlib.sha256(prior.RETURN_SOURCE.encode()).hexdigest() ==
            'a06a02b10832d8e7c5d3b2e8be832c50268f7205d74686e8475c2cb147b11c9c')
    returned = module('return_source_only', prior.RETURN_SOURCE, 'purchase-return.py')
    base = module('source_return_primitives', returned.RECOVERY,
                  root/'host/ops/designer-orders/purchase-abort-before-install.py')
    recovery = module('failed_source_recovery', RECOVERY, 'purchase-return-source.py')
    return root, verify, base, recovery.recovery_class(base)


def command(args):
    result = subprocess.run(args, capture_output=True, timeout=20, check=True)
    return result.stdout


def unit_state():
    raw = command(['/usr/bin/systemctl', 'show', UNIT, '--no-pager',
        '--property=Id,ActiveState,SubState,MainPID']).decode()
    value = dict(line.split('=', 1) for line in raw.splitlines() if '=' in line)
    require(value.get('Id') == UNIT)
    return value


def finish_supervisor(common, base, report):
    """SIGINT only the exact failed controller; allow its cleanup, never SIGKILL."""
    state = unit_state()
    if state.get('MainPID') == '0':
        require(state.get('ActiveState') in ('inactive', 'failed')); return
    require(state.get('ActiveState') == 'active' and state.get('SubState') == 'running')
    pid = state.get('MainPID', '')
    require(pid.isdigit() and int(pid) > 1)
    argv = Path('/proc') / pid / 'cmdline'
    require(argv.read_bytes().split(b'\0') == [v.encode() for v in
        ['/usr/bin/python3', '-I', '-B', '-u', ENTRY, 'update-after-unstarted-return', '']],
        'PURCHASE_SUPERVISOR_PROCESS_CHANGED')
    require(hashlib.sha256(read(ENTRY, 613851)).hexdigest() == ENTRY_SHA)
    binding = json.loads(common.read(common.PRIVATE/'purchase-worker-binding.json', mode=0o400))
    require(binding['image'] == base.I.IMAGE and binding['name'] == 'ido-purchase-migration-'+common.ID
        and binding['mounts']['/app/ops/designer-orders']['source'] ==
            '/srv/ido-mobile-candidate-v1/purchase-controller-b3df393d9735/frozen/maintenance')
    require(json.loads(common.read(common.PRIVATE/'purchase-worker-dispatch.json', mode=0o400)) ==
            dict(format='ido-purchase-worker-dispatch-v1', binding=binding))
    worker = base.P.F.W.container_state(common, binding)
    require(worker['Status'] == 'exited' and worker['Running'] is False and worker['ExitCode'] == 1,
            'PURCHASE_FAILED_WORKER_REQUIRED')
    progress = json.loads(common.read(common.PRIVATE/'progress.json', mode=0o600))
    require('purchaseMigration' not in progress, 'PURCHASE_MIGRATION_JOURNAL_PRESENT')
    require(unit_state() == state, 'PURCHASE_SUPERVISOR_CHANGED')
    report('request-failed-supervisor-graceful-exit')
    command(['/usr/bin/systemctl', 'kill', '--kill-whom=main', '--signal=SIGINT', UNIT])
    deadline = time.monotonic() + 180
    while time.monotonic() < deadline:
        current = unit_state()
        if current.get('MainPID') == '0' and current.get('ActiveState') in ('inactive', 'failed'): return
        time.sleep(1)
    raise ValueError('PURCHASE_SUPERVISOR_STILL_BUSY')


def run():
    began = time.monotonic(); context = None; stage = 'host'
    def report(value):
        nonlocal stage
        stage = value
        print(json.dumps(dict(status='purchase-source-return-progress', stage=stage,
            elapsedSeconds=round(time.monotonic()-began))), flush=True)
    try:
        require(sys.platform == 'linux' and os.geteuid() == 0
            and socket.gethostname().split('.')[0] == 'ido-staging-app-01')
        require(sys.argv[1:] == ['return-verified-source'])
        os.umask(0o022); sys.dont_write_bytecode = True
        report('verify-failed-controller-and-recovery')
        root, verify, base, recovery = prepare()
        common = base.I.L.load_common(base.I.R.ROOT/'operations/deployment-common.py')
        common.target()
        finish_supervisor(common, base, report)
        report('lock-original-session-and-check-failed-worker')
        frozen = json.loads(common.read(common.PRIVATE/'purchase-plan.json', mode=0o400))
        require(base.P.F.H.plan_sha(frozen['plan']) == frozen['planSha256'])
        context = base.I.HostInputs(common, verify, plan_sha256=frozen['planSha256'])
        result = recovery(context, str(root/'frozen/maintenance'), report).run()
        print(json.dumps(dict(result, stage='complete', sourceCommit=SOURCE_COMMIT,
            mobileBuilds=0, imagesBuilt=0, elapsedSeconds=round(time.monotonic()-began))), flush=True)
        return 0
    except (Exception, KeyboardInterrupt) as error:
        code = 'PURCHASE_RETURN_INTERRUPTED' if isinstance(error, KeyboardInterrupt) else str(error)
        if not code or len(code)>100 or any(c not in 'ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789' for c in code):
            code = 'PURCHASE_SOURCE_RETURN_FAILED'
        print(json.dumps(dict(status='purchase-source-return-stopped', stage=stage, code=code,
            errorType=type(error).__name__, liveStateVerified=False, automaticRetry=False,
            mobileBuilds=0, paymentTested=False, elapsedSeconds=round(time.monotonic()-began))), flush=True)
        return 1
    finally:
        if context is not None: context.close()


if __name__ == '__main__': sys.exit(run())
