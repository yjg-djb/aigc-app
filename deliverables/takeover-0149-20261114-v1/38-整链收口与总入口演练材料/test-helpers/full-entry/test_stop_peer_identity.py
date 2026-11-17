import pathlib,subprocess,json,base64,hashlib,replica_exec
P=pathlib.Path(__file__).resolve().parent
O=pathlib.Path('C:/Users/pp/Documents/Codex/ido-account-deletion/ops/launch-release-20261112')
sources={'old':(P/'full-entry-public-bound-v15/bundle/maintenance_owner_channel.py').read_bytes(),'new':(O/'maintenance_owner_channel.py').read_bytes()}
payload={k:base64.b64encode(v).decode() for k,v in sources.items()}
code='payload='+repr(payload)+'\n'+r'''
import pathlib,subprocess,json,base64,hashlib,uuid,os,shutil,time
token=uuid.uuid4().hex;root=pathlib.Path('/run')/('ido-stop-peer-'+token);root.mkdir(mode=0o755)
units={k:'ido-stop-peer-'+token+'-'+k+'.service' for k in ('main','recovery')}
for name,encoded in payload.items():(root/(name+'.py')).write_bytes(base64.b64decode(encoded));(root/(name+'.py')).chmod(0o444)
probe=r"""
import sys,os,json,importlib.util
from pathlib import Path
root=Path(__file__).parent;cfg=json.loads((root/'case.json').read_bytes())
spec=importlib.util.spec_from_file_location('selected',root/(cfg['version']+'.py'));m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
selection=dict(main=cfg['units']['main'],recovery=cfg['units']['recovery'],executionId='fixture',authoritySha256='a'*64,runtimePins={'template':'b'*64})
state=dict(executionId='fixture',authoritySha256='a'*64,runtimeTemplateSha256='b'*64)
if cfg['mode']=='wrong-invocation':os.environ['INVOCATION_ID']='f'*32
if cfg['mode']=='missing-invocation':os.environ.pop('INVOCATION_ID',None)
try:m.Client(selection,lambda:None).stop_guard(state);result={'status':'accepted'}
except Exception as e:result={'status':'refused','code':str(e)}
print(json.dumps(dict(case=cfg['case'],**result)),flush=True)
"""
(root/'probe.py').write_text(probe);(root/'probe.py').chmod(0o444)
paths=[];cases=[]
def ctl(*args,check=True):
 r=subprocess.run(['systemctl','--no-pager',*args],capture_output=True,timeout=20)
 if check:assert r.returncode==0,r.stderr.decode()[-300:]
 return r
try:
 for role,u in units.items():
  f=pathlib.Path('/run/systemd/system')/u;assert not f.exists()
  f.write_text('[Service]\nType=oneshot\nUser=65534\nGroup=65534\nExecStart=/usr/bin/python3 -I -B '+str(root/'probe.py')+'\nNoNewPrivileges=yes\nProtectSystem=strict\nProtectHome=yes\nPrivateTmp=yes\n');f.chmod(0o644);paths.append(f)
 ctl('daemon-reload')
 for version,role,mode,expected in [('old','recovery','normal','refused'),('new','recovery','normal','accepted'),('new','main','normal','accepted'),('new','recovery','wrong-invocation','refused'),('new','recovery','missing-invocation','refused')]:
  label='-'.join((version,role,mode))
  (root/'case.json').write_text(json.dumps(dict(case=label,version=version,mode=mode,units=units)));(root/'case.json').chmod(0o444)
  ctl('start',units[role]);rows=[]
  for _ in range(20):
   lines=subprocess.check_output(['journalctl','--no-pager','-u',units[role],'-o','cat']).splitlines()
   rows=[json.loads(line) for line in lines if line.startswith(b'{') and json.loads(line).get('case')==label]
   if rows:break
   time.sleep(.1)
  assert len(rows)==1 and rows[0]['case']==label and rows[0]['status']==expected,rows
  if version=='old':assert rows[0]['code']=='OWNER_CHANNEL_MANAGER_IDENTITY'
  if mode=='wrong-invocation':assert rows[0]['code']=='OWNER_CHANNEL_STOP_PROCESS'
  if mode=='missing-invocation':assert rows[0]['code']=='OWNER_CHANNEL_STOP_INVOCATION'
  cases.append(rows[0])
finally:
 for f in paths:
  ctl('stop',f.name,check=False)
  fields=dict(x.split('=',1) for x in ctl('show',f.name,'--property=MainPID,ControlPID').stdout.decode().splitlines());assert fields=={'MainPID':'0','ControlPID':'0'}
  assert f.parent==pathlib.Path('/run/systemd/system') and f.name in units.values() and not f.is_symlink();f.unlink()
 ctl('daemon-reload')
 for f in paths:assert ctl('show',f.name,'--property=LoadState','--value').stdout.strip()==b'not-found'
 assert root.resolve()==root and root.parent==pathlib.Path('/run') and root.name=='ido-stop-peer-'+token
 assert all(p.is_file() and not p.is_symlink() and p.stat().st_uid==0 for p in root.iterdir());shutil.rmtree(root)
print(json.dumps(dict(status='passed',cases=cases,realSystemd=True,uid=65534,resourcesSynthetic=True,cleanupConfirmed=not root.exists(),serverActions=0)))
'''
r=subprocess.run([*replica_exec.WSL,'/usr/bin/python3','-I','-B','-'],input=code.encode(),capture_output=True,timeout=160)
(P/'stop-peer-identity.stdout').write_bytes(r.stdout);(P/'stop-peer-identity.stderr').write_bytes(r.stderr)
assert r.returncode==0,r.stderr.decode(errors='replace')[-1400:]
d=json.loads(r.stdout);d['sourcePins']={k:hashlib.sha256(v).hexdigest() for k,v in sources.items()}
assert (O/'maintenance_owner_channel.py').read_bytes()==sources['new']
(P/'stop-peer-identity.json').write_text(json.dumps(d,indent=2)+'\n')
print(json.dumps(d))
