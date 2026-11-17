import json,subprocess,sys
from pathlib import Path
P=Path(__file__).resolve().parent
modules=(Path(sys.argv[1]) if len(sys.argv)>1 else P/'full-fixed-health/modules').resolve().as_posix();modules='/mnt/c/'+modules[3:]
prefix=sys.argv[2] if len(sys.argv)>2 else 'cleanup-control-probe'
script='MODULES='+repr(modules)+'\n'+r'''
import json,sys,pathlib,uuid,subprocess,shutil
sys.path.insert(0,MODULES)
import owner_release_fixture as E
token=uuid.uuid4().hex;operation=str(uuid.UUID(token));base=pathlib.Path('/run')/('ido-cleanup-probe-'+token);base.mkdir(mode=0o700)
names={'guardian':'ido-launch0149-guardian-'+token+'.service','main':'ido-cleanup-main-'+token+'.service'}
created=[];drops=[]
try:
 for name in names.values():
  p=pathlib.Path('/run/systemd/system')/name;assert not p.exists();p.write_bytes(b'[Service]\nType=oneshot\nExecStart=/usr/bin/true\n');created.append(p)
 main=pathlib.Path('/run/systemd/system')/(names['main']+'.d');main.mkdir();drops.append(main)
 for name in ('zz-0149-owner.conf','zz-ido-maintenance-'+operation+'.conf','zzzz-0149-runtime-handoff.conf'):
  p=main/name;p.write_bytes(b'[Service]\nEnvironment=IDO_SYNTHETIC_CLEANUP_TEST=1\n')
 E.command(['/usr/bin/systemctl','daemon-reload'])
 fixture={'base':base,'release':{'guardianUnit':names['guardian'],'ownerUnit':names['main'],'endpoint':str(base/'endpoint')}}
 try:
  E.cleanup_control(fixture)
  assert sorted(p.name for p in main.iterdir())==sorted(('zz-0149-owner.conf','zz-ido-maintenance-'+operation+'.conf'))
  out={'status':'cleanup-passed','outerOwnedDropinsRetained':True}
 except Exception as error:out={'status':'cleanup-refused','errorType':type(error).__name__,'error':str(error),'remainingDropins':sorted(p.name for p in main.iterdir())}
finally:
 remaining=[p.name for p in created if p.exists()]
 if remaining:subprocess.run(['/usr/bin/systemctl','stop','--',*remaining],capture_output=True,check=True)
 for d in drops:
  if d.exists():
   for p in d.iterdir():assert p.is_file() and not p.is_symlink();p.unlink()
   d.rmdir()
 for p in created:
  if p.exists():assert p.is_file() and not p.is_symlink();p.unlink()
 E.command(['/usr/bin/systemctl','daemon-reload'])
 assert base.parent==pathlib.Path('/run') and base.name=='ido-cleanup-probe-'+token;shutil.rmtree(base)
out['testResourcesRemoved']=True;print(json.dumps(out))
'''
r=subprocess.run(['C:/Windows/System32/wsl.exe','-d','Ubuntu','-u','root','--exec','/usr/bin/python3','-I','-B','-'],input=script.encode(),capture_output=True,timeout=60)
(P/(prefix+'.stdout')).write_bytes(r.stdout);(P/(prefix+'.stderr')).write_bytes(r.stderr)
assert r.returncode==0,r.stderr.decode(errors='replace')[-2000:]
print(r.stdout.decode())
