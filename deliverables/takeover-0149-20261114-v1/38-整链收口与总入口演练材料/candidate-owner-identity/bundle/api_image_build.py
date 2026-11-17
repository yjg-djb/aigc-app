"""One-shot API sibling image construction. No service or database operations.

The callable accepts explicit adapters for isolated tests. The host entry supplies
its own pinned authenticator and fixed local daemon; it accepts no caller receipt.
"""
import hashlib,io,json,os,re,tarfile,time
from pathlib import Path

def require(ok,code):
 if ok is not True:raise ValueError('APIIMAGE_'+code)
def sha(raw):return hashlib.sha256(raw).hexdigest()
def canonical(v):return json.dumps(v,sort_keys=True,separators=(',',':')).encode()+b'\n'
def write_new(path,raw):
 with open(path,'xb') as f:
  f.write(raw);f.flush();os.fsync(f.fileno())
def archive(files,path):
 with open(path,'xb') as f:
  with tarfile.open(fileobj=f,mode='w') as tar:
   for name,raw in sorted(files.items()):
    require(type(raw) is bytes and re.fullmatch('[A-Za-z0-9_./-]+',name) is not None and not name.startswith('/') and all(p not in ('','..','.') for p in name.split('/')),'TAR_ENTRY')
    item=tarfile.TarInfo(name);item.size=len(raw);item.mode=0o644;item.mtime=0;tar.addfile(item,io.BytesIO(raw))
  f.flush();os.fsync(f.fileno())
def single(raw):
 value=json.loads(raw);require(type(value) is list and len(value)==1 and type(value[0]) is dict,'INSPECT_SHAPE');return value[0]
def image_identity(value):
 # Docker tag/descriptor bookkeeping can change when BuildKit resolves FROM.
 # The content-addressed identity, full Config and RootFS must remain identical.
 return {k:value.get(k) for k in ('Id','Config','RootFS','Os','Architecture','Variant')}
def binding(details):
 r=details['report']
 require(r.get('baselineAuthenticated') is True and r.get('fullRuntimeTreeVerified') is True,'BASELINE')
 return {k:v for k,v in r.items() if k!='observedAt'}
def record(job,name,value):write_new(job/(name+'.json'),canonical(value))

def build(*,authenticate,command,compiler,bundle,job,job_id,api_container,builder,scope):
 """Never retry mutations. All intents and diagnostic output survive failure."""
 require(re.fullmatch('[a-f0-9]{32}',job_id) is not None and job.is_dir(),'JOB')
 parent_tag='ido-launch0149-api-parent:'+job_id;tag='ido-launch0149-api:'+job_id
 probes=[];phase='authenticate';last_intent=None;image_id=None
 try:
  details=authenticate();bound=binding(details);r=details['report']
  engine=json.loads(command(['info','--format','{{json .}}']))
  require(type(engine.get('ID')) is str and bool(engine['ID']) and engine.get('OSType')=='linux','ENGINE')
  engine_id=engine['ID']
  builder_text=command(['buildx','inspect',builder]).decode()
  require(re.findall(r'^Driver:\s*(\S+)\s*$',builder_text,re.M)==['docker'] and re.findall(r'^Endpoint:\s*(\S+)\s*$',builder_text,re.M)==[builder],'BUILDER')
  old=single(command(['image','inspect',r['apiImage']]));parent=single(command(['image','inspect',r['apiParentImage']]))
  require(old['Id']==r['apiImage'] and parent['Id']==r['apiParentImage'] and old.get('Os')=='linux' and old.get('Architecture')=='amd64' and parent.get('Os')=='linux' and parent.get('Architecture')=='amd64','SOURCE_IDS')
  require(not old['Config'].get('Volumes') and not old['Config'].get('OnBuild'),'IMPLICIT_IMAGE_ACTIONS')
  prefix=parent['RootFS']['Layers'];layers=old['RootFS']['Layers']
  require(prefix and len(prefix)<len(layers) and layers[:len(prefix)]==prefix and len(layers)==r['apiRecordedLayers'],'SOURCE_LAYERS')
  live=single(command(['container','inspect',api_container]));require(live['Image']==old['Id'] and live['State']['Running'] is True,'LIVE_BINDING')
  live_id=live['Id']
  compiled=compiler.compile_context(details['context'],bundle,parent['Id'],parent_tag)
  archive(compiled['files'],job/'context.tar')
  record(job,'inputs',dict(scope=scope,sourceCommit=compiled['sourceCommit'],parentImage=parent['Id'],originalImage=old['Id'],manifestSha256=compiled['manifestSha256'],contextPins=compiled['contextPins']))
  def recheck():
   require(binding(authenticate())==bound,'BASELINE_CHANGED')
   now=single(command(['container','inspect',api_container]));require(now['Id']==live_id and now['Image']==old['Id'] and now['State']['Running'] is True,'LIVE_CHANGED')
   require(json.loads(command(['info','--format','{{json .}}']))['ID']==engine_id,'ENGINE_CHANGED')
   observed_old=single(command(['image','inspect',old['Id']]));observed_parent=single(command(['image','inspect',parent['Id']]))
   require(image_identity(observed_old)==image_identity(old) and image_identity(observed_parent)==image_identity(parent),'SOURCE_IMAGE_CHANGED')
   changes={role:sorted(k for k in set(before)|set(after) if before.get(k)!=after.get(k)) for role,before,after in (('old',old,observed_old),('parent',parent,observed_parent))}
   if any(changes.values()):
    index=len(list(job.glob('inspect-bookkeeping-*.json')))
    record(job,'inspect-bookkeeping-'+str(index),dict(changedTopLevelFields=changes,immutableIdentityUnchanged=True))
  def intent(action,**values):
   nonlocal last_intent
   last_intent=action;record(job,action+'-intent',dict(action=action,**values))
  recheck()
  for check_tag in (parent_tag,tag):require(command(['image','ls','--no-trunc','--quiet','--filter','reference='+check_tag]).strip()==b'','TAG_EXISTS')
  phase='parent-tag';intent(phase,source=parent['Id'],target=parent_tag);command(['image','tag',parent['Id'],parent_tag])
  require(single(command(['image','inspect',parent_tag]))['Id']==parent['Id'],'PARENT_TAG_BINDING')
  record(job,phase+'-complete',dict(parentImage=parent['Id'],tag=parent_tag))
  # Tagging changes RepoTags, so compare immutable image fields on later rechecks.
  parent=single(command(['image','inspect',parent['Id']]))
  recheck();phase='build';intent(phase,tag=tag,parentImage=parent['Id'])
  command(['build','--builder='+builder,'--pull=false','--network=none','--progress=plain','--iidfile',str(job/'image.id'),'--tag',tag,'-'],input_file=job/'context.tar',seconds=1200,log=job/'build.log',limit=8*1024*1024)
  image_id=(job/'image.id').read_text().strip();require(re.fullmatch('sha256:[a-f0-9]{64}',image_id) is not None,'BUILD_ID')
  built=single(command(['image','inspect',image_id]));require(single(command(['image','inspect',tag]))['Id']==image_id,'CANDIDATE_TAG')
  relation=compiler.verify_image(old,parent,built,compiled)
  record(job,'build-complete',dict(image=image_id,tag=tag,**relation))
  recheck();phase='offline-probes'
  for index,args in enumerate((['node','/app/verify-unified-image.mjs',compiled['manifestSha256']],['node','/app/launch-ledger.mjs'])):
   name='ido-launch0149-api-probe-'+job_id+'-'+str(index);probes.append(name)
   intent('probe-'+str(index),name=name,image=image_id)
   raw=command(['run','--name',name,'--label','io.ido.launch0149.api-build='+job_id,'--pull=never','--network=none','--read-only','--no-healthcheck','--cap-drop=ALL','--security-opt','no-new-privileges','--user','1000:1000','--entrypoint',args[0],image_id,*args[1:]],seconds=120,limit=1024*1024,log=job/('probe-'+str(index)+'.log'))
   actual=single(command(['container','inspect',name]))
   require(actual['Image']==image_id and actual['Config']['Labels'].get('io.ido.launch0149.api-build')==job_id and actual['State']['Running'] is False and actual['State']['ExitCode']==0,'PROBE_RESULT')
   if index==1:
    ledger=json.loads(raw);require(type(ledger) is list and len(ledger)==137 and ledger[-1]['id']=='0149_ai_experience_admission' and len({x['id'] for x in ledger})==137 and all(re.fullmatch('[a-f0-9]{64}',x['checksum']) is not None for x in ledger),'LEDGER')
    write_new(job/'ledger.json',canonical(ledger))
   record(job,'probe-'+str(index)+'-complete',dict(containerId=actual['Id'],outputSha256=sha(raw),exitCode=0))
   command(['container','rm',actual['Id']]);probes.remove(name)
  phase='final-binding';recheck()
  require(single(command(['image','inspect',tag]))['Id']==image_id,'FINAL_CANDIDATE')
  proof=dict(format='ido-launch0149-api-sibling-build-v1',status='api-sibling-built-and-probed',scope=scope,sourceCommit=compiled['sourceCommit'],manifestSha256=compiled['manifestSha256'],originalImage=old['Id'],parentImage=parent['Id'],candidateImage=image_id,candidateTag=tag,**relation,probesPassed=2,ledgerEntries=137,ledgerSha256=sha((job/'ledger.json').read_bytes()),continuouslyProtected=False,hostSnapshotRechecked=True,productionHostVerified=scope=='authenticated-production-host',servicesChanged=False,databaseWrites=0,paidCalls=0,mobileBuilds=0,deploymentReady=False)
  record(job,'result',proof);return proof
 except BaseException as error:
  code=str(error);code=code if re.fullmatch('[A-Z0-9_]{1,120}',code) else type(error).__name__
  record(job,'failure',dict(format='ido-launch0149-api-sibling-build-failure-v1',phase=phase,code=code,lastMutationIntent=last_intent,candidateImage=image_id,probeNames=probes,outcomeRequiresInspection=True,automaticRetry=False,automaticCleanup=False,servicesChanged=False,databaseWrites=0,deploymentReady=False))
  raise
