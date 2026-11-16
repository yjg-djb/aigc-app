"""Production prefix body on local real systemd/Docker; app processes are sleep fixtures.

Source authority, identities and systemd units are explicitly synthetic here.
This is a component integration test, not a complete deployment rehearsal.
"""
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
    parser.add_argument('--prior-owner', type=Path)
    parser.add_argument('--case', choices=('all','success','guard-before-replace','guard-after-write','child-reply-lost'), default='all')
    args = parser.parse_args(); here = Path(__file__).resolve().parent
    names=('maintenance_flow.py','maintenance_journal.py','old_runtime_resources.py','root_template_handoff.py',
        'test_production_maintenance_prefix.py','handoff_fixture.py','deployment_lease.py','stopped-template-handoff.py',
        'cooperative_unit_control.py','host_unit_control.py','staged-owner.py','staged-protocol.py','resource_fixture.py',
        'production_maintenance_prefix.py','test_runtime_admission.py','full_host_controls.py','core_control_sources.py',
        'retention_control_sources.py','remaining_control_sources.py')
    sources={name:(here/name if (here/name).is_file() else args.module_directory/name) for name in names}
    if args.prior_owner:sources['staged-owner-before.py']=args.prior_owner
    baseline=args.module_directory.resolve().parents[1]/'.tmp/creation-display-release-20261111-v1/runtime'
    manifest=(baseline/'ai-deployment-manifest.json').read_bytes()
    assert pin(manifest)['sha256']=='8ecd7cbb7f1237909cb33dddeab747000f591c0aeb5323ccc036a539dea0f49a'
    for name,value in json.loads(manifest)['files'].items():
        assert pin((baseline/name).read_bytes())==value
        sources['baseline/'+name]=baseline/name
    sources['baseline/ai-deployment-manifest.json']=baseline/'ai-deployment-manifest.json'
    import importlib.util
    spec=importlib.util.spec_from_file_location('fixture_generation',args.module_directory/'staged-test-fixture.py')
    helper=importlib.util.module_from_spec(spec);spec.loader.exec_module(helper)
    prepared=helper.prepare(args.module_directory)
    raw = {name:path.read_bytes() for name,path in sources.items()}
    raw.update({'candidate/'+name:data for name,data in prepared['files'].items()})
    for name,data in raw.items():
        if not name.startswith(('baseline/','candidate/')):
            assert b'\r' not in data; compile(data,name,'exec')
    pins = {name:pin(data) for name,data in raw.items()}
    artifacts = args.artifacts.resolve(strict=True); assert '.tmp' in artifacts.parts
    out = artifacts/('root-handoff-'+uuid.uuid4().hex); out.mkdir()
    payload = dict(root='/run/ido-root-handoff-'+str(uuid.uuid4()),case=args.case,
        files={name:base64.b64encode(data).decode() for name,data in raw.items()},pins=pins)
    bootstrap = '''import base64,hashlib,json,os,pathlib,sys
p=json.loads(base64.b64decode(PAYLOAD));root=pathlib.Path(p['root'])
assert os.geteuid()==0 and root.parent==pathlib.Path('/run') and not root.exists()
root.mkdir(mode=0o755);root.chmod(0o755);os.umask(0o022)
for name,encoded in p['files'].items():
 data=base64.b64decode(encoded,validate=True);assert hashlib.sha256(data).hexdigest()==p['pins'][name]['sha256']
 (root/name).parent.mkdir(parents=True,exist_ok=True)
 with (root/name).open('xb') as stream:stream.write(data)
 (root/name).chmod(0o444)
sys.path.insert(0,str(root))
exec(compile((root/'test_production_maintenance_prefix.py').read_bytes(),str(root/'test_production_maintenance_prefix.py'),'exec'),
 {'__name__':'__main__','__fixture_root__':str(root),'__source_pins__':p['pins'],'__case__':p['case']})
'''
    script='PAYLOAD='+repr(base64.b64encode(json.dumps(payload).encode()).decode())+'\n'+bootstrap
    process=subprocess.run(['C:/Windows/System32/wsl.exe','-d','Ubuntu','-u','root','--exec',
        '/usr/bin/python3','-I','-B','-'],input=script.encode(),capture_output=True,timeout=1800)
    (out/'stdout.bin').write_bytes(process.stdout);(out/'stderr.bin').write_bytes(process.stderr)
    source_stable=all(path.read_bytes()==raw[name] for name,path in sources.items())
    helper.recheck(prepared['sourcePins'])
    reports=[json.loads(line) for line in process.stdout.splitlines() if line.startswith(b'{')]
    assert len(reports)==1,str(out)
    report=reports[0];report.update(exitCode=process.returncode,sourcePins=pins,
        stdout=pin(process.stdout),stderr=pin(process.stderr),sourcePinsStable=source_stable,generationSourcePins=prepared['sourcePins'])
    (out/'proof.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf8',newline='\n')
    print(json.dumps(dict(status=report['status'],evidence=str(out/'proof.json'),cases=len(report['cases']),
        cleanupConfirmed=report['cleanupConfirmed'],exitCode=process.returncode)))
    assert process.returncode==0 and report['status']=='passed' and report['cleanupConfirmed'] and source_stable


def linux_main(root, source_pins, case):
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
    import old_runtime_resources as V
    import root_template_handoff as T
    import production_maintenance_prefix as P
    import full_host_controls as U
    from test_runtime_admission import exercise
    from handoff_fixture import candidate
    from resource_fixture import prepare, docker, cleanup_resources, recovery_program
    root=Path(root)
    assert os.geteuid()==0 and root.parent==Path('/run') and root.name.startswith('ido-root-handoff-')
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
        assert path.resolve()==path and path.name.startswith(('ido-root-handoff-','ido-launch0149-fences-'))
        for node in (path,*path.rglob('*')):
            info=node.lstat()
            assert info.st_uid in (0,1000) and (stat.S_ISDIR(info.st_mode) or (stat.S_ISREG(info.st_mode) and info.st_nlink==1))
        shutil.rmtree(path)
    def source_ok():return all(pin((root/name).read_bytes())==value for name,value in source_pins.items())
    cases=[];clean=True;admission_cases=[]
    scenarios=('success','guard-before-replace','guard-after-write','child-reply-lost')
    assert case=='all' or case in scenarios
    for scenario in (scenarios if case=='all' else (case,)):
        started=time.monotonic()
        row=dict(case=scenario,status='running');base=root/scenario;base.mkdir(mode=0o755)
        private=base/'deployment';private.mkdir(mode=0o700)
        post=base/'stop.py'
        fixture=prepare(root,base,'success'); owner=fixture['statePath']; inputs=fixture['inputs']
        if scenario=='success':
            prior=root/'staged-owner-before.py'
            admission_cases=exercise(inputs,prior_owner=prior if prior.is_file() else None)
        gate=inputs.root/'admission/open.json'
        gate.write_bytes(inputs.modules['linux-admission'].RECORD);gate.chmod(0o444)
        inputs=type(inputs)(inputs.root,inputs.pins['manifest'],inputs.pins['template'])
        fixture['inputs']=inputs
        execution=fixture['executionId']
        os.chown(owner.parent,1000,1000);os.chown(owner,1000,1000)
        recovery_result=owner.parent/'recovery-result.json'
        prefix='ido-host-'+uuid.uuid4().hex
        names={key:prefix+'-'+key+suffix for key,suffix in (('main','.service'),('recovery','.service'),
            ('backup','.service'),('backup-timer','.timer'),('external','.service'),('external-timer','.timer'),
            ('signer','.service'),('probe','.service'),('review33','.service'),('review33-timer','.timer'),
            ('certbot','.service'),('certbot-timer','.timer'))}
        child=None;readfd=None;fence_root=None;created=[];overlays=[]
        try:
            progress=M.canonical(dict(format='ido-ai-deployment-progress-v1',executionId=execution,
                manifestSha256=L.MANIFEST,revision=289,phase='opened',fixtureOnly=True))
            for name,data in (('lock',b''),('progress.json',progress)):
                (private/name).write_bytes(data);(private/name).chmod(0o600)
            selected=dict(format='ido-cooperating-unit-inventory-v1',domains=[dict(role=role,service=names[key],
                timer=names[key+'-timer'],sourceEvidenceSha256=M.sha(b'fixture-reviewed-script'),
                lockProtocol='original-root-lease-before-and-throughout') for role,key in
                (('backup','backup'),('review33-retention','review33'))])
            full=M.canonical(dict(format='ido-maintenance-trigger-inventory-v1',domains=[*selected['domains'],
                dict(role='old-owner',control='stop-old-owner',main=names['main'],recovery=names['recovery']),
                dict(role='legacy-retention',control='source-pinned-fence-and-stop'),
                dict(role='certbot',control='source-pinned-fence-and-stop'),
                dict(role='signer',control='fixture-no-database-writes')]))
            plan=dict(format='ido-launch0149-maintenance-plan-v2',executionId=execution,operationId=str(uuid.uuid4()),
                sourceCommit=M.SOURCE,progressRevision=289,expiresAt=int(time.time())+600,recoveryMode='stop-only-no-replay',
                **{key:M.sha(key.encode()) for key in M.V2_HASH_FIELDS})
            plan.update(progressSha256=M.sha(progress),triggerInventorySha256=M.sha(full),
                authoritySha256=fixture['authority'],fromManifestSha256=inputs.pins['manifest'],
                fromTemplateSha256=inputs.pins['template'])
            newer=candidate(root,base,fixture,plan['operationId'])
            plan.update(toManifestSha256=newer.pins['manifest'],toTemplateSha256=newer.pins['template'],
                handoffBindingSha256=M.sha(M.canonical(T.binding(inputs,newer,execution,fixture['authority']))))
            fence_root=Path('/var/lib/ido-launch0149-fences-'+plan['operationId'])
            initial=fixture['initial']
            post.write_bytes(recovery_program(root,fixture,'success').replace(str(base/'recovery-result.json').encode(),str(recovery_result).encode()));post.chmod(0o444)
            pins={str(post):M.sha(post.read_bytes())}
            for key,name in names.items():
                if key=='probe':
                    text='[Unit]\nWants='+' '.join(names[k] for k in ('main','backup','external'))+'\n[Service]\nType=oneshot\nExecStart=/usr/bin/true\n'
                elif name.endswith('.timer'):
                    text='[Unit]\n[Timer]\nOnActiveSec=600\nUnit='+names[key.removesuffix('-timer')]+'\n'
                else:
                    text='[Unit]\n[Service]\nType=exec\nRestart=no\nTimeoutStopSec=240\nExecStart=/usr/bin/sleep 600\n'
                    if key=='main':text=text.replace('ExecStart=/usr/bin/sleep','ExecStart=/usr/bin/setpriv --reuid=1000 --regid=1000 --clear-groups /usr/bin/sleep');text+='ExecStopPost=/usr/bin/setpriv --reuid=1000 --regid=1000 --clear-groups /usr/bin/python3 -I -B '+str(post)+' '+str(owner)+'\n'
                path=H.SYSTEMD/name;raw=text.encode();H.new_file(path,raw,0o644);created.append(path);pins[str(path)]=M.sha(raw)
            systemctl('daemon-reload')
            for key,name in names.items():
                if key!='probe':systemctl('start',name)
            # Ensure inactive probe is loaded without running it.
            systemctl('show',names['probe'])
            F.MAIN,F.RECOVERY,F.UNITS=names['main'],names['recovery'],(names['main'],names['recovery'])
            contract=dict(format='ido-launch0149-host-units-v1',operationId=plan['operationId'],
                triggerInventorySha256=M.sha(full),sources=pins,units=[dict(name=name,
                    control=('observe' if key in ('recovery','signer','probe') else 'stop' if key.startswith(('external','certbot')) else 'fence'),
                    configuration=H.configuration(name)) for key,name in names.items()])
            contract_raw=M.canonical(contract)
            readfd,writefd=os.pipe();child=os.fork()
            if child==0:
                os.close(readfd);journal=None;lease=None;dispatch=[]
                try:
                    lease=L._Lease(private,execution,L.MANIFEST,M.sha(progress),source_ok,lambda raw:raw==progress)
                    journal=M.MaintenanceJournal.create(lease,plan,lambda v:v==plan,lambda *_:source_ok())
                    control=H.HostUnitControl(journal,contract_raw,lambda raw,p:raw==contract_raw and p==plan and source_ok(),stop_timeout=12)
                    resources=V.OldRuntimeResources(journal,inputs,1000,command=docker)
                    try:resources.call(['volume','rm','not-authorized'])
                    except ValueError as error:assert str(error)=='RESOURCE_COMMAND_SCOPE'
                    else:raise AssertionError('MUTATION_ALLOWED')
                    class LocalProof:
                        # Explicit synthetic identities only. from_host requires
                        # the real FullProof and fixed production host instead.
                        inventory_raw=full;selection=selected
                        class remaining:container={'fixtureOnly':True,'databaseWrites':False}
                        def verify_sources(self):
                            assert source_ok();return True
                        def authenticate_inventory(self,raw,value):
                            return raw==full and value==selected and source_ok()
                    controls=object.__new__(U.MaintenanceControls)
                    controls.host=control;controls.proof=LocalProof()
                    prefix_control=P.MaintenancePrefix(journal,controls,resources,newer,1000,1000,source_ok)
                    flow=prefix_control.flow
                    real_stop=flow.execute_stop
                    def stop():dispatch.append('stop-old-owner');real_stop()
                    flow.execute_stop=stop
                    authorize=prefix_control.authorize_handoff
                    def fault(stage,intent):
                        if scenario=='guard-before-replace' and stage=='before-replace':return False
                        if scenario=='guard-after-write' and stage=='after-write':return False
                        return authorize(stage,intent)
                    prefix_control.authorize_handoff=fault
                    if scenario=='child-reply-lost':
                        real_receive=T.receive
                        def lose_result(*args):
                            value=real_receive(*args)
                            if value.get('stage')=='result' and 'result' in value:raise ConnectionError('TEST_RESULT_REPLY_LOST')
                            return value
                        T.receive=lose_result
                    overall=prefix_control.run()
                    result=overall['maintenance'];handoff_result=overall['handoff']
                    assert result['status']=='old-owner-stopped-awaiting-quiescence-and-handoff',overall
                    stopped_state=result['stopped']['state']
                    try:prefix_control.run()
                    except ValueError as error:assert str(error)=='PRODUCTION_PREFIX_ALREADY_ATTEMPTED'
                    else:raise AssertionError('PREFIX_REPLAY')
                    try:prefix_control.gate.dispatch()
                    except ValueError as error:assert str(error)=='PRODUCTION_PREFIX_ADMISSION_ALREADY_ATTEMPTED'
                    else:raise AssertionError('ADMISSION_REPLAY')
                    final_state=resources.read_state(newer if scenario!='guard-before-replace' else inputs)
                    assert final_state['resources']['volume']==initial['resources']['volume']
                    assert final_state['revision']==stopped_state['revision']+(0 if scenario=='guard-before-replace' else 1)
                    try:flow.run_until_owner_stopped()
                    except ValueError as error:assert str(error)=='FLOW_ALREADY_ATTEMPTED'
                    else:raise AssertionError('REPLAY')
                    if control.used:
                        try:control.apply(journal,journal.token)
                        except ValueError as error:assert str(error)=='HOSTCONTROL_ALREADY_ATTEMPTED'
                        else:raise AssertionError('CONTROL_REPLAY')
                    response=dict(overall=overall,result=result,handoff=handoff_result,finalState=final_state,parent=journal.snapshot(),dispatch=dispatch,replayRefused=True,
                        configurationMismatch=getattr(control,'last_mismatch',None),resourceProof=resources.proof,contract=contract,
                        controlRecords={name:json.loads(H.read(control.root/name)) for name in control.known})
                    if response['configurationMismatch']:
                        name=response['configurationMismatch']['unit']
                        response['fixtureMismatchValues']={key:H.configuration(name)[key] for key in response['configurationMismatch']['fields']}
                except Exception as error:
                    response=dict(errorType=type(error).__name__,error=str(error),parent=journal.snapshot() if journal else None,dispatch=dispatch)
                with os.fdopen(writefd,'wb') as pipe:pipe.write(json.dumps(response).encode()+b'\n')
                if journal:journal.close()
                if lease:lease.close()
                os._exit(0)
            os.close(writefd);chunks=[];deadline=time.monotonic()+300
            while True:
                assert time.monotonic()<deadline,'CHILD_TIMEOUT'
                ready,_,_=select.select([readfd],[],[],1)
                if ready:
                    chunk=os.read(readfd,65536)
                    if not chunk:break
                    chunks.append(chunk)
            os.close(readfd);readfd=None;response=json.loads(b''.join(chunks));row['observation']=response
            _,exit_status=os.waitpid(child,0);child=None;row['controllerWaitStatus']=exit_status
            assert os.WIFEXITED(exit_status) and os.WEXITSTATUS(exit_status)==0
            result=response['result']
            recovery=json.loads(recovery_result.read_bytes())
            row['recovery']=recovery
            assert response['dispatch']==['stop-old-owner'] and not gate.exists()
            assert result['status']=='old-owner-stopped-awaiting-quiescence-and-handoff',response
            assert response['resourceProof']['dockerVolumeConsumersAbsent']
            assert recovery['stopConfirmed'] and recovery['persistentVolumesVerified']==['app-db','identity-db']
            if scenario=='success':
                assert response['overall']['status']=='old-runtime-stopped-and-template-handed-off',response
                assert response['handoff']['status']=='handoff-confirmed',response
                assert response['parent']['revision']==10 and response['parent']['lastPhase']=='confirmed'
                assert response['handoff']['originalOwnerLockReleased']
            else:
                assert response['overall']['status']=='unknown',response
                assert response['handoff']['status']=='unknown',response
                assert response['parent']['revision']==9 and response['parent']['lastPhase']=='attempted'
            row['mainStillFenced']=H.configuration(names['main'])['RefuseManualStart']
            assert row['mainStillFenced']
            assert C.observe(names['signer'])['activeState']=='active'
            row['volumeNamesRetained']=all(docker(['volume','inspect',n]) for n in initial['resources']['volume'].values())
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
                cleanup_resources(fixture)
                row['ownedDockerResourcesRemoved']=True
            except BaseException as error:
                clean=False;row.update(status='failed',cleanupError=str(error)[:400])
            row['elapsedSeconds']=round(time.monotonic()-started,3)
            cases.append(row)
    if clean:remove_tree(root)
    report=dict(format='ido-production-maintenance-prefix-local-integration-v1',status='passed' if clean and all(r['status']=='passed' for r in cases) else 'failed',
        cases=cases,admissionCases=admission_cases,sameProductionPrefixBody=True,cleanupConfirmed=clean and not root.exists(),realSystemd=True,realOriginalLeaseAndParentChildJournal=True,
        realSourceAndLoadedConfigurationChecks=True,productionSourceAuthority=False,originalOwnerSynthetic=True,serviceAccountUid=1000,templateHandoffIntegrated=True,
        actualDockerResourceIdentityAndAbsenceVerified=True,originalStopOnlyRecoveryExercised=True,
        applicationProcessesSynthetic=True,completeHostWriterClosure=False,fullServerFlowVerified=False,
        businessDatabaseWrites=0,serverActions=0,deploymentReady=False)
    print(json.dumps(report,sort_keys=True),flush=True)
    if report['status']!='passed':raise SystemExit(1)


if __name__ == '__main__':
    if sys.platform=='win32':windows_main()
    else:
        if '__fixture_root__' not in globals():raise SystemExit('EXPLICIT_LOCAL_FIXTURE_REQUIRED')
        linux_main(__fixture_root__,__source_pins__,__case__)
