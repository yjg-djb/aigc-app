"""One detached purchase update after the completed unstarted-worker return.

No retry loop. Recovery is an independent original-lock operation and is only
attempted through already reviewed no-installation-started recovery boundaries.
"""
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
UNSTARTED_ARCHIVE_SOURCE = None
RETURN_SHA = '16e868bf2f9a8cff55a740d76ddcf7ad30c0a6f0d99eff7a06f91ecc195cb434'


def require(ok, code='PURCHASE_NEXT_REFUSED'):
    if ok is not True: raise ValueError(code)


def module(name, source, path):
    value=types.ModuleType(name);value.__file__=str(path)
    exec(compile(source,str(path),'exec'),value.__dict__)
    return value


def sources():
    require(hashlib.sha256(RETURN_SOURCE.encode()).hexdigest()==RETURN_SHA)
    previous=module('verified_unstarted_return',RETURN_SOURCE,'unstarted-return.py')
    current=module('next_purchase_controller',NEXT_SOURCE,'next-controller.py')
    require(current.SOURCE_COMMIT==SOURCE_COMMIT)
    return previous,current


def prepare(report):
    previous,current=sources()
    report('verify-restored-and-next-controller')
    root,verify,base,recovery=previous.prepare()
    next_root,next_verify=current.stage()
    def verified():
        require(verify() is True and next_verify() is True)
        return True
    archive=module('archive_mechanics',ARCHIVE_SOURCE,'archive-returned.py')
    unstarted=module('archive_unstarted',UNSTARTED_ARCHIVE_SOURCE,'archive-unstarted.py')
    common=base.I.L.load_common(base.I.R.ROOT/'operations/deployment-common.py')
    common.target()
    context=base.I.HostInputs(common,verified)
    try:
        archiver=unstarted.archive_class(archive)(context,recovery,str(root/'frozen/maintenance'),report)
        return context,archiver,current
    except BaseException:
        context.close();raise


def recover_unstarted(current, report):
    """Fresh lock and facts, same new session; never reopen an installed release."""
    report('verify-failed-attempt-before-original-service-recovery')
    previous,_=sources()
    root,verify=current.stage()
    # Import the reviewed return primitives against THIS attempt's dependencies.
    # Read the old upload once through a bounded non-following descriptor.
    import gzip
    import stat
    fd=os.open('/home/ecs-user/purchase-retry.py.gz',os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
    try:
        info=os.fstat(fd)
        require(stat.S_ISREG(info.st_mode) and info.st_size==297205)
        with os.fdopen(fd,'rb',closefd=False) as stream:packed=stream.read(297206)
    finally:os.close(fd)
    require(hashlib.sha256(packed).hexdigest()=='1cff92cf8578bd74f309749a2f9f4949430aa19fd2ac6d617950ae4a639bf033')
    raw=gzip.decompress(packed)
    require(hashlib.sha256(raw).hexdigest()=='0f93af0e60fc7854855103e02076ded4279d8221e0fc600060ca2bfff6838883')
    original=module('prior_retry_source_only',raw,'prior-retry.py')
    prior_return=module('prior_return_source_only',original.RETURN_SOURCE,'prior-return.py')
    base=module('new_attempt_return_primitives',prior_return.RECOVERY,
                root/'host/ops/designer-orders/purchase-abort-before-install.py')
    recovery=module('new_attempt_unstarted_return',previous.RECOVERY,'unstarted-return.py')
    common=base.I.L.load_common(base.I.R.ROOT/'operations/deployment-common.py')
    common.target()
    return recover_with_sources(base,recovery,common,str(root/'frozen/maintenance'),verify,report)


def recover_with_sources(base,recovery,common,source_directory,verify,report):
    """Acquire fresh original lock; source loader provides verified modules only."""
    path=common.PRIVATE/'purchase-plan.json'
    plan_sha='0'*64
    if path.exists() or path.is_symlink():
        frozen=json.loads(common.read(path,mode=0o400))
        plan_sha=base.P.F.H.plan_sha(frozen['plan'])
        require(plan_sha==frozen['planSha256'])
    context=base.I.HostInputs(common,verify,plan_sha256=plan_sha)
    try:
        forbidden=('worker-dispatch','worker-cleanup','worker-recovery','database-retirement',
                   'switch','service-start-dispatch','service-stop-dispatch','admission-intent','admission-complete')
        def exists(name):
            p=common.PRIVATE/('purchase-'+name+'.json');return p.exists() or p.is_symlink()
        require(not any(exists(name) for name in forbidden),'PURCHASE_RECONCILIATION_REQUIRED')
        require(exists('session') and exists('stop-intent') and exists('backup-intent'),
                'PURCHASE_RECOVERY_STATE_NOT_SUPPORTED')
        if exists('plan') or exists('backup-complete') or exists('worker-create') or exists('worker-binding'):
            factory=recovery.recovery_class(base)
        else:
            factory=base.ReturnBeforeInstall
        # Both factories verify actual unchanged session/claims/daemon state.
        return factory(context,source_directory,report).run()
    finally:context.close()


def run():
    began=time.monotonic();stage='host';context=None
    def report(name):
        nonlocal stage
        stage=name
        print(json.dumps(dict(status='purchase-next-progress',stage=stage,
            elapsedSeconds=round(time.monotonic()-began))),flush=True)
    def failure(error,status):
        code='PURCHASE_NEXT_INTERRUPTED' if isinstance(error,KeyboardInterrupt) else str(error)
        if not code or len(code)>100 or any(c not in 'ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789' for c in code):
            code='PURCHASE_NEXT_FAILED'
        print(json.dumps(dict(status=status,stage=stage,code=code,errorType=type(error).__name__,
            liveStateVerified=False,automaticRetry=False,paymentTested=False,mobileBuilds=0,
            sourceCommit=SOURCE_COMMIT,elapsedSeconds=round(time.monotonic()-began))),flush=True)
    try:
        require(sys.platform=='linux' and os.geteuid()==0 and socket.gethostname().split('.')[0]=='ido-staging-app-01')
        require(sys.argv[1:]==['update-after-unstarted-return'])
        os.umask(0o022);sys.dont_write_bytecode=True
        context,archive,current=prepare(report)
        result=archive.run();require(result['status']=='purchase-returned-attempt-archived')
        print(json.dumps(result),flush=True)
        context.close();context=None
        report('begin-one-new-background-attempt')
        sys.argv=['purchase-execute.py','apply']
        code=current.run()
        if code==0:return 0
        try:
            recovered=recover_unstarted(current,report)
            print(json.dumps(dict(recovered,status='purchase-next-failed-original-service-restored',
                installationExitCode=code,stage='complete',automaticRetry=False,
                sourceCommit=SOURCE_COMMIT,mobileBuilds=0,imagesBuilt=0)),flush=True)
        except (Exception,KeyboardInterrupt) as error:
            failure(error,'purchase-next-failed-recovery-not-confirmed')
        return 1
    except (Exception,KeyboardInterrupt) as error:
        failure(error,'purchase-next-stopped')
        return 130 if isinstance(error,KeyboardInterrupt) else 1
    finally:
        if context is not None:context.close()


if __name__=='__main__':sys.exit(run())
