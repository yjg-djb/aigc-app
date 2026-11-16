"""Explicit local Docker Linux lifecycle regression; never a server executor.

Run --local on Windows with cached images and desktop-linux npipe only. It
creates random synthetic resources, uses original startup/state/credential code,
and records proof under .tmp. No production IDs, volumes, credentials or network.
"""
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import sys
import tarfile
import time
import uuid

PYTHON_IMAGE = 'sha256:a6e34c598f2467ed0e9a8d349809fcd8b5c603269512df273a0bb1784edc11b1'
APP_IMAGE = 'sha256:0dd3149a06e4579a0d70d8fef9945636cd514005e7237deb27f9b67886f8dc4f'
IDENTITY_IMAGE = 'sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94'
ORIGINAL_ID = '34bcd68236c945dcaa6c181b1d505867'
AUTHORITY = '9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6'
LABEL = 'io.ido.launch0149-staged-test'


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode('ascii')


def sha(data):
    return hashlib.sha256(data).hexdigest()


def load(path):
    spec = importlib.util.spec_from_file_location('test_staged_owner', path)
    value = importlib.util.module_from_spec(spec); spec.loader.exec_module(value)
    return value


def fixture(source, identifier, destination, *, promotion=False, migration=False):
    old = json.loads((source / 'ai-deployment-manifest.json').read_bytes())
    replacements = [(ORIGINAL_ID.encode(), identifier.encode()), (old['destination'].encode(), destination.encode()),
                    (b'sha256:77cd1f6423f3d87f6e237aaaef44684bca94fa95c71f000aac945cb64dec6d0b', APP_IMAGE.encode())]
    data = {}
    for name in old['files']:
        raw = (source / name).read_bytes()
        new_name = name.replace(ORIGINAL_ID, identifier)
        for before, after in replacements:
            raw = raw.replace(before, after)
        if migration:
            # Real operator module pins the database NAME. All containers,
            # networks and source volumes remain this run's random UUID.
            raw=raw.replace(('ido_mobile_candidate_'+identifier).encode(),('ido_mobile_candidate_'+ORIGINAL_ID).encode())
        data[new_name] = raw
    template = json.loads(data['runtime/linux-runtime-template.json'])
    for row in template['launchers']:
        names = [name for name,pin in old['files'].items() if Path(name).name == row['name'] and pin['sha256'] == row['sha256']]
        assert names, row['name']
        raw = data[names[0].replace(ORIGINAL_ID, identifier)]
        row.update(bytes=len(raw), sha256=sha(raw))
    if promotion:
        # Four explicitly synthetic long-running services. The two original DB
        # launchers, original resource verifier, journal and Attachment stay real.
        script=b'#!/bin/sh\nset -eu\ncat >/dev/null\nexec sleep 1200\n'
        name='release/'+identifier+'/promotion-fixture.sh'
        data[name]=script
        template['launchers'].append(dict(name='promotion-fixture.sh',bytes=len(script),sha256=sha(script)))
        for role in ('edge','identity','agent','api'):
            service=template['compose']['services'][role]
            service.update(image=PYTHON_IMAGE,entrypoint=['/bin/sh','/promotion-fixture.sh'],command=[role],environment={},ports=[],
                volumes=[dict(type='bind',source=destination+'/'+name,target='/promotion-fixture.sh',read_only=True,bind={'create_host_path':False})])
            service.pop('healthcheck',None)
        for value in template['networks'].values():value['internal']=True
    template_raw = canonical(template); template_sha = sha(template_raw)
    data['runtime/linux-runtime-template.json'] = template_raw
    for name in data:
        if name.endswith('.py'):
            data[name] = data[name].replace(old['newTemplateSha256'].encode(), template_sha.encode())
    manifest = dict(destination=destination, newTemplateSha256=template_sha,
                    files={name:dict(bytes=len(raw),sha256=sha(raw)) for name,raw in data.items()})
    raw = canonical(manifest); data['ai-deployment-manifest.json'] = raw
    return data, dict(executionId=identifier, authority=AUTHORITY, root=destination,
                      manifestSha256=sha(raw), templateSha256=template_sha,
                      fixtureOnly=True, productionEvidence=False,promotionFixture=promotion)


def local_runner(*, promotion=False, database_observation=False, backup_dependencies=None, migration_case=None, services_case=None):
    assert sys.platform == 'win32', 'Explicit desktop-linux Windows test runner required'
    modules = Path(__file__).resolve().parent
    helper = load(modules/'staged-test-fixture.py')
    # No artifact or Docker resource is created until the pinned historical
    # baseline, ledger and all actual generation modules have been read/checked.
    prepared = helper.prepare(modules)
    backup_sources={};controller_image=PYTHON_IMAGE
    if backup_dependencies is not None:
        repository=Path(__file__).resolve().parents[2]
        dependency_path=Path(backup_dependencies).resolve(strict=True)
        assert dependency_path.is_relative_to(repository/'.tmp')
        dependencies=json.loads(dependency_path.read_bytes())
        assert dependencies['status']=='local-test-dependencies-built' and dependencies['productionImage'] is False
        controller_image=dependencies['image']
        for name,path in {
            'backup-engine.py':repository/'.tmp/creation-display-release-20261111-v1/sealed/management/backup-rehearsal.py',
            'daily-engine.py':repository/'ops/database-backup-20261109/backup.py',
            'production_business_continuation.py':modules/'production_business_continuation.py',
            'maintenance_migration.py':modules/'maintenance_migration.py',
            'maintenance_backup.py':modules/'maintenance_backup.py',
            'test_maintenance_backup_linux.py':modules/'test_maintenance_backup_linux.py',
        }.items():backup_sources[name]=dict(path=str(path),sha256=sha(path.read_bytes()))
        if migration_case is not None:
            assert migration_case in ('success','lost-ack')
            for name,path in {
                'maintenance_migration.py':modules/'maintenance_migration.py',
                'migration-control.mjs':modules/'migration-control.mjs',
                **{name:repository/'ido-ai-engine/backend/migrations'/name for name in
                   ('0002_creative_profiles.sql','0003_durable_creative_tasks.sql','0005_model_invocation_allowances.sql')},
            }.items():backup_sources[name]=dict(path=str(path),sha256=sha(path.read_bytes()))
    real_services=load(modules/'test_real_services.py') if services_case else None
    if real_services:
        assert migration_case=='success' and backup_dependencies
        for name,path in real_services.sources(repository,modules).items():
            backup_sources[name]=dict(path=str(path),sha256=sha(path.read_bytes()))
    run = Path(__file__).resolve().parents[2]/'.tmp'/('staged-owner-linux-' + uuid.uuid4().hex)
    run.mkdir(parents=True, exist_ok=False)
    source = helper.write_tree(prepared, run)
    source_pins={name:sha((modules/name).read_bytes()) for name in
                 ('staged-owner.py','staged-protocol.py','staged-runner.py','test_staged_owner_linux.py')}
    identifier = uuid.uuid4().hex
    prefix = 'ido-staged-test-' + identifier
    created = {'containers': [], 'volumes': []}
    def docker(args, *, data=None, timeout=120, check=True):
        result = subprocess.run(['docker','--context','desktop-linux',*args],input=data,capture_output=True,timeout=timeout,env={k:v for k,v in os.environ.items() if not k.upper().startswith('DOCKER_')})
        if check and result.returncode:
            raise RuntimeError('TEST_DOCKER_FAILURE ' + str(args[:2]) + ' ' + result.stderr.decode(errors='replace')[:2000])
        return result
    context = json.loads(docker(['context','inspect','desktop-linux']).stdout)[0]
    assert context['Endpoints']['docker']['Host'] == 'npipe:////./pipe/dockerDesktopLinuxEngine'
    for image in (PYTHON_IMAGE, APP_IMAGE, IDENTITY_IMAGE,controller_image):
        assert json.loads(docker(['image','inspect',image]).stdout)[0]['Id'] == image
    cli_image = json.loads(docker(['image','inspect','docker:27.5.1-cli']).stdout)[0]['Id']
    cli = run / 'docker'
    runtime_volume = prefix + '-runtime'
    controller_name = prefix + '-controller'
    try:
        container = docker(['container','create','--pull=never','--network','none','--name',prefix+'-cli',
                            '--label',LABEL+'='+identifier,'--entrypoint','/bin/true',cli_image]).stdout.decode().strip()
        created['containers'].append(container)
        docker(['container','cp',container+':/usr/local/bin/docker',str(cli)])
        docker(['container','rm',container]); created['containers'].remove(container)
        mountpoint = '/opt/' + prefix + '/runtime-tree'
        assert identifier != ORIGINAL_ID
        assert sha((source/'ai-deployment-manifest.json').read_bytes()) == prepared['derivedPins']['manifest']
        data, config = fixture(source,identifier,mountpoint,promotion=promotion,migration=migration_case is not None)
        if real_services:
            external=real_services.provision(docker,modules,controller_image,identifier,created)
            public=docker(['run','--rm','--pull=never','--network','none','--read-only',
                '--mount','type=bind,src='+external['paths']['external']+',dst=/external,readonly',
                controller_image,'python','-c',"import json,pathlib;print(json.dumps({n:(pathlib.Path('/external/public')/n).read_text() for n in ('ca.pem','fixture-dns.cjs')}))"])
            config['_publicFixtureBytes']={n:v.encode() for n,v in json.loads(public.stdout).items()}
            data,config=real_services.adapt(data,config,external,services_case)
            for role in ('api','agent','app-db','identity','edge'):
                image=json.loads(data['runtime/linux-runtime-template.json'])['compose']['services'][role]['image']
                assert json.loads(docker(['image','inspect',image]).stdout)[0]['Id']==image
            # Only original fixed loopback port; refuse a collision before startup.
            docker(['run','--rm','--pull=never','--network','host',controller_image,'python','-c',
                "import socket;s=socket.socket();s.bind(('127.0.0.1',18443));s.close()"])

        config['databaseObservationFixture']=database_observation
        if backup_dependencies is not None:
            config['backupFixture']=True;config['backupSourcePins']=backup_sources;config['backupDependencies']=dependencies
            config['migrationCase']=migration_case
            (run/'backup-inputs').mkdir()
            for name,entry in backup_sources.items():
                raw=Path(entry['path']).read_bytes();assert sha(raw)==entry['sha256']
                (run/'backup-inputs'/name).write_bytes(raw)
        (run/'fixture.json').write_bytes(canonical(config))
        archive = io.BytesIO()
        with tarfile.open(fileobj=archive,mode='w') as output:
            for name, raw in data.items():
                item=tarfile.TarInfo(name); item.size=len(raw); item.mode=0o444
                output.addfile(item,io.BytesIO(raw))
        # A random Linux VM path is created only after an exclusive mkdir under
        # /opt. The root-owned test marker and exact byte inventory authorize only
        # this run's later cleanup; no rmtree, globs, prune or arbitrary directories.
        prepare = """import hashlib,io,json,os,pathlib,sys,tarfile
root=pathlib.Path('/host-opt')/sys.argv[1]
assert root.name.startswith('ido-staged-test-') and len(root.name)==48
root.mkdir(mode=0o755,exist_ok=False)
marker=root/'.fixture-owner.json'
with marker.open('xb') as stream:stream.write(json.dumps({'id':sys.argv[2],'files':{}}).encode())
files={}
(root/'runtime-tree').mkdir(mode=0o755)
with tarfile.open(fileobj=io.BytesIO(sys.stdin.buffer.read()),mode='r:') as archive:
 for item in archive:
  assert item.isfile() and not item.name.startswith('/') and '..' not in item.name.split('/') and item.name!=marker.name
  path=root/'runtime-tree'/item.name;path.parent.mkdir(parents=True,exist_ok=True)
  raw=archive.extractfile(item).read()
  with path.open('xb') as stream:stream.write(raw)
  path.chmod(0o444);files['runtime-tree/'+item.name]=hashlib.sha256(raw).hexdigest()
(root/'runtime-tree'/'admission').mkdir(mode=0o755)
marker.write_text(json.dumps({'id':sys.argv[2],'files':files}));marker.chmod(0o400)
for path in root.rglob('*'):
 if path.is_dir():path.chmod(0o755)
"""
        docker(['run','--rm','--pull=never','--network','none','-i','--mount','type=bind,src=/opt,dst=/host-opt',
                PYTHON_IMAGE,'python','-B','-c',prepare,prefix,identifier],data=archive.getvalue())
        template=json.loads(data['runtime/linux-runtime-template.json'])
        for row in template['volumes'].values():
            args=['volume','create','--driver','local','--label',LABEL+'='+identifier]
            # Original exact verifier rejects extra labels, so fixture cleanup uses
            # both immutable random names and original deployment labels instead.
            args=['volume','create','--driver','local']
            for key,value in row['labels'].items():args += ['--label',key+'='+value]
            docker([*args,row['name']]);created['volumes'].append(row['name'])
        args=['run','--rm','--pull=never','--network','host' if real_services else 'none','--name',controller_name,'--label',LABEL+'='+identifier,
              '--read-only','--pids-limit','256','--memory','768m','--security-opt','no-new-privileges',
              '--tmpfs','/tmp:rw,nosuid,nodev,mode=1777','--tmpfs','/run:rw,nosuid,nodev,mode=755',
              '--tmpfs','/var/lib/ido-mobile-candidate-v1:rw,nosuid,nodev,mode=700',
              '--mount','type=bind,src='+str(cli)+',dst=/usr/bin/docker,readonly',
              '--mount','type=bind,src='+str(modules)+',dst=/ops,readonly',
              '--mount','type=bind,src='+str(run/'fixture.json')+',dst=/fixture.json,readonly',
              '--mount','type=bind,src='+mountpoint+',dst='+mountpoint+',readonly',
              '--mount','type=bind,src=/var/run/docker.sock,dst=/var/run/docker.sock',
              *(['--mount','type=bind,src='+str(run/'backup-inputs')+',dst=/backup-inputs,readonly'] if backup_dependencies else []),
              *(['--mount','type=bind,src='+external['paths']['external']+',dst=/external,readonly'] if real_services else []),
              controller_image,'python','-B','/ops/test_staged_owner_linux.py','--linux']
        result=docker(args,timeout=900 if real_services else 600,check=False)
        (run/'stdout.txt').write_bytes(result.stdout);(run/'stderr.txt').write_bytes(result.stderr)
        assert result.returncode == 0, result.stderr.decode(errors='replace')[-7000:]
        proof=json.loads(result.stdout)
        assert source_pins=={name:sha((modules/name).read_bytes()) for name in source_pins}, 'Test sources changed during run'
        helper.recheck(prepared['sourcePins'])
        for entry in backup_sources.values():assert sha(Path(entry['path']).read_bytes())==entry['sha256']
        if backup_sources:proof.update(backupSourcePins=backup_sources,backupTestDependencies=dependencies)
        proof.update(localDockerContext='desktop-linux',sourceFixtureOnly=True,productionEvidence=False,
                     ownerSha256=sha((modules/'staged-owner.py').read_bytes()),
                     protocolSha256=sha((modules/'staged-protocol.py').read_bytes()),
                     runnerSha256=sha((modules/'staged-runner.py').read_bytes()),
                     runtimeFixtureFiles=len(data), runtimeFixtureManifestSha256=config['manifestSha256'],
                     generatedInputEvidenceSha256=sha((run/'fixture-generation.json').read_bytes()),
                     generationSourcePins=prepared['sourcePins'],
                     testSha256=sha(Path(__file__).read_bytes()))
        (run/'proof.json').write_bytes(canonical(proof))
        print(json.dumps(dict(evidence=str(run/'proof.json'),**proof),indent=2))
    finally:
        # Delete only this run's random, label-matched isolated resources. Never
        # discover production resources or perform generic prune operations.
        containers=[json.loads(line) for line in docker(['container','ls','-a','--no-trunc','--format','{{json .}}']).stdout.splitlines()]
        for row in containers:
            name=row['Names']
            if name.startswith(prefix) or name.startswith('ido-mobile-candidate-v1-'+identifier+'-'):
                item=json.loads(docker(['container','inspect',row['ID']]).stdout)[0]
                labels=item['Config'].get('Labels') or {}
                assert labels.get(LABEL)==identifier or labels.get('io.ido.mobile-candidate-deployment')==identifier
                docker(['container','rm','-f',item['Id']])
        for role in ('edge','backend','ai-egress','app-data','identity-data'):
            name='ido-mobile-candidate-v1-'+identifier+'-'+role
            result=docker(['network','inspect',name],check=False)
            if result.returncode==0:
                item=json.loads(result.stdout)[0];assert item['Labels']['io.ido.mobile-candidate-deployment']==identifier
                assert not item['Containers'];docker(['network','rm',item['Id']])
        if 'mountpoint' in locals():
            cleanup="""import hashlib,json,os,pathlib,stat,sys
root=pathlib.Path('/host-opt')/sys.argv[1];marker=root/'.fixture-owner.json'
assert root.name=='ido-staged-test-'+sys.argv[2] and len(sys.argv[2])==32
if not root.exists():raise SystemExit(0)
assert root.is_dir() and not root.is_symlink() and root.stat().st_uid==0
meta=marker.lstat();assert stat.S_ISREG(meta.st_mode) and meta.st_uid==0 and meta.st_nlink==1
owned=json.loads(marker.read_bytes());assert owned['id']==sys.argv[2]
files={p.relative_to(root).as_posix():p for p in root.rglob('*') if not p.is_dir()}
assert set(files)==set(owned['files'])|{marker.name}
for name,digest in owned['files'].items():
 p=files[name];m=p.lstat();assert stat.S_ISREG(m.st_mode) and m.st_uid==0 and m.st_nlink==1
 assert hashlib.sha256(p.read_bytes()).hexdigest()==digest
for name in owned['files']:files[name].unlink()
for p in sorted((p for p in root.rglob('*') if p.is_dir()),key=lambda p:len(p.parts),reverse=True):
 assert not p.is_symlink() and p.stat().st_uid==0;p.rmdir()
marker.unlink();root.rmdir()
"""
            docker(['run','--rm','--pull=never','--network','none','--mount','type=bind,src=/opt,dst=/host-opt',
                    PYTHON_IMAGE,'python','-B','-c',cleanup,prefix,identifier])
        if real_services and 'external' in locals():real_services.cleanup(docker,modules,controller_image,external)
        for name in reversed(created['volumes']):
            inspected=docker(['volume','inspect',name],check=False)
            if inspected.returncode:
                assert not docker(['volume','ls','-q','--filter','name=^'+name+'$']).stdout.strip()
                continue
            item=json.loads(inspected.stdout)[0]
            labels=item.get('Labels') or {}
            assert labels.get(LABEL)==identifier or labels.get('io.ido.mobile-candidate-deployment')==identifier
            assert not docker(['container','ls','-aq','--filter','volume='+name]).stdout.strip()
            docker(['volume','rm',name])
        (run/'cleanup-confirmed.json').write_bytes(canonical(dict(status='exact-local-test-resources-removed',
            fixtureId=identifier, productionResourcesTouched=False, sourceVolumesRemoved=False,
            localTestVolumesRemoved=True, sourceTreeMarkerAndHashesVerified=True)))


def linux_runner():
    assert sys.platform=='linux'
    c=json.loads(Path('/fixture.json').read_bytes()); assert c['fixtureOnly'] and not c['productionEvidence']
    identifier=c['executionId']; assert identifier!=ORIGINAL_ID
    # Synthetic private bytes never leave this container; use the original fixed
    # path and parser, not injected secret objects or an environment override.
    credential=Path('/run/credentials/ido-mobile-candidate-v1.service')
    credential.mkdir(parents=True,mode=0o755)
    names=('CANDIDATE_APP_DB_PASSWORD','CANDIDATE_IDENTITY_DB_PASSWORD','CANDIDATE_A_PASSWORD','CANDIDATE_B_PASSWORD')
    secret=dict(format='ido-linux-runtime-credentials-v1',executionId=identifier,secrets={key:secrets.token_hex(32) for key in names})
    (credential/'runtime').write_bytes(canonical(secret));os.chown(credential/'runtime',1000,1000);(credential/'runtime').chmod(0o400)
    if c.get('promotionFixture') or c.get('realServicesCase'):
        ai=dict(format='ido-ai-credentials-v1',executionId=identifier,secrets={
            'ALIYUN_ACCESS_KEY_ID':'LTAI'+secrets.token_hex(16),'ALIYUN_SECRET_ACCESS_KEY':secrets.token_hex(32),
            'ARK_API_KEY':secrets.token_hex(32),'AGENT_SERVICE_TOKEN':secrets.token_hex(32)})
        if c.get('realServicesCase'):ai['secrets']['ALIYUN_ACCESS_KEY_ID']='LTAIsynthetic000000'
        (credential/'ai').write_bytes(canonical(ai));os.chown(credential/'ai',1000,1000);(credential/'ai').chmod(0o400)
        ai=None
    if c.get('realServicesCase'):load('/ops/test_real_services.py').bootstrap(c,credential)
    os.chown('/var/lib/ido-mobile-candidate-v1',1000,1000);os.chmod('/var/lib/ido-mobile-candidate-v1',0o700)
    negatives=[]
    for kind in ('extra-cache','empty-cache','non-root-code','missing-code'):
        target=Path('/run')/('staged-negative-'+kind)
        shutil.copytree(c['root'],target)
        manifest=json.loads((target/'ai-deployment-manifest.json').read_bytes())
        manifest['destination']=str(target)
        (target/'ai-deployment-manifest.json').chmod(0o600)
        raw=canonical(manifest);(target/'ai-deployment-manifest.json').write_bytes(raw)
        (target/'ai-deployment-manifest.json').chmod(0o444)
        if kind=='extra-cache':
            (target/'runtime/__pycache__').mkdir();(target/'runtime/__pycache__/linux-docker.pyc').write_bytes(b'untrusted-cache')
        elif kind=='empty-cache':(target/'runtime/__pycache__').mkdir()
        elif kind=='non-root-code':os.chown(target/'runtime/linux-docker.py',1000,1000)
        else:(target/'runtime/linux-docker.py').unlink()
        negatives.append((kind,str(target),sha(raw)))
    os.setgroups([0]);os.setgid(1000);os.setuid(1000)
    O=load('/ops/staged-owner.py')
    inputs=O.RuntimeInputs(c['root'],c['manifestSha256'],c['templateSha256'])
    negative_cases=[]
    for kind,path,pin in negatives:
        try:O.RuntimeInputs(path,pin,c['templateSha256'])
        except (ValueError,FileNotFoundError):negative_cases.append(kind)
        else:raise AssertionError('Unsafe runtime accepted: '+kind)
    State=inputs.modules['linux-state'];D=inputs.modules['linux-docker']
    journal=State.Journal(identifier,c['authority']);journal.prepare()
    plan=O.database_plan(D.RUNTIME,identifier,c['authority'])
    for role in O.ROLES:
        journal.begin('volume',role);journal.acknowledge('volume',role,plan['volumes'][role]['name'])
    journal.status('stopped')
    if c.get('backupFixture'):
        try:load('/backup-inputs/test_maintenance_backup_linux.py').run(O,inputs,journal,c)
        finally:journal.close()
        return
    if c.get('databaseObservationFixture'):
        try:linux_database_observation_cases(O,inputs,journal,c)
        finally:journal.close()
        return
    if c.get('promotionFixture'):
        try:linux_promotion_cases(O,inputs,journal,c)
        finally:journal.close()
        return
    reports=[];cases=[]
    def fresh():
        return O.DbOnlyOwner(inputs,journal,str(uuid.uuid4()),'a'*64)
    def expect(code,call):
        try:call()
        except Exception as error:
            assert code in str(error),(code,type(error).__name__,str(error));return
        raise AssertionError('Expected '+code)
    def no_owned_resources():
        assert journal.snapshot['status']=='stopped'
        assert not journal.snapshot['resources']['container'] and not journal.snapshot['resources']['network']
        for role in O.ROLES:
            D.verify_volume(json.loads(D.bounded_command(['volume','inspect',plan['volumes'][role]['name']]))[0],plan['volumes'][role])
    def sql(owner,role,text):
        service=plan['compose']['services'][role]
        return D.bounded_command(['container','exec',owner.phase.value['containers'][role]['id'],'psql','-v','ON_ERROR_STOP=1',
                                 '-U',service['environment']['POSTGRES_USER'],'-d',service['environment']['POSTGRES_DB'],'-Atc',text])
    try:
        owner=fresh();report=owner.start();reports.append(report)
        assert report['status']=='staged-db-ready' and not report['deploymentReady']
        assert journal.snapshot['status']=='starting'
        ids=report['databaseIds']
        for role in O.ROLES:
            sql(owner,role,'CREATE TABLE staged_marker (value text PRIMARY KEY); INSERT INTO staged_marker VALUES (\'persisted\');')
        for payload in (None,{'coverageVerified':True,'backupVerified':True,'migrationApplied':True},{'force':True}):
            expect('STAGED_PROMOTION_GATE_REQUIRED',lambda:owner.promote(payload))
        assert owner.check()['databaseIds']==ids
        for role in O.ROLES:assert sql(owner,role,'SELECT value FROM staged_marker')==b'persisted\n'
        # The original flock excludes another process, not merely another object.
        child="import importlib.util; s=importlib.util.spec_from_file_location('x',%r); m=importlib.util.module_from_spec(s);s.loader.exec_module(m);m.Journal(%r,%r)"%(str(Path(c['root'])/'runtime/linux-state.py'),identifier,c['authority'])
        result=subprocess.run([sys.executable,'-B','-c',child],capture_output=True)
        assert result.returncode!=0 and b'STATE_OWNER_BUSY' in result.stderr
        cases.append('original-owner-lock-excludes-second-process')
        reports.append(owner.stop());owner.close();no_owned_resources()
        cases.append('real-two-db-start-original-stdin-credentials-health-stop')
        cases.append('untrusted-promotion-payload-refused-identities-data-unchanged')
        # Re-create formal DB services from preserved source volumes. This is a
        # separately authorized test operation; never promotion or retrying one claim.
        owner=fresh();owner.start()
        for role in O.ROLES:assert sql(owner,role,'SELECT value FROM staged_marker')==b'persisted\n'
        # The real Docker boundary rejects the deliberately absent synthetic
        # application image. A consumed promotion claim must stop both real DBs,
        # preserve their source volumes, and never become a second start grant.
        ids=owner.report()['databaseIds']
        expect('STAGED_PROMOTION_GATE_REFUSED',lambda:owner.promote('e'*64,authenticate=lambda _:False))
        assert owner.check()['databaseIds']==ids and owner.phase.value['promotion'] is None
        try:owner.promote('e'*64,authenticate=lambda record:record['promotion'] is None or record['promotion']['evidenceSha256']=='e'*64)
        except Exception:pass
        else:raise AssertionError('Missing synthetic application image accepted')
        assert owner.phase.value['promotion']['databaseIds']==ids and owner.phase.value['phase']=='stopped'
        assert not owner.attachments and not owner.materials
        expect('STAGED_PROMOTION_LIVE_OWNER_REQUIRED',lambda:owner.promote('e'*64,authenticate=lambda _:True))
        owner.close();no_owned_resources();cases.append('real-promotion-image-preflight-failure-stop-preserves-volumes-no-replay')
        owner=fresh();owner.start()
        for role in O.ROLES:assert sql(owner,role,'SELECT value FROM staged_marker')==b'persisted\n'
        D.bounded_command(['container','stop','--time=20',owner.phase.value['containers']['app-db']['id']])
        try:owner.check()
        except Exception:pass
        else:raise AssertionError('Exited DB accepted')
        owner.stop();owner.close();no_owned_resources();cases.append('real-db-exit-cleanup-preserves-both-volumes')
        # Docker create really succeeds, then its response is lost before journal
        # acknowledge. Recovery must resolve the pending identity, never restart.
        original=D.bounded_command;lost=[False]
        def lost_create(args,timeout=30):
            raw=original(args,timeout=timeout)
            if args[:2]==['container','create'] and not lost[0]:
                lost[0]=True;raise RuntimeError('TEST_CREATE_RESPONSE_LOST')
            return raw
        D.bounded_command=lost_create
        owner=fresh()
        try:expect('TEST_CREATE_RESPONSE_LOST',owner.start)
        finally:D.bounded_command=original
        assert lost[0];owner.close();no_owned_resources();cases.append('real-create-response-lost-original-journal-recovery')
        # Attach fault occurs only after the original send really ran.
        Attachment=inputs.modules['linux-start'].Attachment
        send=Attachment.send;lost=[False];dispatches=[]
        def lost_send(self,frame,role,execution_id,timeout=8):
            send(self,frame,role,execution_id,timeout);dispatches.append(role)
            if not lost[0]:lost[0]=True;raise RuntimeError('TEST_START_RESPONSE_LOST')
        Attachment.send=lost_send;owner=fresh()
        try:expect('TEST_START_RESPONSE_LOST',owner.start)
        finally:Attachment.send=send
        assert dispatches==['app-db'];owner.close();no_owned_resources();cases.append('real-start-response-lost-no-second-credential-dispatch')
        # Persisted original state ACK but no directory-fsync acknowledgement:
        # the old Journal is poisoned; a new locked reader can reconcile and stop.
        owner=fresh();op=owner.phase.operation;ack=journal.acknowledge;sync=os.fsync;hit=[False]
        def lost_ack(kind,role,value):
            if kind!='container' or hit[0]:return ack(kind,role,value)
            def fail_sync(fd):
                if fd==journal._parent:
                    hit[0]=True;raise OSError('TEST_JOURNAL_DIR_FSYNC_LOST')
                return sync(fd)
            os.fsync=fail_sync
            try:return ack(kind,role,value)
            finally:os.fsync=sync
        journal.acknowledge=lost_ack
        expect('STAGED_START_OUTCOME_UNKNOWN',owner.start)
        assert hit[0] and not owner.attachments
        journal.close();journal=State.Journal(identifier,c['authority'])
        recovered=O.DbOnlyOwner(inputs,journal,op,'a'*64)
        expect('STAGED_START_NOT_STOPPED',recovered.start)
        recovered.stop();recovered.close();no_owned_resources()
        cases.append('original-journal-ack-fsync-unknown-new-locked-owner-stop-only')
        # Phase replace succeeded, then directory fsync acknowledgement is lost.
        # DBs are real and healthy, but the old handle cannot claim cleanup.
        owner=fresh();op=owner.phase.operation;advance=owner.phase.advance;hit=[False]
        def lost_phase(phase,**kwargs):
            if phase!='db-ready':return advance(phase,**kwargs)
            def fail_sync(fd):
                if fd==journal._parent:
                    hit[0]=True;raise OSError('TEST_PHASE_DIR_FSYNC_LOST')
                return sync(fd)
            os.fsync=fail_sync
            try:return advance(phase,**kwargs)
            finally:os.fsync=sync
        owner.phase.advance=lost_phase
        expect('STAGED_START_OUTCOME_UNKNOWN',owner.start)
        assert hit[0] and not owner.attachments
        assert json.loads((Path('/var/lib/ido-mobile-candidate-v1')/owner.phase.name).read_bytes())['phase']=='db-ready'
        journal.close();journal=State.Journal(identifier,c['authority'])
        recovered=O.DbOnlyOwner(inputs,journal,op,'a'*64)
        ids=recovered.check()['databaseIds']
        expect('STAGED_START_NOT_STOPPED',recovered.start)
        assert recovered.check()['databaseIds']==ids
        recovered.stop();recovered.close();no_owned_resources()
        cases.append('phase-replace-fsync-unknown-real-dbs-new-owner-stop-no-redispatch')
        # A real owner subprocess either crashes without finally or receives a
        # genuine SIGTERM. The production library has no fake success path.
        child_code="""import importlib.util,json,os,pathlib,signal,sys,threading
s=importlib.util.spec_from_file_location('owner','/ops/staged-owner.py');O=importlib.util.module_from_spec(s);s.loader.exec_module(O)
c=json.loads(pathlib.Path('/fixture.json').read_bytes());I=O.RuntimeInputs(c['root'],c['manifestSha256'],c['templateSha256'])
j=I.modules['linux-state'].Journal(c['executionId'],c['authority']);o=O.DbOnlyOwner(I,j,sys.argv[1],'a'*64)
if sys.argv[2]=='crash':
 o.start();os._exit(29)
stop=threading.Event();signal.signal(signal.SIGTERM,lambda *_:stop.set())
try:print(json.dumps(o.serve(stop)),flush=True)
finally:j.close()
"""
        for mode in ('crash','term'):
            op=str(uuid.uuid4());journal.close()
            process=subprocess.Popen([sys.executable,'-B','-c',child_code,op,mode],stdout=subprocess.PIPE,stderr=subprocess.PIPE)
            if mode=='term':
                phase_path=Path('/var/lib/ido-mobile-candidate-v1')/('launch0149-phase-'+op+'.json')
                deadline=time.monotonic()+120
                while True:
                    assert process.poll() is None
                    if phase_path.exists() and json.loads(phase_path.read_bytes())['phase']=='db-ready':break
                    assert time.monotonic()<deadline
                    time.sleep(.2)
                process.terminate()
            out,err=process.communicate(timeout=150)
            assert process.returncode==(29 if mode=='crash' else 0),err.decode()
            journal=State.Journal(identifier,c['authority'])
            if mode=='crash':
                recovered=O.DbOnlyOwner(inputs,journal,op,'a'*64)
                recovered.check();expect('STAGED_START_NOT_STOPPED',recovered.start)
                recovered.stop();recovered.close()
            else:
                result=json.loads(out);assert result['stopConfirmed'] and result['status']=='staged-owner-stopped'
            no_owned_resources();cases.append('actual-owner-process-'+mode+'-controlled-cleanup')
        owner=fresh();owner.start();calls=[]
        app=owner.attachments['app-db'];identity=owner.attachments['identity-db']
        app_close=app.close;identity_close=identity.close
        def app_fails_once():
            calls.append('app-db')
            if calls.count('app-db')==1:raise RuntimeError('TEST_ATTACHMENT_CLOSE_FAILED')
            return app_close()
        def identity_closes():
            calls.append('identity-db');return identity_close()
        app.close=app_fails_once;identity.close=identity_closes
        try:owner.stop()
        except O.StagedFailure as error:
            assert str(error)=='STAGED_ATTACHMENT_CLOSE_UNCONFIRMED' and error.databaseStopConfirmed and not error.attachmentsClosed
        else:raise AssertionError('Attachment failure accepted')
        assert calls==['app-db','identity-db'] and set(owner.attachments)=={'app-db'}
        no_owned_resources();owner.close()
        assert calls==['app-db','identity-db','app-db'] and not owner.attachments
        cases.append('real-db-stop-first-attachment-close-fails-peer-closes-residual-only-retry')
        owner=fresh();owner.start();op=owner.phase.operation;lost=[False]
        original=D.bounded_command
        def lost_remove(args,timeout=30):
            raw=original(args,timeout=timeout)
            if args[:2]==['container','rm'] and not lost[0]:
                lost[0]=True;raise RuntimeError('TEST_REMOVE_RESPONSE_LOST')
            return raw
        D.bounded_command=lost_remove
        try:expect('STAGED_STOP_UNCONFIRMED',owner.stop)
        finally:D.bounded_command=original
        assert lost[0] and not owner.attachments
        assert journal.snapshot['status']=='recovery-required'
        assert journal.snapshot['resources']['container'] and not journal.snapshot['resources']['network']
        journal.close();journal=State.Journal(identifier,c['authority'])
        recovered=O.DbOnlyOwner(inputs,journal,op,'a'*64)
        expect('STAGED_START_NOT_STOPPED',recovered.start)
        recovered.stop();recovered.close();no_owned_resources()
        cases.append('actual-remove-response-lost-missing-recorded-resources-new-owner-stop')
        # A faulted/expired operation may only stop. The ready lifetime is checked
        # against persisted time, without a product bypass or force-success flag.
        owner=fresh();owner.start()
        changed=dict(owner.phase.value,expiresAt=1)
        owner.phase.save(changed)
        expect('STAGED_DB_NOT_READY',owner.check)
        owner.stop();owner.close();no_owned_resources();cases.append('expired-ready-window-stop-only')
        # New integration seams on the same real two-DB fixture. The fixed
        # original launcher/credential parser/state/Attachment remain in use.
        import socket, threading
        Runner=load(Path('/ops/staged-runner.py'))
        notify_path='/tmp/staged-notify-'+uuid.uuid4().hex+'.sock'
        old_env={key:os.environ.get(key) for key in ('NOTIFY_SOCKET','WATCHDOG_USEC','WATCHDOG_PID')}
        with socket.socket(socket.AF_UNIX,socket.SOCK_DGRAM) as channel:
            channel.bind(notify_path);channel.settimeout(2)
            os.environ.update(NOTIFY_SOCKET=notify_path,WATCHDOG_USEC='300000000',WATCHDOG_PID=str(os.getpid()))
            notifier=Runner.Notifier()
            expect('STAGED_NOTIFY_EVENT',lambda:notifier.send('READY=1'))
            pulses=[]
            def healthy_callback(report):
                assert report['status']=='staged-db-ready' and not report['servicesReady']
                pulses.append(report['databaseIds']);notifier.send('WATCHDOG=1')
            owner=O.DbOnlyOwner(inputs,journal,str(uuid.uuid4()),'a'*64,startup_timeout=180,lifecycle_callback=healthy_callback)
            owner.start();assert channel.recv(100)==b'WATCHDOG=1'
            owner.check();assert channel.recv(100)==b'WATCHDOG=1'
            assert len(pulses)==2 and pulses[0]==pulses[1]
            owner.stop();owner.close();no_owned_resources()
            notifier.send('STOPPING=1');assert channel.recv(100)==b'STOPPING=1'
        os.unlink(notify_path)
        for key,value in old_env.items():
            if value is None:os.environ.pop(key,None)
            else:os.environ[key]=value
        cases.append('real-derived-runtime-datagrams-only-after-two-db-health')

        for boundary in ('before-create','after-two-creates'):
            reads=[];old_reader=inputs.modules['linux-credentials'].read_credentials
            def reader(*args):reads.append(True);return old_reader(*args)
            inputs.modules['linux-credentials'].read_credentials=reader
            actions=[]
            def external(action):
                actions.append(action)
                if action=='run' and (boundary=='before-create' or len(journal.snapshot['resources']['container'])==2):
                    raise ValueError('SYNTHETIC_EXTERNAL_GUARD_LOST')
                return True
            try:
                owner=O.DbOnlyOwner(inputs,journal,str(uuid.uuid4()),'a'*64,startup_timeout=180,operation_guard=external)
                outcome=owner.serve(threading.Event())
                assert outcome['operationFailed'] and outcome['stopConfirmed'] and not reads
                assert 'stop' in actions
                owner.close();no_owned_resources()
            finally:inputs.modules['linux-credentials'].read_credentials=old_reader
            cases.append('real-external-guard-lost-'+boundary+'-no-credential-dispatch')

        event=threading.Event()
        def failed_callback(_report):
            event.set()
            raise ValueError('SYNTHETIC_NOTIFY_FAILURE_WITH_SIGNAL')
        owner=O.DbOnlyOwner(inputs,journal,str(uuid.uuid4()),'a'*64,startup_timeout=180,lifecycle_callback=failed_callback)
        outcome=owner.serve(event)
        assert outcome['status']=='staged-owner-failed' and outcome['operationFailed'] and outcome['stopConfirmed']
        owner.close();no_owned_resources()
        cases.append('real-health-callback-failure-with-signal-remains-failure-and-stops')
    finally:
        journal.close()
    print(json.dumps(dict(status='passed',linuxCases=cases,caseCount=len(cases),
                          runtimeNegativeCases=negative_cases,runtimeNegativeCount=len(negative_cases),
                          realDatabaseServices=2,originalCredentialIntake=True,originalStartupAttachment=True,
                          originalJournalLock=True,uid=os.geteuid(),promotionLibraryImplemented=True,fullPromotionVerified=False,
                          systemdIntegrationVerified=False,productionEvidence=False,reports=reports)))


def linux_database_observation_cases(O, inputs, journal, config):
    import threading
    owner=O.DbOnlyOwner(inputs,journal,str(uuid.uuid4()),'a'*64,operation_guard=lambda _:True)
    worker=None;failures=[];observed=None;foreign_refused=False
    try:
        owner.start();observed=owner.observe_database_quiescence()
        assert observed['status']=='database-snapshots-verified' and observed['otherClientsAbsentAtObservations']
        role='app-db';env=owner.plan['compose']['services'][role]['environment'];identifier=owner.report()['databaseIds'][role]
        def foreign_client():
            try:owner.D.bounded_command(['container','exec',identifier,'psql','-X','-qAt','-v','ON_ERROR_STOP=1',
                '-U',env['POSTGRES_USER'],'-d',env['POSTGRES_DB'],'-c','SELECT pg_sleep(15);'],timeout=25)
            except Exception as error:failures.append(type(error).__name__)
        worker=threading.Thread(target=foreign_client);worker.start()
        deadline=time.monotonic()+20
        while worker.is_alive() and time.monotonic()<deadline:
            try:owner.observe_database_quiescence()
            except ValueError as error:
                assert str(error)=='STAGED_DB_WRITERS_PRESENT';foreign_refused=True;break
            time.sleep(.1)
        worker.join(30)
        assert not worker.is_alive() and not failures and foreign_refused
        after=owner.observe_database_quiescence()
        assert {r:v['containerId'] for r,v in after['databases'].items()}=={r:v['containerId'] for r,v in observed['databases'].items()}
        assert owner.phase.value['phase']=='db-ready' and owner.phase.value['promotion'] is None
    finally:
        if worker is not None:worker.join(30)
        owner.close()
    assert journal.snapshot['status']=='stopped' and not journal.snapshot['resources']['container']
    print(json.dumps(dict(status='passed',caseCount=3,realDatabaseServices=2,realOriginalOwnerLock=True,
        observation=observed,foreignClientRefused=foreign_refused,recheckAfterClientExitPassed=True,
        databaseWrites=0,sessionsTerminated=0,sourceVolumesRetained=True,
        writerQuiescenceVerified=False,productionEvidence=False,deploymentReady=False)))


def linux_promotion_cases(O, inputs, journal, config):
    """Real six-container wiring; application/TLS/health authority is synthetic."""
    import types
    D=inputs.modules['linux-docker'];cases=[]
    marker='promotion_data_survives'
    def query(owner,role,sql):
        env=owner.plan['compose']['services'][role]['environment']
        return D.bounded_command(['container','exec',owner.phase.value['containers'][role]['id'],'psql','-X','-v','ON_ERROR_STOP=1',
            '-U',env['POSTGRES_USER'],'-d',env['POSTGRES_DB'],'-Atc',sql])
    real_ai=O.load('real_promotion_ai',inputs.root/'runtime/linux-ai-credentials.py')
    class Tls:
        def edge_frame(self):return bytearray(canonical(dict(id=config['executionId'],origin='https://staging.fcztcx.com',key='synthetic',certificate='synthetic')))
        def close(self):pass
    class Public:
        report={'files':json.loads(inputs.files['runtime/linux-runtime-template.json'])['launchers']}
        def recheck(self):inputs.recheck()
        def close(self):pass
    class Health:
        def __init__(self,*_):pass
        def check_edge(self):pass
        def check_identity(self):pass
        def check_agent(self):pass
        def check_api(self):return True
    modules={'linux-ai-credentials':real_ai,'linux-tls':types.SimpleNamespace(read_tls=lambda *_:Tls()),
        'linux-release':types.SimpleNamespace(verify_release_inputs=lambda *_:Public()),
        'linux-health':types.SimpleNamespace(EdgeHealth=Health,Pending=type('Pending',(Exception,),{}))}
    for scenario in ('success','agent-response-lost'):
        owner=O.DbOnlyOwner(inputs,journal,str(uuid.uuid4()),'a'*64,operation_guard=lambda _:True)
        owner._promotion_modules=lambda:modules
        owner.start();ids=owner.report()['databaseIds'];attachments=dict(owner.attachments)
        for role in O.ROLES:query(owner,role,'CREATE TABLE IF NOT EXISTS '+marker+' (value text PRIMARY KEY); INSERT INTO '+marker+" VALUES ('original') ON CONFLICT DO NOTHING;")
        original=owner.S.Attachment.send;sent=[]
        def send(attachment,frame,role,identifier,timeout=8):
            sent.append(role);original(attachment,frame,role,identifier,timeout)
            if scenario=='agent-response-lost' and role=='agent':raise TimeoutError('SYNTHETIC_RESPONSE_LOSS_AFTER_REAL_START')
        owner.S.Attachment.send=send
        result=None;failed=False
        try:
            try:result=owner.promote('e'*64,authenticate=lambda value:value['promotion'] is None or value['promotion']['evidenceSha256']=='e'*64)
            except Exception:
                failed=True
                if scenario=='success':raise
            if scenario=='success':
                assert result['servicesReady'] and result['databaseIds']==ids
                assert set(journal.snapshot['resources']['container'])==set(O.P.SERVICES)
                assert set(journal.snapshot['resources']['network'])==set(O.P.ALL_NETWORKS)
                assert all(owner.attachments[role] is attachment for role,attachment in attachments.items())
                for role in O.ROLES:assert query(owner,role,'SELECT value FROM '+marker)==b'original\n'
                assert owner.check()['databaseIds']==ids
                assert sent==['edge','identity','agent','api']
            else:
                assert failed and owner.phase.value['phase']=='stopped' and sent==['edge','identity','agent']
            previous=list(sent)
            try:owner.promote('e'*64,authenticate=lambda _:True)
            except ValueError as error:assert str(error)=='STAGED_PROMOTION_LIVE_OWNER_REQUIRED'
            else:raise AssertionError('PROMOTION_REPLAYED')
            assert sent==previous
        finally:
            owner.S.Attachment.send=original
            owner.close()
        assert journal.snapshot['status']=='stopped' and not journal.snapshot['resources']['container'] and not journal.snapshot['resources']['network']
        assert not owner.attachments and not owner.materials
        cases.append(dict(case=scenario,status='passed',databaseIds=ids,startupRoles=sent,databaseStartRedispatched=False,
            result=result,stoppedStateSha256=O.P.digest(journal.snapshot),sourceVolumesRetained=True))
    print(json.dumps(dict(status='passed',cases=cases,caseCount=len(cases),realDocker=True,realDatabaseServices=2,
        realContainerRoles=6,realOriginalOwnerLock=True,realOriginalAttachment=True,realAiCredentialParser=True,
        fourApplicationServicesSynthetic=True,tlsAndHealthSynthetic=True,promotionAuthoritySynthetic=True,
        successPreservesBothDatabaseIds=True,fullServerFlowVerified=False,productionEvidence=False,deploymentReady=False)))


if __name__=='__main__':
    if sys.argv[1:]==['--local']:local_runner()
    elif len(sys.argv)==4 and sys.argv[1]=='--real-services-local':local_runner(backup_dependencies=sys.argv[2],migration_case='success',services_case=sys.argv[3])
    elif sys.argv[1:]==['--promotion-local']:local_runner(promotion=True)
    elif sys.argv[1:]==['--database-observation-local']:local_runner(database_observation=True)
    elif len(sys.argv)==3 and sys.argv[1]=='--backup-local':local_runner(backup_dependencies=sys.argv[2])
    elif len(sys.argv)==4 and sys.argv[1]=='--backup-migration-local':local_runner(backup_dependencies=sys.argv[2],migration_case=sys.argv[3])
    elif sys.argv[1:]==['--linux']:linux_runner()
    else:raise SystemExit('Use --local for explicit isolated desktop-linux test; no implicit Docker actions')
