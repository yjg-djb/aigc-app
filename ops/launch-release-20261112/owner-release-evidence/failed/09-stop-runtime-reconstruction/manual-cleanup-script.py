"""Explicit post-failure cleanup of exactly one local test; no recovery claim."""
import base64,json,subprocess
from pathlib import Path
out=Path(__file__).resolve().parent/'owner-start-e9b4aab44f7744009a33dcdb5d77565b'
assert not (out/'post-failure-cleanup.json').exists()
code=r'''
import base64,hashlib,json,os,pathlib,pwd,grp,shutil,stat,subprocess,sys
root=pathlib.Path('/run/ido-owner-start-07131e32-eae1-411f-a85a-4224746b522a')
assert root.resolve()==root and root.is_dir() and root.stat().st_uid==0
sys.path.insert(0,str(root))
import owner_release_fixture as E, resource_fixture as F, owner_start_fixture as S, owner_pipeline_fixture as P
base=root/'release-success';digest='1b5d3dda1e81c5a7d040ffccc9237327805122565524f409b9eced84ca090905'
package=E.Package(base/'release-config.json',digest)
def decode(v):
 if isinstance(v,list):return [decode(x) for x in v]
 if not isinstance(v,dict):return v
 if set(v)=={'$path'}:return pathlib.Path(v['$path'])
 if set(v)=={'$bytes'}:return base64.b64decode(v['$bytes'],validate=True)
 if set(v)=={'$runtime'}:return None  # Cleanup never starts or imports runtime inputs.
 return {k:decode(x) for k,x in v.items()}
values=decode(package.payload['arguments']);f=values['fixture'];assert f['base']==base
assert f['executionId']=='07eccc7c0b1f4505961a1cbb1a0cafd1'
for name in (*values['names'].values(),f['release']['guardianUnit']):
 r=subprocess.run(['/usr/bin/systemctl','show','--value','--property=LoadState',name],capture_output=True)
 assert r.stdout.strip()==b'not-found',(name,r.stdout)
for lookup in (pwd.getpwuid,grp.getgrgid):
 try:lookup(1000)
 except KeyError:pass
 else:raise AssertionError('FIXTURE_ACCOUNT_REMAINS')
config=json.loads((base/'release-guardian.json').read_bytes());arm=json.loads((base/'deployment/guardian/arm.json').read_bytes())
assert arm['capsuleSha256']==digest and arm['operationId']==values['plan']['operationId']
import root_runtime_control as C
gate=pathlib.Path(config['selection']['admissionDirectory'])
assert gate==f['sharedGate']['target'] and os.path.samefile(gate,f['sharedGate']['parent']/'admission')
fd,identity=C.directory(gate,0,0o755)
try:
 assert list(identity)==arm['admissionDirectoryIdentity']
 raw=C.read_at(fd,'open.json',0,0o444);assert raw==bytes.fromhex(config['admissionRecordHex'])
 os.unlink('open.json',dir_fd=fd);os.fsync(fd);assert not os.listdir(fd)
finally:os.close(fd)
endpoint=pathlib.Path(f['release']['endpoint']);grant=endpoint/'runtime-grant.json'
v=json.loads(grant.read_bytes());assert v['operationId']==arm['operationId'] and v['process']==arm['ownerProcess']
assert not (endpoint/'runtime-grant.revoked.json').exists();grant.rename(endpoint/'runtime-grant.revoked.json')
state=json.loads(f['statePath'].read_bytes());assert state['executionId']==f['executionId'] and state['authoritySha256']==f['authority']
extra={}
for kind in ('container','network','volume'):
 selected=list(state['resources'][kind].values())
 for ident in selected:
  row=F.inspect(kind,ident);labels=row['Config']['Labels'] if kind=='container' else row['Labels']
  assert labels.get(F.LABEL)==f['executionId']
  if ident not in f['owned'][kind]:f['owned'][kind].append(ident)
 extra[kind]=selected
F.cleanup_resources(f)
S.cleanup_code(f)
P.cleanup(root,f)
package.recheck()
assert root.resolve()==root and root.parent==pathlib.Path('/run') and root.name=='ido-owner-start-07131e32-eae1-411f-a85a-4224746b522a'
for path in (root,*root.rglob('*')):
 m=path.lstat();assert m.st_uid in (0,1000,65534) and (stat.S_ISDIR(m.st_mode) or (stat.S_ISREG(m.st_mode) and m.st_nlink==1)),str(path)
shutil.rmtree(root)
print(json.dumps(dict(status='manual-fixture-cleanup-confirmed',rootRemoved=not root.exists(),admissionClosed=True,grantRevoked=True,unitsAlreadyRemoved=True,accountAlreadyRemoved=True,ownedDockerResourcesRemoved=True,selectedResources=extra,automaticRecoveryVerified=False,originalFailedProofUnchanged=True,serverActions=0)))
'''
result=subprocess.run(['wsl','-d','Ubuntu','-u','root','--exec','python3','-I','-B','-'],input=code.encode(),capture_output=True,timeout=600)
(out/'post-failure-cleanup-stdout.bin').write_bytes(result.stdout)
(out/'post-failure-cleanup-stderr.bin').write_bytes(result.stderr)
proof=dict(exitCode=result.returncode,output=result.stdout.decode(errors='replace'),error=result.stderr.decode(errors='replace'))
(out/'post-failure-cleanup.json').write_text(json.dumps(proof,indent=2)+'\n',encoding='utf8')
print(json.dumps(proof));assert result.returncode==0
