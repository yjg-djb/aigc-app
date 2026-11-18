"""Collect public time markers for this single operation after the measurement runner exits."""
import json, pathlib, sys
import replica_exec, summarize_duration as S
P=pathlib.Path(__file__).resolve().parent
folder=P/sys.argv[1];v=S.summarize(folder);validation=S.load(folder/'validation.json');op=v['operationId']
i=S.load(folder/'install.json');assert validation['entryInstall']==i
code='op='+repr(op)+'\ndigest='+repr(validation['bundleSha256'])+'\n'+r'''
import json,pathlib,stat,uuid
from pathlib import Path
assert str(uuid.UUID(op))==op and Path('/opt/full-entry-fixture/.owner').read_text()=='0149-full-entry-local-only'
work=Path('/var/lib/ido-launch0149-execution-'+uuid.UUID(op).hex)
capsule=json.loads((work/'capsule.json').read_bytes());assert capsule['operationId']==op and capsule['bundleSha256']==digest
base=Path('/var/lib/ido-mobile-candidate-v1');marker={}
def read_times(root,names,prefix):
 if not root.exists():return
 assert root.resolve(strict=True)==root and root.is_dir()
 for n in names:
  path=root/n
  try:info=path.lstat()
  except FileNotFoundError:continue
  assert stat.S_ISREG(info.st_mode) and info.st_nlink==1
  marker[prefix+n]=info.st_mtime_ns
read_times(base/('launch0149-migration-'+op),('intent.json','plan.json','dispatch.json','response.json','verified.json','failure.json'),'migration/')
read_times(base/('launch0149-backup-'+op),('intent.json','app.dump.aesgcm','app-restore-intent.json','app-verified.json','identity.dump.aesgcm','identity-restore-intent.json','identity-verified.json','receipt.json'),'backup/')
read_times(work,('start-attempt.json','maintenance-scope.json','owner-started.json','recovery-ready.json','recovery-accepted.json','stop-result.json','failure.json'),'entry/')
print(json.dumps(marker))
'''
r=replica_exec.run(code,timeout=25);assert r.returncode==0,r.stderr.decode(errors='replace')[-350:]
marks=json.loads(r.stdout)
for label,a,b in [('migrationExecution','migration/dispatch.json','migration/response.json'),('migrationIncludingPlanAndReadback','migration/intent.json','migration/verified.json'),('fromEntryAttemptToStopResult','entry/start-attempt.json','entry/stop-result.json')]:
 if a in marks and b in marks:assert marks[b]>=marks[a];v['observedMarkerSeconds'][label]=S.delta(marks[a],marks[b])
v.update(stageFileMtimeNs=marks,candidateSourceChangedDuringMeasurement=False)
(folder/'duration-result.json').write_text(json.dumps(v,sort_keys=True)+'\n',encoding='utf8')
print(json.dumps({k:v[k] for k in v if k!='stageFileMtimeNs'}))

