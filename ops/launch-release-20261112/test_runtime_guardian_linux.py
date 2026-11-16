"""Real WSL systemd, root lease, UID 1000 MainPID and authenticated IPC.

Only acceptance data/source authority are synthetic; no Docker or server work.
Invoked by the explicit Windows driver with a sealed local payload.
"""
import copy
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import time
import uuid

ROOT=Path(__fixture_root__);PINS=__source_pins__;sys.path.insert(0,str(ROOT/'code'))
import release_activation as A
import root_runtime_control as C
import maintenance_backup as B
import deployment_lease as L
import runtime_guardian as RG
import fcntl

assert os.getuid()==0 and Path('/proc/1/comm').read_text().strip()=='systemd'
BOOT=Path('/proc/sys/kernel/random/boot_id').read_text().strip()

def command(args):
    p=subprocess.run(['/usr/bin/systemctl','--no-pager',*args],capture_output=True,timeout=15,
        env={'PATH':'/usr/bin:/bin','LC_ALL':'C','SYSTEMD_PAGER':''})
    assert p.returncode==0,dict(code='FIXTURE_SYSTEMCTL_FAILED',action=args[0],exit=p.returncode)
    return p.stdout

def unit_properties(unit):
    raw=command(['show','--property=Id,LoadState,ActiveState,SubState,MainPID,ExecMainStatus,InvocationID,DropInPaths,WatchdogTimestampMonotonic,RuntimeMaxUSec,Result','--',unit])
    return dict(line.split('=',1) for line in raw.decode().splitlines())

def source_valid():
    return all(B.sha((ROOT/'code'/name).read_bytes())==pin['sha256'] for name,pin in PINS.items())

def write(path,raw,mode=0o444,uid=0):
    fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL,mode)
    os.fchmod(fd,mode)
    with os.fdopen(fd,'wb') as f:f.write(raw);f.flush();os.fsync(f.fileno())
    os.chown(path,uid,uid)

def read(path):return json.loads(path.read_bytes())

def run(case):
    base=ROOT/case;base.mkdir(mode=0o755)
    owner=base/'owner';owner.mkdir(mode=0o700);os.chown(owner,1000,1000)
    results=base/'results';results.mkdir(mode=0o700);os.chown(results,1000,1000)
    admission=base/'admission';admission.mkdir(mode=0o755)
    private=base/'deployment';private.mkdir(mode=0o700)
    execution=uuid.uuid4().hex;operation=str(uuid.uuid4());authority=B.sha(b'synthetic root source selection')
    pins={'manifest':B.sha(b'fixture manifest'),'template':B.sha(b'fixture template')}
    containers={r:B.sha(('container '+r).encode()) for r in C.P.SERVICES}
    state=dict(format='ido-linux-supervisor-state-v1',executionId=execution,authoritySha256=authority,
        runtimeTemplateSha256=pins['template'],revision=9,status='ready',pending=None,
        resources=dict(container=containers,network={r:B.sha(('network '+r).encode()) for r in C.P.ALL_NETWORKS},
            volume={r:'ido-mobile-candidate-v1-'+execution+'-'+r for r in C.P.ROLES}))
    phase=dict(format=C.P.FORMAT,operationId=operation,planSha256=B.sha(b'fixture plan'),runtimeTemplateSha256=pins['template'],
        phase='services-ready',revision=14,expiresAt=int(time.time())+180,stateRevision=9,stateSha256=C.P.digest(state),
        startClaim=dict(stateRevision=1,stateSha256=B.sha(b'fixture claim')),
        promotion=dict(stateRevision=3,stateSha256=B.sha(b'fixture before promotion'),evidenceSha256=B.sha(b'fixture migration'),
            databaseIds={r:containers[r] for r in C.P.ROLES}),
        containers={r:dict(id=v,configSha256=B.sha(('config '+r).encode()),startDispatched=True) for r,v in containers.items()})
    C.P.correlate(phase,state)
    coverage=dict(format='ido-deletion-coverage-v1',id=str(uuid.uuid4()),scope='c'*64,establishedAt='2026-11-15T00:00:00.000Z')
    verified=dict(format='ido-launch0149-policy-admission-v1',status='policy-and-admission-verified',operationId=operation,
        databaseIds=phase['promotion']['databaseIds'],admissionOpened=True,routes=dict(status='all-required-routes-verified'),
        journal=dict(coverage=coverage,checkpoint=dict(coverageId=coverage['id'],scope=coverage['scope'],intents=0,completed=0,sha256='d'*64)))
    unit='ido-root-local-'+uuid.uuid4().hex+'.service';A.MAIN=unit;A.SERVICE_USER=__fixture_user__
    unit_path=Path('/run/systemd/system')/unit
    unit_raw=('''[Unit]
Description=Isolated 0149 root channel fixture
[Service]
Type=exec
User='''+__fixture_user__+'''
Group='''+__fixture_user__+'''
NotifyAccess=main
WatchdogSec=300
RuntimeMaxSec=1800
Restart=no
KillMode=mixed
TimeoutStopSec=5
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=strict
ProtectHome=yes
LimitCORE=0
StandardOutput=null
StandardError=null
ReadWritePaths='''+str(owner)+' '+str(results)+'\nExecStart=/usr/bin/python3.14 -I -B '+str(ROOT/'code/runtime_guardian_owner_fixture.py')+' '+str(base/'config.json')+'\n').encode()
    write(base/'config.json',B.canonical(dict(root=str(base),unit=unit,execution=execution,operation=operation,
        case=case,releaseCallbacks=case in ('graceful','crash'),user=__fixture_user__,state=state,phase=phase,verified=verified,pins=pins)))
    spec=__import__('importlib.util',fromlist=['x']).spec_from_file_location('fixture_gate_'+case,ROOT/'code/linux-admission.py')
    G=__import__('importlib.util',fromlist=['x']).module_from_spec(spec);spec.loader.exec_module(G)
    gate=__import__('types').SimpleNamespace(RECORD=G.RECORD,verify=lambda:G.verify(admission))
    assert gate.verify() is False
    progress=B.canonical(dict(format='ido-ai-deployment-progress-v1',executionId=execution,manifestSha256='a'*64,revision=289,phase='opened',
        history='explicit synthetic historical source authority'))
    write(private/'lock',b'',0o600);write(private/'progress.json',progress,0o600)
    guardian='ido-root-local-'+uuid.uuid4().hex+'.service'
    root_unit_path=Path('/run/systemd/system')/guardian
    package=base/'package';package.mkdir(mode=0o755)
    files={n:(ROOT/'code'/n).read_bytes() for n in ('runtime_guardian.py','runtime_guardian_entry.py',
        'root_runtime_control.py','production_release_finish.py','production_http_acceptance.py','release_activation.py','maintenance_backup.py','deployment_lease.py','staged-protocol.py','linux-admission.py')}
    files['runtime_guardian_adapter.py']=(ROOT/'code/runtime_guardian_adapter_fixture.py').read_bytes()
    for name,raw in files.items():write(package/name,raw)
    owned_units={};runtime_files={};result=None;failure=None;held=None
    try:
        write(unit_path,unit_raw);owned_units[unit]=unit_raw
        command(['daemon-reload']);command(['start','--no-block','--',unit])
        deadline=time.monotonic()+20
        while not (results/'ready.json').exists():
            assert unit_properties(unit)['ActiveState']!='failed'
            assert time.monotonic()<deadline
            time.sleep(.05)
        before=A.systemd_identity();ready=read(results/'ready.json')
        selection=dict(executionId=execution,operationId=operation,authoritySha256=authority,runtimePins=pins,
            ownerDirectory=str(owner),admissionDirectory=str(admission),endpointDirectory=str(base/'endpoint'),
            initialUnitFilesSha256=before['unitFilesSha256'])
        config=dict(guardianUnit=guardian,ownerUnit=unit,ownerUser=__fixture_user__,selection=selection,
            leaseDirectory=str(private),recordDirectory=str(private/'guardian'),stopTimeoutSeconds=10,handoffTimeoutSeconds=180,
            admissionRecordHex=gate.RECORD.hex(),progressSha256=B.sha(progress),
            fixtureOnly=True,productionEvidence=False,ownerUnitPath=str(unit_path),ownerUnitFileSha256=B.sha(unit_raw))
        capsule=B.canonical(dict(format='ido-launch0149-guardian-package-v1',config=config,
            sources={n:dict(bytes=len(raw),sha256=B.sha(raw)) for n,raw in files.items()}))
        write(package/'capsule.json',capsule,0o400)
        unit_body=RG.render_unit(config,package/'runtime_guardian_entry.py',package/'capsule.json',B.sha(capsule))
        write(root_unit_path,unit_body);owned_units[guardian]=unit_body
        # Save only public fixture unit names for the outer exact cleanup pass.
        write(base/'guardian-config.json',B.canonical(config))
        command(['daemon-reload']);command(['start','--no-block','--',guardian])
        records=private/'guardian'
        deadline=time.monotonic()+20
        while not (records/'ready.json').exists():
            assert unit_properties(guardian)['ActiveState']!='failed',dict(root=unit_properties(guardian),stage='guardian-ready')
            assert time.monotonic()<deadline
            time.sleep(.05)
        guardian_before=RG.unit(guardian)
        assert guardian_before['MainPID']!='0' and guardian_before['Restart']=='no' and guardian_before['NRestarts']=='0'
        held=os.open(private/'lock',os.O_RDONLY)
        try:fcntl.flock(held,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError:pass
        else:raise AssertionError('Guardian did not hold original lease')
        os.close(held);held=None
        assert gate.verify() is False
        callbacks=case in ('graceful','crash')
        if callbacks:
            write(base/'go',b'go\n');deadline=time.monotonic()+20
            while not (results/'callbacks.json').exists():
                if (results/'error.json').exists():raise AssertionError(read(results/'error.json'))
                assert time.monotonic()<deadline
                time.sleep(.05)
            assert gate.verify() is False
            logs=private/('runtime-control-'+operation)
            assert read(logs/'workers-restored.json')==read(results/'callbacks.json')['workers']
        if case!='before-open':write(admission/'open.json',gate.RECORD)
        accepted=None
        if case not in ('before-grant','before-open'):
            if callbacks:write(base/'gate-open',b'open\n')
            else:write(base/'go',b'go\n')
            deadline=time.monotonic()+25
            while not (records/'lease-released.json').exists():
                assert unit_properties(guardian)['ActiveState']!='failed',dict(root=unit_properties(guardian),stage='accepted')
                if (results/'error.json').exists():raise AssertionError(read(results/'error.json'))
                assert time.monotonic()<deadline
                time.sleep(.05)
            accepted=read(records/'runtime-accepted.json')
            # A fresh independent process FD can now acquire the real lock;
            # this would have failed if the service retained its lease.
            held=os.open(private/'lock',os.O_RDONLY);fcntl.flock(held,fcntl.LOCK_EX|fcntl.LOCK_NB)
            if case!='lock-busy':os.close(held);held=None
            assert read(base/'endpoint/runtime-grant.json')['process']==ready['process']
        successor=None
        if case=='successor':
            command(['kill','--kill-whom=main','--signal=SIGSTOP','--',guardian])
            command(['stop','--',unit])
            replacement=unit_raw[:unit_raw.index(b'ExecStart=')]+b'ExecStart=/usr/bin/sleep 120\n'
            assert unit_path.read_bytes()==unit_raw
            unit_path.write_bytes(replacement);owned_units[unit]=replacement
            command(['daemon-reload']);command(['start','--',unit])
            successor=unit_properties(unit)
            assert successor['MainPID']!='0' and successor['MainPID']!=before['MainPID']
        if case=='prior-attempt':
            command(['kill','--kill-whom=main','--signal=SIGSTOP','--',guardian])
            command(['kill','--kill-whom=main','--signal=SIGSTOP','--',unit])
            write(records/'stop-attempt.json',B.canonical(dict(process=ready['process'],unit=unit)),0o400)
        fault_started=time.monotonic()
        if case=='owner-crash':command(['kill','--kill-whom=main','--signal=SIGKILL','--',unit])
        elif case=='graceful':command(['stop','--no-block','--',guardian])
        else:command(['kill','--kill-whom=main','--signal='+('SIGSTOP' if case=='hung' else 'SIGKILL'),'--',guardian])
        deadline=time.monotonic()+85
        while not (records/'stop-result.json').exists():
            assert time.monotonic()<deadline,dict(root=unit_properties(guardian),owner=unit_properties(unit))
            time.sleep(.1)
        stopped=read(records/'stop-result.json');elapsed=time.monotonic()-fault_started
        assert stopped['admissionClosed'] and stopped['grantRevoked'] and gate.verify() is False
        assert not (base/'endpoint/runtime-grant.json').exists()
        if case=='lock-busy':
            assert stopped['status']=='stop-unconfirmed' and stopped['code']=='BlockingIOError' and not stopped['ownerStopDispatched']
        elif case in ('successor','prior-attempt'):
            assert stopped['status']=='stop-unconfirmed' and not stopped['ownerStopDispatched']
            assert stopped['code']==('GUARDIAN_STOP_OWNER_CHANGED' if case=='successor' else 'GUARDIAN_STOP_TIMEOUT')
            still=unit_properties(unit)
            assert still['MainPID']==(successor['MainPID'] if successor else before['MainPID']) and still['ActiveState']=='active'
        else:assert stopped['status']=='closed-revoked-owner-unit-stopped' and stopped['ownerUnitStopped'],stopped
        if case=='hung':assert elapsed>=50
        if accepted is not None:assert (base/'endpoint/runtime-grant.revoked.json').exists()
        else:assert not (base/'endpoint/runtime-grant.revoked.json').exists()
        assert RG.unit(guardian)['NRestarts']=='0'
        result=dict(case=case,status='passed',guardianBefore=guardian_before,guardianAfter=unit_properties(guardian),
            stop=stopped,elapsedSeconds=elapsed,armedBeforeAdmissionOpen=True,leaseHeldBeforeHandoff=True,leaseReleasedAfterHandoff=accepted is not None,
            accepted=accepted,originalOwnerProcess=ready['process'],realSystemd=True,realPeerCredentials=True,
            businessAcceptanceSynthetic=True,productionSourceAuthentication=False,applicationResourcesVerified=False,
            releaseCallbacksThroughRealPeer=callbacks,taskRestorationEvidenceSynthetic=callbacks,
            successorPreserved=successor is not None,packagePins={n:dict(bytes=len(raw),sha256=B.sha(raw)) for n,raw in files.items()},capsuleSha256=B.sha(capsule))
    except BaseException as error:
        import traceback
        diagnostic={}
        for target in owned_units:
            diagnostic[target]=dict(state=unit_properties(target),journal=subprocess.run(
                ['/usr/bin/journalctl','--no-pager','-o','cat','-n','16','-u',target],capture_output=True,timeout=10).stdout.decode(errors='replace')[-6000:])
        failure=dict(case=case,type=type(error).__name__,detail=str(error),units=diagnostic,
            frames=[dict(file=Path(f.filename).name,line=f.lineno) for f in traceback.extract_tb(error.__traceback__)])
    finally:
        if held is not None:os.close(held)
        # If initialization failed before arming, this isolated test owns gate
        # cleanup. That action is never counted as guardian success.
        if (admission/'open.json').exists():
            assert (admission/'open.json').read_bytes()==gate.RECORD;(admission/'open.json').unlink()
        if guardian in owned_units:command(['stop','--',guardian])
        if unit in owned_units:command(['stop','--',unit])
        dropin=Path('/run/systemd/system')/(unit+'.d')/C.DROPIN_NAME
        if dropin.exists():
            assert dropin.read_bytes()==C.DROPIN_RAW and dropin.lstat().st_uid==0
            dropin.unlink();dropin.parent.rmdir()
        for name,raw in owned_units.items():
            path=Path('/run/systemd/system')/name;assert path.read_bytes()==raw and path.lstat().st_uid==0
            observed=unit_properties(name);assert observed['MainPID']=='0' and observed['ActiveState'] in ('inactive','failed')
            path.unlink()
            if observed['ActiveState']=='failed':command(['reset-failed','--',name])
        command(['daemon-reload'])
        assert BOOT==Path('/proc/sys/kernel/random/boot_id').read_text().strip()
    if failure:raise AssertionError(failure)
    if case=='graceful':
        import importlib.util
        spec=importlib.util.spec_from_file_location('pinned_entry',package/'runtime_guardian_entry.py')
        E=importlib.util.module_from_spec(spec);spec.loader.exec_module(E)
        capsule_path=package/'capsule.json';digest=B.sha(capsule);checks=[]
        E.Package(capsule_path,digest)
        def refuse(code,wrong_digest=digest):
            try:E.Package(capsule_path,wrong_digest)
            except ValueError as error:assert str(error)==code;checks.append(code)
            else:raise AssertionError('Invalid package accepted')
        refuse('GUARDIAN_ENTRY_CAPSULE_HASH','0'*64)
        source=package/'runtime_guardian_adapter.py';original=source.read_bytes()
        source.write_bytes(original+b'\n# changed\n')
        try:refuse('GUARDIAN_ENTRY_SOURCE_PIN')
        finally:source.write_bytes(original)
        source.chmod(0o600)
        try:refuse('GUARDIAN_ENTRY_FILE')
        finally:source.chmod(0o444)
        write(package/'unexpected.py',b'# unlisted\n')
        try:refuse('GUARDIAN_ENTRY_PACKAGE_MEMBERS')
        finally:(package/'unexpected.py').unlink()
        E.Package(capsule_path,digest);result['sealedEntryRefusals']=checks
    result['unitCleanupConfirmed']=True
    return result


reports=[]
for case in (globals().get('__selected_cases__') or ('graceful','crash','before-grant','owner-crash','lock-busy','hung','successor','prior-attempt','before-open')):
    reports.append(run(case))
print(json.dumps(dict(status='passed',cases=reports,caseCount=len(reports),sourcePins=PINS,
    fullReleasePackage=False,fullReleaseRehearsal=False,deploymentReady=False,serverChanged=False),sort_keys=True),flush=True)
