"""Explicit local stopped-template handoff regression; never a server executor.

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


def fixture(source, identifier, destination):
    old = json.loads((source / 'ai-deployment-manifest.json').read_bytes())
    replacements = [(ORIGINAL_ID.encode(), identifier.encode()), (old['destination'].encode(), destination.encode()),
                    (b'sha256:77cd1f6423f3d87f6e237aaaef44684bca94fa95c71f000aac945cb64dec6d0b', APP_IMAGE.encode())]
    data = {}
    for name in old['files']:
        raw = (source / name).read_bytes()
        new_name = name.replace(ORIGINAL_ID, identifier)
        for before, after in replacements:
            raw = raw.replace(before, after)
        data[new_name] = raw
    template = json.loads(data['runtime/linux-runtime-template.json'])
    for row in template['launchers']:
        names = [name for name,pin in old['files'].items() if Path(name).name == row['name'] and pin['sha256'] == row['sha256']]
        assert names, row['name']
        raw = data[names[0].replace(ORIGINAL_ID, identifier)]
        row.update(bytes=len(raw), sha256=sha(raw))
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
                      fixtureOnly=True, productionEvidence=False)


def local_runner(case, *, prepare_only=False):
    assert sys.platform == 'win32', 'Explicit desktop-linux Windows test runner required'
    own = Path(__file__).resolve().parent
    modules = Path(os.environ.get('IDO_SYSTEMD_DB_TEST_MODULES', str(own))).resolve(strict=True)
    assert (modules/'staged-test-fixture.py').is_file(), 'Set IDO_SYSTEMD_DB_TEST_MODULES to the actual ops directory before the pre-commit copy'
    helper = load(modules/'staged-test-fixture.py')
    # No artifact or Docker resource is created until the pinned historical
    # baseline, ledger and all actual generation modules have been read/checked.
    prepared = helper.prepare(modules)
    original_derive = helper.load('handoff_original_source_check', prepared['root']/'ops/launch-release-20261112/runtime-derive.py')
    authenticated_old_files = original_derive.read_runtime(prepared['baseline'], prepared['baselinePins'])
    for name in ('test_staged_systemd_db.py','staged-systemd-controller.py','staged-systemd-entry.py','docker-stdio-bridge.py'):
        assert (own/name).is_file() and not (own/name).is_symlink(), 'Handoff test source missing'
    assert (modules/'stopped-template-handoff.py').is_file() and not (modules/'stopped-template-handoff.py').is_symlink()
    if prepare_only:
        helper.recheck(prepared['sourcePins'])
        print(json.dumps(dict(status='prepared-read-only',baselineMembers=110,derivedMembers=len(prepared['files']),
            testModules=str(modules),handoffModules=str(own),dockerInvoked=False,filesWritten=False,
            generationSourcePins=prepared['sourcePins'],productionEvidence=False)))
        return
    artifacts = Path(os.environ.get('IDO_SYSTEMD_DB_TEST_ARTIFACTS', str(prepared['root']/'.tmp'))).resolve(strict=True)
    assert artifacts.is_dir() and not artifacts.is_symlink() and '.tmp' in artifacts.parts
    run = artifacts / ('systemd-db-'+case+'-' + uuid.uuid4().hex)
    run.mkdir(parents=True, exist_ok=False)
    source = helper.write_tree(prepared, run)
    source_pins={name:sha((modules/name).read_bytes()) for name in
                 ('staged-owner.py','staged-protocol.py','staged-runner.py','test_staged_owner_linux.py','stopped-template-handoff.py')}
    own_pins = {name:sha((own/name).read_bytes()) for name in ('test_staged_systemd_db.py','staged-systemd-controller.py','staged-systemd-entry.py','docker-stdio-bridge.py')}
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
    daemon_id=docker(['info','--format','{{.ID}}']).stdout.decode().strip()
    assert daemon_id and len(daemon_id)<100
    for image in (PYTHON_IMAGE, APP_IMAGE, IDENTITY_IMAGE):
        assert json.loads(docker(['image','inspect',image]).stdout)[0]['Id'] == image
    cli_image = json.loads(docker(['image','inspect','docker:27.5.1-cli']).stdout)[0]['Id']
    cli = run / 'docker'
    runtime_volume = prefix + '-runtime'
    controller_name = prefix + '-controller'
    vm_created=False
    def vm_command(args):
        result=subprocess.run(['C:/Windows/System32/wsl.exe','--distribution','docker-desktop','--user','root','--exec',*args],capture_output=True,timeout=30)
        if result.returncode:raise RuntimeError('LOCAL_VM_DIRECTORY_COMMAND_FAILED')
        return result

    daemon_pid=vm_command(['/bin/pidof','dockerd']).stdout.decode().strip()
    assert daemon_pid.isdigit()
    def daemon_identity():
        raw=vm_command(['/bin/cat','/proc/'+daemon_pid+'/stat']).stdout.decode().strip()
        assert raw.startswith(daemon_pid+' (dockerd) ')
        start=raw.split(') ',1)[1].split()[19]
        mount=vm_command(['/usr/bin/readlink','/proc/'+daemon_pid+'/ns/mnt']).stdout.decode().strip()
        opt=vm_command(['/bin/stat','-L','-c','%d:%i:%u:%a','/proc/'+daemon_pid+'/root/opt']).stdout.decode().strip()
        assert start.isdigit() and mount.startswith('mnt:[') and opt.split(':')[-2:]==['0','755']
        return dict(pid=daemon_pid,startTime=start,mountNamespace=mount,optIdentity=opt)
    daemon_before=daemon_identity()
    vm_directory='/proc/'+daemon_pid+'/root/opt/'+prefix
    (run/'daemon-namespace.json').write_bytes(canonical(daemon_before))

    try:
        container = docker(['container','create','--pull=never','--network','none','--name',prefix+'-cli',
                            '--label',LABEL+'='+identifier,'--entrypoint','/bin/true',cli_image]).stdout.decode().strip()
        created['containers'].append(container)
        docker(['container','cp',container+':/usr/local/bin/docker',str(cli)])
        docker(['container','rm',container]); created['containers'].remove(container)
        mountpoint = '/opt/' + prefix + '/runtime-tree'
        assert identifier != ORIGINAL_ID
        assert sha((source/'ai-deployment-manifest.json').read_bytes()) == prepared['derivedPins']['manifest']
        data, config = fixture(source,identifier,mountpoint)
        # Source authentication/derivation happened before isolation. Only these
        # explicitly synthetic namespace projections are used on local Docker.
        old_data, old_config = fixture(prepared['baseline'], identifier, '/srv/handoff-baseline')
        assert original_derive.read_runtime(prepared['baseline'], prepared['baselinePins']) == authenticated_old_files
        plan=json.loads(data['runtime/staged-plan.json'])
        plan.update(authoritySha256=AUTHORITY, runtimeTemplateSha256=config['templateSha256'],
                    baselineManifestSha256=old_config['manifestSha256'], baselineTemplateSha256=old_config['templateSha256'])
        data['runtime/staged-plan.json']=canonical(plan)
        manifest=json.loads(data['ai-deployment-manifest.json'])
        manifest['files']['runtime/staged-plan.json']={'bytes':len(data['runtime/staged-plan.json']),'sha256':sha(data['runtime/staged-plan.json'])}
        data['ai-deployment-manifest.json']=canonical(manifest)
        config['manifestSha256']=sha(data['ai-deployment-manifest.json'])
        import base64,zlib
        config.update(old=old_config,oldFiles={name:base64.b64encode(zlib.compress(raw)).decode() for name,raw in old_data.items()},
            sourceProvenance={'baseline110':prepared['baselinePins'],'intermediate112':prepared['pins112'],
                'derived116':prepared['derivedPins'],'stateNeverUsesIntermediate112':True,'namespaceProjectionSynthetic':True})
        config.update(case=case,daemonId=daemon_id,newFiles={name:base64.b64encode(zlib.compress(raw)).decode() for name,raw in data.items()})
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
root=pathlib.Path('/fixture')
assert sys.argv[1]=='ido-staged-test-'+sys.argv[2] and len(sys.argv[2])==32
assert root.is_dir() and not root.is_symlink() and root.stat().st_uid==0 and not any(root.iterdir())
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
        assert daemon_identity()==daemon_before
        vm_command(['/bin/mkdir','-m','0755',vm_directory]);vm_created=True
        assert daemon_identity()==daemon_before
        docker(['run','--rm','--pull=never','--network','none','-i','--mount','type=bind,src=/opt/'+prefix+',dst=/fixture',
                PYTHON_IMAGE,'python','-B','-c',prepare,prefix,identifier],data=archive.getvalue())
        template=json.loads(data['runtime/linux-runtime-template.json'])
        for row in template['volumes'].values():
            args=['volume','create','--driver','local','--label',LABEL+'='+identifier]
            # Original exact verifier rejects extra labels, so fixture cleanup uses
            # both immutable random names and original deployment labels instead.
            args=['volume','create','--driver','local']
            for key,value in row['labels'].items():args += ['--label',key+'='+value]
            docker([*args,row['name']]);created['volumes'].append(row['name'])
        sources={name:own/name for name in ('docker-stdio-bridge.py','staged-systemd-entry.py')}
        sources['stopped-template-handoff.py']=modules/'stopped-template-handoff.py'
        source_bytes={name:path.read_bytes() for name,path in sources.items()}
        source_pins2={name:dict(bytes=len(raw),sha256=sha(raw)) for name,raw in source_bytes.items()}
        def wsl_path(path):
            text=path.resolve().as_posix();assert text.startswith('C:/')
            return '/mnt/c/'+text[3:]
        payload=dict(runId=str(uuid.uuid4()),case=case,fixturePath=wsl_path(run/'fixture.json'),
            fixtureSha256=sha((run/'fixture.json').read_bytes()),linuxCliPath=wsl_path(cli),linuxCliSha256=sha(cli.read_bytes()),
            files={name:base64.b64encode(raw).decode() for name,raw in source_bytes.items()},pins=source_pins2)
        controller=(own/'staged-systemd-controller.py').read_bytes()
        bootstrap=('import base64,json\np=json.loads(base64.b64decode("'+base64.b64encode(json.dumps(payload).encode()).decode()+'"))\n'
            's=base64.b64decode("'+base64.b64encode(controller).decode()+'")\n'
            'exec(compile(s,"<owned-systemd-db-controller>","exec"),{"__payload__":p,"__name__":"__main__"})\n').encode()
        result=subprocess.run(['C:/Windows/System32/wsl.exe','--distribution','Ubuntu','--user','root','--exec','/usr/bin/python3','-I','-B','-'],
            input=bootstrap,capture_output=True,timeout=600)
        (run/'stdout.txt').write_bytes(result.stdout);(run/'stderr.txt').write_bytes(result.stderr)
        assert result.returncode == 0, result.stderr.decode(errors='replace')[-7000:]
        proof=json.loads(result.stdout)
        assert docker(['info','--format','{{.ID}}']).stdout.decode().strip()==daemon_id
        assert source_pins=={name:sha((modules/name).read_bytes()) for name in source_pins}, 'Test sources changed during run'
        helper.recheck(prepared['sourcePins'])
        assert original_derive.read_runtime(prepared['baseline'], prepared['baselinePins']) == authenticated_old_files
        assert own_pins=={name:sha((own/name).read_bytes()) for name in own_pins}
        proof.update(localDockerContext='desktop-linux',sourceFixtureOnly=True,productionEvidence=False,
                     ownerSha256=sha((modules/'staged-owner.py').read_bytes()),
                     protocolSha256=sha((modules/'staged-protocol.py').read_bytes()),
                     runnerSha256=sha((modules/'staged-runner.py').read_bytes()),
                     runtimeFixtureFiles=len(data), runtimeFixtureManifestSha256=config['manifestSha256'],
                     generatedInputEvidenceSha256=sha((run/'fixture-generation.json').read_bytes()),
                     generationSourcePins=prepared['sourcePins'],
                     testSha256=sha(Path(__file__).read_bytes()),handoffSourcePins=own_pins,
                     baselineFixtureFiles=len(old_data),sourceProvenance=config['sourceProvenance'])
        (run/'proof.json').write_bytes(canonical(proof))
        print(json.dumps(dict(evidence=str(run/'proof.json'),status=proof['status'],case=case,
            realManager=proof['realManager'],realDatabaseServices=proof['realDatabaseServices'],
            errors=proof['errors']),indent=2))
        assert proof['status']=='passed', 'See preserved local systemd/DB proof'

    except BaseException as error:
        (run/'failure.json').write_bytes(canonical(dict(status='failed',errorType=type(error).__name__,
            sourcePins=own_pins,vmDirectoryCreated=vm_created,serverChanged=False)))
        raise
    finally:
        # Delete only this run's random, label-matched isolated resources. Never
        # discover production resources or perform generic prune operations.
        fallback_containers=[];fallback_networks=[]
        containers=[json.loads(line) for line in docker(['container','ls','-a','--no-trunc','--format','{{json .}}']).stdout.splitlines()]
        for row in containers:
            name=row['Names']
            if name.startswith(prefix) or name.startswith('ido-mobile-candidate-v1-'+identifier+'-'):
                item=json.loads(docker(['container','inspect',row['ID']]).stdout)[0]
                labels=item['Config'].get('Labels') or {}
                assert labels.get(LABEL)==identifier or labels.get('io.ido.mobile-candidate-deployment')==identifier
                docker(['container','rm','-f',item['Id']])
                fallback_containers.append(item['Id'])
        for role in ('app-data','identity-data'):
            name='ido-mobile-candidate-v1-'+identifier+'-'+role
            result=docker(['network','inspect',name],check=False)
            if result.returncode==0:
                item=json.loads(result.stdout)[0];assert item['Labels']['io.ido.mobile-candidate-deployment']==identifier
                assert not item['Containers'];docker(['network','rm',item['Id']]);fallback_networks.append(item['Id'])
        if vm_created:
            cleanup="""import hashlib,json,os,pathlib,stat,sys
root=pathlib.Path('/fixture');marker=root/'.fixture-owner.json'
assert sys.argv[1]=='ido-staged-test-'+sys.argv[2] and len(sys.argv[2])==32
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
marker.unlink();assert not any(root.iterdir())
"""
            docker(['run','--rm','--pull=never','--network','none','--mount','type=bind,src=/opt/'+prefix+',dst=/fixture',
                    PYTHON_IMAGE,'python','-B','-c',cleanup,prefix,identifier])
            assert daemon_identity()==daemon_before
            vm_command(['/bin/rmdir',vm_directory])
            assert daemon_identity()==daemon_before
        for name in reversed(created['volumes']):
            item=json.loads(docker(['volume','inspect',name]).stdout)[0]
            labels=item.get('Labels') or {}
            assert labels.get(LABEL)==identifier or labels.get('io.ido.mobile-candidate-deployment')==identifier
            assert not docker(['container','ls','-aq','--filter','volume='+name]).stdout.strip()
            docker(['volume','rm',name])
        (run/'cleanup-confirmed.json').write_bytes(canonical(dict(status='exact-local-test-resources-removed',
            fixtureId=identifier, productionResourcesTouched=False, sourceVolumesRemoved=False,
            localTestVolumesRemoved=True, localTestVolumeCount=len(created['volumes']),
            fallbackContainerRemovals=fallback_containers,fallbackNetworkRemovals=fallback_networks,
            daemonIdentityAfter=daemon_identity(),daemonDirectoryRemoved=vm_created,
            sourceTreeMarkerAndHashesVerified=True)))

if __name__=='__main__':
    if sys.argv[1:]==['--prepare-only']:local_runner('graceful',prepare_only=True)
    elif sys.argv[1:]==['--local']:
        for case in ('graceful','crash'):local_runner(case)
    else:raise SystemExit('Use --prepare-only or --local; no implicit actions')
