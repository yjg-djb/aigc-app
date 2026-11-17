import json,subprocess
from pathlib import Path
P=Path(__file__).resolve().parent
script='''import json,pathlib,subprocess,time
out=[]
for root in pathlib.Path('/run').glob('ido-owner-start-*'):
 f=root/'fixture-exchange.json'
 if not f.exists():continue
 exchange=json.loads(f.read_bytes())['path']
 if '0149-formal-activation-20261117-v1' not in exchange:continue
 row=dict(root=str(root),exchange=exchange)
 plans=list(root.glob('*/deployment/launch0149-maintenance/plan.json'))
 if plans:row['maintenanceSecondsRemaining']=round(json.loads(plans[0].read_bytes())['expiresAt']-time.time())
 for name in ('formal-fixture-error.json','release-root-results.jsonl','release-root-stderr.txt','formal-task-inventory.json'):
  matches=list(root.rglob(name))
  if matches:row[name]=[p.read_text()[-2400:] for p in matches]
 row['records']=[str(p.relative_to(root)) for p in root.rglob('*.json') if any(x in p.name for x in ('receipt','verified','failure','accepted','arm','scope','ready'))][-24:]
 row['backupFiles']={p.name:sorted(f.name for f in p.iterdir()) for p in root.rglob('launch0149-backup-*') if p.is_dir()}
 out.append(row)
print(json.dumps(out))
'''
r=subprocess.run(['C:/Windows/System32/wsl.exe','-d','Ubuntu','-u','root','--exec','/usr/bin/python3','-I','-B','-'],input=script.encode(),capture_output=True,timeout=40)
print(r.stdout.decode(errors='replace'));assert r.returncode==0
