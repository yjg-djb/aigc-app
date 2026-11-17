"""Preserve completed rehearsal evidence; never manufacture acceptance."""
import hashlib,json,shutil,subprocess,sys
from pathlib import Path
P=Path(__file__).resolve().parent
R=Path('C:/Users/pp/Documents/Codex/ido-account-deletion')
D=R/'deliverables/takeover-0149-20261114-v1/38-整链收口与总入口演练材料'
latest=list((P/'full-fixed-health').glob('cross-os-*'));assert len(latest)==1
assert (latest[0]/'validation.json').is_file(),'LATEST_RUN_NOT_FINISHED'
subprocess.run([sys.executable,'-X','utf8','-B',str(P/'summarize_runs.py')],check=True,capture_output=True)

def copy(src,dst):
 assert src.is_file() and not src.is_symlink()
 dst.parent.mkdir(parents=True,exist_ok=True)
 if dst.exists():assert dst.read_bytes()==src.read_bytes(),('EVIDENCE_ALREADY_DIFFERS',str(dst))
 else:shutil.copyfile(src,dst)

for group in ('full','full-fixed-journal','full-fixed-health'):
 runs=list((P/group).glob('cross-os-*'));assert len(runs)==1
 run=runs[0];v=json.loads((run/'validation.json').read_bytes())
 assert v['status'] in ('passed','failed') and v['temporaryRecipientRemoved']
 for name in ('validation.json','stderr.bin','exchange/linux-report.json','exchange/linux-accepted.json',
              'exchange/maintenance-records.json','exchange/recovery-stages.json','exchange/formal-timings.json'):
  src=run/name
  if src.exists():copy(src,D/'runs'/group/name)
 for f in run.glob('owner-start-*/proof.json'):copy(f,D/'runs'/group/'proof.json')
 for f in run.glob('owner-start-*/stderr.bin'):copy(f,D/'runs'/group/'linux-stderr.bin')
for name in ('health-implementation-commit.json','health-candidate-verification.json','health-original-probe.stdout',
             'health-fixed-probe.stdout','run-summary.json','profile-verification.json',
             'journal-scope-test.stdout','journal-fixture-commit.json','implementation-commit.json',
             'followup-cleanup.json','cleanup-control-probe.stdout','cleanup-control-fixed-final.stdout',
             'cleanup-helper-commit.json'):
 copy(P/name,D/name)
for f in (P/'health-checks').iterdir():
 if f.is_file():copy(f,D/'checks'/f.name)
for f in (P/'candidate-health').iterdir():
 if f.is_file():copy(f,D/'candidate'/f.name)
for n in ('test_bridge.py','test_journal_scope.py','test_snapshot_close.py','summarize_runs.py','collect_evidence.py'):
 copy(P/n,D/'test-helpers'/n)
for f in P.glob('bridge-check-*.stdout'):
 try:v=json.loads(f.read_bytes())
 except ValueError:continue
 if v.get('status')=='passed' and v.get('binaryStreamBytes')==262144:copy(f,D/'checks'/'bridge.stdout')
inputs=(R/'.tmp/0149-host-replica-inputs-20261117-v1')
latest_value=json.loads((latest[0]/'validation.json').read_bytes())
summary=dict(format='ido-0149-step4-status-v1',formalChainStatus=latest_value['status'],
 normalFormalChainPassed=latest_value['status']=='passed',hostEntryExecuted=False,hostPrepareExecuted=False,
 formalReleaseAccepted=latest_value.get('linuxAcceptance',{}).get('formalGuardianAccepted') is True,
 originalRunCleanupConfirmed=False,followupCleanupConfirmed=json.loads((P/'followup-cleanup.json').read_bytes())['followupCleanupConfirmed'],
 hostInputFilesPresent={n:(inputs/n).is_file() for n in ('receipt.json','authenticated-sources.zip','immutable-images.tar')},
 wholePackageRehearsal=False,deploymentReady=False,server0149Published=False)
(D/'result.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding='utf8',newline='\n')
inventory={p.relative_to(D).as_posix():dict(bytes=p.stat().st_size,sha256=hashlib.sha256(p.read_bytes()).hexdigest())
 for p in D.rglob('*') if p.is_file() and p.name!='evidence-inventory.json'}
(D/'evidence-inventory.json').write_text(json.dumps(inventory,ensure_ascii=False,sort_keys=True,indent=2),encoding='utf8',newline='\n')
print(json.dumps(summary))
