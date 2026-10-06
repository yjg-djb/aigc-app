"""Fixed-host recovery using the exact uploaded retry controller; never run retry."""
import gzip
import hashlib
import json
import os
from pathlib import Path
import socket
import stat
import sys
import time
import types

RECOVERY = None
SOURCE_COMMIT = None
CONTROLLER = '535df3f52cdfba03a2059602ae56c69a250566aa'


def require(ok):
    if not ok: raise ValueError('PURCHASE_UNSTARTED_RETURN_SOURCE_REFUSED')


def module(name, raw, path):
    value = types.ModuleType(name); value.__file__ = str(path)
    exec(compile(raw, str(path), 'exec'), value.__dict__)
    return value


def prepare():
    path = Path('/home/ecs-user/purchase-retry.py.gz')
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        info = os.fstat(fd)
        require(stat.S_ISREG(info.st_mode) and info.st_size == 297205)
        with os.fdopen(fd, 'rb', closefd=False) as stream: packed = stream.read(297206)
    finally: os.close(fd)
    require(hashlib.sha256(packed).hexdigest() == '1cff92cf8578bd74f309749a2f9f4949430aa19fd2ac6d617950ae4a639bf033')
    raw = gzip.decompress(packed)
    require(hashlib.sha256(raw).hexdigest() == '0f93af0e60fc7854855103e02076ded4279d8221e0fc600060ca2bfff6838883')
    package = module('retry_source_only', raw, path)
    current = module('original_current_controller', package.NEXT_SOURCE, 'current-controller.py')
    require(package.SOURCE_COMMIT == current.SOURCE_COMMIT == CONTROLLER)
    root, verify = current.stage()
    require(str(root) == '/srv/ido-mobile-candidate-v1/purchase-controller-535df3f52cdf')
    require(hashlib.sha256(package.RETURN_SOURCE.encode()).hexdigest() ==
            'a06a02b10832d8e7c5d3b2e8be832c50268f7205d74686e8475c2cb147b11c9c')
    previous = module('prior_return_source_only', package.RETURN_SOURCE, 'prior-return.py')
    base = module('return_primitives', previous.RECOVERY,
                  root / 'host/ops/designer-orders/purchase-abort-before-install.py')
    recovery = module('unstarted_return', RECOVERY, 'purchase-return-unstarted.py')
    return root, verify, base, recovery.recovery_class(base)


def run():
    context = None; began = time.monotonic(); stage = 'host'
    def report(name):
        nonlocal stage
        stage = name
        print(json.dumps(dict(status='purchase-unstarted-return-progress', stage=stage,
            elapsedSeconds=round(time.monotonic()-began))), flush=True)
    try:
        require(sys.platform == 'linux' and os.geteuid() == 0
            and socket.gethostname().split('.')[0] == 'ido-staging-app-01')
        require(sys.argv[1:] == ['return-unstarted'])
        os.umask(0o022); sys.dont_write_bytecode = True
        report('verify-original-controller-and-recovery')
        root, verify, base, recovery = prepare()
        common = base.I.L.load_common(base.I.R.ROOT/'operations/deployment-common.py')
        common.target()
        frozen = json.loads(common.read(common.PRIVATE/'purchase-plan.json', mode=0o400))
        require(base.P.F.H.plan_sha(frozen['plan']) == frozen['planSha256'])
        report('lock-and-verify-never-started-installation')
        context = base.I.HostInputs(common, verify, plan_sha256=frozen['planSha256'])
        result = recovery(context, str(root/'frozen/maintenance'), report).run()
        print(json.dumps(dict(result, stage='complete', sourceCommit=SOURCE_COMMIT,
            mobileBuilds=0, imagesBuilt=0, elapsedSeconds=round(time.monotonic()-began))), flush=True)
        return 0
    except (Exception, KeyboardInterrupt) as error:
        code = 'PURCHASE_RETURN_INTERRUPTED' if isinstance(error, KeyboardInterrupt) else str(error)
        if not code or len(code)>100 or any(c not in 'ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789' for c in code):
            code = 'PURCHASE_UNSTARTED_RETURN_FAILED'
        print(json.dumps(dict(status='purchase-unstarted-return-stopped', stage=stage, code=code,
            errorType=type(error).__name__, liveStateVerified=False, automaticRetry=False,
            mobileBuilds=0, paymentTested=False, elapsedSeconds=round(time.monotonic()-began))), flush=True)
        return 1
    finally:
        if context is not None: context.close()


if __name__ == '__main__': sys.exit(run())
