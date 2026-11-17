import json,subprocess
from pathlib import Path
P=Path(__file__).resolve().parent
script=r'''
import json,time,re,hashlib
from pathlib import Path
out=[]
for root in Path('/run').glob('ido-owner-start-*'):
 f=root/'fixture-exchange.json'
 if not f.is_file():continue
 exchange=json.loads(f.read_bytes())['path']
 if '0149-readonly-validation-20261117-v1' not in exchange:continue
 row=dict(root=str(root),exchange=exchange)
 for p in root.glob('*/deployment/launch0149-maintenance/plan.json'):
  row['secondsRemaining']=int(json.loads(p.read_bytes())['expiresAt']-time.time())
 row['records']=[str(p.relative_to(root)) for p in root.rglob('*.json') if any(x in p.name for x in ('receipt','verified','failure','accepted','arm','ready'))][-20:]
 row['errors']=[]
 row['postMigrationFiles']=[str(p.relative_to(root)) for p in root.rglob('*.json') if p.name in ('completed.json','release-accepted.json','stop-result.json') or p.name.startswith(('launch0149-business-','launch0149-release-'))]
 row['backups']={p.name:{n:(p/n).is_file() for n in ('app-restore-intent.json','app-verified.json','identity-restore-intent.json','identity-verified.json','receipt.json','recovery-request.json')} for p in root.rglob('launch0149-backup-*') if p.is_dir()}
 row['backupEvidence']={}
 for p in root.rglob('launch0149-backup-*'):
  if not p.is_dir():continue
  for name in ('app-verified.json','identity-verified.json','receipt.json'):
   f=p/name
   if f.is_file() and not f.is_symlink():
    b=f.read_bytes();assert len(b)<=131072
    row['backupEvidence'][p.name+'/'+name]=dict(sha256=hashlib.sha256(b).hexdigest(),value=json.loads(b))
 for p in root.glob('*/service-results.jsonl'):
  for line in p.read_text().splitlines()[-3:]:
   try:v=json.loads(line)
   except ValueError:continue
   if 'errorType' in v or 'code' in v:
    code=v.get('code','');row['errors'].append(dict(status=v.get('status'),errorType=v.get('errorType'),code=code if re.fullmatch('[A-Z0-9_]{1,100}',code) else 'REDACTED_NON_CODE'))
 out.append(row)
print(json.dumps(out))
'''
r=subprocess.run(['C:/Windows/System32/wsl.exe','-d','Ubuntu','-u','root','--exec','/usr/bin/python3','-I','-B','-'],input=script.encode(),capture_output=True,timeout=40)
assert r.returncode==0,r.stderr.decode(errors='replace')
rows=json.loads(r.stdout);(P/'latest-observation.json').write_bytes(r.stdout)
evidence=P/'captured-backup-records.json';saved=json.loads(evidence.read_bytes()) if evidence.exists() else {}
for row in rows:
 for name,value in row.pop('backupEvidence',{}).items():
  assert name not in saved or saved[name]==value
  saved[name]=value
evidence.write_text(json.dumps(saved,sort_keys=True,separators=(',',':')),encoding='utf8')
print(json.dumps(rows))
