"""Local composition of old stop, handoff, same-owner backups, 0149 and services.

No source-volume helper database, API response rewrite, production credential,
paid endpoint or service deployment. Old processes and external providers are
explicit fixtures; the new owner, SQL, backup, TLS and six services are real.
"""
import base64
import hashlib
import importlib.util
import ipaddress
import json
import os
from pathlib import Path
import secrets
import stat
import uuid

from resource_fixture import canonical,sha,docker,load

CRYPTO_IMAGE='sha256:090187528e6abd8958f0c658590f8dea69bfbd17186eccbb13b0a75f06b224fe'
ORIGINAL='34bcd68236c945dcaa6c181b1d505867'


def sources(repository,modules):
    R=load(modules/'test_real_services.py','pipeline_sources')
    values=R.sources(repository,modules)
    values.update({name:modules/name for name in ('owner_pipeline_fixture.py','owner_pipeline_maintenance.py',
        'production_business_continuation.py','test_maintenance_backup_linux.py','maintenance_backup.py','maintenance_migration.py','migration-control.mjs')})
    values['backup-engine.py']=repository/'.tmp/creation-display-release-20261111-v1/sealed/management/backup-rehearsal.py'
    values['daily-engine.py']=repository/'ops/database-backup-20261109/backup.py'
    for name in ('0002_creative_profiles.sql','0003_durable_creative_tasks.sql','0005_model_invocation_allowances.sql'):
        values[name]=repository/'ido-ai-engine/backend/migrations'/name
    return values


def remote(root,identifier,action):
    from owner_start_fixture import with_input
    raw=(root/'test_real_services.py').read_bytes()
    payload=dict(source=base64.b64encode(raw).decode(),identifier=identifier,action=action,
        public={name:base64.b64encode((root/name).read_bytes()).decode() for name in ('real-services-provider.mjs','real-services-dns.cjs')})
    code="""import base64,json,pathlib,sys
p=json.load(sys.stdin)
for name,raw in p['public'].items():(pathlib.Path('/ops')/name).write_bytes(base64.b64decode(raw))
g={'__name__':'explicit_fixture'};exec(compile(base64.b64decode(p['source']),'/ops/test_real_services.py','exec'),g)
if p['action']=='provision':g['provision_linux'](p['identifier'])
elif p['action']=='cleanup':g['cleanup_linux'](p['identifier']);print('{}')
elif p['action']=='copy':
 root=pathlib.Path('/host-opt')/('ido-services-test-'+p['identifier'])/'external'
 print(json.dumps({n:base64.b64encode((root/n).read_bytes()).decode() for n in ('tls.json','public/ca.pem','public/fixture-dns.cjs')}))
else:raise ValueError('UNKNOWN_ACTION')
"""
    return json.loads(with_input(['run','--rm','--pull=never','--network=none','--read-only','-i',
        '--mount','type=bind,src=/opt,dst=/host-opt','--tmpfs','/ops:rw,nosuid,nodev,size=2m',
        CRYPTO_IMAGE,'python','-B','-c',code],canonical(payload)))


def prepare(root,base):
    import resource_fixture as F
    identifier=uuid.uuid4().hex
    external=dict(paths={role:'/opt/ido-services-test-'+identifier+'/'+role for role in ('external','journal')},identifier=identifier)
    external.update(remote(root,identifier,'provision'))
    try:
        copied=remote(root,identifier,'copy')
        # Only synthetic test TLS crosses to WSL's systemd LoadCredential input.
        local=Path('/opt')/('ido-services-test-'+identifier);local.mkdir(mode=0o755)
        (local/'.fixture-owner').write_text(identifier);(local/'.fixture-owner').chmod(0o400)
        tls=local/'tls.json';tls.write_bytes(base64.b64decode(copied['tls.json']));tls.chmod(0o400)
        fixture=F.prepare(root,base,'success',execution=identifier,authority=external['authority'])
        fixture.update(pipeline=True,external=external,pipelineRoot=local,
            publicFixtureBytes={name:base64.b64decode(copied['public/'+name]) for name in ('ca.pem','fixture-dns.cjs')})
        return fixture
    except BaseException:
        remote(root,identifier,'cleanup')
        raise


def adapt(root,fixture,data,target,bridge_root):
    R=load(root/'test_real_services.py','pipeline_real_services')
    identifier=fixture['executionId']
    data={n:b.replace(('ido_mobile_candidate_'+identifier).encode(),('ido_mobile_candidate_'+ORIGINAL).encode()) for n,b in data.items()}
    config=dict(fixtureOnly=True,executionId=identifier,root=str(target),stateDirectory=str(fixture['statePath'].parent),
        _publicFixtureBytes=fixture['publicFixtureBytes'],dockerTransport=[str(root/'docker-cli'),'--host','unix://'+str(bridge_root/'docker.sock')])
    data,config=R.adapt(data,config,fixture['external'],'success')
    data.pop('ai-deployment-manifest.json')
    fixture['pipelineConfig']=config
    return data


def package(root,fixture,destination,capsule,scenario):
    config=dict(fixture['pipelineConfig']);config['migrationCase']='lost-ack' if scenario=='pipeline-lost-ack' else 'success'
    source_names=json.loads((root/'pipeline-source-names.json').read_bytes())
    raw={name:(root/name).read_bytes() for name in source_names if name not in ('owner_pipeline_fixture.py','owner_pipeline_maintenance.py')}
    state=str(fixture['statePath'].parent)
    # Explicit fixture path mapping only; pin the resulting bytes in the capsule.
    for name in ('test_maintenance_backup_linux.py','test_real_services.py','test_policy_admission.py'):
        raw[name]=raw[name].replace(b'/backup-inputs',str(destination).encode()).replace(b'/var/lib/ido-mobile-candidate-v1',state.encode())
    if fixture.get('release'):config['release']=fixture['release']
    if fixture.get('release'):
        assert {'root_runtime_control.py','release_activation.py','maintenance_backup.py','deployment_lease.py','staged-protocol.py'}<=set(raw),'RELEASE_PACKAGE_DEPENDENCIES'
    config['backupSourcePins']={name:dict(sha256=sha(value)) for name,value in raw.items()}
    raw['pipeline-config.json']=canonical(config)
    raw['selected_maintenance.py']=(root/('owner_release_maintenance.py' if fixture.get('release') else 'owner_pipeline_maintenance.py')).read_bytes()
    for name,value in raw.items():
        path=destination/name;path.write_bytes(value);path.chmod(0o444)
        capsule['sources'][name]=dict(bytes=len(value),sha256=sha(value))
    capsule.update(format='ido-launch0149-owner-entry-v2',maintenance='selected_maintenance.py')
    fixture['pipelineCapsule']=capsule


def credentials(fixture,base):
    value=dict(format='ido-ai-credentials-v1',executionId=fixture['executionId'],secrets=dict(
        ALIYUN_ACCESS_KEY_ID='LTAIsynthetic000000',ALIYUN_SECRET_ACCESS_KEY=secrets.token_hex(16),
        ARK_API_KEY=secrets.token_hex(16),AGENT_SERVICE_TOKEN=secrets.token_hex(32)))
    ai=base/'synthetic-ai';ai.write_bytes(canonical(value));ai.chmod(0o400)
    return 'LoadCredential=ai:'+str(ai)+'\nLoadCredential=tls:'+str(fixture['pipelineRoot']/'tls.json')+'\n'


def read_private(path,limit=131072,uid=65534):
    m=path.lstat();assert stat.S_ISREG(m.st_mode) and m.st_uid==uid and stat.S_IMODE(m.st_mode)==0o400 and m.st_nlink==1 and 0<m.st_size<=limit
    raw=path.read_bytes();assert len(raw)==m.st_size
    after=path.lstat();assert (m.st_ino,m.st_size,m.st_mtime_ns,m.st_ctime_ns)==(after.st_ino,after.st_size,after.st_mtime_ns,after.st_ctime_ns)
    return raw


def verify_completed(fixture,inputs,state,ready):
    config=fixture['pipelineConfig'];directory=fixture['statePath'].parent
    def read_private(path,limit=131072):return globals()['read_private'](path,limit,uid=fixture.get('ownerUid',65534))
    result=json.loads(read_private(directory/'pipeline-result.json'))
    assert result['ownerPid']==int(ready['mainPid']) and result['sameRunnerOwner'] and result['servicesReadyBeforeStop']
    backup=read_private(directory/'backup-test/good/receipt.json');b=json.loads(backup)
    migration=read_private(directory/('launch0149-migration-'+result['ownerOperation'])/'verified.json');m=json.loads(migration)
    assert m['operationId']==result['ownerOperation']==fixture['pipelineCapsule']['selection']['operationId']
    assert result['backup']==b and m=={k:v for k,v in result['migration'].items() if k!='replayRefusedBeforeDispatch'}
    assert m['backupReceiptSha256']==sha(backup) and m['readback']['ledgerRows']==137
    assert m['databaseIds']==ready['databaseIds']
    for name in ('app','identity'):
        row=b['databases'][name]
        assert row['containerId']==ready['databaseIds'][name+'-db'] and row['restoreVerified']
        assert sha(read_private(directory/'backup-test/good'/row['dumpFile'],134217756))==row['sealedSha256']
    D=inputs.modules['linux-docker'];plan=D.RUNTIME.render_template(fixture['executionId'],fixture['authority'])
    assert state['status']=='ready' and state['pending'] is None and set(state['resources']['container'])==set(plan['compose']['services'])
    networks={role:json.loads(docker(['network','inspect',ident]))[0] for role,ident in state['resources']['network'].items()}
    volumes={role:json.loads(docker(['volume','inspect',ident]))[0] for role,ident in state['resources']['volume'].items()}
    # Edge address affects the original effective API/Agent proxy expectations.
    edge=json.loads(docker(['container','inspect',state['resources']['container']['edge']]))[0]
    # verified_edge_address is a STARTUP check whose allowed member set contains
    # only edge. At completion, independently verify every expected member.
    network=networks['backend'];endpoint=edge['NetworkSettings']['Networks'][network['Name']]
    proxy=D.RUNTIME.proxy_address(endpoint['IPAddress'])
    member=network['Containers'][edge['Id']]
    assert member['Name']==plan['compose']['services']['edge']['container_name']
    assert member['IPv4Address']==proxy+'/'+str(endpoint['IPPrefixLen'])
    subnet=ipaddress.IPv4Network(network['IPAM']['Config'][0]['Subnet'])
    assert ipaddress.IPv4Address(proxy) in subnet and endpoint['IPPrefixLen']==subnet.prefixlen
    plan=D.RUNTIME.build_runtime_plan(fixture['executionId'],proxy,fixture['authority'])
    for role,value in networks.items():
        members={ident:plan['compose']['services'][service]['container_name']
            for service,ident in state['resources']['container'].items() if role in plan['compose']['services'][service]['networks']}
        D.verify_network(value,plan['networks'][role],members)
    for role,value in volumes.items():D.verify_volume(value,plan['volumes'][role])
    for role,ident in state['resources']['container'].items():
        actual=json.loads(docker(['container','inspect',ident]))[0]
        image=json.loads(docker(['image','inspect',plan['compose']['services'][role]['image']]))[0]
        D.verify_container(actual,plan,role,image,networks,volumes,running=True)
        if role.endswith('-db'):assert actual['State']['Health']['Status']=='healthy'
    app=ready['databaseIds']['app-db'];env=plan['compose']['services']['app-db']['environment']
    count=docker(['exec',app,'psql','-X','-qAt','-U',env['POSTGRES_USER'],'-d',env['POSTGRES_DB'],'-c','SELECT count(*) FROM app_schema_migrations']).strip()
    assert count==b'137'
    return dict(maintenanceVerified=True,backupReceiptSha256=sha(backup),migrationReceiptSha256=sha(migration),
        databaseIds=ready['databaseIds'],containerIds=state['resources']['container'],actualLedgerRows=137,
        ownerPid=result['ownerPid'],sameRunnerOwner=True,admissionOpened=False,fixtureOnly=True)


def diagnostics(fixture):
    directory=fixture['statePath'].parent;out={}
    for path in directory.glob('pipeline-result.json'):out['pipeline']=json.loads(path.read_bytes())
    for folder in directory.glob('launch0149-migration-*'):
        out['migrationFiles']=sorted(p.name for p in folder.iterdir())
        if (folder/'failure.json').exists():out['failure']=json.loads((folder/'failure.json').read_bytes())
    out['backupFiles']={p.name:sha(p.read_bytes()) for p in (directory/'backup-test/good').glob('*') if p.is_file()}
    out['restoreIntents']=[json.loads(p.read_bytes()) for p in (directory/'backup-test/good').glob('*-restore-intent.json')]
    out['verifiedDatabases']={p.name:json.loads(p.read_bytes()) for p in (directory/'backup-test/good').glob('*-verified.json')}
    return out


def cancel_ready(fixture):
    path=fixture['statePath'].parent/'backup-test/good/app-restore-intent.json'
    if not path.exists():return None
    intent=json.loads(read_private(path));name=intent['name']
    assert name=='ido-management-restore-'+intent['label']+'-app'
    found=docker(['container','ls','-aq','--filter','name=^/'+name+'$']).decode().strip()
    if not found:return None
    value=json.loads(docker(['container','inspect',found]))[0]
    assert value['Name']=='/'+name and value['Image']==intent['image']
    assert value['Config']['Labels']['io.ido.management-backup-rehearsal']==intent['label']
    assert value['HostConfig']['NetworkMode']=='none' and not value['HostConfig']['Binds']
    return dict(containerId=found,name=name) if value['State']['Running'] else None


def result(fixture,server,scenario):
    observation=diagnostics(fixture)
    if scenario=='pipeline-success':
        assert server.completed is not None,observation
        return dict(rootVerified=server.completed,report=observation['pipeline'])
    if scenario=='pipeline-cancel':
        assert server.continuation and server.completed is None
        assert observation['pipeline']['status']=='failed' and observation['pipeline']['code']=='STAGED_CANCELLED',observation
        assert not observation.get('migrationFiles') and 'receipt.json' not in observation['backupFiles']
        return dict(outcome='cancelled-during-backup',migrationDispatched=False,servicesPromoted=False,**observation)
    assert server.continuation and server.completed is None and not server.failed,observation
    assert observation['pipeline']['status']=='failed' and observation['pipeline']['code']=='PIPELINE_MIGRATION_OUTCOME_UNKNOWN'
    evidence=observation['pipeline']['migrationEvidence']
    assert evidence['readOnlyReadback']['ledgerRows']==137 and evidence['replayRefusedBeforeDispatch']
    assert observation['failure']['outcome']=='unknown' and observation['failure']['automaticRetry'] is False
    assert 'dispatch.json' in observation['migrationFiles'] and 'verified.json' not in observation['migrationFiles']
    return dict(outcome='unknown',automaticReplay=False,servicesPromoted=False,**observation)


def check_stopped(fixture,answer,scenario):
    main=answer['serviceResults'][0]
    assert main['status'].startswith('staged-runner-'),'MAIN_WAS_FORCIBLY_KILLED'
    assert main['ownerOperationFailed']==(scenario=='pipeline-lost-ack'),main
    assert main['databaseStopConfirmed'] and main['attachmentsClosed']


def cleanup(root,fixture):
    # Explicit test cleanup must include a restore whose owner was SIGKILLed;
    # it is separate evidence and never counts as successful owner recovery.
    for intent in diagnostics(fixture)['restoreIntents']:
        name=intent['name'];run=intent['label']
        assert name in ('ido-management-restore-'+run+'-app','ido-management-restore-'+run+'-identity')
        found=docker(['container','ls','-aq','--filter','name=^/'+name+'$']).decode().strip()
        if found:
            value=json.loads(docker(['container','inspect',found]))[0];host=value['HostConfig']
            assert value['Name']=='/'+name and value['Image']==intent['image']
            assert value['Config']['Labels']['io.ido.management-backup-rehearsal']==run
            assert host['NetworkMode']=='none' and not host['Binds'] and not host['PortBindings']
            assert set(host['Tmpfs'])=={'/var/lib/postgresql/data','/var/run/postgresql','/tmp'}
            docker(['container','rm','-f',found])
            fixture.setdefault('extraRestoreCleanup',[]).append(name)
        assert not docker(['container','ls','-aq','--filter','name=^/'+name+'$']).strip()
    remote(root,fixture['executionId'],'cleanup')
    path=fixture['pipelineRoot'];assert path.parent==Path('/opt') and path.name=='ido-services-test-'+fixture['executionId']
    assert (path/'.fixture-owner').read_text()==fixture['executionId'] and set(p.name for p in path.iterdir())=={'.fixture-owner','tls.json'}
    for item in path.iterdir():assert item.is_file() and not item.is_symlink() and item.stat().st_uid==0;item.unlink()
    path.rmdir()
