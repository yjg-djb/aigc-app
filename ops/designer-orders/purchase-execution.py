"""Fixed-host purchase stop/backup/install/switch composition on one original lock.

Invoked only by the protected, hash-verified package. No implicit mode, package
build, external payment, arbitrary source path, or replacement maintenance window.
"""
import importlib.util
import json
from pathlib import Path
import re


def load(name):
    path=Path(__file__).with_name(name+'.py')
    spec=importlib.util.spec_from_file_location(name,path)
    value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value)
    return value


I=load('purchase-host-inputs')
P=load('purchase-session')
F=load('purchase-completion')
A=load('purchase-admission')


def require(ok,code='PURCHASE_EXECUTION_REFUSED'):
    if ok is not True:raise ValueError(code)


def execute(common,verify_sources,source_directory,backup,*,mode,report=None,completion_controller_sha=None):
    require(mode in ('apply','resume','recover-install','stop','complete-installed') and callable(verify_sources)
            and verify_sources() is True)
    require((completion_controller_sha is not None)==(mode=='complete-installed'))
    require(report is None or callable(report))
    report = report if report is not None else lambda stage: None
    report('verify-host-inputs')
    common.target()
    path=common.PRIVATE/'purchase-plan.json'
    plan_sha='0'*64
    if path.exists() or path.is_symlink():
        frozen=json.loads(common.read(path,mode=0o400))
        plan_sha=frozen['planSha256']
        require(re.fullmatch('[a-f0-9]{64}',plan_sha) is not None and P.F.H.plan_sha(frozen['plan'])==plan_sha)
    context=I.HostInputs(common,verify_sources,plan_sha256=plan_sha)
    try:
        existing=common.PRIVATE/'purchase-session.json'
        if mode=='apply':
            require(not any(p.name.startswith('purchase-') for p in common.PRIVATE.iterdir()),
                    'PURCHASE_APPLY_ALREADY_STARTED_USE_RESUME')
        else:require(existing.exists() and not existing.is_symlink(),'PURCHASE_RESUME_SESSION_MISSING')
        scope=dict(executionId=I.R.ID,**I.IDENTITIES,deliverySha256=I.D.SOURCE,image=I.IMAGE)
        def authorization(selected):
            require(mode!='stop' and selected==scope and context.lease() is True)
            return True
        def environment(image,source,configuration):
            require((image,source,configuration)==(I.IMAGE,I.D.SOURCE,I.CONFIGURATION))
            require(context.delivery() is True and context.runtime.configuration()==I.CONFIGURATION)
            return True
        window=None
        if mode=='complete-installed':
            report('verify-committed-purchase-and-bind-completion-window')
            window=load('purchase-completion-window').CompletionWindow(context,source_directory,completion_controller_sha)
        session=P.PurchaseSession(common,context.progress,scope,**I.BASELINE,
            configuration_sha256=I.CONFIGURATION,source_directory=source_directory,verify_sources=verify_sources,
            authorize=authorization,environment=environment,other_writers=None,
            previous_worker=lambda selected:selected=={**scope,'stopIntentSha256':P.F.B.digest(session.read(session.stop.intent))}
                and context.previous_workers(),host_inputs=context,report=report,completion_window=window)
        require(context.delivery() is True)
        gate=I.R.module('execution_gate',context.files['runtime/linux-admission.py'],
                      Path(I.D.AFTER)/'runtime/linux-admission.py')
        require(gate.DIRECTORY==Path(I.D.AFTER)/'admission')
        if gate.verify():
            require(mode=='resume','PURCHASE_LIVE_SERVICE_REQUIRES_OBSERVATION')
            return A.observe_existing(session,context)
        require(not session.exists(common.PRIVATE/'purchase-admission-complete.json'),
                'PURCHASE_COMPLETED_ADMISSION_WAS_CLOSED')
        runtime,_=session.runtime.public_files()
        expected={short:(role,runtime['template']['compose']['services'][role]['environment']['POSTGRES_USER'],
            runtime['template']['compose']['services'][role]['environment']['POSTGRES_DB'],
            runtime['template']['compose']['services'][role]['image'])
            for role,short in (('app-db','app'),('identity-db','identity'))}
        require(backup.SOURCES==expected,'PURCHASE_BACKUP_SOURCE_MISMATCH')
        start,_,_=context.private_modules()
        host_key=I.K.HostKey(common);host_key.check()
        def phase_authorization(action,plan,record):
            require(action in ('select','start','stop') and (mode!='stop' or action=='stop'))
            require(context.lease() is True and session.flow is not None
                    and session.flow.frozen()['plan']==plan
                    and all(plan[key]==scope[key] for key in P.F.H.BASE if key!='backupSha256')
                    and record['planSha256']==P.F.H.plan_sha(plan)
                    and record['afterManifestSha256']==I.MANIFEST)
            return True
        def ready(completion):
            report('check-purchase-service-and-open-access')
            return A.Admission(session,context,completion.switch).open(completion)
        report('verify-prepared-runtime')
        if mode=='complete-installed':
            # No call to complete()/run()/prepare()/install() on this path.
            require(window is not None and session.flow is not None)
            frozen=session.flow.frozen()
            require(session.flow.journal(frozen).read()==dict(planSha256=frozen['planSha256'],stage='purchase-complete'))
            if not session.exists(common.PRIVATE/'purchase-switch.json'):
                load('purchase-forward-retirement').retire(session,backup,host_key,context.credentials)
            report('verify-installed-purchase-service-switch')
            completion=F.PurchaseCompletion(session,backup,host_key,context.credentials,
                receipt_raw=context.receipt,receipt_sha256=I.RECEIPT_SHA,web_read=context.web_read,
                manifest_sha256=I.MANIFEST,authorize=phase_authorization,
                environment=None,other_writers=None,host_inputs=context)
            report('start-and-check-installed-purchase-service')
            require(completion.finish()['status']=='purchase-ready-closed')
            return ready(completion)
        return F.complete(session,backup,host_key,start.Attachment,context.credentials,
            recover_install=mode=='recover-install',stop=mode=='stop',receipt_raw=context.receipt,
            receipt_sha256=I.RECEIPT_SHA,web_read=context.web_read,manifest_sha256=I.MANIFEST,
            authorize=phase_authorization,environment=None,other_writers=None,host_inputs=context,
            on_ready=None if mode=='stop' else ready)
    finally:
        context.close()
