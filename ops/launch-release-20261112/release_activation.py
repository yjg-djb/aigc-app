"""Once-only daily policy publication and bounded admission verification.

No host CLI: authenticated controller callbacks supply root gate control,
writer restoration, journal authentication and the full HTTP acceptance suite.
The original owner/lock/DBs remain live; this is not permanent systemd handoff.
"""
import copy
import json
import os
from pathlib import Path
import re
import time
import uuid
from urllib.parse import quote
import maintenance_backup as B

require=B.require
SCHEMA='0149_ai_experience_admission'


def transport(owner,command,image,source,identity,actor,reason,mode,plan=None):
    require(mode in ('plan','apply','verify') and callable(command),'ACTIVATION_TRANSPORT_MODE')
    require(re.fullmatch('sha256:[a-f0-9]{64}',image) is not None and type(source) is bytes and 0<len(source)<=32768,
        'ACTIVATION_TRANSPORT_SOURCE')
    owner.guard()
    require(callable(owner.operation_guard) and owner.operation_guard('run') is True,'ACTIVATION_EXTERNAL_GUARD')
    credentials=None;frame=None;payload=None
    try:
        credentials=owner.credentials.read_credentials(owner.journal.id);frame=credentials.frame('app-db')
        password=bytes(frame).decode('ascii').strip()
        require(re.fullmatch('[a-f0-9]{64}',password) is not None,'ACTIVATION_CREDENTIAL')
        connection='postgresql://'+quote(identity['role'],safe='')+':'+password+'@127.0.0.1:5432/'+quote(identity['database'],safe='')
        payload=B.canonical(dict(connection=connection,identity=identity,actor=actor,reason=reason,mode=mode,
            operationId=owner.phase.operation,plan=plan));password=None;connection=None
        raw=command(['docker','--host','unix:///var/run/docker.sock','run','--rm','--pull=never','-i',
            '--name','ido-launch0149-policy-'+uuid.UUID(owner.phase.operation).hex+'-'+mode,
            '--label','io.ido.launch0149.policy='+owner.phase.operation,
            '--network','container:'+owner.report()['databaseIds']['app-db'],'--read-only','--user','1000:1000',
            '--cap-drop','ALL','--security-opt','no-new-privileges','--memory','384m','--pids-limit','96',
            '--log-driver','none','--entrypoint','node',image,'--input-type=module','-e',source.decode()],
            payload,timeout=60,limit=65536)
        require(type(raw) is bytes and 0<len(raw)<=65536,'ACTIVATION_TRANSPORT_OUTPUT')
        value=json.loads(raw);require(type(value) is dict,'ACTIVATION_TRANSPORT_OUTPUT');return value
    finally:
        if frame is not None:frame[:]=b'\0'*len(frame)
        if credentials is not None:credentials.close()
        payload=None


class ActivationFailure(ValueError):
    def __init__(self,code,*,stopped,closed,record,failure_record_confirmed):
        super().__init__(code);self.stopConfirmed=stopped;self.admissionClosed=closed;self.record=record
        self.failureRecordConfirmed=failure_record_confirmed


class Session:
    def __init__(self,owner,record,guard,verify,close_gate):
        self.owner,self.record,self.authenticate,self.verify,self.close_gate=owner,record,guard,verify,close_gate
        self.expected_open=False;self.finished=False

    def close(self):
        # Closing must remain available after lease/window/policy failure.
        self.close_gate()
        require(self.owner.gate.verify() is False,'ACTIVATION_CLOSE_UNCONFIRMED')
        self.expected_open=False

    def check(self):
        self.authenticate();self.verify()


def activate(owner,*,actor,execute,authenticate,read_journal,restore_workers,open_gate,close_gate,verify_routes):
    callbacks=(execute,authenticate,read_journal,restore_workers,open_gate,close_gate,verify_routes)
    require(all(callable(x) for x in callbacks),'ACTIVATION_ADAPTERS_REQUIRED')
    require(str(uuid.UUID(actor))==actor,'ACTIVATION_ACTOR')
    require(owner.phase.value['phase']=='services-ready' and owner.activation is None,'ACTIVATION_OWNER_PHASE')
    owner.check();ids=owner.report()['databaseIds'];state=owner.report()['runtimeStateSha256']
    def gate_guard():
        owner.inputs.recheck();owner.journal.recheck()
        require(not owner._cancelled() and time.time()<owner.phase.value['expiresAt'],'ACTIVATION_WINDOW_OR_CANCELLED')
        require(owner.phase.value['phase']=='services-ready' and owner.report()['databaseIds']==ids
            and owner.report()['runtimeStateSha256']==state,'ACTIVATION_OWNER_CHANGED')
        require(authenticate(copy.deepcopy(owner.phase.value)) is True,'ACTIVATION_AUTHORITY_REFUSED')
    gate_guard()
    parent=owner.phase.directory;name='launch0149-activation-'+owner.phase.operation
    root=Path('/proc/self/fd/'+str(parent)).resolve(strict=True);path=root/name
    try:os.mkdir(name,mode=0o700,dir_fd=parent)
    except FileExistsError:raise ValueError('ACTIVATION_ALREADY_ATTEMPTED_NO_REPLAY') from None
    os.fsync(parent);record=B.Directory(path);dispatched=False;session=None
    try:
        record.write('intent.json',B.canonical(dict(operationId=owner.phase.operation,actor=actor,
            runtimeStateSha256=state,databaseIds=ids,promotion=owner.phase.value['promotion'])))
        gate_guard();planned=execute('plan',None)
        require(planned.get('status')=='policy-plan' and planned.get('cleanupFailed') is not True,'ACTIVATION_PLAN_REFUSED')
        plan=planned['plan']
        require(plan['actor']['id']==actor and plan['operationId']==owner.phase.operation and plan['schema']==SCHEMA
            and plan['nextPolicy']['daily']=={'total':30} and plan['nextPolicy']['reset']=={'hour':0,'timezone':'Asia/Shanghai'},
            'ACTIVATION_POLICY_BINDING')
        record.write('plan.json',B.canonical(plan));gate_guard()
        record.write('policy-dispatch.json',B.canonical(dict(planSha256=plan['planSha256'])));dispatched=True
        applied=execute('apply',plan);record.write('policy-response.json',B.canonical(applied))
        require(applied.get('status')=='policy-applied' and applied.get('replayed') is False
            and applied.get('cleanupFailed') is not True,'ACTIVATION_PUBLICATION_UNCONFIRMED')
        receipt=applied['receipt'];require(receipt['planSha256']==plan['planSha256'] and receipt['actorId']==actor
            and receipt['operationId']==owner.phase.operation and receipt['policy']==plan['nextPolicy'],'ACTIVATION_RECEIPT_BINDING')
        journal_scope=owner.plan['compose']['services']['api']['environment']['ACCOUNT_DELETION_JOURNAL_SCOPE']
        initial=B.coverage(read_journal(),journal_scope)
        def verify():
            gate_guard()
            value=execute('verify',plan)
            require(value.get('status')=='policy-verified' and value.get('cleanupFailed') is not True,'ACTIVATION_POLICY_READBACK')
            checked=value['verification']
            require(checked['currentPolicyVerified'] is True and checked['databaseWrites']==0
                and checked['planSha256']==plan['planSha256'] and checked['actorId']==actor
                and checked['operationId']==owner.phase.operation and checked['schema']==SCHEMA
                and checked['current']['policy']==plan['nextPolicy']
                and checked['current']['version']==receipt['publishedVersion']
                and checked['receiptSha256']==B.sha(B.canonical(receipt)),'ACTIVATION_POLICY_READBACK')
            current=B.coverage(read_journal(),journal_scope)
            require(current['coverage']==initial['coverage'],'ACTIVATION_COVERAGE_CHANGED')
            return dict(policy=checked,journal=current)
        before=verify();record.write('before-workers.json',B.canonical(before))
        gate_guard();record.write('workers-dispatch.json',B.canonical(dict(operationId=owner.phase.operation)))
        workers=restore_workers()
        require(type(workers) is dict and re.fullmatch('[a-f0-9]{64}',workers.get('evidenceSha256','')) is not None,
            'ACTIVATION_WORKERS_UNCONFIRMED')
        record.write('workers.json',B.canonical(workers));gate_guard();owner.check()
        record.write('before-open.json',B.canonical(verify()))
        record.write('open-dispatch.json',B.canonical(dict(operationId=owner.phase.operation,databaseIds=ids)))
        session=Session(owner,record,gate_guard,verify,close_gate);owner.activation=session
        open_gate()
        require(owner.gate.verify() is True,'ACTIVATION_OPEN_UNCONFIRMED');session.expected_open=True
        owner.check();routes=verify_routes()
        require(type(routes) is dict and routes.get('status')=='all-required-routes-verified','ACTIVATION_ROUTES_UNCONFIRMED')
        after=verify();owner.check()
        result=dict(format='ido-launch0149-policy-admission-v1',status='policy-and-admission-verified',
            operationId=owner.phase.operation,databaseIds=ids,planSha256=plan['planSha256'],policy=after['policy'],
            journal=after['journal'],workers=workers,routes=routes,admissionOpened=True,permanentOwnerHandoff=False,
            wholeReleaseRehearsal=False,deploymentReady=False,automaticReplay=False)
        record.write('verified.json',B.canonical(result));session.finished=True
        return result
    except BaseException as error:
        closed=False;stopped=False
        try:
            close_gate();closed=owner.gate.verify() is False
            if session is not None:session.expected_open=False
        except BaseException:pass
        try:stopped=owner.stop()['databaseStopConfirmed'] is True
        except BaseException:pass
        code=str(error) if re.fullmatch('[A-Z0-9_]{1,100}',str(error)) else 'ACTIVATION_FAILED'
        failure_record_confirmed=False
        try:
            record.write('failure.json',B.canonical(dict(code=code,policyOutcome='unknown-or-recorded' if dispatched else 'not-dispatched',
                admissionClosed=closed,stopConfirmed=stopped,automaticReplay=False)))
            failure_record_confirmed=True
        except Exception:pass
        raise ActivationFailure(code,stopped=stopped,closed=closed,record=str(path),
            failure_record_confirmed=failure_record_confirmed) from None
    finally:record.close()
