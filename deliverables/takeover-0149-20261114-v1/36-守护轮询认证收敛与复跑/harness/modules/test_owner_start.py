"""Local systemd + real Docker resource stop; application processes remain sleep fixtures."""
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
    parser.add_argument('--pipeline', action='store_true')
    parser.add_argument('--release-case',choices=('release-success','release-root-loss'))
    args = parser.parse_args(); args.pipeline=args.pipeline or bool(args.release_case); here = Path(__file__).resolve().parent
    sources = {name:here/name for name in ('production_owner_start.py','owner_unit_start.py','maintenance_owner_channel.py','staged_service_entry.py','owner_start_fixture.py','test_owner_start.py','fixture_source_pins.py')}
    sources.update({name:args.module_directory/name for name in ('maintenance_flow.py','maintenance_journal.py','old_runtime_resources.py','root_template_handoff.py',
        'deployment_lease.py','stopped-template-handoff.py','cooperative_unit_control.py','host_unit_control.py','staged-owner.py','staged-protocol.py','resource_fixture.py','docker-stdio-bridge.py')})
    sources['root_template_handoff.py']=here/'root_template_handoff.py'
    repository=Path(os.environ.get('IDO_STAGED_TEST_REPOSITORY',str(args.module_directory.resolve().parents[1])))
    baseline=repository/'.tmp/creation-display-release-20261111-v1/runtime'
    pipeline_sources={}
    if args.pipeline:
        import owner_pipeline_fixture as P
        pipeline_sources=P.sources(repository,args.module_directory)
        if args.release_case:
            for name in ('owner_release_fixture.py','owner_release_maintenance.py','root_runtime_control.py','runtime_guardian.py','runtime_guardian_entry.py','deployment_lease.py','staged-protocol.py'):
                pipeline_sources[name]=here/name
        sources.update(pipeline_sources)
    sources.update({n:args.module_directory/n for n in json.loads((args.module_directory/'formal-source-list.json').read_bytes())})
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
    if args.pipeline:raw['pipeline-source-names.json']=json.dumps(sorted(pipeline_sources)).encode()
    raw.update({'candidate/'+name:data for name,data in prepared['files'].items()})
    for name,data in raw.items():
        if name.endswith('.py') and not name.startswith(('baseline/','candidate/')):
            assert b'\r' not in data; compile(data,name,'exec')
    pins = {name:pin(data) for name,data in raw.items()}
    artifacts = args.artifacts.resolve(strict=True); assert '.tmp' in artifacts.parts
    out = artifacts/('owner-start-'+uuid.uuid4().hex); out.mkdir()
    import subprocess
    cli_name='ido-owner-cli-'+uuid.uuid4().hex
    def desktop(args):
        r=subprocess.run(['docker','--context','desktop-linux',*args],capture_output=True);assert r.returncode==0,r.stderr[:100];return r.stdout
    cli_image=json.loads(desktop(['image','inspect','docker:27.5.1-cli']))[0]['Id']
    container=desktop(['container','create','--pull=never','--network=none','--name',cli_name,'--entrypoint','/bin/true',cli_image]).decode().strip()
    try:desktop(['container','cp',container+':/usr/local/bin/docker',str(out/'docker-cli')])
    finally:desktop(['container','rm',container])
    cli=(out/'docker-cli').read_bytes()
    assert cli.startswith(b'\x7fELF')
    pins['docker-cli']=pin(cli)
    cli_path='/mnt/c/'+str((out/'docker-cli').resolve().as_posix())[3:]
    payload = dict(cliPath=cli_path,cliPin=pin(cli),root='/run/ido-owner-start-'+str(uuid.uuid4()),
        files={name:base64.b64encode(data).decode() for name,data in raw.items()},pins=pins,pipeline=args.pipeline,release_case=args.release_case)
    exchange=Path(os.environ['IDO_CROSS_OS_EXCHANGE']).resolve().as_posix()
    public=(Path(os.environ['IDO_CROSS_OS_EXCHANGE'])/'public.json').read_bytes()
    for name,data in {'fixture-exchange.json':json.dumps(dict(path='/mnt/c/'+exchange[3:])).encode(),'fixture-public.json':public}.items():
        payload['files'][name]=base64.b64encode(data).decode();payload['pins'][name]=pin(data)
    bootstrap = '''import base64,hashlib,json,os,pathlib,sys
p=json.loads(base64.b64decode(PAYLOAD));root=pathlib.Path(p['root'])
assert os.geteuid()==0 and root.parent==pathlib.Path('/run') and not root.exists()
root.mkdir(mode=0o755);root.chmod(0o755);os.umask(0o022)
for name,encoded in p['files'].items():
 data=base64.b64decode(encoded,validate=True);assert hashlib.sha256(data).hexdigest()==p['pins'][name]['sha256']
 (root/name).parent.mkdir(parents=True,exist_ok=True)
 with (root/name).open('xb') as stream:stream.write(data)
 (root/name).chmod(0o444)
cli=pathlib.Path(p['cliPath']).read_bytes();assert hashlib.sha256(cli).hexdigest()==p['cliPin']['sha256']
(root/'docker-cli').write_bytes(cli);(root/'docker-cli').chmod(0o555)
sys.path.insert(0,str(root))
exec(compile((root/'test_owner_start.py').read_bytes(),str(root/'test_owner_start.py'),'exec'),
 {'__name__':'__main__','__fixture_root__':str(root),'__source_pins__':p['pins'],'__pipeline__':p['pipeline'],'__release_case__':p['release_case']})
'''
    script='PAYLOAD='+repr(base64.b64encode(json.dumps(payload).encode()).decode())+'\n'+bootstrap
    process=subprocess.run(['C:/Windows/System32/wsl.exe','-d','Ubuntu','-u','root','--exec',
        '/usr/bin/python3','-I','-B','-'],input=script.encode(),capture_output=True,timeout=4000 if args.pipeline else 1500)
    (out/'stdout.bin').write_bytes(process.stdout);(out/'stderr.bin').write_bytes(process.stderr)
    source_stable=all(path.read_bytes()==raw[name] for name,path in sources.items())
    source_stable=source_stable and pin((out/'docker-cli').read_bytes())==pins['docker-cli']
    helper.recheck(prepared['sourcePins'])
    reports=[json.loads(line) for line in process.stdout.splitlines() if line.startswith(b'{')]
    if not reports:reports=[dict(status='failed-before-final-report',cases=[],cleanupConfirmed=False)]
    assert len(reports)==1,str(out)
    report=reports[0];report.update(exitCode=process.returncode,sourcePins=pins,
        stdout=pin(process.stdout),stderr=pin(process.stderr),sourcePinsStable=source_stable,generationSourcePins=prepared['sourcePins'])
    (out/'proof.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf8',newline='\n')
    print(json.dumps(dict(status=report['status'],evidence=str(out/'proof.json'),cases=len(report['cases']),
        cleanupConfirmed=report['cleanupConfirmed'],exitCode=process.returncode)))
    assert process.returncode==0 and report['status']=='passed' and report['cleanupConfirmed'] and source_stable


def controller(root,source_pins,base,fixture,newer,names,plan,contract_raw,full,selected,scenario):
    import maintenance_flow as F, maintenance_journal as M, deployment_lease as L
    import host_unit_control as H, cooperative_unit_control as C
    import old_runtime_resources as V, root_template_handoff as T
    from resource_fixture import docker
    from owner_start_fixture import exercise
    from fixture_source_pins import FixtureSources
    source_set=FixtureSources(root,source_pins);source_ok=source_set.check
    private=base/'deployment';progress=(private/'progress.json').read_bytes()
    inputs=fixture['inputs'];execution=fixture['executionId'];initial=fixture['initial']
    gate=base/'admission-open';cli=root/'docker-cli';contract=json.loads(contract_raw)
    F.MAIN,F.RECOVERY,F.UNITS=names['main'],names['recovery'],(names['main'],names['recovery'])
    journal=None;lease=None;dispatch=[]
    try:
        lease=L._Lease(private,execution,L.MANIFEST,M.sha(progress),source_ok,lambda raw:raw==progress)
        journal=M.MaintenanceJournal.create(lease,plan,lambda v:v==plan,lambda *_:source_ok())
        control=H.HostUnitControl(journal,contract_raw,lambda raw,p:raw==contract_raw and p==plan and source_ok(),stop_timeout=12)
        resources=V.OldRuntimeResources(journal,inputs,fixture.get('ownerUid',65534),command=docker)
        try:resources.call(['volume','rm','not-authorized'])
        except ValueError as error:assert str(error)=='RESOURCE_COMMAND_SCOPE'
        else:raise AssertionError('MUTATION_ALLOWED')
        def others(raw):
            assert raw==full;control.verify();status='ready-to-suppress'
            if control.applied:control.verify_stopped();status='suppressed'
            return dict(external=dict(state=status,evidenceSha256=M.sha(contract_raw)),
                signer=dict(state='verified-no-writes',evidenceSha256=M.sha(contract_raw)))
        def close():
            gate.unlink();fd=os.open(base,os.O_DIRECTORY);os.fsync(fd);os.close(fd)
        def stop():
            dispatch.append('stop-old-owner');F.stop_owner_command()
        flow=F.MaintenanceFlow(journal,full,selected,
            authenticate_inventory=lambda raw,value:raw==full and value==selected and source_ok(),
            authenticate_other_controls=others,close_admission=close,verify_admission_closed=lambda:not gate.exists(),
            verify_owner_units=control.verify,read_owner_state=resources.read_state,
            verify_resources_stopped=resources.verify_stopped,
            execute_stop=stop,stop_timeout=240,prepare_other_controls=control.apply,
            capture_resources=resources.capture)
        result=flow.run_until_owner_stopped()
        assert result['status']=='old-owner-stopped-awaiting-quiescence-and-handoff',result
        stopped_state=result['stopped']['state']
        def quiescence():
            control.verify_stopped();assert not gate.exists()
            assert all(C.drained(C.observe(name)) for name in F.UNITS)
            resources.verify_stopped(initial,stopped_state)
            return dict(verified=True,scope='explicit-local-fixture-only',contractSha256=M.sha(contract_raw))
        def authorize(stage,intent):
            control.verify_stopped();assert not gate.exists()
            assert all(C.drained(C.observe(name)) for name in F.UNITS)
            after=stage in ('after-write','reopened','completion')
            selected_input=newer if after else inputs
            resources.verify_stopped(initial,resources.read_state(selected_input),successor=newer if after else None)
            return True
        handoff=T.RootTemplateHandoff(journal,inputs,newer,fixture.get('ownerUid',65534),fixture.get('ownerUid',65534),authenticate=authorize,
            read_state=resources.read_state,timeout=300)
        handoff_result=flow.continue_through_handoff(result,handoff,verify_quiescence=quiescence)
        assert handoff_result['status']=='handoff-confirmed',handoff_result
        assert pin(cli.read_bytes())==source_pins['docker-cli']
        source_set.full()
        if fixture.get('release'):
            H.new_file(base/'release-prelude.json',M.canonical(dict(result=result,handoff=handoff_result,dispatch=dispatch,resourceProof=resources.proof)),0o400)
        owner_start=exercise(root,base,fixture,newer,names,journal,control,resources,source_ok,gate,scenario)
        if fixture.get('release'):return dict(status='release-guardian-returned',ownerStart=owner_start)
        final_state=resources.read_state(newer)
        response=dict(result=result,handoff=handoff_result,ownerStart=owner_start,finalState=final_state,parent=journal.snapshot(),dispatch=dispatch,
            configurationMismatch=getattr(control,'last_mismatch',None),resourceProof=resources.proof,contract=contract,
            controlRecords={name:json.loads(H.read(control.root/name)) for name in control.known})
        if response['configurationMismatch']:
            name=response['configurationMismatch']['unit']
            response['fixtureMismatchValues']={key:H.configuration(name)[key] for key in response['configurationMismatch']['fields']}
    except Exception as error:
        response=dict(errorType=type(error).__name__,error=str(error),parent=journal.snapshot() if journal else None,dispatch=dispatch)
    finally:
        if journal:journal.close()
        if lease:lease.close()
    return response


def linux_main(root, source_pins, pipeline=False, release_case=None):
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
    from owner_start_fixture import candidate,exercise,cleanup_code
    from resource_fixture import prepare, docker, cleanup_resources, recovery_program
    if pipeline:import owner_pipeline_fixture as P
    root=Path(root)
    assert os.geteuid()==0 and root.parent==Path('/run') and root.name.startswith('ido-owner-start-')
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
        assert path.resolve()==path and path.name.startswith(('ido-owner-start-','ido-launch0149-fences-'))
        for node in (path,*path.rglob('*')):
            info=node.lstat()
            assert info.st_uid in (0,1000,65534) and (stat.S_ISDIR(info.st_mode) or (stat.S_ISREG(info.st_mode) and info.st_nlink==1))
        shutil.rmtree(path)
    # The extracted 40 MB CLI is a test transport, not controller source.
    # Fully hash it at entry, before use and at exit. Each authority observation
    # still rehashes all Python/runtime inputs and checks exact CLI identity.
    cli=root/'docker-cli'
    identity=lambda m:(m.st_dev,m.st_ino,m.st_mode,m.st_uid,m.st_gid,m.st_nlink,m.st_size,m.st_mtime_ns,m.st_ctime_ns)
    cli_identity=identity(cli.lstat());assert pin(cli.read_bytes())==source_pins['docker-cli']
    from fixture_source_pins import FixtureSources
    source_set=FixtureSources(root,source_pins)
    source_ok=source_set.check
    cases=[];clean=True
    release_user=None
    if pipeline:
        import owner_release_fixture as E
        release_user=E.account_create(root)
    for scenario in ((release_case,) if release_case else (('pipeline-success',) if pipeline else ('success','root-channel-loss'))):
        row=dict(case=scenario,status='running');base=root/scenario;base.mkdir(mode=0o755)
        private=base/'deployment';private.mkdir(mode=0o700)
        gate=base/'admission-open';gate.write_bytes(b'open');post=base/'stop.py'
        fixture=P.prepare(root,base) if pipeline else prepare(root,base,'success')
        owner=fixture['statePath']; inputs=fixture['inputs']
        execution=fixture['executionId']
        row['executionId']=execution
        uid=1000 if pipeline else 65534
        fixture['ownerUid']=uid
        os.chown(owner.parent,uid,uid);os.chown(owner,uid,uid)
        recovery_result=owner.parent/'recovery-result.json'
        prefix='ido-host-'+uuid.uuid4().hex
        names={key:prefix+'-'+key+suffix for key,suffix in (('main','.service'),('recovery','.service'),
            ('backup','.service'),('backup-timer','.timer'),('external','.service'),('external-timer','.timer'),
            ('signer','.service'),('probe','.service'))}
        child=None;readfd=None;fence_root=None;created=[];overlays=[]
        try:
            progress=M.canonical(dict(format='ido-ai-deployment-progress-v1',executionId=execution,
                manifestSha256=L.MANIFEST,revision=289,phase='opened',fixtureOnly=True))
            for name,data in (('lock',b''),('progress.json',progress)):
                (private/name).write_bytes(data);(private/name).chmod(0o600)
            selected=dict(format='ido-cooperating-unit-inventory-v1',domains=[dict(role='backup',service=names['backup'],
                timer=names['backup-timer'],sourceEvidenceSha256=M.sha(b'fixture-reviewed-script'),
                lockProtocol='original-root-lease-before-and-throughout')])
            full=M.canonical(dict(format='ido-maintenance-trigger-inventory-v1',domains=[*selected['domains'],
                dict(role='old-owner',control='stop-old-owner',main=names['main'],recovery=names['recovery']),
                dict(role='external',control='source-pinned-fence-and-stop'),dict(role='signer',control='fixture-no-database-writes')]))
            plan=dict(format='ido-launch0149-maintenance-plan-v2',executionId=execution,operationId=str(uuid.uuid4()),
                sourceCommit=M.SOURCE,progressRevision=289,expiresAt=int(time.time())+(1750 if pipeline else 1500),recoveryMode='stop-only-no-replay',
                **{key:M.sha(key.encode()) for key in M.V2_HASH_FIELDS})
            plan.update(progressSha256=M.sha(progress),triggerInventorySha256=M.sha(full),
                authoritySha256=fixture['authority'],fromManifestSha256=inputs.pins['manifest'],
                fromTemplateSha256=inputs.pins['template'])
            if release_case:
                E.select(fixture,base,names,release_user,scenario)
                fixture['release']['guardianUnit']='ido-launch0149-guardian-'+uuid.UUID(plan['operationId']).hex+'.service'
                fixture['activationActor']=str(uuid.uuid4())
            newer=candidate(root,base,fixture,plan['operationId'],names)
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
                    text='[Unit]\n[Service]\nUser=nobody\nGroup=nogroup\nType=exec\nRestart=no\nTimeoutStopSec=240\nExecStart=/usr/bin/sleep 600\n'
                    if pipeline:text=text.replace('User=nobody\nGroup=nogroup','User='+release_user+'\nGroup='+release_user)
                    if key=='signer':text=text.replace('ExecStart=/usr/bin/sleep 600', 'ExecStart=/usr/bin/sleep infinity')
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
                    control=('observe' if key in ('recovery','signer','probe') else 'stop' if key.startswith('external') else 'fence'),
                    configuration=H.configuration(name)) for key,name in names.items()])
            contract_raw=M.canonical(contract)
            if release_case:
                row['observation']=E.execute(root,source_pins,base,fixture,newer,names,plan,contract_raw,full,selected,scenario)
                row['status']='passed'
                continue
            readfd,writefd=os.pipe();child=os.fork()
            if child==0:
                os.close(readfd)
                response=controller(root,source_pins,base,fixture,newer,names,plan,contract_raw,full,selected,scenario)
                with os.fdopen(writefd,'wb') as pipe:pipe.write(json.dumps(response).encode()+b'\n')
                os._exit(0)
            os.close(writefd);chunks=[];deadline=time.monotonic()+(2800 if pipeline else 900)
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
            assert 'result' in response,response
            result=response['result']
            recovery=json.loads(recovery_result.read_bytes())
            row['recovery']=recovery
            assert response['dispatch']==['stop-old-owner'] and not gate.exists()
            assert result['status']=='old-owner-stopped-awaiting-quiescence-and-handoff',response
            assert response['resourceProof']['dockerVolumeConsumersAbsent']
            assert recovery['stopConfirmed'] and recovery['persistentVolumesVerified']==['app-db','identity-db']
            assert response['handoff']['status']=='handoff-confirmed',response
            assert response['ownerStart']['status']=='passed',response
            assert response['parent']['revision']==14 and response['parent']['lastPhase']=='confirmed'
            row['mainFenceReleased']=not H.configuration(names['main'])['RefuseManualStart']
            assert row['mainFenceReleased']
            assert C.observe(names['signer'])['activeState']=='active','FIXTURE_SIGNER_NOT_ACTIVE'
            row['volumeNamesRetained']=all(docker(['volume','inspect',n]) for n in initial['resources']['volume'].values())
            row['status']='passed'
        except BaseException as error:
            row.update(status='failed',errorType=type(error).__name__,error=str(error)[:1600])
            if release_case:row['releaseDiagnostics']=E.diagnostic(base,fixture)
        finally:
            (base/'case-result.json').write_bytes(M.canonical(row))
            if child:os.kill(child,signal.SIGKILL);os.waitpid(child,0)
            if readfd is not None:os.close(readfd)
            try:
                if release_case:
                    E.cleanup_control(fixture)
                    if row['status']!='passed':
                        row['releaseDiagnosticsBeforeCleanup']=row.get('releaseDiagnostics')
                        row['releaseDiagnostics']=E.diagnostic(base,fixture)
                for name in (path.name for path in created):
                    systemctl('stop',name,check=False);wait(lambda name=name:C.drained(C.observe(name)))
                for path in created:
                    assert path.parent==H.SYSTEMD and path.name in names.values()
                    drop=Path(str(path)+'.d')
                    if drop.exists():
                        for item in drop.iterdir():
                            assert item in overlays or item.name in ('zz-ido-maintenance-'+plan['operationId']+'.conf','zz-0149-owner.conf')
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
                cleanup_code(fixture)
                if pipeline:P.cleanup(root,fixture)
                row['extraRestoreCleanup']=fixture.get('extraRestoreCleanup',[])
                if row['status']=='passed':assert not row['extraRestoreCleanup'],'OWNER_LEFT_RESTORE_CONTAINER'
                row['ownedDockerResourcesRemoved']=True
            except BaseException as error:
                clean=False;row.update(status='failed',cleanupError=str(error)[:400],cleanupErrorType=type(error).__name__)
            cases.append(row)
        if row['status']!='passed':break
    assert pin(cli.read_bytes())==source_pins['docker-cli'] and identity(cli.lstat())==cli_identity
    source_set.full()
    if release_user:E.account_remove(release_user)
    report_path=Path(json.loads((root/'fixture-exchange.json').read_bytes())['path'])/'linux-report.json'
    if clean:remove_tree(root)
    report=dict(format='ido-old-runtime-resource-integration-v1',status='passed' if clean and all(r['status']=='passed' for r in cases) else 'failed',
        cases=cases,cleanupConfirmed=clean and not root.exists(),realSystemd=True,realOriginalLeaseAndParentChildJournal=True,
        realSourceAndLoadedConfigurationChecks=True,productionSourceAuthority=False,originalOwnerSynthetic=True,serviceAccountUid=1000 if pipeline else 65534,templateHandoffIntegrated=True,newOwnerStartIntegrated=True,realPostgresServicesPerCase=2,
        actualDockerResourceIdentityAndAbsenceVerified=True,originalStopOnlyRecoveryExercised=True,
        applicationProcessesSynthetic=not pipeline,newServicesReal=bool(pipeline),sameOwnerPipelineIntegrated=bool(pipeline),sameOwnerReleaseIntegrated=bool(release_case),
        completeHostWriterClosure=False,fullServerFlowVerified=False,
        fixtureSourceChecks='full-hash-entry-before-owner-dispatch-exit;exact-file-and-parent-identity-every-guard',
        productionDatabaseWrites=0,syntheticDatabaseWritesPerformed=bool(pipeline),serverActions=0,deploymentReady=False)
    report_path.write_bytes(M.canonical(report))
    print(json.dumps(report,sort_keys=True),flush=True)
    if report['status']!='passed':raise SystemExit(1)


if __name__ == '__main__':
    if sys.platform=='win32':windows_main()
    else:
        if '__fixture_root__' not in globals():raise SystemExit('EXPLICIT_LOCAL_FIXTURE_REQUIRED')
        linux_main(__fixture_root__,__source_pins__,globals().get('__pipeline__',False),globals().get('__release_case__'))
