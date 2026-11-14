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
    C.MAINTENANCE_RUNTIME='8s' if case in ('timer','deadline') else '30min'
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
RuntimeMaxSec='''+('8' if case in ('timer','deadline') else '1800')+'''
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
ReadWritePaths='''+str(owner)+' '+str(results)+'\nExecStart=/usr/bin/python3.14 -I -B '+str(ROOT/'code/root_runtime_control_fixture.py')+' '+str(base/'config.json')+'\n').encode()
    write(base/'config.json',B.canonical(dict(root=str(base),unit=unit,execution=execution,operation=operation,
        case=case,user=__fixture_user__,state=state,phase=phase,verified=verified,pins=pins)))
    spec=__import__('importlib.util',fromlist=['x']).spec_from_file_location('fixture_gate_'+case,ROOT/'code/linux-admission.py')
    G=__import__('importlib.util',fromlist=['x']).module_from_spec(spec);spec.loader.exec_module(G)
    gate=__import__('types').SimpleNamespace(RECORD=G.RECORD,verify=lambda:G.verify(admission))
    write(admission/'open.json',G.RECORD)
    progress=B.canonical(dict(format='ido-ai-deployment-progress-v1',executionId=execution,manifestSha256='a'*64,revision=289,phase='opened',
        history='explicit synthetic historical source authority'))
    write(private/'lock',b'',0o600);write(private/'progress.json',progress,0o600)
    lease=L._Lease(private,execution,'a'*64,B.sha(progress),source_valid,lambda raw:raw==progress)
    control=None;auth=True;before=None;result=None;failure=None;property_original=C.set_unlimited
    runtime_files={};unit_written=False;original_umask=None
    try:
        assert not unit_path.exists();write(unit_path,unit_raw);unit_written=True
        command(['daemon-reload']);command(['start','--no-block','--',unit])
        deadline=time.monotonic()+30
        while not (results/'ready.json').exists():
            observed=unit_properties(unit)
            assert observed['ActiveState'] not in ('failed','inactive') or observed['SubState']=='start',dict(stage='unit-start',observed=observed)
            assert time.monotonic()<deadline,dict(stage='ready-timeout',observed=observed)
            time.sleep(.05)
        before=A.systemd_identity();ready=read(results/'ready.json')
        assert before['MainPID']==str(ready['process']['pid']) and before['RuntimeMaxUSec']==C.MAINTENANCE_RUNTIME and ready['uid']==1000
        if case=='deadline':
            limit=time.monotonic()+15
            while True:
                observed=unit_properties(unit)
                if observed['ActiveState']=='failed':break
                assert time.monotonic()<limit
                time.sleep(.1)
            elapsed=time.monotonic()-ready['monotonic']
            assert observed['Result']=='timeout' and observed['MainPID']=='0' and 7<elapsed<15
            result=dict(case=case,status='passed',oldRuntimeSeconds=8,elapsedSeconds=elapsed,
                observed=observed,managerEnforcedOldDeadline=True,noHandoff=True)
        else:
            selection=dict(executionId=execution,operationId=operation,authoritySha256=authority,runtimePins=pins,
                ownerDirectory=str(owner),admissionDirectory=str(admission),endpointDirectory=str(base/'endpoint'),
                initialUnitFilesSha256=before['unitFilesSha256'])
            def authenticate(value):return auth and value==selection and source_valid() and unit_path.read_bytes()==unit_raw
            original_umask=os.umask(0o077)
            control=C.RootRuntimeControl(lease,selection,authenticate=authenticate,gate=gate)
            if case=='property':
                def lost_property():property_original();raise ValueError('FIXTURE_PROPERTY_RESPONSE_LOST')
                C.set_unlimited=lost_property
            if case=='lease':auth=False
            write(base/'go',b'go\n')
            deadline=time.monotonic()+90;accepted=None;timer_proof=None
            while not (results/'final.json').exists():
                control.serve_one()
                if (results/'granted.json').exists() and not (base/'finish').exists():
                    accepted=read(results/'granted.json');assert accepted['manager']['RuntimeMaxUSec']=='infinity'
                    assert accepted['process']==ready['process'] and accepted['grant']['process']==ready['process']
                    after=unit_properties(unit)
                    assert after['MainPID']==before['MainPID'] and after['InvocationID']==before['InvocationID']
                    assert after['RuntimeMaxUSec']=='infinity' and int(after['WatchdogTimestampMonotonic'])>0
                    if case=='timer':
                        # Wall-clock test, not a patched clock: cross the old 8 s
                        # manager deadline while keeping the same PID/invocation.
                        elapsed=time.monotonic()-ready['monotonic']
                        if elapsed<10:continue
                        assert after['ActiveState']=='active' and after['SubState']=='running'
                        timer_proof=dict(oldRuntimeSeconds=8,elapsedSeconds=elapsed,sameProcessAlive=True)
                    write(base/'finish',b'finish\n')
                if (results/'error.json').exists():raise AssertionError(dict(case=case,error=read(results/'error.json')))
                observed=unit_properties(unit)
                assert observed['ActiveState']!='failed',dict(case=case,observed=observed)
                assert time.monotonic()<deadline,dict(case=case,stage='client-timeout',observed=observed)
            final=read(results/'final.json');assert final['gateClosed'] and final['uid']==1000
            if case in ('ok','foreign','timer'):
                assert final['result']['status']=='same-process-runtime-handoff-verified' and control.granted
                assert (control.log.path/'property-after.json').exists() and (control.log.path/'grant-confirmed.json').exists()
            else:
                assert final['failure']['stopConfirmed'] and final['failure']['admissionClosed']
                assert not (owner/('launch0149-activation-'+operation)/'handoff-accepted.json').exists()
                if case=='lost':assert (base/'endpoint/runtime-grant.json').exists()
                if case=='lease':assert not control.used and A.systemd_identity()['RuntimeMaxUSec']=='30min'
            foreign=[]
            if case=='foreign':
                foreign=[read(results/('foreign-'+suffix+'.json')) for suffix in ('before','after')]
                assert all(v['code']=='ROOT_CONTROL_NOT_MAIN_PID' and v['uid']==1000 and v['pid']!=ready['process']['pid'] for v in foreign)
                assert not control.poisoned
            result=dict(case=case,status='passed',before=before,accepted=accepted,final=final,foreign=foreign,
                timerDeadlineProof=timer_proof,dispatches=sorted(control.used),grantWritten=control.granted,realManager=True,realPeerCredentials=True,
                actualOwnerUid=1000,realOriginalRootLease=True,businessAcceptanceSynthetic=True,realDatabaseServices=0,
                fixtureUserMapping='temporary nologin UID/GID 1000 account; exact random unit/account names, removed after test',
                productionUserAccountVerified=False,rootControlUmask='0077')

    except BaseException as error:
        import traceback
        failure=dict(case=case,type=type(error).__name__,detail=str(error),before=before,
            rootRecords={p.name:read(p) for p in control.log.path.glob('*.json')} if control is not None else {},
            frames=[dict(file=Path(f.filename).name,line=f.lineno) for f in traceback.extract_tb(error.__traceback__)])
    finally:
        if original_umask is not None:os.umask(original_umask)
        C.set_unlimited=property_original
        # Exact random unit only. Capture its own runtime property file(s) before
        # stopping; never revert systemd globally or remove arbitrary drop-ins.
        if unit_written:
            observed=unit_properties(unit)
            for name in observed.get('DropInPaths','').split():
                path=Path(name)
                assert path.parent==Path('/run/systemd/system')/(unit+'.d') and path.name==C.DROPIN_NAME,name
                s=path.lstat();assert stat.S_ISREG(s.st_mode) and s.st_uid==0 and s.st_nlink==1
                runtime_files[name]=dict(raw=path.read_bytes(),identity=C.metadata(s))
        if control is not None:
            control.close_admission()
        if unit_written:
            command(['stop','--',unit]);after=unit_properties(unit)
            assert after['MainPID']=='0' and after['ActiveState'] in ('inactive','failed')
            assert unit_path.read_bytes()==unit_raw and unit_path.lstat().st_uid==0
            unit_path.unlink()
            for name,value in runtime_files.items():
                path=Path(name);assert C.metadata(path.lstat())==value['identity'] and path.read_bytes()==value['raw'];path.unlink()
            for parent in {Path(name).parent for name in runtime_files}:parent.rmdir()
            command(['daemon-reload'])
            if after['ActiveState']=='failed':command(['reset-failed','--',unit])
        if control is not None:control.close_handles()
        lease.close()
        assert BOOT==Path('/proc/sys/kernel/random/boot_id').read_text().strip()
    if failure:raise AssertionError(failure)
    result['unitCleanupConfirmed']=not unit_path.exists() and all(not Path(name).exists() for name in runtime_files)
    return result


reports=[]
for case in ('ok','foreign','property','lost','lease','timer','deadline','replay'):
    reports.append(run(case))
print(json.dumps(dict(status='passed',cases=reports,caseCount=len(reports),sourcePins=PINS,
    productionUnitAuthentication=False,fullReleaseRehearsal=False,rootGuardianCrashRecoveryVerified=False,
    deploymentReady=False,serverChanged=False),sort_keys=True),flush=True)
