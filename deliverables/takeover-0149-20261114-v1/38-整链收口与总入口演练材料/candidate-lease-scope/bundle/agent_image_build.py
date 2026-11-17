"""Authenticated Agent save -> unchanged bounded flatten -> candidate assembly."""
import hashlib,json,re,shutil
from pathlib import Path
from api_image_build import archive,binding,canonical,image_identity,record,single
from agent_image_context import require

def image_binding(value):
 config=value['Config'];escaped={'present':'ArgsEscaped' in config}
 if escaped['present']:escaped['value']=config['ArgsEscaped']
 return dict(imageId=value['Id'],os=value['Os'],architecture=value['Architecture'],diffIds=value['RootFS']['Layers'],configSha256=hashlib.sha256(json.dumps(config,sort_keys=True,separators=(',',':')).encode()).hexdigest(),argsEscaped=escaped)
def build(*,authenticate,command,stream,compiler,flatten,runtime_check,bundle,probes,job,job_id,agent_container,builder,scope):
 require(re.fullmatch('[a-f0-9]{32}',job_id) is not None and job.is_dir(),'JOB')
 phase='authenticate';candidate_id=None;flat_id=None;loaded=False;pending=None;probe_number=0
 try:
  compiler.candidate(bundle);details=authenticate();bound=binding(details);source_id=details['report']['agentImage']
  source=single(command(['image','inspect',source_id]));require(source['Id']==source_id and source.get('Os')=='linux' and source.get('Architecture')=='amd64','SOURCE_IMAGE')
  require(source['Config'].get('User')=='1000:1000' and source['Config'].get('WorkingDir')=='/app' and not source['Config'].get('Volumes') and not source['Config'].get('OnBuild'),'SOURCE_CONFIG')
  source_binding=image_binding(source);flatten.runtime_config({'config':source['Config']})
  engine=json.loads(command(['info','--format','{{json .}}']));engine_id=engine['ID']
  require(type(engine_id) is str and bool(engine_id) and engine.get('OSType')=='linux' and engine.get('Driver') in ('overlayfs','overlay2'),'ENGINE')
  buildx=command(['buildx','inspect',builder]).decode()
  require(re.findall(r'^Driver:\s*(\S+)\s*$',buildx,re.M)==['docker'] and re.findall(r'^Endpoint:\s*(\S+)\s*$',buildx,re.M)==[builder],'BUILDER')
  live=single(command(['container','inspect',agent_container]));require(live['Image']==source_id and live['State']['Running'] is True,'LIVE_BINDING');live_id=live['Id']
  # Archive + bounded scratch + daemon import/build allowance + reserve.
  require(shutil.disk_usage(job).free>=10*1024**3,'DISK_RESERVE')
  def recheck():
   require(binding(authenticate())==bound,'BASELINE_CHANGED')
   now=single(command(['container','inspect',agent_container]));require(now['Id']==live_id and now['Image']==source_id and now['State']['Running'] is True,'LIVE_CHANGED')
   require(json.loads(command(['info','--format','{{json .}}']))['ID']==engine_id,'ENGINE_CHANGED')
   require(image_identity(single(command(['image','inspect',source_id])))==image_identity(source),'SOURCE_CHANGED')
  def intent(name,**values):
   nonlocal pending
   pending=name;record(job,name+'-intent',dict(action=name,**values))
  def probe(image,kind,program,*,root=False):
   nonlocal probe_number
   number=probe_number;probe_number+=1;name='ido-launch0149-agent-probe-'+job_id+'-'+str(number)
   input_path=job/('probe-'+str(number)+'.py');input_path.write_bytes(program);output=job/('probe-'+str(number)+'.out')
   intent('probe-'+str(number),container=name,image=image,kind=kind)
   args=['run','--name',name,'--label','io.ido.launch0149.agent-build='+job_id,'--pull=never','--network=none','--read-only','--no-healthcheck','--user','0:0' if root else '1000:1000','--memory=768m','--pids-limit=128','--cap-drop=ALL','--security-opt=no-new-privileges']
   if root:args+=['--cap-add=DAC_READ_SEARCH']
   args+=['-i','--entrypoint=python',image,'-I','-B','-']
   stream(args,output,32*1024**2 if root else 1024**2,180,input_path)
   state=single(command(['container','inspect',name]));require(state['Image']==image and state['Config']['Labels'].get('io.ido.launch0149.agent-build')==job_id and state['State']['Running'] is False and state['State']['ExitCode']==0,'PROBE_STATE')
   record(job,'probe-'+str(number)+'-complete',dict(kind=kind,containerId=state['Id'],outputSha256=hashlib.sha256(output.read_bytes()).hexdigest(),bytes=output.stat().st_size))
   command(['container','rm',state['Id']]);return output
  record(job,'source-binding',source_binding);phase='source-probes';recheck()
  before_dependencies=json.loads(probe(source_id,'source-dependencies',probes['dependency_probe.py']).read_bytes())
  require(before_dependencies.get('status')=='local-agent-dependency-versions-verified' and before_dependencies.get('dependencyFilePins')==compiler.P.DEPENDENCY_PINS,'SOURCE_DEPENDENCIES')
  before_capabilities=json.loads(probe(source_id,'source-capabilities',probes['capability_probe.py']).read_bytes())
  require(before_capabilities.get('status')=='unified-agent-source-verified' and before_capabilities.get('databaseWrites')==0 and before_capabilities.get('paidCalls')==0,'SOURCE_CAPABILITIES')
  recheck();phase='save';intent('save',image=source_id);saved=stream(['image','save',source_id],job/'source.tar',flatten.A.DEFAULT_LIMITS['archiveBytes'],flatten.A.DEFAULT_LIMITS['seconds'])
  record(job,'save-complete',saved);recheck();phase='flatten';artifact=job/'artifact';artifact.mkdir(mode=0o700)
  with (job/'source.tar').open('rb') as source_file:result=flatten.flatten_archive(source_file,source_binding,artifact)
  record(job,'flatten',result);require(result.get('artifactComplete') is True,'FLATTEN_REFUSED')
  require(result['sourceInspection']['archiveSha256']==saved['sha256'] and result['runtimeConfigExact'] is True and result['staticArchiveTreeRoundTripEqual'] is True,'ARCHIVE_BINDING')
  recheck();phase='original-runtime-tree';first=probe(source_id,'source-tree-first',probes['tree_runtime_probe.py'],root=True);repeat=probe(source_id,'source-tree-repeat',probes['tree_runtime_probe.py'],root=True)
  output=result['outputBinding'];flat_id=output['imageId'];flat_tag='ido-launch0149-agent-flat:'+job_id
  require(flat_id!=source_id,'FLAT_EQUALS_SOURCE')
  require(command(['image','ls','--quiet','--filter','reference='+flat_tag]).strip()==b'','FLAT_TAG_EXISTS')
  existing=set(command(['image','ls','--no-trunc','--quiet']).decode().split())
  phase='load';intent('load',image=flat_id,archiveSha256=result['ociArchive']['sha256'],alreadyPresent=flat_id in existing)
  if flat_id not in existing:
   command(['image','load'],input_file=artifact/'image.oci.tar',seconds=300,limit=1024**2,log=job/'load.log');loaded=True
  flat=single(command(['image','inspect',flat_id]));compiler.verify_flat(source,flat,output)
  record(job,'load-complete',dict(image=flat_id,loadedThisRun=loaded,reusedExactImage=not loaded));recheck()
  phase='flat-probes';after=probe(flat_id,'flat-tree',probes['tree_runtime_probe.py'],root=True)
  compared=runtime_check.compare(flatten.T,artifact/'index/tree.sqlite',first,repeat,after);record(job,'runtime-comparison',compared)
  after_dependencies=json.loads(probe(flat_id,'flat-dependencies',probes['dependency_probe.py']).read_bytes());after_capabilities=json.loads(probe(flat_id,'flat-capabilities',probes['capability_probe.py']).read_bytes())
  require(before_dependencies==after_dependencies and before_capabilities==after_capabilities,'FLAT_CAPABILITIES_OR_DEPENDENCIES')
  phase='flat-tag';recheck();intent('flat-tag',image=flat_id,tag=flat_tag);command(['image','tag',flat_id,flat_tag]);require(single(command(['image','inspect',flat_tag]))['Id']==flat_id,'FLAT_TAG_BINDING')
  compiled=compiler.compile_context(bundle,flat_id,flat_tag);archive(compiled['files'],job/'candidate-context.tar')
  record(job,'context',dict(sourceCommit=compiled['sourceCommit'],sourceManifestSha256=compiled['manifestSha256'],files={n:dict(bytes=len(b),sha256=hashlib.sha256(b).hexdigest()) for n,b in compiled['files'].items()}))
  tag='ido-launch0149-agent:'+job_id;require(command(['image','ls','--quiet','--filter','reference='+tag]).strip()==b'','CANDIDATE_TAG_EXISTS')
  phase='build';intent('build',parent=flat_id,tag=tag);command(['build','--builder='+builder,'--pull=false','--network=none','--progress=plain','--iidfile',str(job/'candidate.id'),'--tag',tag,'-'],input_file=job/'candidate-context.tar',seconds=1200,limit=8*1024**2,log=job/'build.log')
  candidate_id=(job/'candidate.id').read_text().strip();require(re.fullmatch('sha256:[a-f0-9]{64}',candidate_id) is not None,'CANDIDATE_ID')
  built=single(command(['image','inspect',candidate_id]));require(single(command(['image','inspect',tag]))['Id']==candidate_id,'CANDIDATE_TAG')
  compiler.verify_candidate(flat,built,compiled);record(job,'build-complete',dict(image=candidate_id,parent=flat_id,tag=tag,layers=len(built['RootFS']['Layers'])))
  recheck();phase='candidate-probes'
  candidate_program=b"import os,runpy,sys\nsys.path.insert(0,'/app')\nos.environ['AI_SERVICE_MODE']='internal-test'\nrunpy.run_path('/app/verify-launch-agent.py',run_name='__main__')\n"
  final_source=json.loads(probe(candidate_id,'candidate-source',candidate_program).read_bytes())
  require(final_source.get('status')=='launch-agent-source-verified' and final_source.get('sourceCommit')==compiler.P.SOURCE_COMMIT and final_source.get('files')==compiled['sourceFiles'] and final_source.get('publicAiEnabled') is False,'CANDIDATE_SOURCE')
  final_dependencies=json.loads(probe(candidate_id,'candidate-dependencies',probes['dependency_probe.py']).read_bytes());require(before_dependencies==final_dependencies,'CANDIDATE_DEPENDENCIES')
  phase='final-binding';recheck();require(single(command(['image','inspect',tag]))['Id']==candidate_id and single(command(['image','inspect',flat_tag]))['Id']==flat_id,'FINAL_TAGS')
  proof=dict(format='ido-launch0149-agent-image-build-v1',status='agent-flat-and-candidate-verified',scope=scope,sourceImage=source_id,sourceLayers=len(source_binding['diffIds']),sourceArchiveSha256=saved['sha256'],sourceArchiveBytes=saved['bytesWritten'],flatImage=flat_id,flatLayers=1,flatTag=flat_tag,flatLoadedThisRun=loaded,candidateImage=candidate_id,candidateTag=tag,candidateLayers=len(built['RootFS']['Layers']),sourceCommit=compiled['sourceCommit'],sourceManifestSha256=compiled['manifestSha256'],staticArchiveTreeRoundTripEqual=True,runtimeComparison=compared,argsEscaped=source_binding['argsEscaped'],runtimeConfigExactAfterFlatten=True,candidateConfigOnlySourceLabelsChanged=True,dependencyVersions=before_dependencies,existingCapabilities=before_capabilities,probesPassed=probe_number,productionHostVerified=scope=='authenticated-production-host',continuouslyProtected=False,defaultAppCommandExecuted=False,completeExecutionPackage=False,deploymentReady=False,servicesChanged=False,databaseWrites=0,paidCalls=0,mobileBuilds=0)
  record(job,'result',proof);return proof
 except BaseException as error:
  code=getattr(error,'code',str(error));code=code if re.fullmatch('[A-Z0-9_]{1,120}',code) else type(error).__name__
  record(job,'failure',dict(phase=phase,code=code,lastMutationIntent=pending,flatImage=flat_id,flatLoadedThisRun=loaded,candidateImage=candidate_id,outcomeRequiresInspection=True,automaticRetry=False,automaticCleanup=False,deploymentReady=False))
  raise
