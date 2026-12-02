"""Fixed-host preparation entry. Not a deployment/switch/recovery command."""
import hashlib,json,os,re,socket,sys,uuid
from pathlib import Path

# Filled from reviewed source bytes by export_release_prepare_inputs.py.
CODE_PINS = {'agent_image_build.py': 'a7db1d4a1e5ba6cca26b5f242d1d7aea5213f8f698f8309630d473553b64d56a', 'agent_image_context.py': '40c727f95bed4f7467dd538d5b2c17e2087ed59b25022c4339a4c8d7e2eb1932', 'agent_image_pins.py': '69d7c13d39b4660fd21df461421d424323c70a41675e46836338af8b9d84bd35', 'agent_runtime_check.py': '5ccc8ab29ab0799441baa77cd6f6282c1cfa0c7333012da723b21ed4595c417a', 'api_image_build.py': '7a3764b2d5eb6014f8b4a0f014520ff2e92ec088b803a9c3ee4040cb18c6a811', 'api_image_context.py': '1084aa51c6c0ae29459f39fc7a369f39b515a89f0c7161ae0a0f94f1f20e0695', 'api_image_pins.py': '4ad06fe36b80c1fdd64c83b4cf3f3fee8baafb1d5f14f79f484d9ff37bd3759f', 'archive_inspector.py': '176ae82c30b72cddac2a37cc6120bcce4dbfc6fc88abaa275cc6211ceb25dc7d', 'archive_tree.py': 'b8fe64cf89df9e0f49be72c35c72bbca49b8f067238232dd4e2c46cc0125d4ac', 'capability_probe.py': '97782eae8b43159b2fb83ec54f3063640dbef303ab40f8a5ccd2975e0c7e244c', 'capture_local_archive.py': '8ad787bc3db8e2943d4b200d49689213f7fd1be7ee9a4a38c8415e41d979eefb', 'control-source-inputs/backup-source.py': 'a222dc25499f2c570a55537a3c3f276dc31d87ac44a838d42f3fc38a18dfa059', 'control-source-inputs/maintenance-backup-engine.py': 'cac750b6dacd6afc3211a1ea693f87445a5713e4b1a5d8503eef643e61846107', 'control-source-inputs/maintenance-daily-engine.py': 'a222dc25499f2c570a55537a3c3f276dc31d87ac44a838d42f3fc38a18dfa059', 'control-source-inputs/remaining-controls.json': '7eef9283ef38281ab84c355c6f13ae191b5c7f31f138d18cf93104a55732a7ea', 'control-source-inputs/retention-units.json': '58a5cfd078456528abc5ae129451e6a24d503ea1ef60af0d8e627d92726a4c4f', 'control-source-inputs/sealed-route-checks.py': '6d9acd1d222b6d9eb957b35116e09320e73d0bbbdda1f4d4d63631329b19d449', 'cooperative_unit_control.py': '48ece1fd5e978d7767051846f2295b8a7e73a1e60c4722114620ed6b51edc6fb', 'core_control_sources.py': '06749025f142e8efbf06f2b6fffafc2035c3ee77d699a95972a6c8d76bef98ac', 'daily30-control.mjs': '097a8d0345c75c4f277ee62a1e38416e1d0225f23a01538decb5b4bb4cca2020', 'dependency_probe.py': 'b7f1060491790a405966693e9a17073dc9bd62e8fba77a4aa150c30335cd57c8', 'deployment_lease.py': '0498ad4be29c9c9c544e4458a6188ca8a70e35715b047f1da0ae24ab939286b4', 'execution_bundle.py': 'bc51ce9eb8c1db053bdf3f17610cb9f5d2a01864ecf4bc89ae39197ae02144c4', 'flatten_image.py': '26acbf6190878fd8d9dcb490725868bd9843800b3e679583a2d83baf89c3f7b3', 'full_host_controls.py': '1976e79e4847eb37d6e94b3d70c61e2e0567d0ebdfc49d621590e4d1bffbf95c', 'host-baseline.py': '1be80f988c873e18a39b4a5bff9b2c7204fae83517eb2e5d017e7ec4fc50c896', 'host-journal-provision.py': 'b20831f636a712f5b6803131d37071993257b7b69cd33c523318253680cd1318', 'host_agent_image.py': 'fcb615dab0d6c7d5ba0a554ebd97ae10cf2bb0d29dac45e0af1371fa781e4dca', 'host_api_image.py': '889aa03d21155eef10ac30d37a4bbcf3a859d0d42fccb3b973e180fe663ebe64', 'host_execution_controller.py': 'ef47dbcf9b83d812f1513a946362dcabe5cd2fd5bbe1d0656a4c19b2f7cf2175', 'host_execution_entry.py': 'ba7b6e1850e35869c78584a57ec1ec40630ea1f4e39d9995f264bfbb7e602680', 'isolated_existing_install.py': '7aec6aa5083d1d689c7c698361fb008365d2c5bd6ab971b37b663f4afcf32ebb', 'isolated_cloud_install.py': 'c6d489d370b6567c6ead74be1327ea6a94b6737f8a17574dc33a5dc1abbfb41c', 'host_unit_control.py': 'fa703e67fd41d132bea1d737557b7123afb7a4909cb2eacb12b4aa0e5bcf3655', 'image_command.py': 'afb21faf926eafe861700aef950b8864dea6bbf6e0677036660f80425b1fb53a', 'journal-control.mjs': 'ebc245f10ae9e88df8e82adefb908dbb11d3c881d2f6854c99016ae2392ac7cb', 'maintenance_backup.py': 'f69f83fe84830cb6eaa451a784dd285fed836448ca3bdbc1376c9bc8e23eeb64', 'maintenance_flow.py': 'bc1714c9e0165576ea29c8634ccdc7f3cb5d590885bde8cc28572e2a36b43d64', 'maintenance_journal.py': '3bb0974039f4e487dfd1cff63bb8c53b4158f083fa1c69ec4e2019425ca9c3a2', 'maintenance_migration.py': 'ca46edd9a7f2bd60f46184ee94b31df245bb87c0dfd5cc4010e534d07cbc11bd', 'maintenance_owner_channel.py': '9b302e63440d446200a7593f099995bf48d4316d2ea4303e3d96040a15b76dca', 'management-web-derive.py': '33ecace1faf54401d3ad94229af8306cc61b36774aca492f9f40f607cc0d2032', 'migration-control.mjs': '2cee85c751e8d26b5a708c97134dba3db4ce642c85607569dd027a2188cee6a3', 'old_runtime_resources.py': '785717250af75ed12e7431a22379f3a28087f05b5dfbcc979b05f1e18ee8f335', 'owner_unit_start.py': 'e6921e1bb44e9822193b77baead857e8341e02495f2886148c163c5b29e3f93e', 'periodic_job_actions.py': '87d82bd4d26e0b3970aac494bfbba4b6b2ceb832050f444c302039bc9afca05e', 'periodic_job_entry.py': '93fbdbe808fa13c70e3b03c23a712767d5cc5c46d497a303ee3dd365c8d7b236', 'production_background_tasks.py': 'c91f40c2dce0b376d36a6bf72902f0f8a0f26c2402217a9bd6a3ef8bcee2e050', 'production_backup_custody.py': 'd06b08997cf54cd26e389e8db7c70c261b23d601d9e93bcd81ca3e31ebfd24f2', 'production_business_continuation.py': '232067be0c2624bfdeaaed96b508a68ef350cacb021262bdf2c3fd6922f76f43', 'production_http_acceptance.py': 'e787309fc8215ab63af8c632c9c11882c771d5b835fe9d65949db22ec54dea0d', 'production_journal_recovery.py': 'c5d9c7a36e29d68d4f86336eae809e880505201581dfb67716003437a0364ed1', 'production_maintenance_prefix.py': '8527ae69959b068c4c703bd79e4f7d227af14fdd43f0dcfd50151082e0e0e0de', 'production_owner_maintenance.py': '7efd670c9addcabec57357e1a79fdd7fd71f20f6d78fd5033f21fc940b890e3c', 'production_owner_start.py': '0117f4162584a92672b7eac5a84e1920b68662c31b4751c3f94c936d8203b73e', 'production_owner_v2.py': 'a2b2d4cc6713b08cb319662cfb59f1a8dbea952f5138d18a6bfe0db4fd967bb6', 'production_release_context.py': 'f400bfcb9dcdf4f8b0b5e34a50c9c7baffc13d52b14e3491ac1891debe63499e', 'production_release_finish.py': 'f67335a387b96ce549d8cfb6dba961c853300d8f129a5f562b00d8d29bc31eb2', 'production_runtime_guardian.py': '55598a2c656b6872e444ea96764ba298aa2bd89afc823a7b0fc727c48a441235', 'recovery_recipient.py': 'd0521408905f7fe2e52f6101acece0e057b9e5f6df057bab68fe80c0c9cc1ec6', 'release_activation.py': 'fe4570f9090f28198ffb702f2b55b1a0b87c4640b434ad348f3a1e4de7b02300', 'release_prepare.py': '0465e9305112a73f1b999833adf4d3f48df34b02fdd93020a02cc6d203d133f7', 'remaining_control_sources.py': 'df9957948cf901a0e5d55979eaf6e625d96e65d246d3555db8d55ac10fd16c32', 'retention_control_sources.py': '832f94e73735f745075e6b3bdb10becb9d181dea5b19160ec16dbc48c29a6dae', 'root_runtime_control.py': 'b73780a60d01ee86034823f69f81ff9ca9aaf695fd365d6761b8212149123e97', 'root_template_handoff.py': 'de8460f5b566c19d9d5ec509756903718886097b80fcd0d26833318329d8f455', 'runtime-derive.py': '979453f9ed5d6ba81920acd0169a1ce5e8d5aa787de1797f6aca1e5f7785e24b', 'runtime_guardian.py': 'a183f16467614c8a9e2778469993ca4f488598dd177db4be4a7b5a54454f5388', 'runtime_guardian_entry.py': 'b166e943794c56ec2c5077a268d88c57ee6d076e05dde5fdc7d85779fa05a58e', 'staged-owner.py': '8ab028f8847d78434f7d5b3ede04644e9dbbde6145589daba8cb6de4e9657e0e', 'staged-protocol.py': '0c67ed989cd453846db14b128b27e75ba7209acd8dbff6bd7ae88776820c060f', 'staged-runner.py': '59aa85a22262486a4d47acc9f81b2bfc4dafa3dc488fb415326e63e8d4ce5412', 'staged-runtime-derive.py': 'efc30a0d4bb0fb0f6b6ff0311c5c13f07c1da7f3b8941abb27530fadaef0fa40', 'staged_service_entry.py': 'a748695afbd14a3e26254265e7c0c7905d450d66f77e87ce10f5e3739183e5c9', 'stopped-template-handoff.py': 'c53ba15cd7c473d3a2268f8b3b6f7cdbad3900c85558f9258779007b0a5e2f63', 'tree_runtime_probe.py': '7ed4a1202b1ba2b8ab244c2de0c78bb6e0f71f86a2ffbf7e53fdd91b05dc24dc', 'windows_recovery_accept.py': '224c375e532863bd3f6ded27b5e69eeffc0c58a57a4a6e3afaa3f26948864f60'}
INPUT_PINS = {'api-image-inputs/api-candidate.json.gz': {'bytes': 4403382, 'sha256': 'c25a8dca403944565563b6f11534602b638b9e89e8cdcd7c7a5211d0533c11a1'}, 'agent-image-inputs/candidate.json.gz': {'bytes': 3354363, 'sha256': '43e27346f125c6951178c3eba1f34e9fe1a92ae6114dfdf9be2a6ae5eeca19bf'}, 'release-prepare-inputs/web.json.gz': {'bytes': 504962, 'sha256': 'df81d858c6ba5d1d264c14b0b275c7854c5f87e49788ee28f516ebbdf1105ec0'}, 'release-prepare-inputs/recipient-public.json': {'bytes': 794, 'sha256': '7877c484480cb8d5a94e065c1ccfb6be1ddbee784b7b320d43cf2a7d03cf1295'}}
ACTIVE_JOB=None
def require(ok,code):
 if ok is not True:raise ValueError('PREPARE_HOST_'+code)
def prepare(continuation=None, *, inherited=None):
 global ACTIVE_JOB
 require(continuation is None or callable(continuation),'CONTINUATION')
 require(sys.platform=='linux' and os.geteuid()==0 and socket.gethostname().split('.')[0]=='ido-staging-app-01','WRONG_HOST')
 require(sys.flags.isolated==1,'ISOLATED_PYTHON');os.umask(0o077)
 # Bootstrap is itself part of the final execution capsule's source pin set.
 # No mutable caller receipt or alternative target is accepted.
 here=Path(__file__).absolute().parent
 import types,stat
 def read(path,limit,digest=None):
  require(path.is_absolute(),'PATH');fd=os.open('/',os.O_RDONLY|os.O_DIRECTORY)
  try:
   for part in path.parts[1:-1]:
    nxt=os.open(part,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW,dir_fd=fd);s=os.fstat(nxt)
    if not (s.st_uid==0 and s.st_mode&0o022==0):os.close(nxt);raise ValueError('PREPARE_HOST_DIRECTORY')
    os.close(fd);fd=nxt
   target=os.open(path.name,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK,dir_fd=fd)
   try:
    a=os.fstat(target);require(stat.S_ISREG(a.st_mode) and a.st_uid==0 and a.st_nlink==1 and a.st_mode&0o022==0 and 0<a.st_size<=limit,'FILE')
    chunks=[]
    size=0
    while size<=limit:
     block=os.read(target,min(65536,limit+1-size))
     if not block:break
     chunks.append(block)
     size+=len(block)
    raw=b''.join(chunks)
    b=os.fstat(target);fields=('st_dev','st_ino','st_uid','st_gid','st_mode','st_nlink','st_size','st_mtime_ns','st_ctime_ns')
    require(all(getattr(a,k)==getattr(b,k) for k in fields) and len(raw)==a.st_size,'FILE_CHANGED')
    require(digest is None or hashlib.sha256(raw).hexdigest()==digest,'FILE_PIN');return raw
   finally:os.close(target)
  finally:os.close(fd)
 def load(name,raw,path):
  module=types.ModuleType(name);module.__file__=str(path);sys.modules[name]=module;exec(compile(raw,str(path),'exec'),module.__dict__);return module
 require(len(CODE_PINS)>=20 and set(INPUT_PINS)=={'api-image-inputs/api-candidate.json.gz','agent-image-inputs/candidate.json.gz','release-prepare-inputs/web.json.gz','release-prepare-inputs/recipient-public.json'},'PIN_SET')
 source={n:read(here/n,1024**2,pin) for n,pin in CODE_PINS.items()}
 inputs={n:read(here/n,pin['bytes'],pin['sha256']) for n,pin in INPUT_PINS.items()}
 # Refuse before creating any job unless the original publication authenticates.
 baseline=load('prepare_baseline',source['host-baseline.py'],here/'host-baseline.py');baseline.authenticate_details()
 sock=os.lstat('/var/run/docker.sock');require(stat.S_ISSOCK(sock.st_mode) and sock.st_uid==0,'DOCKER_SOCKET')
 job=Path('/var/lib')/('ido-launch0149-prepare-'+uuid.uuid4().hex);job.mkdir(mode=0o700);ACTIVE_JOB=str(job)
 sealed=job/'modules';sealed.mkdir(mode=0o700)
 for name,raw in {**source,**inputs}.items():
  target=sealed/name;target.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
  with target.open('xb') as f:f.write(raw);f.flush();os.fsync(f.fileno())
  target.chmod(0o400)
 baseline=load('prepare_baseline',source['host-baseline.py'],sealed/'host-baseline.py')
 D=load('prepare_derive',source['runtime-derive.py'],sealed/'runtime-derive.py');M=load('prepare_web',source['management-web-derive.py'],sealed/'management-web-derive.py')
 P=load('prepare_core',source['release_prepare.py'],sealed/'release_prepare.py');C=load('prepare_command',source['image_command.py'],sealed/'image_command.py')
 for name in ('maintenance_journal','cooperative_unit_control','host_unit_control'):
  load(name,source[name+'.py'],sealed/(name+'.py'))
 H=sys.modules['host_unit_control']
 configuration=H.configuration if inherited is None else lambda name: inherited.checked_configuration(H.configuration,name)
 if inherited is not None and len(inherited.layers)>=3:
  configuration=H.InheritedConfigurationReader(inherited.checked_configuration)
 controls=load('core_control_sources',source['core_control_sources.py'],sealed/'core_control_sources.py')
 legacy=load('retention_control_sources',source['retention_control_sources.py'],sealed/'retention_control_sources.py')
 remaining=load('remaining_control_sources',source['remaining_control_sources.py'],sealed/'remaining_control_sources.py')
 full_controls=load('full_host_controls',source['full_host_controls.py'],sealed/'full_host_controls.py')
 config=job/'docker-config';config.mkdir(mode=0o700)
 env=dict(PATH='/usr/sbin:/usr/bin:/sbin:/bin',LANG='C.UTF-8',LC_ALL='C.UTF-8',DOCKER_CONFIG=str(config),PYTHONDONTWRITEBYTECODE='1')
 docker=C.Command(['/usr/bin/docker','--host','unix:///var/run/docker.sock'],env);child=C.Command([sys.executable,'-I','-B'],env)
 class Adapter:
  production=True
  identities={}
  def capture(self):
   stopped = None
   if inherited is not None and hasattr(inherited.handoff, 'owner_snapshot'):
    stopped = inherited.handoff.owner_snapshot()
   result,proof=controls.capture_authenticated(baseline,backup_template=source['control-source-inputs/backup-source.py'],read=H.read,configuration=configuration,stopped=stopped)
   legacy_proof=legacy.observe(source['control-source-inputs/retention-units.json'],read=H.read,configuration=configuration,discover=lambda:legacy.inventory(H.command))
   def inspect_signer():
    rows=json.loads(docker(['inspect','--type','container',remaining.NAME]));require(type(rows) is list and len(rows)==1,'SIGNER_INSPECT');return rows[0]
   remaining_proof=remaining.observe(source['control-source-inputs/remaining-controls.json'],read=H.read,manager=configuration,inspect=inspect_signer)
   full_proof=full_controls.FullProof(proof,legacy_proof,remaining_proof);full_proof.verify_sources();self.proof=full_proof
   if inherited is not None:full_proof.configuration_reader=configuration
   result['report']['legacyRetentionControls']=legacy_proof.summary()
   result['report']['remainingControls']=remaining_proof.summary()
   result['report']['fullHostControls']=full_proof.summary()
   return result
  def engine(self):
   value=json.loads(docker(['info','--format','{{json .}}']));require(value.get('OSType')=='linux','ENGINE_PLATFORM');return value['ID']
  def build(self,role):
   require(role in ('api','agent'),'ROLE')
   raw=child([str(sealed/('host_'+role+'_image.py')),'build-'+role],seconds=3600,limit=4*1024**2,log=job/(role+'-child.log'))
   result=json.loads(raw);path=Path(result.pop('jobPath'))
   require(re.fullmatch('/var/lib/ido-launch0149-'+role+'-build-[a-f0-9]{32}',str(path)) is not None,'CHILD_JOB')
   recorded=read(path/'result.json',65536);require(json.loads(recorded)==result,'CHILD_RESULT')
   P.record(job,role+'-child',dict(jobPath=str(path),resultSha256=P.sha(recorded)))
   return result,read(path/'ledger.json',65536,result['ledgerSha256']) if role=='api' else None
  def verify_candidate(self,role,result,*,pulse=lambda:True):
   # Inspect both references afresh. A partial result or retag must fail this check.
   require(pulse() is True,'PULSE')
   raw=docker(['image','inspect','--format','{{json .}}','--',result['candidateImage'],result['candidateTag']],limit=2*1024**2+2)
   require(pulse() is True,'PULSE')
   lines=raw.split(b'\n')
   if lines and lines[-1]==b'':lines.pop()
   require(len(lines)==2 and all(0<len(line)<=1024**2 for line in lines),'INSPECT')
   value,tagged=map(json.loads,lines)
   require(type(value) is dict and type(tagged) is dict,'INSPECT')
   require(value['Id']==result['candidateImage'] and value['Os']=='linux' and value['Architecture']=='amd64' and len(value['RootFS']['Layers'])==result['candidateLayers'],'CANDIDATE_IMAGE')
   require(tagged['Id']==value['Id'],'CANDIDATE_TAG')
   fields=('Id','Config','RootFS','Os','Architecture','Variant')
   identity={k:value.get(k) for k in fields}
   require(identity=={k:tagged.get(k) for k in fields},'CANDIDATE_TAG_METADATA')
   if role in self.identities:require(identity==self.identities[role],'CANDIDATE_CHANGED')
   else:self.identities[role]=identity
 candidate=job/'candidate';candidate.mkdir(mode=0o700)
 adapter=Adapter()
 retained=None
 if inherited is not None and hasattr(inherited.handoff,'prepared_images'):
  from stopped_predecessor import StoppedHandoff
  require(type(inherited.handoff) is StoppedHandoff,'PREDECESSOR_TYPE')
  retained=inherited.handoff.prepared_images({**source,**inputs})
 result=P.prepare(adapter=adapter,job=candidate,D=D,M=M,web_bundle=inputs['release-prepare-inputs/web.json.gz'],recipient_raw=inputs['release-prepare-inputs/recipient-public.json'],retained=retained)
 for name,raw in {**source,**inputs}.items():require(read(sealed/name,len(raw),P.sha(raw))==raw,'SEALED_CHANGED')
 if continuation is not None:
  files={p.relative_to(candidate/'runtime').as_posix():read(p,8*1024**2) for p in (candidate/'runtime').rglob('*') if p.is_file()}
  require(D.runtime_pins(files)==result['runtimePins'],'CONTINUATION_RUNTIME')
  def verify_prepared(*,pulse=lambda:True):
   for name,raw in {**source,**inputs}.items():require(read(sealed/name,len(raw),P.sha(raw))==raw,'SEALED_CHANGED')
   for role in ('api','agent'):
    action='build-' if retained is None else 'verify-retained-'
    raw=read(candidate/(action+role+'-complete.json'),65536)
    adapter.verify_candidate(role,json.loads(raw),pulse=pulse)
   require({p.relative_to(candidate/'runtime').as_posix():read(p,8*1024**2) for p in (candidate/'runtime').rglob('*') if p.is_file()}==files,'PREPARED_RUNTIME_CHANGED')
   return True
  return continuation(dict(baseline=baseline,proof=adapter.proof,files=files,pins=result['runtimePins'],source=source,inputs=inputs,verify=verify_prepared,command=docker,prepared=result,job=job))
 print(json.dumps(dict(result,jobPath=str(job)),sort_keys=True));return 0

def main():
 require(sys.argv[1:]==['prepare-release'],'ARGUMENTS');return prepare()
if __name__=='__main__':
 try:sys.exit(main())
 except Exception as error:
  code=str(error);code=code if re.fullmatch('[A-Z0-9_]{1,120}',code) else type(error).__name__
  print(json.dumps(dict(status='release-preparation-refused',code=code,jobPath=ACTIVE_JOB,automaticRetry=False,automaticCleanup=False,outcomeRequiresInspection=ACTIVE_JOB is not None,servicesChanged=False,deploymentReady=False)));sys.exit(1)
