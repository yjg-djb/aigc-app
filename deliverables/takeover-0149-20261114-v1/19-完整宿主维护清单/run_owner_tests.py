import base64,hashlib,json,subprocess,uuid
from pathlib import Path
P=Path(__file__).resolve().parent
names=('host_unit_control.py','owner_unit_start.py','cooperative_unit_control.py','maintenance_journal.py','deployment_lease.py','test_owner_start_units.py')
data={n:(P/n).read_bytes() for n in names};pins={n:hashlib.sha256(b).hexdigest() for n,b in data.items()}
value=dict(job='ido-owner-test-'+uuid.uuid4().hex,files={n:base64.b64encode(b).decode() for n,b in data.items()})
code=r'''
import base64,json,os,pathlib,shutil,sys,unittest
p=json.loads(base64.b64decode(PAYLOAD));root=pathlib.Path('/run')/p['job'];assert os.geteuid()==0 and not root.exists();root.mkdir(mode=0o700)
before={str(x) for x in pathlib.Path('/etc/systemd/system').glob('ido-owner-unit-*')}|{str(x) for x in pathlib.Path('/run').glob('ido-owner-unit-*')}
for n,b in p['files'].items():(root/n).write_bytes(base64.b64decode(b))
sys.path.insert(0,str(root));import test_owner_start_units as T
result=unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromModule(T))
after={str(x) for x in pathlib.Path('/etc/systemd/system').glob('ido-owner-unit-*')}|{str(x) for x in pathlib.Path('/run').glob('ido-owner-unit-*')}
assert root.resolve()==root and root.parent==pathlib.Path('/run') and root.name==p['job'];shutil.rmtree(root)
print(json.dumps(dict(status='passed' if result.wasSuccessful() and before==after else 'failed',tests=result.testsRun,realSystemd=True,previousBusinessStagesSynthetic=True,cleanupConfirmed=before==after and not root.exists())))
'''
script='PAYLOAD='+repr(base64.b64encode(json.dumps(value).encode()).decode())+'\n'+code
r=subprocess.run(['C:/Windows/System32/wsl.exe','-d','Ubuntu','-u','root','--exec','/usr/bin/python3','-I','-B','-'],input=script.encode(),capture_output=True,timeout=600)
(P/'owner-unit.stdout').write_bytes(r.stdout);(P/'owner-unit.stderr').write_bytes(r.stderr)
rows=[json.loads(x) for x in r.stdout.splitlines() if x.startswith(b'{')];assert r.returncode==0 and len(rows)==1,(r.returncode,r.stderr[-1000:])
report=dict(rows[0],sourcePins=pins);(P/'owner-unit-proof.json').write_text(json.dumps(report,indent=2)+'\n',encoding='utf8');print(json.dumps(report))
assert report['status']=='passed' and all((P/n).read_bytes()==b for n,b in data.items())
