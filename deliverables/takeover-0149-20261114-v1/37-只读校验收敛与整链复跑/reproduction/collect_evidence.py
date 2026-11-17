"""Preserve terminal evidence; never publish recovery capsules or private keys."""
import hashlib,json,re,zipfile
from pathlib import Path
P=Path(__file__).resolve().parent;H=P/'rehearsal'
r=next(H.glob('cross-os-*'));v=json.loads((r/'validation.json').read_bytes())
proof=next(r.glob('owner-start-*/proof.json'));p=json.loads(proof.read_bytes())
assert v['status'] in ('passed','failed') and p['cleanupConfirmed'] and p['sourcePinsStable'] and v['temporaryRecipientRemoved']
D=P/'delivery';D.mkdir()
def canonical(x):return json.dumps(x,sort_keys=True,separators=(',',':'),allow_nan=False).encode()
def copy(src,name):
 raw=src.read_bytes();assert not re.search(rb'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----',raw)
 out=D/name;out.parent.mkdir(parents=True,exist_ok=True);out.write_bytes(raw)
helper_pins={}
with zipfile.ZipFile(D/'harness-helpers.zip','w',compression=zipfile.ZIP_DEFLATED) as archive:
 for n in ('formal_activation_fixture.py','formal_timing_fixture.py','formal_owner_wrapper.py','formal_owner_fixture.py','owner_start_fixture.py','owner_release_fixture.py','test_owner_start.py','formal-source-list.json'):
  raw=(H/'modules'/n).read_bytes();assert not re.search(rb'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----',raw)
  archive.writestr(n,raw);helper_pins[n]=dict(bytes=len(raw),sha256=hashlib.sha256(raw).hexdigest())
with zipfile.ZipFile(D/'harness-helpers.zip') as archive:
 assert set(archive.namelist())==set(helper_pins)
 for n,pin in helper_pins.items():
  raw=archive.read(n);assert dict(bytes=len(raw),sha256=hashlib.sha256(raw).hexdigest())==pin
(D/'harness-helpers-manifest.json').write_bytes(canonical(helper_pins))
for n in ('validation.json','stdout.bin','stderr.bin'):copy(r/n,'run/'+n)
copy(proof,'run/proof.json')
for n in ('stdout.bin','stderr.bin'):copy(proof.parent/n,'run/linux-'+n)
for n in ('linux-report.json','maintenance-records.json','recovery-stages.json','formal-timings.json','signed.json','public.json','request.json','linux-accepted.json'):
 if (r/'exchange'/n).exists():copy(r/'exchange'/n,'run/'+n)
for f in sorted((r/'exchange').glob('formal-timings-*.json')):copy(f,'run/snapshots/'+f.name)
for n in ('activation-harness-sources.json','formal-harness-sources.json','harness-sources.json','selected-bundle.json','run_formal_activation_rehearsal.py'):copy(H/n,'harness/'+n)
for n in ('baseline.json','implementation-commit.json','candidate-verification.json','production-diff.patch','unit.stdout','unit.stderr','benchmark.stdout','benchmark.stderr'):
 copy(P/n,'checks/'+n)
for n in ('unit.stdout','unit.stderr'):copy(P/'checks-initial-141'/n,'checks/initial-141/'+n)
for n in ('prepare.py','run_checks.py','build_commit_run.py','observe.py','benchmark.py','collect_evidence.py'):
 copy(P/n,'reproduction/'+n)
for f in (P/'sources').glob('*.py'):copy(f,'reproduction/final-source/'+f.name)
if (P/'captured-backup-records.json').exists():copy(P/'captured-backup-records.json','run/captured-backup-records.json')
for n in ('artifact.json','extract-package.py'):copy(P/'candidate'/n,n)
copy(P/'candidate/ido-0149-execution.zip','ido-0149-execution-readonly-20261117-v1.zip')
result=dict(status=v['status'],exitCode=v['exitCode'],cleanupConfirmed=True,sourcePinsStable=True,temporaryRecipientRemoved=True,
 windowsAccepted=v['windowsAccepted'],sourceCommit='7220ddbac3a380f90400609e3b52513b57c2755e',tests=143,
 wholePackageRehearsal=False,deploymentReady=False,hostEntryExecuted=False,serverActions=0,mobileBuilds=0)
if (D/'run/recovery-stages.json').exists():result['rootRecoveryAccepted']=json.loads((D/'run/recovery-stages.json').read_bytes())['accepted']
if (D/'run/maintenance-records.json').exists():
 records=json.loads((D/'run/maintenance-records.json').read_bytes())
 result['maintenanceRecordNames']=list(records)
 result['migrationVerified']=any(n.startswith('launch0149-migration-') and n.endswith('/verified.json') and x['value']['status']=='migration-applied-and-readback-verified' for n,x in records.items())
if (D/'run/linux-accepted.json').exists():result['linuxAcceptance']=json.loads((D/'run/linux-accepted.json').read_bytes())
for line in p['cases'][0].get('releaseDiagnostics',{}).get('release-root-results.jsonl','').splitlines():
 value=json.loads(line)
 if 'ownerStart' in value:result['rootOutcome']={k:x for k,x in value['ownerStart'].items() if k in ('status','errorCode','errorType','channelError')}
timings=json.loads((D/'run/formal-timings.json').read_bytes())['timings'] if (D/'run/formal-timings.json').exists() else {}
result['timings']={k:dict(calls=x['calls'],totalSeconds=x['totalSeconds'],meanMs=1000*x['totalSeconds']/x['calls']) for k,x in timings.items() if k in ('guardian.authenticate','maintenance.serve_one','runtime.recheck','context.verify') and x['calls']}
result['nestedTimingsNotAdditive']=True
(D/'result.json').write_bytes(canonical(result));print(json.dumps(result))
