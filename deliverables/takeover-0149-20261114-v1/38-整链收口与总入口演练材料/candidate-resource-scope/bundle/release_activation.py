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
import stat
import subprocess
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
        self.expected_open=False;self.finished=False;self.runtime=None;self.result=None;self.read_journal=None

    def close(self):
        # Closing must remain available after lease/window/policy failure.
        self.close_gate()
        require(self.owner.gate.verify() is False,'ACTIVATION_CLOSE_UNCONFIRMED')
        self.expected_open=False

    def check(self):
        if self.runtime is None:self.authenticate();self.verify()
        else:self.runtime.check()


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
        record.write('verified.json',B.canonical(result));session.result=copy.deepcopy(result)
        session.read_journal=read_journal;session.finished=True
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


MAIN='ido-mobile-candidate-v1.service'
SERVICE_USER='ecs-user'


def process_identity():
    """A grant belongs to this process incarnation, never to a reusable PID."""
    invocation=os.environ.get('INVOCATION_ID','')
    require(re.fullmatch('[a-f0-9]{32}',invocation) is not None,'RUNTIME_HANDOFF_INVOCATION')
    boot=Path('/proc/sys/kernel/random/boot_id').read_text().strip()
    require(str(uuid.UUID(boot))==boot,'RUNTIME_HANDOFF_BOOT')
    fields=Path('/proc/self/stat').read_text().rsplit(')',1)[1].split()
    return dict(pid=os.getpid(),uid=os.geteuid(),startTicks=int(fields[19]),bootId=boot,invocationId=invocation)


def systemd_identity():
    """Read the real manager plus the installed unit; no mutation or secret output."""
    properties=('Id','MainPID','InvocationID','Type','NotifyAccess','WatchdogUSec','ActiveState','SubState',
        'Restart','NeedDaemonReload','KillMode','FragmentPath','DropInPaths','User','RuntimeMaxUSec')
    def command(args):
        result=subprocess.run(['/usr/bin/systemctl','--no-pager',*args],stdin=subprocess.DEVNULL,
            capture_output=True,timeout=5,env={'PATH':'/usr/bin:/bin','LC_ALL':'C','SYSTEMD_PAGER':''})
        require(result.returncode==0 and 0<len(result.stdout)<=131072,'RUNTIME_HANDOFF_SYSTEMD_READ')
        return result.stdout
    raw=command(['show','--property='+','.join(properties),'--',MAIN]);value={}
    for line in raw.decode('utf-8').splitlines():
        key,sep,item=line.partition('=')
        require(sep=='=' and key in properties and key not in value,'RUNTIME_HANDOFF_SYSTEMD_FIELDS');value[key]=item
    require(set(value)==set(properties),'RUNTIME_HANDOFF_SYSTEMD_FIELDS')
    value['unitFilesSha256']=B.sha(command(['cat','--',MAIN]))
    return value


def manager_binding(value,process):
    require(type(value) is dict and process['uid']==1000 and value.get('User')==SERVICE_USER
        and value.get('Id')==MAIN and value.get('MainPID')==str(process['pid'])
        and value.get('InvocationID')==process['invocationId'] and value.get('ActiveState')=='active'
        and value.get('SubState')=='running' and value.get('Type')=='exec' and value.get('NotifyAccess')=='main'
        and value.get('WatchdogUSec')=='5min' and value.get('Restart')=='no'
        and value.get('RuntimeMaxUSec')=='infinity'
        and value.get('NeedDaemonReload')=='no' and value.get('KillMode')=='mixed'
        and re.fullmatch('[a-f0-9]{64}',value.get('unitFilesSha256','')) is not None,
        'RUNTIME_HANDOFF_MANAGER_BINDING')
    return copy.deepcopy(value)


def root_grant(path):
    """FD-relative no-symlink walk. Root-owned 0444 bytes, no writable ancestors."""
    path=Path(path)
    require(path.is_absolute() and str(path)==str(path.absolute()) and all(p not in ('.','..') for p in path.parts),
        'RUNTIME_HANDOFF_GRANT_PATH')
    descriptors=[]
    def directory(fd):
        s=os.fstat(fd)
        require(stat.S_ISDIR(s.st_mode) and s.st_uid==s.st_gid==0 and not s.st_mode&0o022,
            'RUNTIME_HANDOFF_GRANT_DIRECTORY')
    try:
        fd=os.open('/',os.O_RDONLY|os.O_DIRECTORY|os.O_CLOEXEC);descriptors.append(fd);directory(fd)
        for part in path.parts[1:-1]:
            fd=os.open(part,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW|os.O_CLOEXEC,dir_fd=fd)
            descriptors.append(fd);directory(fd)
        file=os.open(path.name,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC,dir_fd=fd);descriptors.append(file)
        before=os.fstat(file)
        require(stat.S_ISREG(before.st_mode) and before.st_uid==before.st_gid==0 and before.st_nlink==1
            and stat.S_IMODE(before.st_mode)==0o444 and 0<before.st_size<=16384,'RUNTIME_HANDOFF_GRANT_METADATA')
        raw=os.read(file,16385);after=os.fstat(file)
        identity=lambda s:(s.st_dev,s.st_ino,s.st_mode,s.st_uid,s.st_gid,s.st_nlink,s.st_size,s.st_mtime_ns,s.st_ctime_ns)
        require(len(raw)==before.st_size and identity(before)==identity(after),'RUNTIME_HANDOFF_GRANT_CHANGED')
        require(identity(os.stat(path.name,dir_fd=fd,follow_symlinks=False))==identity(after),'RUNTIME_HANDOFF_GRANT_CHANGED')
        return raw,identity(after)
    finally:
        for fd in reversed(descriptors):os.close(fd)


class RuntimeSession:
    def __init__(self,session,path,expected,manager):
        self.session,self.owner,self.path,self.expected,self.manager=session,session.owner,path,expected,manager
        self.raw=B.canonical(expected);raw,self.identity=root_grant(path)
        require(raw==self.raw,'RUNTIME_HANDOFF_GRANT_BINDING')
        self.checkpoint=copy.deepcopy(session.result['journal']['checkpoint'])
        self.guard()

    def guard(self):
        owner=self.owner;owner.inputs.recheck();owner.journal.recheck()
        require(process_identity()==self.expected['process'],'RUNTIME_HANDOFF_PROCESS_CHANGED')
        require(not owner._cancelled(),'STAGED_CANCELLED')
        require(owner.phase.value['phase']=='services-ready' and self.session.expected_open
            and B.sha(B.canonical(owner.phase.value))==self.expected['phaseSha256']
            and B.sha(B.canonical(owner.journal.snapshot))==self.expected['stateSha256'],
            'RUNTIME_HANDOFF_OWNER_CHANGED')
        raw,identity=root_grant(self.path)
        require(raw==self.raw and identity==self.identity,'RUNTIME_HANDOFF_GRANT_CHANGED')

    def check(self):
        self.guard()
        require(manager_binding(self.manager(),self.expected['process'])==self.expected['manager'],
            'RUNTIME_HANDOFF_MANAGER_CHANGED')
        initial=self.session.result['journal'];current=B.coverage(self.session.read_journal(),initial['coverage']['scope'])
        require(current['coverage']==initial['coverage'],'RUNTIME_HANDOFF_COVERAGE_CHANGED')
        before,after=self.checkpoint,current['checkpoint']
        require(after['intents']>=before['intents'] and after['completed']>=before['completed'],
            'RUNTIME_HANDOFF_JOURNAL_REGRESSION')
        require((after['intents'],after['completed'])!=(before['intents'],before['completed'])
            or after['sha256']==before['sha256'],'RUNTIME_HANDOFF_JOURNAL_FORK')
        self.checkpoint=after
        self.guard()


def handoff_runtime(owner,*,grant_path,request_grant,observe_manager=systemd_identity):
    """Root controller must independently authorize and fsync the exact request.

    An arbitrary returned success value has no authority. The owner reads back
    the root-owned grant and binds it to its PID incarnation, original lock,
    immutable runtime, all six resource IDs and completed acceptance record.
    No restart/cold-start permission is granted. Recovery remains stop-only.
    The root controller must remove systemd's RuntimeMaxSec before this call;
    the owner's original maintenance deadline still applies until acceptance.
    """
    session=owner.activation
    require(type(session) is Session and session.finished and session.expected_open and session.runtime is None
        and session.result is not None,'RUNTIME_HANDOFF_ACCEPTANCE_REQUIRED')
    require(callable(request_grant) and callable(observe_manager),'RUNTIME_HANDOFF_ADAPTERS_REQUIRED')
    path=Path('/proc/self/fd/'+str(owner.phase.directory)).resolve(strict=True)/('launch0149-activation-'+owner.phase.operation)
    record=B.Directory(path,fresh=False)
    try:
        # Once-only claim comes first. A prior failed/lost handoff is not replayed.
        require(not (path/'handoff-intent.json').exists(),'RUNTIME_HANDOFF_ALREADY_ATTEMPTED')
        owner.check();session.check()
        verified=record.read('verified.json',131072)
        require(verified==B.canonical(session.result),'RUNTIME_HANDOFF_ACCEPTANCE_CHANGED')
        process=process_identity();manager=manager_binding(observe_manager(),process)
        expected=dict(format='ido-launch0149-runtime-grant-v1',executionId=owner.journal.id,
            operationId=owner.phase.operation,process=process,manager=manager,runtimePins=owner.inputs.pins,
            phaseSha256=B.sha(B.canonical(owner.phase.value)),stateSha256=B.sha(B.canonical(owner.journal.snapshot)),
            acceptanceSha256=B.sha(verified),scope='same-process-until-stop',coldStartAuthorized=False)
        record.write('handoff-intent.json',B.canonical(expected))
        # The original lease, policy readback and window remain mandatory until
        # the root grant and its manager binding have BOTH passed readback.
        session.check();request_grant(copy.deepcopy(expected));session.check()
        runtime=RuntimeSession(session,grant_path,expected,observe_manager);runtime.check()
        record.write('handoff-accepted.json',B.canonical(dict(format='ido-launch0149-runtime-handoff-v1',
            grantSha256=B.sha(runtime.raw),acceptanceSha256=B.sha(verified),operationId=owner.phase.operation,
            scope='same-process-until-stop',coldStartAuthorized=False,deploymentReady=False)))
        session.check();runtime.check()
        session.runtime=runtime
        owner.check()
        return dict(status='same-process-runtime-handoff-verified',grantSha256=B.sha(runtime.raw),
            databaseIds=owner.report()['databaseIds'],maintenanceWindowReleased=True,
            coldStartAuthorized=False,deploymentReady=False)
    except BaseException as error:
        closed=False;stopped=False;written=False
        try:session.close();closed=True
        except BaseException:pass
        try:stopped=owner.stop()['databaseStopConfirmed'] is True
        except BaseException:pass
        code=str(error) if re.fullmatch('[A-Z0-9_]{1,100}',str(error)) else 'RUNTIME_HANDOFF_FAILED'
        try:
            record.write('handoff-failure.json',B.canonical(dict(code=code,admissionClosed=closed,
                stopConfirmed=stopped,automaticReplay=False)));written=True
        except Exception:pass
        raise ActivationFailure(code,stopped=stopped,closed=closed,record=str(path),failure_record_confirmed=written) from None
    finally:record.close()
