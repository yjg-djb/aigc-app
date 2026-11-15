"""One-use cleanup for the failed, UUID-isolated first local attempt only."""
import hashlib,json,os,subprocess
from pathlib import Path

ID='0c28f427fbfb4560b6d8628843e367f8'
RESTORE='5203cf7c023c44de91d643da96247f94'
RUNTIME='2b921abcd47242fb9d9d52c93b611a11'
OP='5e1eff1a-747d-4e6d-af5b-e2ed172a3af0'
LABEL='io.ido.mobile-candidate-deployment'
BASE=Path(__file__).resolve().parents[1]/'owner-start-81b975187cff4923a0b9ad594307af49'
rows=[]
def docker(args,stdin=None):
    r=subprocess.run(['docker','--context','desktop-linux',*args],input=stdin,capture_output=True,timeout=120)
    assert r.returncode==0,(args[:2],r.stderr[:160]);return r.stdout
for kind in ('container','network','volume'):
    ids=docker([kind,'ls',*(['-a'] if kind=='container' else []),'-q','--filter','label='+LABEL+'='+ID]).decode().split()
    for ident in ids:
        v=json.loads(docker([kind,'inspect',ident]))[0]
        labels=v['Config']['Labels'] if kind=='container' else v['Labels'];assert labels[LABEL]==ID
        assert v['Name'].lstrip('/').startswith('ido-mobile-candidate-v1-'+ID+'-')
        if kind=='container':
            assert v['Name'].split('-')[-2:] in (['app','db'],['identity','db'])
            docker(['container','stop','--time=20',ident])
        if kind=='network':assert not v['Containers']
        if kind=='volume':assert not docker(['container','ls','-aq','--filter','volume='+v['Name']]).strip()
        docker([kind,'rm',ident]);rows.append(dict(kind=kind,id=ident))
for role in ('app','identity'):
    name='ido-management-restore-'+RESTORE+'-'+role
    found=docker(['container','ls','-aq','--filter','name=^/'+name+'$']).decode().strip()
    if found:
        v=json.loads(docker(['container','inspect',found]))[0];h=v['HostConfig']
        assert v['Name']=='/'+name and v['Config']['Labels']['io.ido.management-backup-rehearsal']==RESTORE
        assert h['NetworkMode']=='none' and not h['Binds'] and not h['PortBindings']
        assert set(h['Tmpfs'])=={'/var/lib/postgresql/data','/var/run/postgresql','/tmp'}
        docker(['container','rm','-f',found]);rows.append(dict(kind='restore',id=found))
program='ID='+repr(ID)+'\nRID='+repr(RUNTIME)+'\nOP='+repr(OP)+'''\nimport hashlib,json,pathlib,stat,sys
base=pathlib.Path(sys.argv[1]);parent=base/('ido-owner-runtime-'+RID);tree=parent/'runtime-tree'
assert parent.resolve()==parent and parent.parent==base and parent.stat().st_uid==0
assert (parent/'.owner').read_text()==RID and set(p.name for p in parent.iterdir())=={'.owner','runtime-tree'}
manifest=json.loads((tree/'ai-deployment-manifest.json').read_bytes())
plan=json.loads((tree/'runtime/staged-plan.json').read_bytes());assert plan['operationId']==OP and plan['executionId']==ID
nodes=list(tree.rglob('*'));assert all(not n.is_symlink() and n.stat().st_uid==0 for n in nodes)
assert {n.relative_to(tree).as_posix() for n in nodes if n.is_file()}==set(manifest['files'])|{'ai-deployment-manifest.json'}
for name,pin in manifest['files'].items():
 raw=(tree/name).read_bytes();assert len(raw)==pin['bytes'] and hashlib.sha256(raw).hexdigest()==pin['sha256']
print(json.dumps({'manifest':manifest,'plan':plan}))
for node in nodes:
 if node.is_file():node.unlink()
for node in sorted((n for n in nodes if n.is_dir()),key=lambda n:len(n.parts),reverse=True):node.rmdir()
tree.rmdir();(parent/'.owner').unlink();parent.rmdir()
'''
image='sha256:090187528e6abd8958f0c658590f8dea69bfbd17186eccbb13b0a75f06b224fe'
remote=json.loads(docker(['run','--rm','--pull=never','--network=none','--read-only','-i','--mount','type=bind,src=/opt,dst=/host-opt',image,'python','-B','-','/host-opt'],program.encode()))
local=subprocess.run(['wsl.exe','-d','Ubuntu','-u','root','--exec','/usr/bin/python3','-I','-B','-','/opt'],input=program.encode(),capture_output=True,timeout=30)
assert local.returncode==0,local.stderr[-300:];assert json.loads(local.stdout)==remote
module=Path(__file__).with_name('test_real_services.py').read_bytes()
clean=module+b'\ncleanup_linux('+repr(ID).encode()+b')\n'
docker(['run','--rm','--pull=never','--network=none','--read-only','-i','--mount','type=bind,src=/opt,dst=/host-opt',image,'python','-B','-'],clean)
local_code='ID='+repr(ID)+'''\nfrom pathlib import Path
p=Path('/opt')/('ido-services-test-'+ID);assert p.resolve()==p and p.parent==Path('/opt')
assert set(f.name for f in p.iterdir())=={'.fixture-owner','tls.json'} and (p/'.fixture-owner').read_text()==ID
for f in p.iterdir():assert f.is_file() and not f.is_symlink() and f.stat().st_uid==0;f.unlink()
p.rmdir()
'''
result=subprocess.run(['wsl.exe','-d','Ubuntu','-u','root','--exec','/usr/bin/python3','-I','-B','-'],input=local_code.encode(),capture_output=True,timeout=30)
assert result.returncode==0,result.stderr[-300:]
for kind in ('container','network','volume'):
    assert not docker([kind,'ls',*(['-a'] if kind=='container' else []),'-q','--filter','label='+LABEL+'='+ID]).strip()
assert not docker(['container','ls','-aq','--filter','name=ido-management-restore-'+RESTORE]).strip()
proof=dict(status='test-resources-cleaned-after-failure',originalRehearsalPassed=False,executionId=ID,operationId=OP,
    removed=rows,publicRuntimeFilesVerifiedAndRemoved=True,syntheticCredentialsRemoved=True,serverActions=0,observation=remote)
(BASE/'post-failure-cleanup.json').write_text(json.dumps(proof,indent=2)+'\n',encoding='utf8')
print(json.dumps({k:v for k,v in proof.items() if k not in ('observation','removed')}))
