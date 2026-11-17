"""Local real systemd tests; production authority and business resources are fixtures."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import uuid


def pin(raw):
    return dict(bytes=len(raw), sha256=hashlib.sha256(raw).hexdigest())


def windows_main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--module-directory', type=Path, required=True)
    parser.add_argument('--artifacts', type=Path, required=True)
    args = parser.parse_args(); here = Path(__file__).resolve().parent
    sources = {name:here/name for name in ('maintenance_flow.py','host_unit_control.py','test_host_maintenance.py')}
    sources.update({name:args.module_directory/name for name in
        ('deployment_lease.py','maintenance_journal.py','cooperative_unit_control.py')})
    raw = {name:path.read_bytes() for name,path in sources.items()}
    for name,data in raw.items():
        assert b'\r' not in data; compile(data,name,'exec')
    pins = {name:pin(data) for name,data in raw.items()}
    artifacts = args.artifacts.resolve(strict=True); assert '.tmp' in artifacts.parts
    out = artifacts/('host-controls-'+uuid.uuid4().hex); out.mkdir()
    payload = dict(root='/run/ido-host-controls-'+str(uuid.uuid4()),
        files={name:base64.b64encode(data).decode() for name,data in raw.items()},pins=pins)
    bootstrap = '''import base64,hashlib,json,os,pathlib,sys
p=json.loads(base64.b64decode(PAYLOAD));root=pathlib.Path(p['root'])
assert os.geteuid()==0 and root.parent==pathlib.Path('/run') and not root.exists()
root.mkdir(mode=0o700);os.umask(0o077)
for name,encoded in p['files'].items():
 data=base64.b64decode(encoded,validate=True);assert hashlib.sha256(data).hexdigest()==p['pins'][name]['sha256']
 with (root/name).open('xb') as stream:stream.write(data)
 (root/name).chmod(0o444)
sys.path.insert(0,str(root))
exec(compile((root/'test_host_maintenance.py').read_bytes(),str(root/'test_host_maintenance.py'),'exec'),
 {'__name__':'__main__','__fixture_root__':str(root),'__source_pins__':p['pins']})
'''
    script='PAYLOAD='+repr(base64.b64encode(json.dumps(payload).encode()).decode())+'\n'+bootstrap
    process=subprocess.run(['C:/Windows/System32/wsl.exe','-d','Ubuntu','-u','root','--exec',
        '/usr/bin/python3','-I','-B','-'],input=script.encode(),capture_output=True,timeout=900)
    (out/'stdout.bin').write_bytes(process.stdout);(out/'stderr.bin').write_bytes(process.stderr)
    assert all(path.read_bytes()==raw[name] for name,path in sources.items())
    reports=[json.loads(line) for line in process.stdout.splitlines() if line.startswith(b'{')]
    assert len(reports)==1,str(out)
    report=reports[0];report.update(exitCode=process.returncode,sourcePins=pins,
        stdout=pin(process.stdout),stderr=pin(process.stderr),sourcePinsStable=True)
    (out/'proof.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf8',newline='\n')
    print(json.dumps(dict(status=report['status'],evidence=str(out/'proof.json'),cases=len(report['cases']),
        cleanupConfirmed=report['cleanupConfirmed'],exitCode=process.returncode)))
    assert process.returncode==0 and report['status']=='passed' and report['cleanupConfirmed']


def linux_main(root, source_pins):
    import select
    import shutil
    import signal
    import stat
    import time
    import deployment_lease as L
    import maintenance_journal as M
    import cooperative_unit_control as C
    import maintenance_flow as F
    import host_unit_control as H
    root=Path(root)
    assert os.geteuid()==0 and root.parent==Path('/run') and root.name.startswith('ido-host-controls-')
    assert Path('/proc/1/comm').read_text().strip()=='systemd'
    def systemctl(*args,check=True):
        result=subprocess.run(['/usr/bin/systemctl','--no-pager',*args],capture_output=True,timeout=20)
        if check:assert result.returncode==0,('SYSTEMCTL',args,result.stderr[:200])
        return result
    def wait(fn):
        deadline=time.monotonic()+10
        while time.monotonic()<deadline:
            if fn():return
            time.sleep(.04)
        raise AssertionError('WAIT_TIMEOUT')
    def remove_tree(path):
        assert path.resolve()==path and path.name.startswith(('ido-host-controls-','ido-launch0149-fences-'))
        for node in (path,*path.rglob('*')):
            info=node.lstat()
            assert info.st_uid==0 and (stat.S_ISDIR(info.st_mode) or (stat.S_ISREG(info.st_mode) and info.st_nlink==1))
        shutil.rmtree(path)
    def source_ok():return all(pin((root/name).read_bytes())==value for name,value in source_pins.items())
    def parent_observation(journal):
        if journal is None:return None
        if not journal.lease.poisoned:return journal.snapshot()
        # Independent disk evidence after failure; never renew a poisoned grant.
        raw=H.read(journal.lease.private/M.DIRECTORY/'events.json')
        value=M.validate_events(M.decode(raw),journal.plan)
        assert raw==journal.raw
        return dict(format='test-only-terminal-journal-read',revision=value['revision'],
            leasePoisoned=True,dispatchPermitted=False,recordSha256=M.sha(raw))
    cases=[];clean=True
    for scenario in ('success','source-drift','unlisted-dropin','wrong-loaded-config',
        'reload-response-lost','run-guard-revoked','ready-after-preparation','partial-fence-write','stop-response-lost','controller-killed','full-size'):
        row=dict(case=scenario,status='running');base=root/scenario;base.mkdir(mode=0o700)
        private=base/'deployment';private.mkdir(mode=0o700)
        gate=base/'admission-open';gate.write_bytes(b'open');owner=base/'owner.json';post=base/'stop.py'
        prefix='ido-host-'+uuid.uuid4().hex
        names={key:prefix+'-'+key+suffix for key,suffix in (('main','.service'),('recovery','.service'),
            ('backup','.service'),('backup-timer','.timer'),('external','.service'),('external-timer','.timer'),
            ('signer','.service'),('probe','.service'))}
        if scenario=='full-size':
            for i in range(40):
                key='legacy'+str(i)
                names[key]=prefix+'-'+key+'.service'
                names[key+'-timer']=prefix+'-'+key+'.timer'
            names['extra-observe']=prefix+'-extra-observe.service'
            assert len(names)==89
        child=None;readfd=None;fence_root=None;created=[];overlays=[]
        try:
            progress=M.canonical(dict(format='ido-ai-deployment-progress-v1',executionId=L.EXECUTION,
                manifestSha256=L.MANIFEST,revision=289,phase='opened',fixtureOnly=True))
            for name,data in (('lock',b''),('progress.json',progress)):
                (private/name).write_bytes(data);(private/name).chmod(0o600)
            selected=dict(format='ido-cooperating-unit-inventory-v1',domains=[dict(role='backup',service=names['backup'],
                timer=names['backup-timer'],sourceEvidenceSha256=M.sha(b'fixture-reviewed-script'),
                lockProtocol='original-root-lease-before-and-throughout')])
            full=M.canonical(dict(format='ido-maintenance-trigger-inventory-v1',domains=[*selected['domains'],
                dict(role='old-owner',control='stop-old-owner',main=names['main'],recovery=names['recovery']),
                dict(role='external',control='source-pinned-fence-and-stop'),dict(role='signer',control='fixture-no-database-writes')]))
            plan=dict(format='ido-launch0149-maintenance-plan-v1',executionId=L.EXECUTION,operationId=str(uuid.uuid4()),
                sourceCommit=M.SOURCE,progressRevision=289,expiresAt=int(time.time())+600,recoveryMode='stop-only-no-replay',
                **{key:M.sha(key.encode()) for key in M.HASH_FIELDS})
            plan.update(progressSha256=M.sha(progress),triggerInventorySha256=M.sha(full))
            fence_root=Path('/var/lib/ido-launch0149-fences-'+plan['operationId'])
            initial=dict(format='ido-linux-supervisor-state-v1',executionId=L.EXECUTION,authoritySha256=plan['authoritySha256'],
                runtimeTemplateSha256=plan['fromTemplateSha256'],revision=10,status='ready',pending=None,resources={
                    kind:{role:('ido-mobile-candidate-v1-'+L.EXECUTION+'-'+role if kind=='volume'
                        else M.sha((kind+role).encode())) for role in roles} for kind,roles in F.ROLES.items()})
            owner.write_bytes(M.canonical(initial));owner.chmod(0o600)
            post.write_text("""import json,os,pathlib,sys
p=pathlib.Path(sys.argv[1]);v=json.loads(p.read_bytes());v['revision']+=1
v['status']='stopped';v['resources']['container']={};v['resources']['network']={}
t=p.with_suffix('.pending');f=t.open('x');json.dump(v,f);f.flush();os.fsync(f.fileno());f.close()
os.chmod(t,0o600);os.replace(t,p);fd=os.open(p.parent,os.O_DIRECTORY);os.fsync(fd);os.close(fd)
""",encoding='ascii');post.chmod(0o444)
            pins={str(post):M.sha(post.read_bytes())}
            for key,name in names.items():
                if key=='probe':
                    text='[Unit]\nWants='+' '.join(names[k] for k in ('main','backup','external'))+'\n[Service]\nType=oneshot\nExecStart=/usr/bin/true\n'
                elif name.endswith('.timer'):
                    text='[Unit]\n[Timer]\nOnActiveSec=600\nUnit='+names[key.removesuffix('-timer')]+'\n'
                else:
                    text='[Unit]\n[Service]\nType=exec\nRestart=no\nTimeoutStopSec=3\nExecStart=/usr/bin/sleep 600\n'
                    if scenario=='full-size' and key=='main':
                        text="[Unit]\n[Service]\nType=notify\nNotifyAccess=all\nWatchdogSec=10min\nRestart=no\nTimeoutStopSec=3\nExecStart=/bin/sh -c '/usr/bin/systemd-notify --ready; exec /usr/bin/sleep 600'\n"
                    if key=='main':text+='ExecStopPost=/usr/bin/python3 -I -B '+str(post)+' '+str(owner)+'\n'
                path=H.SYSTEMD/name;raw=text.encode();H.new_file(path,raw,0o644);created.append(path);pins[str(path)]=M.sha(raw)
            systemctl('daemon-reload')
            for key,name in names.items():
                if key!='probe':systemctl('start',name)
            # Ensure inactive probe is loaded without running it.
            systemctl('show',names['probe'])
            F.MAIN,F.RECOVERY,F.UNITS=names['main'],names['recovery'],(names['main'],names['recovery'])
            contract=dict(format='ido-launch0149-host-units-v1',operationId=plan['operationId'],
                triggerInventorySha256=M.sha(full),sources=pins,units=[dict(name=name,
                    control=('observe' if key in ('recovery','signer','probe','extra-observe') else 'stop' if key.startswith(('external','legacy')) else 'fence'),
                    configuration=H.configuration(name)) for key,name in names.items()])
            if scenario=='wrong-loaded-config':contract['units'][0]['configuration']['service']['Restart']='always'
            contract_raw=M.canonical(contract)
            if scenario=='source-drift':
                post.chmod(0o644);post.write_bytes(post.read_bytes()+b'\n# unapproved change\n');post.chmod(0o444)
            if scenario=='unlisted-dropin':
                path=H.SYSTEMD/(names['backup']+'.d');path.mkdir(mode=0o755)
                extra=path/'10-unlisted.conf';H.new_file(extra,b'[Service]\nRestart=no\n',0o644);overlays.append(extra)
                systemctl('daemon-reload')
            readfd,writefd=os.pipe();child=os.fork()
            if child==0:
                os.close(readfd);journal=None;lease=None;guard=[True];dispatch=[]
                try:
                    lease=L._Lease(private,L.EXECUTION,L.MANIFEST,M.sha(progress),source_ok,lambda raw:raw==progress)
                    journal=M.MaintenanceJournal.create(lease,plan,lambda v:v==plan,lambda *_:guard[0] and source_ok())
                    control=H.HostUnitControl(journal,contract_raw,lambda raw,p:raw==contract_raw and p==plan and source_ok(),stop_timeout=8)
                    def others(raw):
                        assert raw==full;control.verify();status='ready-to-suppress'
                        if control.applied:control.verify_stopped();status='suppressed'
                        if scenario=='ready-after-preparation':status='ready-to-suppress'
                        return dict(external=dict(state=status,evidenceSha256=M.sha(contract_raw)),
                            signer=dict(state='verified-no-writes',evidenceSha256=M.sha(contract_raw)))
                    original_file=H.new_file
                    def new_file(path, raw, mode=0o400):
                        if scenario=='partial-fence-write' and str(path).endswith('.conf') and len(control.created_overlays)==2:
                            raise OSError('injected partial fence write')
                        return original_file(path,raw,mode)
                    H.new_file=new_file
                    original=H.command
                    def command(argv):
                        result=original(argv)
                        if scenario=='stop-response-lost' and argv[:5]==['/usr/bin/systemctl','--no-pager','stop','--no-block','--']:
                            raise TimeoutError('injected stop response loss')
                        if argv==['/usr/bin/systemctl','--no-pager','daemon-reload']:
                            if scenario=='reload-response-lost':raise TimeoutError('injected response loss')
                            if scenario=='run-guard-revoked':guard[0]=False
                        return result
                    H.command=command
                    def close():
                        gate.unlink();fd=os.open(base,os.O_DIRECTORY);os.fsync(fd);os.close(fd)
                    def stop():dispatch.append('stop-old-owner');F.stop_owner_command()
                    flow=F.MaintenanceFlow(journal,full,selected,
                        authenticate_inventory=lambda raw,value:raw==full and value==selected and source_ok(),
                        authenticate_other_controls=others,close_admission=close,verify_admission_closed=lambda:not gate.exists(),
                        verify_owner_units=control.verify,read_owner_state=lambda:json.loads(owner.read_bytes()),
                        verify_resources_stopped=lambda before,after:before==initial and after['resources']['volume']==initial['resources']['volume'],
                        execute_stop=stop,stop_timeout=8,prepare_other_controls=control.apply)
                    result=flow.run_until_owner_stopped()
                    try:flow.run_until_owner_stopped()
                    except ValueError as error:assert str(error)=='FLOW_ALREADY_ATTEMPTED'
                    else:raise AssertionError('REPLAY')
                    if control.used:
                        try:control.apply(journal,journal.token)
                        except ValueError as error:assert str(error)=='HOSTCONTROL_ALREADY_ATTEMPTED'
                        else:raise AssertionError('CONTROL_REPLAY')
                    response=dict(result=result,parent=parent_observation(journal),dispatch=dispatch,replayRefused=True,
                        configurationMismatch=getattr(control,'last_mismatch',None),contract=contract,
                        controlRecords={name:json.loads(H.read(control.root/name)) for name in control.known})
                    if response['configurationMismatch']:
                        name=response['configurationMismatch']['unit']
                        response['fixtureMismatchValues']={key:H.configuration(name)[key] for key in response['configurationMismatch']['fields']}
                except Exception as error:
                    response=dict(errorType=type(error).__name__,error=str(error),parent=parent_observation(journal),dispatch=dispatch)
                with os.fdopen(writefd,'wb') as pipe:pipe.write(json.dumps(response).encode()+b'\n')
                if scenario=='controller-killed':
                    while True:signal.pause()
                if journal:journal.close()
                if lease:lease.close()
                os._exit(0)
            os.close(writefd);chunks=[];deadline=time.monotonic()+(600 if scenario=='full-size' else 90)
            while True:
                assert time.monotonic()<deadline,'CHILD_TIMEOUT'
                ready,_,_=select.select([readfd],[],[],1)
                if ready:
                    chunk=os.read(readfd,65536)
                    if not chunk:break
                    chunks.append(chunk)
            os.close(readfd);readfd=None;response=json.loads(b''.join(chunks));row['observation']=response
            if scenario=='controller-killed':os.kill(child,signal.SIGKILL)
            _,exit_status=os.waitpid(child,0);child=None;row['controllerWaitStatus']=exit_status
            if scenario=='controller-killed':
                assert os.WIFSIGNALED(exit_status) and os.WTERMSIG(exit_status)==signal.SIGKILL
            else:assert os.WIFEXITED(exit_status) and os.WEXITSTATUS(exit_status)==0
            if scenario in ('source-drift','unlisted-dropin','wrong-loaded-config'):
                assert response.get('error') in ('HOSTCONTROL_SOURCE_MISMATCH','HOSTCONTROL_LOADED_CONFIGURATION_MISMATCH'),response
                assert response['parent']['revision']==0 and gate.exists() and not fence_root.exists() and not response['dispatch']
            elif scenario in ('reload-response-lost','run-guard-revoked','ready-after-preparation','partial-fence-write','stop-response-lost'):
                result=response['result'];assert result['status']=='unknown' and result['stage']=='suppress-writers',response
                assert result['errorCode']=={'reload-response-lost':'TimeoutError','run-guard-revoked':
                    'MAINTENANCE_RUN_GUARD_REFUSED','ready-after-preparation':'FLOW_OTHER_CONTROLS_UNVERIFIED','partial-fence-write':'OSError','stop-response-lost':'TimeoutError'}[scenario],response
                assert response['parent']['revision']==3 and not gate.exists() and not response['dispatch']
                assert C.observe(names['main'])['activeState']=='active'
                if scenario=='partial-fence-write':
                    records=response['controlRecords']
                    assert 'fences-attempt.json' in records and 'reload-attempt.json' not in records
                    assert len(list(H.SYSTEMD.glob(prefix+'*.d/zz-ido-maintenance-'+plan['operationId']+'.conf')))==2
                if scenario=='stop-response-lost':
                    assert 'timers-stop-attempt.json' in response['controlRecords']
                    assert 'timers-stop-confirmed.json' not in response['controlRecords']
                    assert 'services-stop-attempt.json' not in response['controlRecords']
            else:
                result=response['result'];assert result['status']=='old-owner-stopped-awaiting-quiescence-and-handoff',response
                records=response['controlRecords']
                expected=[r['name'] for r in contract['units'] if r['control']=='stop']
                dispatched=records['timers-stop-attempt.json']['units']+records['services-stop-attempt.json']['units']
                assert sorted(dispatched)==sorted(expected) and len(dispatched)==len(set(dispatched))
                assert all(n.endswith('.timer') for n in records['timers-stop-attempt.json']['units'])
                assert not any(n.endswith('.timer') for n in records['services-stop-attempt.json']['units'])
                assert {f['unit'] for f in records['fences-attempt.json']['fences']}=={r['name'] for r in contract['units'] if r['control']!='observe'}
                assert response['parent']['revision']==6 and response['dispatch']==['stop-old-owner']
                assert C.observe(names['signer'])['activeState']=='active' and not gate.exists() and (fence_root/'active').exists()
                for key in ('main','backup','external','backup-timer','external-timer'):
                    assert C.drained(C.observe(names[key]))
                    assert systemctl('start',names[key],check=False).returncode!=0
                systemctl('start',names['probe'])
                for key in ('main','backup','external'):assert C.drained(C.observe(names[key]))
                systemctl('daemon-reload')
                for key in ('main','backup','external'):
                    assert ['ConditionPathExists',False,True,str(fence_root/'active')] in H.configuration(names[key])['Conditions']
                row.update(manualAndDependencyStartsDenied=True,persistentFenceAfterControllerExit=True,signerKeptRunning=True)
                if scenario=='full-size':
                    extra=[name for key,name in names.items() if key.startswith('legacy')]
                    assert len(extra)==80 and all(C.drained(C.observe(n)) for n in extra)
                    assert all(systemctl('start',n,check=False).returncode!=0 for n in extra)
                    row.update(contractUnits=89,additionalHistoricalUnits=80,allHistoricalUnitsDrainedAndFenced=True)

            row['status']='passed'
        except BaseException as error:
            row.update(status='failed',errorType=type(error).__name__,error=str(error)[:1600])
        finally:
            if child:os.kill(child,signal.SIGKILL);os.waitpid(child,0)
            if readfd is not None:os.close(readfd)
            try:
                for name in (path.name for path in created):
                    systemctl('stop',name,check=False);wait(lambda name=name:C.drained(C.observe(name)))
                for path in created:
                    assert path.parent==H.SYSTEMD and path.name in names.values()
                    drop=Path(str(path)+'.d')
                    if drop.exists():
                        for item in drop.iterdir():
                            assert item in overlays or item.name=='zz-ido-maintenance-'+plan['operationId']+'.conf'
                            assert item.lstat().st_uid==0 and item.is_file() and not item.is_symlink();item.unlink()
                        drop.rmdir()
                    path.unlink()
                if fence_root and fence_root.exists():remove_tree(fence_root)
                systemctl('daemon-reload')
                for name in (path.name for path in created):
                    systemctl('reset-failed',name,check=False)
                    assert systemctl('show','--value','--property=LoadState',name).stdout.strip()==b'not-found'
                row['ownedUnitsAndFencesRemoved']=True
            except BaseException as error:
                clean=False;row.update(status='failed',cleanupError=str(error)[:400])
            cases.append(row)
    if clean:remove_tree(root)
    report=dict(format='ido-host-maintenance-integration-v1',status='passed' if clean and all(r['status']=='passed' for r in cases) else 'failed',
        cases=cases,cleanupConfirmed=clean and not root.exists(),realSystemd=True,realOriginalLeaseAndParentChildJournal=True,
        realSourceAndLoadedConfigurationChecks=True,productionSourceAuthority=False,originalOwnerSynthetic=True,
        applicationResourcesVerified=False,completeHostWriterClosure=False,fullServerFlowVerified=False,
        dockerOperations=0,databaseWrites=0,serverActions=0,deploymentReady=False)
    print(json.dumps(report,sort_keys=True),flush=True)
    if report['status']!='passed':raise SystemExit(1)


if __name__ == '__main__':
    if sys.platform=='win32':windows_main()
    else:
        if '__fixture_root__' not in globals():raise SystemExit('EXPLICIT_LOCAL_FIXTURE_REQUIRED')
        linux_main(__fixture_root__,__source_pins__)
