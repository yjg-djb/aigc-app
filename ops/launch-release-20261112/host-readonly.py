"""Bounded read-only production/backup inventory; no credentials or DB rows."""
import hashlib,json,socket,subprocess
from pathlib import Path
from datetime import datetime,timezone

def emit(kind,**data):
 print(json.dumps(dict(kind=kind,**data),ensure_ascii=True))
def document(path,keys):
 p=Path(path)
 if not p.is_file(): return emit('file',name=p.name,present=False)
 raw=p.read_bytes()
 if len(raw)>8000000: raise SystemExit('STOP: oversized metadata')
 obj=json.loads(raw)
 emit('file',name=p.name,sha256=hashlib.sha256(raw).hexdigest(),values={k:obj[k] for k in keys if k in obj})
assert socket.gethostname().split('.')[0]=='ido-staging-app-01','WRONG_HOST'
ident='34bcd68236c945dcaa6c181b1d505867'
base=Path('/var/lib/ido-ai-deployment-'+ident)
runtime=Path('/srv/ido-mobile-candidate-v1/creation-display-20261111-v1')
emit('observation',at=datetime.now(timezone.utc).isoformat(),host=socket.gethostname())
for suffix in ('api','agent','app-db','identity','identity-db','edge'):
 r=subprocess.run(['docker','inspect','ido-mobile-candidate-v1-'+ident+'-'+suffix],capture_output=True,text=True,timeout=15)
 if r.returncode: emit('container',role=suffix,inspectFailed=True); continue
 c=json.loads(r.stdout)[0]; s=c['State']
 emit('container',role=suffix,image=c['Image'],running=s['Running'],health=s.get('Health',{}).get('Status'),restarts=c['RestartCount'])
document(base/'creation-display-switch-20261111-v1/complete.json',['apiImage','agentImage','schemaChanges','runtime','servicesHealthy','admissionOpen'])
document('/var/tmp/ido-creation-display-api-20261111-v1/receipt.json',['apiImage','parentImage','sourceCommit','sourceManifestSha256','labels'])
for name in ('ai-deployment-manifest.json','runtime/linux-runtime-template.json','admission/open.json'):
 document(runtime/name,['format','executionId','open'])
backup=Path('/var/lib/ido-db-backups-'+ident)
if backup.exists():
 receipts=sorted(backup.glob('*/receipt.json'),reverse=True)[:2]
 emit('backup',recentReceiptCount=len(receipts))
 for p in receipts: document(p,['run','status','created','restoreContainersRemoved','databasesSnapshotSeparately','liveDatabaseWrites'])
else: emit('backup',present=False)
for unit in ('ido-db-backup-'+ident+'.timer','ido-db-backup-'+ident+'.service','certbot.timer'):
 r=subprocess.run(['systemctl','show',unit,'--no-pager','--property=LoadState,ActiveState,UnitFileState,Result,ExecMainStatus,NextElapseUSecRealtime,LastTriggerUSec'],capture_output=True,text=True,timeout=10)
 emit('unit',unit=unit,result=r.stdout.strip().splitlines())
r=subprocess.run(['df','-B1','--output=size,used,avail,pcent','/var/lib'],capture_output=True,text=True,timeout=10)
emit('disk',lines=r.stdout.strip().splitlines())
emit('complete',servicesChanged=False,databaseWrites=0)
