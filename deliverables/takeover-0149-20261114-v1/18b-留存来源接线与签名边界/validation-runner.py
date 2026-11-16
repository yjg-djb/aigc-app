import base64,hashlib,json,subprocess,sys,uuid
from pathlib import Path
S=Path(__file__).resolve().parent;R=Path('C:/Users/pp/Documents/Codex/ido-account-deletion');O=R/'ops/launch-release-20261112'
out=S/('validation-'+uuid.uuid4().hex[:8]);out.mkdir();(S/'latest-validation.json').write_text(json.dumps({'path':str(out)}))
names=['retention_control_sources.py','test_retention_control_sources.py','control-source-inputs/retention-units.json','host_unit_control.py','cooperative_unit_control.py','maintenance_journal.py']
files={n:((S if (S/n).is_file() else O)/n).read_bytes() for n in names}
payload={'root':'/run/ido-retention-source-'+uuid.uuid4().hex,'unit':'ido0149-retention-source-'+uuid.uuid4().hex,'files':{n:base64.b64encode(b).decode() for n,b in files.items()}}
script='PAYLOAD='+repr(base64.b64encode(json.dumps(payload).encode()).decode())+'\n'+r'''
import base64,json,os,pathlib,sys,unittest,importlib,hashlib
p=json.loads(base64.b64decode(PAYLOAD));root=pathlib.Path(p['root']);assert os.geteuid()==0 and root.parent==pathlib.Path('/run') and not root.exists();root.mkdir(mode=0o700)
created={};H=None
try:
 for n,b in p['files'].items():
  target=root/n;target.parent.mkdir(parents=True,exist_ok=True,mode=0o700);target.write_bytes(base64.b64decode(b));target.chmod(0o400)
 sys.path.insert(0,str(root));import retention_control_sources as S,host_unit_control as H,test_retention_control_sources as T
 result=unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromModule(T))
 assert result.wasSuccessful() and result.testsRun==31 and not result.skipped
 pair=next(n[:-8] for n in T.CAT['units'] if n.endswith('.service'))
 for suffix in ('.service','.timer'):
  path=pathlib.Path('/etc/systemd/system')/(p['unit']+suffix)
  assert not path.exists() and not path.is_symlink() and not path.with_name(path.name+'.d').exists()
  raw=T.CAT['units'][pair+suffix]['content'].replace(pair,p['unit']).encode()
  with path.open('xb') as f:f.write(raw)
  path.chmod(0o644);created[str(path)]=raw
 H.command(['/usr/bin/systemctl','daemon-reload'])
 checks=[]
 for path,raw in created.items():
  name=pathlib.Path(path).name;assert H.read(path)==raw
  cfg=H.configuration(name);S.validate_configuration(name,cfg,raw.decode())
  state=H.command(['/usr/bin/systemctl','show',name,'--property=ActiveState,MainPID,ControlPID,Job']).decode()
  assert 'ActiveState=inactive' in state and all(x in ('MainPID=0','ControlPID=0','Job=','ActiveState=inactive') for x in state.strip().splitlines()),state
  checks.append({'unitType':name.rsplit('.',1)[1],'configuration':cfg,'neverStarted':True})
 print(json.dumps(dict(status='passed',unitTests=result.testsRun,skipped=len(result.skipped),realManagerCases=checks,productionHostExecuted=False,servicesStarted=0,databaseWrites=0)))
finally:
 for path,raw in created.items():
  f=pathlib.Path(path);assert not f.is_symlink() and f.read_bytes()==raw;f.unlink()
 if created:H.command(['/usr/bin/systemctl','daemon-reload'])
 for n,b in p['files'].items():
  f=root/n;assert not f.is_symlink() and f.read_bytes()==base64.b64decode(b);f.unlink()
 (root/'control-source-inputs').rmdir();root.rmdir()
'''
p=subprocess.run(['C:/Windows/System32/wsl.exe','-d','Ubuntu','-u','root','--exec','/usr/bin/python3','-I','-B','-'],input=script.encode(),capture_output=True,timeout=180)
(out/'linux.stdout').write_bytes(p.stdout);(out/'linux.stderr').write_bytes(p.stderr)
(out/'exit.json').write_bytes((json.dumps({'exitCode':p.returncode})+'\n').encode())
assert p.returncode==0,p.stderr.decode(errors='replace')[-3000:]
proof=json.loads(p.stdout);proof['sourcePins']={n:hashlib.sha256(b).hexdigest() for n,b in files.items()};proof['localUnitsCleaned']=2
(out/'proof.json').write_bytes((json.dumps(proof,indent=2)+'\n').encode())
print(json.dumps({'status':'passed','unitTests':31,'realManagerQueries':2,'localUnitsCleaned':2,'evidence':str(out)}))
