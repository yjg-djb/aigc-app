"""One new purchase attempt after a verified completed pre-install return."""
import hashlib
import json
import os
from pathlib import Path
import socket
import sys
import time
import types

SOURCE_COMMIT = None
RETURN_SOURCE = None
NEXT_SOURCE = None
ARCHIVE_SOURCE = None
RETURN_SHA = 'a06a02b10832d8e7c5d3b2e8be832c50268f7205d74686e8475c2cb147b11c9c'


def require(ok):
    if ok is not True:raise ValueError('PURCHASE_RETRY_REFUSED')


def module(name,source,path):
    value=types.ModuleType(name);value.__file__=str(path)
    exec(compile(source,str(path),'exec'),value.__dict__)
    return value


def prepare(report):
    require(hashlib.sha256(RETURN_SOURCE.encode()).hexdigest()==RETURN_SHA)
    original=module('original_return_package',RETURN_SOURCE,'original-return.py')
    package=module('original_controller',original.ORIGINAL,'original-controller.py')
    next_package=module('next_purchase_controller',NEXT_SOURCE,'next-purchase.py')
    require(next_package.SOURCE_COMMIT==SOURCE_COMMIT)
    report('verify-original-and-next-controller')
    original_root,original_verify=package.stage()
    next_root,next_verify=next_package.stage()
    def verified():
        require(original_verify() is True and next_verify() is True)
        return True
    recovery=module('original_return',original.RECOVERY,
                    original_root/'host/ops/designer-orders/purchase-abort-before-install.py')
    archive=module('archive_returned',ARCHIVE_SOURCE,next_root/'purchase-archive-returned.py')
    common=recovery.I.L.load_common(recovery.I.R.ROOT/'operations/deployment-common.py')
    common.target()
    context=recovery.I.HostInputs(common,verified)
    try:
        archiver=archive.ArchiveReturned(context,recovery.ReturnBeforeInstall,
            str(original_root/'frozen/maintenance'),report)
        return context,archiver,next_package
    except BaseException:
        context.close();raise


def run():
    began=time.monotonic();current='host';context=None
    def report(stage):
        nonlocal current
        current=stage
        print(json.dumps(dict(status='purchase-retry-progress',stage=stage,
            elapsedSeconds=round(time.monotonic()-began))),flush=True)
    try:
        require(sys.platform=='linux' and os.geteuid()==0 and socket.gethostname().split('.')[0]=='ido-staging-app-01')
        require(sys.argv[1:]==['retry-after-return'])
        os.umask(0o022);sys.dont_write_bytecode=True
        context,archive,next_package=prepare(report)
        result=archive.run()
        require(result['status']=='purchase-returned-attempt-archived')
        print(json.dumps(result),flush=True)
        context.close();context=None
        report('begin-new-purchase-attempt')
        # The existing executor reacquires the existing lock and verifies a clean
        # purchase namespace, current idle state and fresh stop window itself.
        # An interrupted new attempt is NOT automatically repeated by this entry.
        sys.argv=['purchase-execute.py','apply']
        return next_package.run()
    except (Exception,KeyboardInterrupt) as error:
        code='PURCHASE_RETRY_INTERRUPTED' if isinstance(error,KeyboardInterrupt) else str(error)
        if not code or len(code)>100 or any(c not in 'ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789' for c in code):
            code='PURCHASE_RETRY_FAILED'
        print(json.dumps(dict(status='purchase-retry-stopped',stage=current,code=code,
            errorType=type(error).__name__,liveStateVerified=False,automaticRetry=False,
            sourceCommit=SOURCE_COMMIT,mobileBuilds=0,imagesBuilt=0)),flush=True)
        return 130 if isinstance(error,KeyboardInterrupt) else 1
    finally:
        if context is not None:context.close()


if __name__=='__main__':sys.exit(run())
