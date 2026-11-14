"""Actual original Journal + Linux filesystem and local two-DB regression.

Only invoked inside the explicitly isolated desktop-linux fixture. Public input
contains synthetic namespace projections, never deployment authorization.
"""
import base64
import copy
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import secrets
import socket
import stat
import subprocess
import sys
import uuid
import zlib


def canonical(value): return json.dumps(value,sort_keys=True,separators=(',',':')).encode('ascii')
def sha(raw): return hashlib.sha256(raw).hexdigest()
def load(name,path):
    spec=importlib.util.spec_from_file_location(name,path)
    value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value);return value


def main():
    assert sys.platform=='linux' and os.geteuid()==0
    c=json.loads(Path('/fixture.json').read_bytes())
    assert c['fixtureOnly'] and not c['productionEvidence'] and c['sourceProvenance']['stateNeverUsesIntermediate112']
    assert len(c['oldFiles'])==110
    old_root=Path('/srv/handoff-baseline');old_root.mkdir(mode=0o755,exist_ok=False)
    for name,encoded in c['oldFiles'].items():
        assert not name.startswith('/') and '\\' not in name and all(x not in ('','.','..') for x in name.split('/'))
        raw=zlib.decompress(base64.b64decode(encoded));assert len(raw)<8_000_000
        path=old_root/name;path.parent.mkdir(mode=0o755,parents=True,exist_ok=True)
        with path.open('xb') as stream:stream.write(raw)
        path.chmod(0o444)
    (old_root/'admission').mkdir(mode=0o755)
    state_root=Path('/var/lib/ido-mobile-candidate-v1')
    os.chown(state_root,1000,1000);state_root.chmod(0o700)
    credential=Path('/run/credentials/ido-mobile-candidate-v1.service')
    credential.mkdir(parents=True,mode=0o755)
    keys=('CANDIDATE_APP_DB_PASSWORD','CANDIDATE_IDENTITY_DB_PASSWORD','CANDIDATE_A_PASSWORD','CANDIDATE_B_PASSWORD')
    secret=dict(format='ido-linux-runtime-credentials-v1',executionId=c['executionId'],secrets={key:secrets.token_hex(32) for key in keys})
    (credential/'runtime').write_bytes(canonical(secret));os.chown(credential/'runtime',1000,1000);(credential/'runtime').chmod(0o400)
    del secret
    os.setgroups([0]);os.setgid(1000);os.setuid(1000)
    O=load('tested_owner',Path(c['root'])/'runtime/staged-owner.py')
    H=load('tested_handoff','/handoff-ops/stopped-template-handoff.py')
    R=load('tested_runner',Path(c['root'])/'runtime/staged-runner.py')
    old=O.RuntimeInputs(c['old']['root'],c['old']['manifestSha256'],c['old']['templateSha256'])
    new=O.RuntimeInputs(c['root'],c['manifestSha256'],c['templateSha256'])
    assert len(old.files)==110 and len(new.files)==116
    S=old.modules['linux-state'];N=new.modules['linux-state'];D=new.modules['linux-docker']
    identifier,authority=c['executionId'],c['authority']
    plan=json.loads(new.files['runtime/staged-plan.json'])
    assert plan['baselineManifestSha256']==old.pins['manifest'] and plan['baselineTemplateSha256']==old.pins['template']
    phase_path=state_root/('launch0149-phase-'+plan['operationId']+'.json')
    journal=S.Journal(identifier,authority)
    journal.prepare()
    volumes={role:S.name(identifier,role) for role in O.ROLES}
    for role in O.ROLES:
        journal.begin('volume',role);journal.acknowledge('volume',role,volumes[role])
    journal.status('stopped')
    initial=journal.snapshot;initial_raw=canonical(initial)+b'\n'
    intent=H.make_intent(old,new,journal)
    _,_,before_raw,after_raw=H.validate_intent(old,new,journal,intent)
    assert before_raw==initial_raw
    journal.close()
    state_path=state_root/'state.json'
    original_lock=tuple((state_root/'owner.lock').stat()[x] for x in (1,2))
    cases=[];reports=[];audited=[];credential_reads=[];active=[False]
    def audit(event,args):
        if not active[0]:return
        if event in ('subprocess.Popen','socket.connect','socket.bind','socket.sendto'):
            raise AssertionError('HANDOFF_FORBIDDEN_PROCESS_OR_NETWORK')
        if event=='open' and str(args[0]).startswith('/run/credentials/'):
            credential_reads.append(True);raise AssertionError('HANDOFF_CREDENTIAL_READ')
        if event=='open' and isinstance(args[2],int) and args[2] & (os.O_WRONLY|os.O_RDWR|os.O_CREAT|os.O_TRUNC):
            path=str(args[0]);audited.append(path)
            assert path.startswith('.launch0149-handoff-'),path
    sys.addaudithook(audit)
    def reset(raw=initial_raw):
        # Fixture-only, fixed known leaves on private tmpfs; never product API.
        assert not active[0]
        assert tuple((state_root/'owner.lock').stat()[x] for x in (1,2))==original_lock
        for path in (state_path,phase_path):
            if path.exists():
                assert path.is_file() and not path.is_symlink() and path.stat().st_uid==1000
                path.unlink()
        fd=os.open(state_path,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
        try:os.write(fd,raw);os.fsync(fd)
        finally:os.close(fd)
    def apply(j,guard=lambda *_:True):
        active[0]=True
        try:return H.apply(old,new,j,intent,guard=guard)
        finally:active[0]=False
    def expect(code,call):
        try:call()
        except Exception as error:assert str(error)==code,(code,type(error).__name__,str(error))
        else:raise AssertionError('Expected '+code)
    def remember(name,result):
        assert 'SECRET-MUST-NOT-APPEAR' not in json.dumps(result)
        assert not result['deploymentReady'] and not result['activationAllowed'] and not result['writerQuiescenceVerified']
        assert not result['credentialsRead'] and not result['servicesStarted'] and not result['automaticRetry']
        assert not result['ownerLockReleased']
        reports.append(dict(case=name,result=result));cases.append(name)

    # Actual original lock rejects a second process before reading any state.
    reset();j=S.Journal(identifier,authority)
    child="""import importlib.util,sys
s=importlib.util.spec_from_file_location('state',sys.argv[1]);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
try:j=m.Journal(sys.argv[2],sys.argv[3])
except m.StateError as e:
 assert str(e)=='STATE_OWNER_BUSY';print('owner-lock-busy');sys.exit(0)
raise SystemExit(7)
"""
    second=subprocess.run([sys.executable,'-B','-c',child,str(old_root/'runtime/linux-state.py'),identifier,authority],capture_output=True,timeout=10)
    assert second.returncode==0 and second.stdout.strip()==b'owner-lock-busy'
    result=apply(j);assert result['status']=='handoff-applied' and result['durabilityAcknowledged']
    assert result['stateWritePerformed'] and result['oldJournalPoisoned']
    expect('STATE_HANDLE_UNAVAILABLE',lambda:j.snapshot)
    expect('STATE_HANDLE_UNAVAILABLE',j.prepare)
    expect('STATE_HANDLE_UNAVAILABLE',lambda:j.status('stopped'))
    assert state_path.read_bytes()==after_raw;j.close()
    j=N.Journal(identifier,authority)
    assert j.snapshot['revision']==initial['revision']+1 and j.snapshot['resources']['volume']==volumes
    j.close();remember('original-journal-lock-atomic-handoff-poison-old-reopen-new',result)

    # Lost reply is resolved by observing exact successor, never a second write.
    j=N.Journal(identifier,authority);result=apply(j)
    assert result['status']=='handoff-after-observed' and not result['stateWritePerformed'] and not result['replacementAttempted']
    assert not result['durabilityAcknowledged'] and j.snapshot['revision']==initial['revision']+1
    j.close();remember('new-journal-observes-exact-successor-without-replay',result)
    j=N.Journal(identifier,authority);result=apply(j,lambda *_:False)
    assert result['status']=='handoff-refused' and result['diskState']=='after' and not result['stateWritePerformed']
    j.close();remember('existing-successor-guard-refusal-no-invented-write',result)

    for stage in ('before-observation','before-write','before-replace','after-write'):
        reset();j=S.Journal(identifier,authority)
        def guard(where,_):
            if where==stage:raise RuntimeError('SECRET-MUST-NOT-APPEAR')
            return True
        result=apply(j,guard)
        assert result['status']=='handoff-refused' and result['diskState']==('after' if stage=='after-write' else 'before')
        assert not result['outcomeUnknown']
        assert not list(state_root.glob('.launch0149-handoff-*'))
        j.close();remember('trusted-guard-refused-'+stage,result)

    # A durable intent is data, not authorization. Each binding is re-derived.
    mutations=[('authority',lambda x:x['binding'].update(authoritySha256='e'*64)),
        ('before-template',lambda x:x['binding']['before'].update(template='e'*64)),
        ('after-template',lambda x:x['binding']['after'].update(template='e'*64)),
        ('volume',lambda x:x['binding']['persistentVolumes'].update({'app-db':'wrong'})),
        ('hash',lambda x:x.update(fromStateSha256='e'*64)),
        ('revision',lambda x:x['fromState'].update(revision=2147483647))]
    for name,mutate in mutations:
        reset();j=S.Journal(identifier,authority);bad=copy.deepcopy(intent);mutate(bad)
        try:H.apply(old,new,j,bad,guard=lambda *_:True)
        except (H.Refused,S.StateError):pass
        else:raise AssertionError('Bad intent accepted '+name)
        assert state_path.read_bytes()==initial_raw;j.close();cases.append('intent-reject-'+name)
    for name,mutate in [('status',lambda x:x.update(status='starting')),
        ('missing-volume',lambda x:x['resources']['volume'].pop('app-db')),
        ('pending',lambda x:(x.update(status='starting',pending={'kind':'container','role':'api'}))),
        ('container',lambda x:(x.update(status='starting'),x['resources']['container'].update(api='a'*64))),
        ('network',lambda x:(x.update(status='starting'),x['resources']['network'].update(edge='b'*64)))]:
        value=copy.deepcopy(initial);mutate(value);reset(canonical(value)+b'\n');j=S.Journal(identifier,authority)
        expect('HANDOFF_NOT_STOPPED_WITH_ORIGINAL_VOLUMES',lambda:H.make_intent(old,new,j))
        j.close();cases.append('nonstopped-reject-'+name)

    # Existing target-operation state cannot be inherited or deleted by handoff.
    reset();phase_path.write_bytes(b'unknown-operation-state');phase_path.chmod(0o600)
    j=S.Journal(identifier,authority);result=apply(j)
    assert result['status']=='handoff-refused' and phase_path.read_bytes()==b'unknown-operation-state'
    assert state_path.read_bytes()==initial_raw;j.close();remember('target-phase-preserved-and-refused',result)
    reset();unrelated=state_root/('launch0149-phase-'+str(uuid.uuid4())+'.json')
    unrelated.write_bytes(b'historical-record');unrelated.chmod(0o600)
    j=S.Journal(identifier,authority);result=apply(j);assert result['status']=='handoff-applied'
    assert unrelated.read_bytes()==b'historical-record';j.close();unrelated.unlink()
    remember('unrelated-historical-phase-preserved',result)

    real_sync=os.fsync;real_replace=os.replace;real_unlink=os.unlink
    for kind in ('file-fsync','replace-before','replace-response-lost','directory-fsync','unknown-plus-cleanup-failure'):
        reset();j=S.Journal(identifier,authority);hit=[]
        def sync(fd):
            if (kind=='file-fsync' and stat.S_ISREG(os.fstat(fd).st_mode)) or (kind=='directory-fsync' and fd==j._parent):
                hit.append(True);raise OSError('SECRET-MUST-NOT-APPEAR')
            return real_sync(fd)
        def replace(*args,**kwargs):
            if kind=='replace-before':hit.append(True);raise OSError('SECRET-MUST-NOT-APPEAR')
            result=real_replace(*args,**kwargs)
            if kind in ('replace-response-lost','unknown-plus-cleanup-failure'):
                hit.append(True)
                if kind=='unknown-plus-cleanup-failure':
                    # A foreign replacement at our former exact temporary name
                    # must be retained, not removed. Audit is momentarily fixture-
                    # scoped, because this is the injected external actor.
                    active[0]=False
                    fd=os.open(args[0],os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600,dir_fd=j._parent)
                    os.write(fd,b'foreign-object');os.close(fd);active[0]=True
                raise OSError('SECRET-MUST-NOT-APPEAR')
            return result
        os.fsync=sync;os.replace=replace
        try:result=apply(j)
        finally:os.fsync=real_sync;os.replace=real_replace
        assert hit
        if kind=='file-fsync':assert result['status']=='handoff-refused' and result['diskState']=='before'
        else:assert result['status']=='handoff-outcome-unknown' and result['outcomeUnknown']
        if kind=='replace-before':assert result['diskState']=='before' and not result['stateWritePerformed']
        if kind in ('replace-response-lost','directory-fsync','unknown-plus-cleanup-failure'):
            assert result['diskState']=='after' and result['stateWritePerformed'] and not result['durabilityAcknowledged']
        expect('STATE_HANDLE_UNAVAILABLE',lambda:j.snapshot);j.close()
        retained=list(state_root.glob('.launch0149-handoff-*'))
        if kind=='unknown-plus-cleanup-failure':
            assert not result['temporaryCleanupConfirmed'] and len(retained)==1 and retained[0].read_bytes()==b'foreign-object'
            retained[0].unlink()  # Explicit test-created leaf, after preservation assertion.
        else:assert not retained
        remember('actual-fs-fault-'+kind,result)

    for start_after in (False,True):
        for mutation in ('body','phase'):
            reset(after_raw if start_after else initial_raw)
            j=(N if start_after else S).Journal(identifier,authority)
            stage='after-observation' if start_after else 'after-write'
            def guard(where,_):
                if where==stage:
                    active[0]=False
                    if mutation=='body':
                        value=json.loads(after_raw);value['revision']+=1
                        state_path.write_bytes(canonical(value)+b'\n')
                    else:phase_path.write_bytes(b'concurrent-phase')
                    active[0]=True
                return True
            result=apply(j,guard)
            assert result['status']!='handoff-applied' and result['status']!='handoff-after-observed'
            assert result['diskState']==('different' if mutation=='body' else 'after')
            if not start_after and mutation=='body':assert result['status']=='handoff-outcome-unknown'
            if start_after:assert not result['stateWritePerformed'] and not result['replacementAttempted']
            j.close();remember('guard-final-'+stage+'-'+mutation,result)

    # Real old110 stopped -> handoff -> new116 Journal -> formal DB owner/runner.
    # No state ever uses the intermediate112 template; no runtime core is patched.
    reset();j=S.Journal(identifier,authority);result=apply(j);assert result['status']=='handoff-applied';j.close()
    assert state_path.read_bytes()==after_raw
    actions=[];health_ids=[]
    class StopAfterHealthy:
        def __init__(self):self.value=False
        def is_set(self):return self.value
        def wait(self,_):self.value=True;return True
    event=StopAfterHealthy()
    def external(action,state):
        actions.append(action)
        assert state['runtimeTemplateSha256']==new.pins['template'] and state['authoritySha256']==authority
        assert state['resources']['volume']==volumes
        return True
    class ObservedNotifier(R.Notifier):
        def send(self,event):
            if event=='WATCHDOG=1':
                raw=json.loads(state_path.read_bytes())
                assert raw['runtimeTemplateSha256']==new.pins['template'] and set(raw['resources']['container'])==set(O.ROLES)
                health_ids.append(dict(raw['resources']['container']))
            return super().send(event)
    notify='/tmp/handoff-notify-'+uuid.uuid4().hex+'.sock'
    with socket.socket(socket.AF_UNIX,socket.SOCK_DGRAM) as channel:
        channel.bind(notify);channel.settimeout(2)
        os.environ.update(NOTIFY_SOCKET=notify,WATCHDOG_USEC='300000000',WATCHDOG_PID=str(os.getpid()))
        outcome=R.run_owned(O,new,plan,event,external_guard=external,notifier_factory=ObservedNotifier)
        assert outcome['status']=='staged-runner-stopped',outcome
        assert outcome['databaseStopConfirmed'] and outcome['attachmentsClosed'] and not outcome['ownerOperationFailed']
        assert channel.recv(100)==b'WATCHDOG=1' and channel.recv(100)==b'STOPPING=1'
    os.unlink(notify)
    assert len(health_ids)==1 and len(set(health_ids[0].values()))==2
    assert 'run' in actions and 'stop' in actions
    j=N.Journal(identifier,authority)
    assert j.snapshot['status']=='stopped' and j.snapshot['resources']==dict(volume=volumes,container={},network={})
    assert j.snapshot['revision']>initial['revision']+1
    final_revision=j.snapshot['revision'];j.close()
    stopped_names=D.bounded_command(['container','ls','-aq','--filter','label=io.ido.mobile-candidate-deployment='+identifier])
    assert not stopped_names.strip()
    for role in O.ROLES:
        assert json.loads(D.bounded_command(['volume','inspect',volumes[role]]))[0]['Name']==volumes[role]
    assert not D.bounded_command(['network','ls','-q','--filter','label=io.ido.mobile-candidate-deployment='+identifier]).strip()
    recovery=R.recover_owned(O,new,plan,external_guard=external)
    assert recovery['status']=='staged-recovery-stopped' and not recovery['startDispatched'] and not recovery['credentialsRead']
    cases.append('real110-handoff-116-runner-two-dbs-healthy-stop-recovery-no-restart')
    cli=subprocess.run([sys.executable,'-B','/handoff-ops/stopped-template-handoff.py','apply','--force'],capture_output=True,timeout=5)
    assert cli.returncode==1 and json.loads(cli.stdout)['code']=='HANDOFF_EXTERNAL_CONTROLLER_NOT_IMPLEMENTED'
    cases.append('standalone-cli-always-refused')
    assert not credential_reads and len(audited)>0
    assert tuple((state_root/'owner.lock').stat()[x] for x in (1,2))==original_lock
    print(json.dumps(dict(status='passed',linuxCaseCount=len(cases),linuxCases=cases,reports=reports,
        originalJournalLock=True,originalStateModules=True,realDatabaseServices=2,originalCredentialIntake=True,
        realRuntimeMemberCounts=[110,116],intermediate112StateUsed=False,namespaceProjectionSynthetic=True,
        rootLeaseGuardSynthetic=True,writerQuiescenceGuardSynthetic=True,sourceCredentialReadsDuringHandoff=0,
        actualNotifyDatagrams=['WATCHDOG=1','STOPPING=1'],sameLockInodePreserved=True,
        finalRevision=final_revision,dbRunnerReport=outcome,recoveryReport=recovery,
        systemdIntegrationVerified=False,productionEvidence=False,deploymentReady=False)))


if __name__=='__main__':main()
