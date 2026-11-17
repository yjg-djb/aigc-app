import json
from pathlib import Path
P=Path(__file__).resolve().parent
rows=[]
for group in ('full','full-fixed-journal','full-fixed-health'):
 for run in sorted((P/group).glob('cross-os-*')):
  path=run/'validation.json'
  if not path.exists():
   rows.append(dict(group=group,run=run.name,status='running'));continue
  v=json.loads(path.read_bytes());row=dict(group=group,run=run.name,status=v['status'],exitCode=v.get('exitCode'),windowsAccepted=v.get('windowsAccepted'),temporaryRecipientRemoved=v.get('temporaryRecipientRemoved'),bundle=v.get('originalBundleSha256'))
  row['cleanupConfirmed']=bool(v.get('cleanupFiles')) and len(v['cleanupFiles'])==len(v.get('businessProofFiles',[]))
  for name in ('linux-accepted.json','recovery-stages.json','maintenance-records.json'):
   f=run/'exchange'/name
   if not f.exists():continue
   data=json.loads(f.read_bytes())
   if name=='linux-accepted.json':row['accepted']=data
   elif name=='recovery-stages.json':row['recovery']={k:data[k] for k in ('exported','accepted','failed')}
   else:
    row['records']=[]
    for k,item in data.items():
     value=item['value'];entry=dict(name=k,sha256=item['sha256'])
     for field in ('status','code','errorType'):
      if field in value:entry[field]=value[field]
     row['records'].append(entry)
  rows.append(row)
(P/'run-summary.json').write_text(json.dumps(rows,ensure_ascii=False,indent=2),encoding='utf8')
print(json.dumps(rows,ensure_ascii=False))
