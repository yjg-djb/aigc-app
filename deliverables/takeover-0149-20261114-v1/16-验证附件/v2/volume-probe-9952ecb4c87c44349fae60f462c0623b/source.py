"""One local labelled source-only volume and exact bind-source probe."""
from pathlib import Path, PurePosixPath
import hashlib, json, os, subprocess, sys, uuid

IMAGE='sha256:a6e34c598f2467ed0e9a8d349809fcd8b5c603269512df273a0bb1784edc11b1'
LABEL='io.ido.launch0149-runtime-volume-probe'
run=Path(__file__).resolve().parent/('volume-probe-'+uuid.uuid4().hex)
run.mkdir(exist_ok=False)
identifier=uuid.uuid4().hex
name='ido-runtime-probe-'+identifier
env={k:v for k,v in os.environ.items() if not k.upper().startswith('DOCKER_')}
containers=[]
created=False
identity=None
result=dict(format='ido-stage16-runtime-volume-bind-probe-v1',status='running',
            runId=identifier,productionResourcesTouched=False,systemdUnitsCreated=0,
            databaseVolumesCreated=0,responseRewriting=False)

def call(args, *, data=None, check=True):
    value=subprocess.run(['docker','--context','desktop-linux',*args],input=data,
                         capture_output=True,timeout=120,env=env)
    if check and value.returncode:
        raise RuntimeError('LOCAL_DOCKER_PROBE_FAILED')
    return value

def inspect_volume():
    row=json.loads(call(['volume','inspect',name]).stdout)[0]
    assert row['Name']==name and row['Driver']=='local'
    assert (row.get('Options') or {})=={} and row['Labels']=={LABEL:identifier}
    assert row.get('Scope')=='local'
    path=PurePosixPath(row['Mountpoint'])
    assert path.is_absolute() and str(path)==row['Mountpoint'] and not row['Mountpoint'].startswith('//')
    assert path.parts[-2:]==(name,'_data') and '..' not in path.parts
    assert all(ch not in row['Mountpoint'] for ch in ',:\r\n\x00')
    return {key:row.get(key) for key in ('Name','Driver','Scope','Options','Labels','Mountpoint','CreatedAt')}

def helper(role, mount, code, *, data=None):
    cname=name+'-'+role
    cid=call(['container','create','--pull=never','--network','none','--name',cname,
              '--label',LABEL+'='+identifier,'-i','--mount',mount,
              IMAGE,'python','-B','-c',code,identifier]).stdout.decode().strip()
    containers.append(cid)
    item=json.loads(call(['container','inspect',cid]).stdout)[0]
    assert item['Config']['Labels'][LABEL]==identifier and item['Name']=='/'+cname
    output=call(['container','start','--attach','--interactive',cid],data=data)
    after=json.loads(call(['container','inspect',cid]).stdout)[0]
    assert after['State']['ExitCode']==0 and not after['State']['Running']
    call(['container','rm',cid]);containers.remove(cid)
    return output.stdout, item['Mounts']

try:
    context=json.loads(call(['context','inspect','desktop-linux']).stdout)[0]
    assert context['Endpoints']['docker']['Host']=='npipe:////./pipe/dockerDesktopLinuxEngine'
    daemon=call(['info','--format','{{.ID}}']).stdout.decode().strip()
    assert json.loads(call(['image','inspect',IMAGE]).stdout)[0]['Id']==IMAGE
    assert call(['volume','inspect',name],check=False).returncode!=0
    call(['volume','create','--driver','local','--label',LABEL+'='+identifier,name]);created=True
    identity=inspect_volume()
    prepare="""import hashlib,json,os,pathlib,sys
r=pathlib.Path('/fixture');assert r.is_dir() and not any(r.iterdir())
assert r.stat().st_uid==0 and r.stat().st_gid==0
raw=('owned-test-source-'+sys.argv[1]).encode();m=r/'.probe-owner.json'
with m.open('xb') as f:f.write(json.dumps({'id':sys.argv[1],'sha256':hashlib.sha256(raw).hexdigest()}).encode())
m.chmod(0o400);(r/'runtime-tree').mkdir(mode=0o755)
p=r/'runtime-tree/launcher.py'
with p.open('xb') as f:f.write(raw)
p.chmod(0o444)
print(json.dumps({'sha256':hashlib.sha256(raw).hexdigest(),'uid':p.stat().st_uid,'gid':p.stat().st_gid,'mode':oct(p.stat().st_mode&0o777)}))
"""
    prepared,_=helper('prepare','type=volume,src='+name+',dst=/fixture,volume-nocopy',prepare)
    prepared=json.loads(prepared)
    source=identity['Mountpoint']+'/runtime-tree'
    verify="""import hashlib,json,pathlib,sys
r=pathlib.Path('/runtime');assert set(p.name for p in r.iterdir())=={'launcher.py'}
p=r/'launcher.py';raw=p.read_bytes();assert raw==('owned-test-source-'+sys.argv[1]).encode()
print(json.dumps({'sha256':hashlib.sha256(raw).hexdigest(),'uid':p.stat().st_uid,'gid':p.stat().st_gid,'mode':oct(p.stat().st_mode&0o777)}))
"""
    verified,mounts=helper('bind','type=bind,src='+source+',dst=/runtime,readonly',verify)
    verified=json.loads(verified)
    result.update(daemonId=daemon,volume=identity,actualBindMounts=mounts,
                  preparedByteProjection=prepared,observedByteProjection=verified,
                  expectedBindSource=source,defaultBindParametersUnchanged=True)
    assert len(mounts)==1
    mount=mounts[0]
    assert mount['Type']=='bind' and mount['Source']==source and mount['Destination']=='/runtime'
    assert mount['RW'] is False and mount['Propagation']=='rprivate'
    assert verified==prepared==dict(sha256=hashlib.sha256(('owned-test-source-'+identifier).encode()).hexdigest(),uid=0,gid=0,mode='0o444')
    assert inspect_volume()==identity
    assert call(['info','--format','{{.ID}}']).stdout.decode().strip()==daemon
    result.update(status='passed',daemonId=daemon,volume=identity,bindMount=mount,
                  sourceByteProjection=verified,exactSourceVerified=True)
except BaseException as error:
    result.update(status='failed',errorType=type(error).__name__)
    raise
finally:
    try:
        for cid in containers:
            item=json.loads(call(['container','inspect',cid]).stdout)[0]
            assert item['Config']['Labels'][LABEL]==identifier and item['Name'].startswith('/'+name+'-')
            call(['container','rm','-f',cid])
        if created:
            assert inspect_volume()==identity
            cleanup="""import hashlib,json,pathlib,stat,sys
r=pathlib.Path('/fixture');assert {p.name for p in r.iterdir()}=={'.probe-owner.json','runtime-tree'}
m=r/'.probe-owner.json';s=m.lstat();assert stat.S_ISREG(s.st_mode) and s.st_uid==0 and s.st_nlink==1
v=json.loads(m.read_bytes());assert v['id']==sys.argv[1]
d=r/'runtime-tree';assert d.is_dir() and not d.is_symlink() and {p.name for p in d.iterdir()}=={'launcher.py'}
p=d/'launcher.py';s=p.lstat();assert stat.S_ISREG(s.st_mode) and s.st_uid==0 and s.st_nlink==1
assert hashlib.sha256(p.read_bytes()).hexdigest()==v['sha256']
p.unlink();d.rmdir();m.unlink();assert not any(r.iterdir())
print('exact-source-tree-removed')
"""
            output,_=helper('cleanup','type=volume,src='+name+',dst=/fixture,volume-nocopy',cleanup)
            assert output.strip()==b'exact-source-tree-removed'
            assert inspect_volume()==identity
            assert not call(['container','ls','-aq','--filter','volume='+name]).stdout.strip()
            call(['volume','rm',name])
            assert call(['volume','inspect',name],check=False).returncode!=0
        result.update(containersRemaining=0,runtimeVolumeRemoved=created,exactTreeCleanupConfirmed=True)
    except BaseException as error:
        result.update(cleanupConfirmed=False,cleanupErrorType=type(error).__name__)
        raise
    finally:
        raw=(json.dumps(result,sort_keys=True,indent=2)+'\n').encode()
        (run/'proof.json').write_bytes(raw)
        (run/'source.py').write_bytes(Path(__file__).read_bytes())
        print(json.dumps(dict(proof=str(run/'proof.json'),status=result['status'],proofSha256=hashlib.sha256(raw).hexdigest())))
