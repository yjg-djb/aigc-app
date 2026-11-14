"""Pure local source inventory preparation; never imports runtime/controller code."""
from pathlib import Path
import hashlib,json,subprocess
ROOT=Path('C:/Users/pp/Documents/Codex/ido-account-deletion')
OUT=Path(__file__).resolve().parent
COMMIT='9426f851b1179805fd74d5bd543f88d9182b0888'
CURRENT='34bcd68236c945dcaa6c181b1d505867'
FILES={
 'deployment-common.py':'.tmp/creation-display-release-20261111-v1/runtime/operations/deployment-common.py',
 'backup-source.py':'ops/database-backup-20261109/backup.py',
 'prepare-backup.py':'ops/database-backup-20261109/prepare-backup.py',
 'retention.py':'ops/unified-release-20261107/retention.py',
 'switch.py':'ops/unified-release-20261107/switch.py',
 'database.py':'ops/unified-release-20261107/database.py',
 'switch-creation.py':'ops/creation-display-release-20261111/switch-creation.py',
 'linux-service.py':'.tmp/creation-display-release-20261111-v1/runtime/runtime/linux-service.py',
 'linux-runner.py':'.tmp/creation-display-release-20261111-v1/runtime/runtime/linux-runner.py',
 'linux-state.py':'.tmp/creation-display-release-20261111-v1/runtime/runtime/linux-state.py',
 'linux-recovery.py':'.tmp/creation-display-release-20261111-v1/runtime/runtime/linux-recovery.py',
 'session-review-unit-switch.py':'ops/mobile-candidate/session-review-unit-switch.py',
 'renewal-hook.sh.in':'ops/production-entry-20261111/api-renewal-deploy-hook.sh.in',
 'configure-renewal.py':'ops/production-entry-20261111/configure-renewal.py',
 'deployment_lease.py':'ops/launch-release-20261112/deployment_lease.py',
}
def pin(raw):return {'bytes':len(raw),'sha256':hashlib.sha256(raw).hexdigest()}
head=subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip()
if head!=COMMIT:raise RuntimeError('SOURCE_HEAD_CHANGED')
pins={}
inputs=OUT/'source-snapshots';inputs.mkdir(exist_ok=False)
for name,rel in FILES.items():
 raw=(ROOT/rel).read_bytes();(inputs/name).write_bytes(raw)
 pins[name]={'repositoryPath':rel,'kind':'local-reconstructed-historical-runtime' if rel.startswith('.tmp/') else 'tracked-source',**pin(raw)}
 if not rel.startswith('.tmp/'):
  blob=subprocess.check_output(['git','show',COMMIT+':'+rel],cwd=ROOT)
  pins[name]['gitBlobSha256']=hashlib.sha256(blob).hexdigest()
  pins[name]['worktreeNormalizesToCommit']=raw.replace(b'\r\n',b'\n')==blob.replace(b'\r\n',b'\n')
  if not pins[name]['worktreeNormalizesToCommit']:raise RuntimeError('TRACKED_SOURCE_DIFFERS')
obsrel='deliverables/takeover-0149-20261114-v1/06b-状态文件与托管详情-用户回传.json'
raw=(ROOT/obsrel).read_bytes();obs=json.loads(raw)
report={'sourceCommit':COMMIT,'actualRepoChanged':False,'serverCommands':0,'sourceFiles':pins,'observation':{'repositoryPath':obsrel,**pin(raw),'observedAt':obs['completedAt'],'unitBytesAuthenticated':False,'writerQuiescenceVerified':False},'observedUnits':obs['units']}
(OUT/'source-evidence.json').write_text(json.dumps(report,indent=2,ensure_ascii=False)+'\n',encoding='utf-8',newline='\n')
print(json.dumps({'sourceFiles':len(pins),'head':head,'readOnly':True}))
