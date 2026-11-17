import json, subprocess
from pathlib import Path
P=Path(__file__).resolve().parent
script=r'''
import hashlib,json,os,pathlib,stat,subprocess
operation='682cde12-f440-4f28-b374-7cda92af367c'
prefix='ido-host-2128a67f7e1d441797e86909b892fe16'
base=pathlib.Path('/run/ido-owner-start-92fa4de4-fbd2-43c5-9ead-da0cbd5a191e')
root=pathlib.Path('/var/lib')/('ido-launch0149-fences-'+operation)
systemd=pathlib.Path('/etc/systemd/system')
assert root.resolve()==root and root.is_dir() and root.stat().st_uid==0
names={prefix+'-'+key+suffix for key,suffix in [('main','.service'),('recovery','.service'),('backup','.service'),('backup-timer','.timer'),('external','.service'),('external-timer','.timer'),('signer','.service'),('probe','.service')]}
def read(p):
 s=p.lstat();assert p.resolve()==p and stat.S_ISREG(s.st_mode) and s.st_uid==0 and s.st_nlink==1
 return p.read_bytes()
records={p.name:json.loads(read(p)) for p in root.iterdir()}
assert records['active']['operationId']==operation and records['active']['contractSha256']=='88fe389e447026443765c6cefa684659f025646d94b81ac494d9209c082de416'
assert {v['unit'] for v in records.values() if 'unit' in v}<=names
assert {p.name for p in systemd.glob(prefix+'*')}<=names|{n+'.d' for n in names}
files={};states={}
for n in sorted(names):
 r=subprocess.run(['/usr/bin/systemctl','show',n,'--property=LoadState,ActiveState,MainPID,ControlPID,Job,ControlGroup'],capture_output=True,text=True,check=True)
 s=dict(line.split('=',1) for line in r.stdout.splitlines());states[n]=s
 assert s['ActiveState'] in ('inactive','failed') and s.get('MainPID','0')=='0' and s.get('ControlPID','0')=='0' and not s['Job'] and not s.get('ControlGroup','')
 p=systemd/n;raw=read(p)
 # The eight exact fixture names are bound by the recorded maintenance operation.
 assert (b'ExecStart=/usr/bin/sleep ' in raw or n.endswith('.timer') or n.endswith('-probe.service'))
 files[str(p)]=raw
 drop=systemd/(n+'.d')
 if drop.exists():
  assert drop.resolve()==drop and drop.is_dir() and drop.stat().st_uid==0
  for f in drop.iterdir():
   assert f.name in ('zz-ido-maintenance-'+operation+'.conf','zz-0149-owner.conf')
   b=read(f)
   if f.name.startswith('zz-ido-maintenance-'):assert hashlib.sha256(b).hexdigest()=='f973d944debf9fc9f42d06b93f0f52a053904cfbcf99b14aee2582226b36d427'
   else:assert str(base).encode() in b
   files[str(f)]=b
for p in root.iterdir():files[str(p)]=read(p)
proof=dict(operationId=operation,scope='exact-local-fixture-units-and-fence-only',statesBefore=states,records=records,files={n:dict(bytes=len(b),sha256=hashlib.sha256(b).hexdigest()) for n,b in files.items()})
for n,b in files.items():
 p=pathlib.Path(n);assert read(p)==b;p.unlink()
for n in names:
 p=systemd/(n+'.d')
 if p.exists():p.rmdir()
root.rmdir()
subprocess.run(['/usr/bin/systemctl','daemon-reload'],capture_output=True,check=True)
for n in names:
 subprocess.run(['/usr/bin/systemctl','reset-failed',n],capture_output=True)
 r=subprocess.run(['/usr/bin/systemctl','show','--value','--property=LoadState',n],capture_output=True,check=True)
 assert r.stdout.strip()==b'not-found'
assert not root.exists() and not list(systemd.glob(prefix+'*'))
proof.update(fixtureUnitsAndFenceRemoved=True,originalRunCleanupConfirmed=False,originalRunStatus='failed',serverActions=0)
print(json.dumps(proof))
'''
r=subprocess.run(['C:/Windows/System32/wsl.exe','-d','Ubuntu','-u','root','--exec','/usr/bin/python3','-I','-B','-'],input=script.encode(),capture_output=True,timeout=60)
(P/'followup-fence-cleanup.stdout').write_bytes(r.stdout)
(P/'followup-fence-cleanup.stderr').write_bytes(r.stderr)
assert r.returncode==0,r.stderr.decode(errors='replace')[-1500:]
v=json.loads(r.stdout)
(P/'followup-fence-cleanup.json').write_text(json.dumps(v,indent=2),encoding='utf8')
print(json.dumps({k:v[k] for k in ('fixtureUnitsAndFenceRemoved','originalRunCleanupConfirmed','originalRunStatus','serverActions')}))
