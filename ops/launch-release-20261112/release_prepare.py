"""Join authenticated image construction and byte-only runtime preparation.

The host adapter owns authentication and launches pinned builder code directly.
There is no CLI for importing third-party receipts as build authorization.
Preparation never stops services, migrates data, or grants public admission.
"""
import base64,gzip,hashlib,json,re,uuid
from pathlib import Path

SOURCE='5b8f22741c25ff07b4ed0a75aa5667d47695ba01'
DEPLOYMENT='34bcd68236c945dcaa6c181b1d505867'
def require(ok,code):
 if ok is not True:raise ValueError('PREPARE_'+code)
def sha(raw):return hashlib.sha256(raw).hexdigest()
def canonical(value):return json.dumps(value,sort_keys=True,separators=(',',':'),allow_nan=False).encode()+b'\n'
def write(path,raw):
 import os
 with path.open('xb') as f:f.write(raw);f.flush();os.fsync(f.fileno())
def record(job,name,value):write(job/(name+'.json'),canonical(value))
def recipient(raw):
 require(type(raw) is bytes and 0<len(raw)<=16384,'RECIPIENT_BYTES');v=json.loads(raw)
 require(set(v)=={'format','deploymentId','recipientId','algorithm','publicKeyDer'} and v['format']=='ido-recovery-recipient-v1' and v['deploymentId']==DEPLOYMENT and v['algorithm']=='RSA-OAEP-SHA256+AES-256-GCM','RECIPIENT_SCHEMA')
 key=base64.b64decode(v['publicKeyDer'],validate=True)
 require(len(key)==422 and sha(key)==v['recipientId'],'RECIPIENT_PIN');return v
def decode_web(raw,module):
 require(type(raw) is bytes and len(raw)<=16*1024**2,'WEB_BUNDLE_SIZE')
 import io
 with gzip.GzipFile(fileobj=io.BytesIO(raw)) as f:decoded=f.read(48*1024**2+1)
 require(len(decoded)<=48*1024**2,'WEB_EXPANSION_SIZE');v=module.decode(decoded)
 require(set(v)=={'format','sourceCommit','sourceManifest','files'} and v['format']=='ido-launch0149-web-inputs-v1' and v['sourceCommit']==SOURCE,'WEB_BUNDLE_SCHEMA')
 files={n:base64.b64decode(b,validate=True) for n,b in v['files'].items()};source=base64.b64decode(v['sourceManifest'],validate=True)
 module.verify_web(files,source,SOURCE);return files,source
def snapshot(value,D):
 r=value['report'];files=value['files'];context=value['context']
 require(r.get('baselineAuthenticated') is True and r.get('fullRuntimeTreeVerified') is True,'BASELINE_AUTH')
 pins=dict(manifest=r['manifestSha256'],template=r['templateSha256']);D.verify_baseline(files,pins)
 require(len(files)==110 and type(context) is dict and len(context)==154,'BASELINE_MEMBERS')
 return dict(report={k:v for k,v in r.items() if k!='observedAt'},runtimeFiles={n:sha(b) for n,b in files.items()},contextFiles={n:sha(b) for n,b in context.items()})
def verify_output(files,D):
 pins=D.runtime_pins(files);manifest=D.decode(files[D.MANIFEST])
 require(manifest.get('schema')==D.NEW_SCHEMA and manifest.get('deploymentReady') is False and manifest.get('newTemplateSha256')==pins['template'],'OUTPUT_MANIFEST')
 require(manifest.get('files')=={n:D.pin(b) for n,b in files.items() if n!=D.MANIFEST} and 'launch0149ManagementWeb' in manifest,'OUTPUT_MEMBERS')
 return pins
def proof(value,role,baseline,production):
 expected={'api':('ido-launch0149-api-sibling-build-v1','api-sibling-built-and-probed',2),'agent':('ido-launch0149-agent-image-build-v1','agent-flat-and-candidate-verified',9)}[role]
 require(value.get('format')==expected[0] and value.get('status')==expected[1] and value.get('probesPassed')==expected[2] and value.get('sourceCommit')==SOURCE,'BUILD_PROOF')
 require(value.get('productionHostVerified') is production and (not production or value.get('scope')=='authenticated-production-host'),'BUILD_SCOPE')
 require(all(value.get(k) is False for k in ('servicesChanged','deploymentReady')) and all(type(value.get(k)) is int and value[k]==0 for k in ('databaseWrites','paidCalls','mobileBuilds')),'BUILD_SIDE_EFFECTS')
 require(re.fullmatch('sha256:[a-f0-9]{64}',value['candidateImage']) is not None and re.fullmatch('ido-launch0149-'+role+':[a-f0-9]{32}',value['candidateTag']) is not None,'CANDIDATE_ID')
 if role=='api':
  require(value['originalImage']==baseline['apiImage'] and value['parentImage']==baseline['apiParentImage'] and value.get('sameParent') is True and value.get('sameLayerCount') is True and value['candidateLayers']==baseline['apiRecordedLayers'] and value.get('ledgerEntries')==137,'API_BASELINE')
 else:
  require(value['sourceImage']==baseline['agentImage'] and value['flatLayers']==1 and value['candidateLayers']==3 and value.get('runtimeConfigExactAfterFlatten') is True and value.get('candidateConfigOnlySourceLabelsChanged') is True and value.get('staticArchiveTreeRoundTripEqual') is True,'AGENT_BASELINE')
def prepare(*,adapter,job,D,M,web_bundle,recipient_raw,retained=None):
 """Trusted adapter callbacks are code, never authority supplied in JSON."""
 require(job.is_dir() and not any(job.iterdir()),'FRESH_JOB');phase='inputs';results={};pending=None
 try:
  public=recipient(recipient_raw);web,web_source=decode_web(web_bundle,M)
  before=adapter.capture();bound=snapshot(before,D);engine=adapter.engine()
  require(type(engine) is str and bool(engine),'ENGINE');production=adapter.production
  require(type(production) is bool,'MODE')
  action = 'build-' if retained is None else 'verify-retained-'
  if retained is not None:
   require(production and retained['engineId']==engine,'RETAINED_ENGINE')
   record(job,'retained-image-origin',dict(operationId=retained['operationId'],runtimePins=retained['runtimePins']))
  record(job,'inputs',dict(sourceCommit=SOURCE,baselineSha256=sha(canonical(bound)),engineId=engine,recipientId=public['recipientId'],recipientPublicSha256=sha(recipient_raw),webBundleSha256=sha(web_bundle),productionHostVerified=production))
  def recheck():
   require(snapshot(adapter.capture(),D)==bound,'BASELINE_CHANGED');require(adapter.engine()==engine,'ENGINE_CHANGED')
   for role,result in results.items():adapter.verify_candidate(role,result)
  for role in ('api','agent'):
   phase=action+role;recheck();pending=phase;record(job,phase+'-intent',dict(action=phase,automaticRetry=False))
   result,ledger=adapter.build(role) if retained is None else retained['builds'][role]
   proof(result,role,before['report'],production)
   if role=='api':
    require(type(ledger) is bytes and sha(ledger)==result['ledgerSha256'],'LEDGER_BINDING');api_ledger=D.decode(ledger);D.capture_ledger(api_ledger);write(job/'ledger.json',ledger)
   else:require(ledger is None,'AGENT_LEDGER')
   results[role]=result;adapter.verify_candidate(role,result);record(job,phase+'-complete',result);recheck();pending=None
  phase='derive-runtime';files=D.derive_runtime(before['files'],D.runtime_pins(before['files']),source_commit=SOURCE,api_image=results['api']['candidateImage'],agent_image=results['agent']['candidateImage'],ledger=api_ledger)
  files=M.derive_management_web(files,web,web_source,source_commit=SOURCE,expected_runtime_pins=D.runtime_pins(files));verify_output(files,D);recheck()
  if retained is not None:
   require(D.runtime_pins(files)==retained['runtimePins'],'RETAINED_RUNTIME_MISMATCH')
  runtime=job/'runtime';runtime.mkdir(mode=0o700)
  for name,raw in sorted(files.items()):
   D.safe_name(name);target=runtime/name;target.parent.mkdir(parents=True,exist_ok=True);write(target,raw)
  require({p.relative_to(runtime).as_posix():p.read_bytes() for p in runtime.rglob('*') if p.is_file()}==files,'RUNTIME_READBACK');recheck()
  write(job/'recipient-public.json',recipient_raw)
  result=dict(format='ido-launch0149-prepared-release-v1',status='release-candidate-prepared',sourceCommit=SOURCE,productionHostVerified=production,images={k:v['candidateImage'] for k,v in results.items()},imageTags={k:v['candidateTag'] for k,v in results.items()},runtimePins=D.runtime_pins(files),runtimeFiles=len(files),ledgerEntries=137,ledgerSource='candidate-api-code-not-server-database',recipientId=public['recipientId'],recipientPublicSha256=sha(recipient_raw),recipientPrivateKeyIncluded=False,independentRecoveryCustodyVerified=False,completeExecutionPackage=False,wholePackageRehearsal=False,deploymentReady=False,servicesChanged=False,databaseWrites=0,paidCalls=0,mobileBuilds=0,continuouslyProtected=False,pending=['authenticated-production-unit-and-writer-contract','maintenance-owner-production-adapter','real-backup-and-journal-independent-recovery','same-path-whole-package-rehearsal'])
  if production:
   controls=before['report'].get('coreControls')
   require(type(controls) is dict and controls.get('status')=='three-core-domains-authenticated' and controls.get('completeHostWriterClosure') is False,'CONTROL_SOURCES')
   result['coreControlSources']=controls
   legacy=before['report'].get('legacyRetentionControls')
   require(type(legacy) is dict and legacy.get('status')=='legacy-retention-suppression-sources-authenticated' and legacy.get('historicalUnits')==80 and legacy.get('completeHostWriterClosure') is False,'LEGACY_RETENTION_SOURCES')
   result['legacyRetentionControlSources']=legacy
   remaining=before['report'].get('remainingControls');full=before['report'].get('fullHostControls')
   require(type(remaining) is dict and remaining.get('status')=='remaining-suppression-boundaries-reviewed' and remaining.get('units')==3,'REMAINING_CONTROL_SOURCES')
   require(type(full) is dict and full.get('status')=='six-domains-composed' and full.get('units')==89 and full.get('completeHostWriterClosure') is False,'FULL_CONTROL_SOURCES')
   result['remainingControlSources']=remaining;result['fullHostControlSources']=full
  record(job,'prepared',result);return result
 except BaseException as error:
  code=str(error);code=code if re.fullmatch('[A-Z0-9_]{1,120}',code) else type(error).__name__
  record(job,'failure',dict(status='release-preparation-refused',phase=phase,code=code,pendingIntent=pending,completedBuilds=sorted(results),automaticRetry=False,automaticCleanup=False,outcomeRequiresInspection=True,deploymentReady=False));raise
