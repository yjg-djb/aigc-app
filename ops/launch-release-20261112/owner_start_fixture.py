"""Isolated local mainline test: public runtime volume, original DB owner, real IPC."""
import base64
import copy
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import secrets
import subprocess
import time
import uuid

from resource_fixture import canonical,sha,docker,IMAGE,CLI,load
import host_unit_control as H
import cooperative_unit_control as C
import maintenance_journal as M
import owner_unit_start as U
import maintenance_owner_channel as K

APP_IMAGE='sha256:0dd3149a06e4579a0d70d8fef9945636cd514005e7237deb27f9b67886f8dc4f'
IDENTITY_IMAGE='sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94'
TEST_LABEL='io.ido.launch0149-owner-start-test'


def with_input(args,data):
    env={k:v for k,v in os.environ.items() if not k.upper().startswith('DOCKER_')};env['WSL_INTEROP']='/run/WSL/1_interop'
    r=subprocess.run([CLI,'--context','desktop-linux',*args],input=data,stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=env,timeout=90)
    assert r.returncode==0,('FIXTURE_CODE_VOLUME',r.stderr[:120]);return r.stdout


def candidate(root,base,fixture,operation,names):
    source=root/'candidate';original=json.loads((source/'ai-deployment-manifest.json').read_bytes())
    identifier=uuid.uuid4().hex
    parent=Path('/opt');meta=parent.lstat()
    assert parent.is_dir() and not parent.is_symlink() and meta.st_uid==0 and not meta.st_mode&0o022
    local_parent=parent/('ido-owner-runtime-'+identifier);local_parent.mkdir(mode=0o755)
    (local_parent/'.owner').write_text(identifier);(local_parent/'.owner').chmod(0o400)
    target=local_parent/'runtime-tree';target.mkdir(mode=0o755)
    bridge_root=Path('/run')/('ido-maintenance-local-'+uuid.uuid4().hex)
    bridge_root.mkdir(mode=0o755)
    execution=fixture['executionId'];older=fixture['inputs'];data={}
    for name,pin in original['files'].items():
        raw=(source/name).read_bytes();assert len(raw)==pin['bytes'] and sha(raw)==pin['sha256']
        for old,new in ((original['destination'],str(target)),('34bcd68236c945dcaa6c181b1d505867',execution),
            ('/usr/bin/docker',str(root/'docker-cli')),('unix:///var/run/docker.sock','unix://'+str(bridge_root/'docker.sock')),
            ('/run/credentials/ido-mobile-candidate-v1.service','/run/credentials/'+names['main'])):
            raw=raw.replace(old.encode(),new.encode())
        if name.endswith('linux-state.py'):
            anchor=b'PARTS = ("var", "lib", "ido-mobile-candidate-v1")';assert raw.count(anchor)==1
            raw=raw.replace(anchor,('PARTS = '+repr(fixture['statePath'].parent.parts[1:])).encode())
        data[name.replace('34bcd68236c945dcaa6c181b1d505867',execution)]=raw
    template=json.loads(data['runtime/linux-runtime-template.json'])
    for role,service in template['compose']['services'].items():
        service['image']={'app-db':APP_IMAGE,'identity-db':IDENTITY_IMAGE}.get(role,service['image'] if fixture.get('pipeline') else IMAGE)
    for launcher in template['launchers']:
        matches=[name for name,pin in original['files'].items() if Path(name).name==launcher['name'] and pin['sha256']==launcher['sha256']];assert matches
        raw=data[matches[0].replace('34bcd68236c945dcaa6c181b1d505867',execution)];launcher.update(bytes=len(raw),sha256=sha(raw))
    data['runtime/linux-runtime-template.json']=canonical(template)
    if fixture.get('pipeline'):
        import owner_pipeline_fixture as P
        data=P.adapt(root,fixture,data,target,bridge_root)
    if fixture.get('release'):
        import owner_release_fixture as E
        data=E.shared_gate(fixture,data,target)
    pin=sha(data['runtime/linux-runtime-template.json'])
    for name in data:
        if name.endswith('.py'):data[name]=data[name].replace(original['newTemplateSha256'].encode(),pin.encode())
    plan=json.loads(data['runtime/staged-plan.json'])
    plan.update(operationId=operation,authoritySha256=fixture['authority'],runtimeDirectory=str(target),runtimeTemplateSha256=pin,
        baselineManifestSha256=older.pins['manifest'],baselineTemplateSha256=older.pins['template'])
    data['runtime/staged-plan.json']=canonical(plan)
    manifest=dict(destination=str(target),newTemplateSha256=pin,files={n:dict(bytes=len(b),sha256=sha(b)) for n,b in data.items()})
    data['ai-deployment-manifest.json']=canonical(manifest);assert len(data)==(118 if fixture.get('pipeline') else 116)
    for name,raw in data.items():
        path=target/name;path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(raw);path.chmod(0o444)
    (target/'admission').mkdir()
    if fixture.get('release'):E.mount_gate(fixture,target/'admission')
    program="""import base64,hashlib,json,pathlib,re,sys
p=json.load(sys.stdin);identifier=p['identifier'];assert re.fullmatch('[a-f0-9]{32}',identifier)
parent=pathlib.Path('/host-opt');assert parent.is_dir() and not parent.is_symlink()
root=parent/('ido-owner-runtime-'+identifier);root.mkdir(mode=0o755)
(root/'.owner').write_text(identifier);(root/'.owner').chmod(0o400)
tree=root/'runtime-tree';tree.mkdir(mode=0o755)
for name,encoded in p['files'].items():
 assert not name.startswith('/') and '..' not in name.split('/');path=tree/name;path.parent.mkdir(parents=True,exist_ok=True)
 path.write_bytes(base64.b64decode(encoded));path.chmod(0o444)
(tree/'admission').mkdir(mode=0o755)
print(json.dumps({n:hashlib.sha256((tree/n).read_bytes()).hexdigest() for n in p['files']},sort_keys=True))
"""
    fixture['codeRuntime']=dict(identifier=identifier,target=target,data=data,localParent=local_parent,bridgeRoot=bridge_root)
    observed=json.loads(with_input(['run','--rm','--pull=never','--network=none','--read-only','-i',
        '--mount','type=bind,src=/opt,dst=/host-opt',IMAGE,'python','-B','-c',program],
        canonical(dict(identifier=identifier,files={n:base64.b64encode(b).decode() for n,b in data.items()}))))
    assert observed=={n:sha(b) for n,b in data.items()}
    return type(older)(target,sha(data['ai-deployment-manifest.json']),pin)


def exercise(root,base,fixture,newer,names,journal,control,resources,source_ok,gate,scenario):
    bridge=None;server=None;transition=None;answer={}
    s=dict(operationId=journal.plan['operationId'],executionId=fixture['executionId'],authoritySha256=fixture['authority'],
        runtimeDirectory=str(newer.root),runtimePins=newer.pins,planSha256=sha(newer.files['runtime/staged-plan.json']),
        main=names['main'],recovery=names['recovery'],uid=fixture.get('ownerUid',65534),gid=fixture.get('ownerUid',65534),rootProcess=K.process(os.getpid()),endpoint=str(base/'owner.sock'))
    package=base/'entry';package.mkdir(mode=0o755);sources={}
    for name in ('staged_service_entry.py','maintenance_owner_channel.py'):
        raw=(root/name).read_bytes();(package/name).write_bytes(raw);(package/name).chmod(0o444);sources[name]=dict(bytes=len(raw),sha256=sha(raw))
    capsule=dict(format='ido-launch0149-owner-entry-v1',selection=s,sources=sources)
    if fixture.get('pipeline'):
        import owner_pipeline_fixture as P
        P.package(root,fixture,package,capsule,scenario)
    raw=canonical(capsule);H.new_file(package/'capsule.json',raw,0o444)
    command=['/usr/bin/python3','-I','-B',str(package/'staged_service_entry.py')]
    run=command+['run',str(package/'capsule.json'),sha(raw)];stop=command+['stop',str(package/'capsule.json'),sha(raw)]
    credential=base/'synthetic-runtime'
    H.new_file(credential,canonical(dict(format='ido-linux-runtime-credentials-v1',executionId=fixture['executionId'],
        secrets={k:secrets.token_hex(32) for k in ('CANDIDATE_APP_DB_PASSWORD','CANDIDATE_IDENTITY_DB_PASSWORD','CANDIDATE_A_PASSWORD','CANDIDATE_B_PASSWORD')})),0o400)
    extra_credentials=P.credentials(fixture,base) if fixture.get('pipeline') else ''
    main_raw=('[Unit]\nOnFailure=\nOnFailure='+names['recovery']+'\n[Service]\nType=exec\nExecStart=\nExecStart='+ ' '.join(run)+
        '\nExecStopPost=\nExecStopPost='+' '.join(stop)+'\nRestart=no\nKillMode=mixed\nWatchdogSec=300\nNotifyAccess=main\nRuntimeMaxSec=1800\n'
        'LoadCredential=\nLoadCredential=runtime:'+str(credential)+'\n'+extra_credentials+'StandardOutput=append:'+str(base/'service-results.jsonl')+'\nStandardError=null\n').encode()
    recovery_raw=('[Service]\nType=oneshot\nExecStart=\nExecStart='+' '.join(stop)+'\nExecStopPost=\nRestart=no\nWatchdogSec=0\n'
        'StandardOutput=append:'+str(base/'service-results.jsonl')+'\nStandardError=null\n').encode()
    files={str(H.SYSTEMD/(names[key]+'.d')/U.NAME):data for key,data in (('main',main_raw),('recovery',recovery_raw))}
    configs={row['name']:copy.deepcopy(row['configuration']) for row in control.contract['units'] if row['name'] in (names['main'],names['recovery'])}
    for key,argv in (('main',run),('recovery',stop)):
        cfg=configs[names[key]];cfg['DropInPaths']=sorted(cfg['DropInPaths']+[str(H.SYSTEMD/(names[key]+'.d')/U.NAME)],key=lambda x:Path(x).name)
        cfg['service'].update(Type='exec' if key=='main' else 'oneshot',ExecStart=[[argv[0],argv,False]],
            ExecStopPost=[[stop[0],stop,False]] if key=='main' else [],WatchdogUSec=300000000 if key=='main' else 0)
        if key=='main':cfg['OnFailure']=[names['recovery']];cfg['service']['KillMode']='mixed'
    selection=dict(format='ido-launch0149-owner-units-v1',operationId=s['operationId'],runtimePins=newer.pins,
        main=s['main'],recovery=s['recovery'],configurations=configs,filePins={p:sha(b) for p,b in files.items()})
    def guarded():
        assert source_ok() and not gate.exists();newer.recheck();return True
    transition=U.OwnerUnitStart(control,selection,files,authenticate=lambda a,b:a==selection and b==files and source_ok(),guard=guarded)
    def verify_ready(state):
        O=newer.modules['linux-docker'];plan=O.RUNTIME.render_template(s['executionId'],s['authoritySha256'])
        if fixture.get('pipeline'):
            assert {'app-db','identity-db'}<=set(state['resources']['container'])<=set(plan['compose']['services'])
        else:assert set(state['resources']['container'])=={'app-db','identity-db'} and set(state['resources']['network'])=={'app-data','identity-data'}
        assert state['pending'] is None
        networks={r:json.loads(docker(['network','inspect',i]))[0] for r,i in state['resources']['network'].items()}
        volumes={r:json.loads(docker(['volume','inspect',i]))[0] for r,i in state['resources']['volume'].items()}
        assert resources.volume_projection()==resources.volumes
        for role,ident in state['resources']['container'].items():
            if role not in ('app-db','identity-db'):continue
            value=json.loads(docker(['container','inspect',ident]))[0]
            image=json.loads(docker(['image','inspect',plan['compose']['services'][role]['image']]))[0]
            O.verify_container(value,plan,role,image,networks,volumes,running=True)
            assert value['State']['Health']['Status']=='healthy'
        return dict(databaseReady=True,databaseIds={r:state['resources']['container'][r] for r in ('app-db','identity-db')},volumeNames=state['resources']['volume'],
            runtimePins=newer.pins,mainPid=K.manager(names['main'])['MainPID'])
    try:
        completion=(lambda state:P.verify_completed(fixture,newer,state,server.ready)) if fixture.get('pipeline') else None
        server=K.RootControl(journal,s,authenticate=transition.verify,read_state=lambda:resources.read_state(newer),verify_ready=verify_ready,verify_completed=completion)
        B=load(root/'docker-stdio-bridge.py','selected_test_bridge')
        if not fixture.get('release'):
            bridge=B.Bridge(fixture['codeRuntime']['bridgeRoot']/'docker.sock');os.chown(bridge.path,s['uid'],s['gid'])
        t=journal.attempt('start-maintenance-db');journal.authorize_dispatch(t)
        transition.dispatch(t);server.enabled=True
        deadline=time.monotonic()+240
        while server.process is None:
            assert time.monotonic()<deadline and not server.failed,getattr(server,'last_error',None)
            server.serve_one()
        evidence=sha(canonical(server.process))
        journal.complete(t,'confirmed',evidence,lambda *_:transition.verify())
        t=journal.attempt('verify-maintenance-db');journal.authorize_dispatch(t)
        while server.ready is None:
            assert time.monotonic()<deadline and not server.failed,getattr(server,'last_error',None)
            server.serve_one()
        evidence=sha(canonical(server.ready));journal.complete(t,'confirmed',evidence,lambda *_:transition.verify() and verify_ready(resources.read_state(newer))==server.ready)
        answer.update(database=server.ready,requests=server.requests,parent=journal.snapshot(),mainFenceReleased=True,otherFencesRetained=True)
        if fixture.get('release'):
            import owner_release_fixture as E
            return E.continue_release(root,base,fixture,newer,names,journal,transition,server,source_ok,resources,answer)
        if fixture.get('pipeline'):
            deadline=time.monotonic()+1100
            cancel_sent=False
            while server.completed is None and not C.drained(C.observe(names['main'])):
                if scenario=='pipeline-cancel' and not cancel_sent:
                    target=P.cancel_ready(fixture)
                    if target:
                        H.command(['/usr/bin/systemctl','--no-pager','stop','--no-block','--',names['main']]);cancel_sent=True
                        answer.update(stopRequestedDuringBackup=True,cancellationTarget=target)
                assert time.monotonic()<deadline and (not server.failed or cancel_sent),getattr(server,'last_error',None)
                server.serve_one()
            answer['pipeline']=P.result(fixture,server,scenario)
        if scenario=='root-channel-loss':server.close();server=None
        else:H.command(['/usr/bin/systemctl','--no-pager','stop','--no-block','--',names['main']])
        deadline=time.monotonic()+(300 if fixture.get('pipeline') else 90)
        while not all(C.drained(C.observe(names[k])) for k in ('main','recovery')):
            assert time.monotonic()<deadline,'OWNER_STOP_TIMEOUT'
            if server is not None:server.serve_one()
            else:time.sleep(.05)
        after=resources.read_state(newer)
        assert after['status']=='stopped' and not after['resources']['container'] and not after['resources']['network']
        assert after['resources']['volume']==server_ready_volumes(answer)
        results=[json.loads(line) for line in (base/'service-results.jsonl').read_bytes().splitlines()]
        assert results and all(x['databaseStopConfirmed'] and x['attachmentsClosed'] for x in results),results
        answer.update(status='passed',databaseStopConfirmed=True,serviceResults=results,stopState=after)
        if fixture.get('pipeline'):
            P.check_stopped(fixture,answer,scenario)
    except BaseException as error:
        answer.update(status='failed',errorType=type(error).__name__,errorCode=str(error)[:300],mismatch=getattr(transition,'mismatch',None),
            channelError=getattr(server,'last_error',None))
        if (base/'service-results.jsonl').exists():answer['serviceResults']=[json.loads(x) for x in (base/'service-results.jsonl').read_bytes().splitlines()]
        if fixture.get('pipeline'):answer['pipelineDiagnostics']=P.diagnostics(fixture)
        # Keep the real Docker transport alive while original stop-only recovery
        # drains. A blocking systemctl call previously timed out at 30 s and
        # closed the bridge underneath ExecStopPost, masking the first failure.
        stop_failed_owner(base,fixture,names,journal,server,answer)
        if fixture.get('pipeline'):answer['pipelineDiagnostics']=P.diagnostics(fixture)
    finally:
        if server is not None:server.close()
        if (base/'owner.sock').exists():(base/'owner.sock').unlink()
        if bridge is not None:answer['bridge']=bridge.close()
    return answer


def stop_failed_owner(base,fixture,names,journal,server,answer):
    # Once armed, ExecStopPost owns close -> revoke -> owner stop. A SIGTERM
    # can interrupt an in-flight systemctl read in serve; the old fallback
    # must not stop the owner first while its public admission remains open.
    if fixture.get('release'):
        import owner_release_fixture as E
        if E.independent_stop_armed(base,fixture,journal.plan['operationId']):
            answer['independentGuardianStopPending']=True
            return
    try:
        H.command(['/usr/bin/systemctl','--no-pager','stop','--no-block','--',names['main'],names['recovery']])
        deadline=time.monotonic()+300
        while not all(C.drained(C.observe(names[k])) for k in ('main','recovery')):
            assert time.monotonic()<deadline,'FAILED_OWNER_STOP_TIMEOUT'
            if server is not None:server.serve_one()
            else:time.sleep(.05)
        answer['failedAttemptOwnerDrained']=True
    except Exception as stop_error:
        answer['failedAttemptOwnerDrained']=False
        answer['stopErrorType']=type(stop_error).__name__


def server_ready_volumes(answer):return answer['database']['volumeNames']


def cleanup_code(fixture):
    value=fixture.get('codeRuntime')
    if value is None:return
    target=value['target'];known=value['data']
    if fixture.get('release'):
        import owner_release_fixture as E
        E.unmount_gate(fixture)
    assert {p.relative_to(target).as_posix() for p in target.rglob('*') if p.is_file()}==set(known)
    for name,raw in known.items():
        path=target/name;assert path.is_file() and not path.is_symlink() and path.read_bytes()==raw;path.unlink()
    for path in sorted((p for p in target.rglob('*') if p.is_dir()),key=lambda p:len(p.parts),reverse=True):path.rmdir()
    target.rmdir()
    parent=value['localParent'];assert parent.parent==Path('/opt') and parent.name=='ido-owner-runtime-'+value['identifier']
    assert set(p.name for p in parent.iterdir())=={'.owner'} and (parent/'.owner').read_text()==value['identifier']
    (parent/'.owner').unlink();parent.rmdir()
    value['bridgeRoot'].rmdir()
    program="""import base64,json,pathlib,re,sys
p=json.load(sys.stdin);identifier=p['identifier'];assert re.fullmatch('[a-f0-9]{32}',identifier)
parent=pathlib.Path('/host-opt');root=parent/('ido-owner-runtime-'+identifier);tree=root/'runtime-tree'
assert root.parent==parent and root.is_dir() and not root.is_symlink() and root.stat().st_uid==0
assert set(n.name for n in root.iterdir())=={'.owner','runtime-tree'}
assert (root/'.owner').is_file() and not (root/'.owner').is_symlink() and (root/'.owner').read_text()==identifier
nodes=list(tree.rglob('*'));assert all(not n.is_symlink() and n.stat().st_uid==0 for n in [tree,*nodes])
assert {n.relative_to(tree).as_posix() for n in nodes if n.is_file()}==set(p['files'])
for name,encoded in p['files'].items():assert (tree/name).read_bytes()==base64.b64decode(encoded)
for name in p['files']:(tree/name).unlink()
for n in sorted([n for n in nodes if n.is_dir()],key=lambda n:len(n.parts),reverse=True):n.rmdir()
tree.rmdir();(root/'.owner').unlink();root.rmdir();print(json.dumps(dict(directoryRemoved=True)))
"""
    result=json.loads(with_input(['run','--rm','--pull=never','--network=none','--read-only','-i',
        '--mount','type=bind,src=/opt,dst=/host-opt',IMAGE,'python','-B','-c',program],
        canonical(dict(identifier=value['identifier'],files={n:base64.b64encode(b).decode() for n,b in known.items()}))))
    assert result==dict(directoryRemoved=True)
