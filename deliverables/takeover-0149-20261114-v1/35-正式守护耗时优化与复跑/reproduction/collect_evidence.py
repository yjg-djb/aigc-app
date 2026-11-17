"""Allowlisted collection only after every local run reaches terminal cleanup."""
import hashlib,json,re
from pathlib import Path
P=Path(__file__).resolve().parent;D=P/'delivery';D.mkdir(exist_ok=True)
def canonical(x):return json.dumps(x,sort_keys=True,separators=(',',':'),allow_nan=False).encode()
def pin(b):return dict(bytes=len(b),sha256=hashlib.sha256(b).hexdigest())
def copy(src,name):
 b=src.read_bytes();assert not re.search(rb'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----',b),name
 f=D/name;f.parent.mkdir(parents=True,exist_ok=True);assert not f.exists();f.write_bytes(b)
results={}
for label,folder in [('profile','before'),('startup-failure','after'),('optimized','after-fixed')]:
 H=P/folder;r=next(H.glob('cross-os-*'));v=json.loads((r/'validation.json').read_bytes());proof=next(r.glob('owner-start-*/proof.json'));p=json.loads(proof.read_bytes())
 assert p['cleanupConfirmed'] and p['sourcePinsStable'] and v['temporaryRecipientRemoved'],label
 results[label]=dict(status=v['status'],exitCode=v['exitCode'],cleanupConfirmed=True,sourcePinsStable=True,temporaryRecipientRemoved=True,windowsAccepted=v['windowsAccepted'],wholePackageRehearsal=False)
 for n in ('validation.json','stdout.bin','stderr.bin'):copy(r/n,label+'/'+n)
 copy(proof,label+'/proof.json')
 for n in ('stdout.bin','stderr.bin'):copy(proof.parent/n,label+'/linux-'+n)
 for n in ('linux-report.json','maintenance-records.json','recovery-stages.json','formal-timings.json','signed.json','public.json','request.json','linux-accepted.json'):
  if (r/'exchange'/n).exists():copy(r/'exchange'/n,label+'/'+n)
 for f in sorted((r/'exchange').glob('formal-timings-*.json')):copy(f,label+'/snapshots/'+f.name)
 for n in ('activation-harness-sources.json','formal-harness-sources.json','harness-sources.json','selected-bundle.json','run_formal_activation_rehearsal.py'):copy(H/n,label+'/harness/'+n)
 for n in ('formal_activation_fixture.py','formal_timing_fixture.py','formal_owner_wrapper.py','formal_owner_fixture.py','owner_start_fixture.py','owner_release_fixture.py','test_owner_start.py','formal-source-list.json'):
  copy(H/'modules'/n,label+'/harness/modules/'+n)
 for line in p['cases'][0].get('releaseDiagnostics',{}).get('release-root-results.jsonl','').splitlines():
  value=json.loads(line)
  if 'ownerStart' in value:results[label]['rootOutcome']={k:v for k,v in value['ownerStart'].items() if k in ('status','errorCode','errorType','channelError')}
for n in ('unit.stdout','unit.stderr','profile-stop.stdout','profile-stop.stderr','candidate-verification.json','candidate-verification-v2.json','fix-commit.json','compatibility-commit.json'):
 copy(P/n,'checks/'+n)
if (P/'captured-backup-records.json').exists():
 copy(P/'captured-backup-records.json','optimized/captured-backup-records.json')
for folder in ('experiment-ancestor-only','checks-68','checks-first-fix'):
 for n in ('unit.stdout','unit.stderr'):copy(P/folder/n,'checks/'+folder+'/'+n)
for n in ('setup.py','prepare_fix.py','run_unit_checks.py','stop_profile.py','observe.py','build_candidate.py','build_candidate_v2.py'):
 copy(P/n,'reproduction/'+n)
for n in ('staged-owner.py','host_release_prepare.py','test_runtime_read_pass.py','formal_activation_fixture.py'):
 copy(P/'sources'/n,'reproduction/final-source/'+n)
for n in ('artifact.json','extract-package.py'):
 copy(P/'candidate-v2'/n,n)
copy(P/'candidate-v2/ido-0149-execution.zip','ido-0149-execution-runtime-read-20261117-v1.zip')
copy(P/'candidate/artifact.json','startup-failure/candidate-artifact.json')
micro=json.loads((P/'unit.stdout').read_text().splitlines()[1])['benchmark']
results.update(tests=118,microbenchmark=micro,sourceCommit='255579b18bbbbd8bce469886fd04563ff507772e',hostEntryExecuted=False,wholePackageRehearsal=False,deploymentReady=False,serverActions=0,mobileBuilds=0)
(D/'result.json').write_bytes(canonical(results))
print(json.dumps(results))
