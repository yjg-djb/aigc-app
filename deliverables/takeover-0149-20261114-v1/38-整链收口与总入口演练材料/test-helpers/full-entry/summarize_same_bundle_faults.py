"""Summarize completed independent local checks, never infer a pass from injection."""
import pathlib,json,hashlib,datetime
P=pathlib.Path(__file__).resolve().parent
selected=json.loads((P/'full-entry-selected-fixture.json').read_bytes())
digest=hashlib.sha256((P/selected['variant']/'bundle/manifest.json').read_bytes()).hexdigest()
cases=('prepare-sigterm','recovery-root-sigkill','migration-lost-receipt','accepted-owner-sigkill')
normal=[];found={case:[] for case in cases}
for run in P.glob('full-host-entry-*'):
 if not (run/'validation.json').is_file():continue
 v=json.loads((run/'validation.json').read_bytes())
 if v.get('bundleSha256')!=digest:continue
 op=v.get('entryInstall',{}).get('operationId')
 if v.get('faultCase') in found:
  path=run/'fault-verification.json'
  if not path.is_file():continue
  proof=json.loads(path.read_bytes());case=v['faultCase']
  injection=json.loads((run/'fault-injection.json').read_bytes())
  if (v.get('faultInjected') is True and v.get('faultInjectorExitCode')==0
      and v.get('status')=='failed' and proof.get('status')=='fault-behavior-verified'
      and proof.get('faultScenarioPassed') is True and proof.get('case')==case
      and proof.get('operationId')==injection.get('operationId')==op
      and proof.get('bundleSha256')==injection.get('bundleSha256')==digest):
   found[case].append(dict(run=run.name,operationId=op,checks=proof['checks'],evidenceSha256=hashlib.sha256(path.read_bytes()).hexdigest()))
 elif v.get('status')=='passed' and v.get('wholePackageRehearsal') is True and v.get('cleanupConfirmed') is True:
  path=run/'independent-stop-verification.json'
  if not path.is_file():continue
  proof=json.loads(path.read_bytes())
  if proof.get('operationId')==op and proof.get('status')=='actual-stopped-resources-verified' and all(proof.get(k) is True for k in ('backgroundUnitsStopped','applicationContainersAbsent','applicationNetworksAbsent','originalVolumesRetained','admissionClosed','ownerStateStable')):
   normal.append(dict(run=run.name,operationId=op,evidenceSha256=hashlib.sha256(path.read_bytes()).hexdigest()))
complete=bool(normal) and all(found.values())
result=dict(status='same-bundle-normal-and-four-faults-verified' if complete else 'same-bundle-verification-incomplete',recordedAt=datetime.datetime.now(datetime.timezone.utc).isoformat(),fixtureManifestSha256=digest,normal=normal,faults=found,missingCases=[k for k,v in found.items() if not v],normalAndFourFaultsPassed=complete,scope='isolated-local-nspawn-and-Windows',deploymentReady=False,serverActions=0)
(P/'same-bundle-fault-summary.json').write_text(json.dumps(result,ensure_ascii=False,sort_keys=True)+'\n',encoding='utf8')
print(json.dumps(result))
