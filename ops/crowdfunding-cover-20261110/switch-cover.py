"""API-only crowdfunding cover switch. Reuses the sealed live v7 controller's algorithms.
No policy transaction, schema installation, mobile build, automatic restart or database restore.
"""
import base64,copy,gzip,hashlib,json,os,re,sys,types
from pathlib import Path
PLAN_B_ENTRY=None
PLAN_B_SHA='f6aed0efaf4b1d4eca2db48c22660c7eb5a86bc6ba19ffd41ef3c4ad60f6d67e'
HOST_RECEIPT=None
HOST_RECEIPT_SHA='aa78dfab3c0cebc00ca972c84dd4c99f81194ad64bbb1317e3d8d77fe2cdb2d4'
PINS=None
CONTROLLER_SOURCE=None
FOLDER='crowdfunding-cover-switch-20261110-v2'
PREVIOUS_JOB='ido-cover-switch-20261110-v1'
PREVIOUS_SCRIPT_SHA='0deb0a0f22e77747e10992a3b4dea0868e2b7850e97a039638268395fde2250a'
AFTER='/srv/ido-mobile-candidate-v1/crowdfunding-cover-20261110-v1'
RECEIPT_FOLDER='ido-crowdfunding-api-20261110-v2'
def sha(b):return hashlib.sha256(b).hexdigest()
def require(ok,code='COVER_SWITCH_REFUSED'):
 if ok is not True:raise ValueError(code)
def code(e):
 s=str(e);return s if re.fullmatch('[A-Z0-9_]{1,100}',s) else type(e).__name__
def module(name,raw,path):
 m=types.ModuleType(name);m.__file__=str(path);exec(compile(raw,str(path),'exec'),m.__dict__);return m
def derive(X,R,U,files,D1,read32,web,plan_raw):
 _,D7,_,e7,p7=X.derive_both(R,U,files,D1,read32,web)
 require(p7==X.V7,'COVER_LIVE_RUNTIME_PIN')
 Y=module('cover_derivation',plan_raw,'/sealed-cover/derive.py');Y.V7_ROOT=AFTER
 proxy=types.SimpleNamespace(**R.__dict__);proxy.HOTFIX_RECEIPT=HOST_RECEIPT
 D8=Y.derive_v7(proxy,U,files,D1);e8=D8.derive(read32,web.__getitem__)
 require(set(e7)==set(e8),'COVER_FILE_SET_CHANGED')
 moved={n:b.replace(X.V7_ROOT.encode(),AFTER.encode()).replace(repr(X.V7_ROOT.rsplit('/',1)[1]).encode(),repr(AFTER.rsplit('/',1)[1]).encode()) for n,b in e7.items()}
 require(sorted(n for n in e7 if moved[n]!=e8[n])==['ai-deployment-manifest.json','runtime/linux-runtime-template.json','runtime/linux-runtime.py'],'COVER_RUNTIME_SCOPE')
 t7,t8=json.loads(moved['runtime/linux-runtime-template.json']),json.loads(e8['runtime/linux-runtime-template.json'])
 t7['compose']['services']['api']['image']=HOST_RECEIPT['apiImage'];require(t7==t8,'COVER_ENVIRONMENT_CHANGED')
 m7,m8=json.loads(moved['ai-deployment-manifest.json']),json.loads(e8['ai-deployment-manifest.json'])
 require({k for k in set(m7)|set(m8) if m7.get(k)!=m8.get(k)}=={'files','newTemplateSha256','creationReview33Release'},'COVER_MANIFEST_SCOPE')
 r=copy.deepcopy(m7['creationReview33Release']);r.update(image=HOST_RECEIPT['apiImage'],imageSourceCommit=HOST_RECEIPT['sourceCommit'])
 require(r==m8['creationReview33Release'],'COVER_PROVENANCE_SCOPE')
 require(dict(manifest=sha(e8['ai-deployment-manifest.json']),template=sha(e8['runtime/linux-runtime-template.json']))==PINS,'COVER_NEW_RUNTIME_PIN')
 return D7,D8,e7,e8
def validate_ai(X,value,prior=None):
 require(type(value) is dict,'COVER_AI_STATE_INVALID')
 for key in ('newAllowanceCalls','endedUnresolvedCalls'):
  require(type(value.get(key)) is int and value[key]>=0,'COVER_AI_COUNTER_INVALID')
 require(type(value.get('operationsEnabled')) is bool,'COVER_AI_SETTINGS_INVALID')
 expected=X.ai_state(True,True,value['endedUnresolvedCalls'])
 expected.update(newAllowanceCalls=value['newAllowanceCalls'],operationsEnabled=value['operationsEnabled'])
 require(value==expected,'COVER_AI_BINDING_OR_ACTIVE_WORK_CHANGED')
 if prior is not None:require(value==prior,'COVER_AI_STATE_CHANGED_DURING_SWITCH')
 return value
def cover_class(Host,S,C,X,E,D7,D8,e7,e8,check_images):
 retention=S.RETENTION
 plan=dict(operation=FOLDER,beforeRuntime=X.V7_ROOT,afterRuntime=AFTER,beforeManifest=X.V7['manifest'],afterManifest=PINS['manifest'],apiImage=D8.IMAGE,agentImage=D8.AGENT_IMAGE,sourceCommit=HOST_RECEIPT['sourceCommit'],schemaChanges=0,policyChanges=0,webChanged=False,forwardStarts=1,automaticRetry=False,automaticDatabaseRestore=False,mobileBuilds=0)
 class Cover(Host):
  def __init__(self):
   super().__init__();self.folder=C.PRIVATE/FOLDER;self.plan_b_folder=C.PRIVATE/X.FOLDER;self.retention_swapped=False;self.ai_before=None
  def verify_delivery(self):
   self.lease()
   for root,files_ in ((X.V7_ROOT,e7),(AFTER,e8)):
    require(all(C.read(Path(root)/n,mode=0o444)==b for n,b in files_.items()),'COVER_RUNTIME_CHANGED')
   require(all(C.inspect('image',i)['Id']==i for i in (D7.IMAGE,D8.IMAGE,D8.AGENT_IMAGE)),'COVER_IMAGE_MISSING');return True
  def guard(self,action='select'):
   self.lease();require(self.intent is not None and self.intent['scope']==plan and json.loads(C.read(self.folder/'intent.json',mode=0o400))==self.intent,'COVER_INTENT_CHANGED')
   if self.cleanup_mode:require(action!='start','COVER_CLEANUP_CANNOT_START');return True
   require(self.window.elapsed(self.intent['started'],self.window.clock())<(1500 if action=='start' else 3600),'COVER_WINDOW_EXPIRED');return True
  def previous_units(self):return {p:v for p,v in retention.own(self,self.plan_b_folder).items() if p.parent==retention.ROOT}
  def verify_previous(self):
   require(sha(C.read(self.plan_b_folder/'maintenance.py',mode=0o400))==PLAN_B_SHA,'COVER_PREVIOUS_RUNNER_CHANGED')
   expected={**Host.complete_record(self,'after'),'manifestSha256':X.V7['manifest']}
   require(json.loads(C.read(self.plan_b_folder/'complete.json',mode=0o400))==expected,'COVER_PREVIOUS_NOT_COMPLETE')
   for n in ('failure','recovery-required','recovered-v6'):
    p=self.plan_b_folder/(n+'.json');require(not p.exists() and not p.is_symlink(),'COVER_PREVIOUS_FAILURE')
   retention.verify_files(self,self.previous_units())
   require(retention.unit_state(self,retention.NAME)==(b'enabled',b'active') and retention.unit_state(self,retention.PREVIOUS)==(b'disabled',b'inactive'),'COVER_RETENTION_STATE')
   require(self.systemctl('show',retention.NAME+'.service','--property=ActiveState','--value').strip() in (b'inactive',b'failed'),'COVER_RETENTION_RUNNING')
  def ai_state(self,stable=False):
   value=validate_ai(X,S.DATABASE.query(self,X.AI_STATE_SQL),self.ai_before if stable else None)
   if stable and self.ai_before is None:self.ai_before=value
   return value
  def agent_capabilities(self):
   state=self.reader.read();identifier=state['resources']['container']['agent'];v=C.inspect('container',identifier)
   require(v['Image']==D8.AGENT_IMAGE and v['State']['Running'] is True,'COVER_AGENT_CHANGED')
   env=dict(s.split('=',1) for s in v['Config']['Env']);require({k:env.get(k) for k in X.AGENT_V7}==X.AGENT_V7,'COVER_AGENT_POLICY_CHANGED')
   require(json.loads(C.docker(['exec',identifier,'python','-I','-B','-c',X.CAPABILITY_PROGRAM],timeout=30,limit=4096))==X.capabilities(True),'COVER_AGENT_CAPABILITY_FAILED')
   require(self.reader.read()==state,'COVER_AGENT_CHANGED');return True
  def erasure_catalog(self):return S.SCHEMA.live(self)
  def roles(self):
   roles=S.DATABASE.query(self,X.ROLES_SQL).get('roles')
   require(type(roles) is list and len(roles)<=50 and all(type(r) is str and re.fullmatch('[a-z_][a-z0-9_]{0,62}',r) for r in roles),'COVER_RESTORE_ROLES_INVALID')
   return tuple(roles)
  def precheck(self):
   self.lease();self.verify_delivery();self.verify_previous()
   require(not self.folder.exists() and not self.folder.is_symlink(),'COVER_ALREADY_CLAIMED')
   require(self.selected()=='before' and self.health.verify_ready('before',True) is True and self.gates['after'].verify() is False,'COVER_BASELINE_NOT_LIVE')
   require(self.binding.verify_effective_units('before') is True,'COVER_UNITS_CHANGED')
   require(not C.docker(['container','ls','-aq','--filter','label=io.ido.management-backup-rehearsal']).strip(),'COVER_RESTORE_LEFTOVER')
   self.verify_release_inputs();self.verify_startup_tls();check_images();self.erasure_catalog();self.live_database();self.ai_state();self.agent_capabilities()
   for check in (S.DATABASE.status,S.DATABASE.viewing_status,S.DATABASE.crowdfunding_status):require(check(self) is True,'COVER_CATALOG_CHANGED')
   S.NATIVE.preflight(self);S.NATIVE.verify(self);self.roles()
   # Run the existing open-entry checks before downtime as well.
   for name in ('checkout_health','account_deletion_health','unified_route_health','material_edge_health','recommendation_health','management_domain_health','mainline_route_health','customization_health','photo_route_health','viewing_history_health','crowdfunding_health','model_card_edge_health'):getattr(self,name)()
   S.NATIVE.route_health(self)
   return dict(status='cover-switch-preflight-passed',runtime=AFTER,pins=PINS,apiImage=D8.IMAGE,agentUnchanged=True,schemaChanges=0,servicesChanged=False,mobileBuilds=0)
  def backup(self):
   S.DATABASE.B.PLAN_B_ROLES=self.roles();self.record('restore-roles',dict(roles=list(S.DATABASE.B.PLAN_B_ROLES)))
   return S.DATABASE.backup(self,upgrade=False)
  def swap_retention(self):
   self.guard();retention.verify_files(self,self.previous_units());self.retention_swapped=True
   self.record('retention-handover-claim',dict(previousRunner=str(self.plan_b_folder/'maintenance.py'),newRunner=str(self.folder/'maintenance.py')))
   self.systemctl('disable','--now',retention.NAME+'.timer');require(retention.unit_state(self,retention.NAME)==(b'disabled',b'inactive'),'COVER_RETENTION_STOP_FAILED')
   for p in self.previous_units():p.unlink()
   self.systemctl('daemon-reload')
   for p,(raw,mode) in retention.own(self).items():C.write_new(p,raw,mode)
   C.command(['/usr/bin/systemd-analyze','verify',str(retention.ROOT/(retention.NAME+'.service')),str(retention.ROOT/(retention.NAME+'.timer'))],timeout=20)
   self.systemctl('daemon-reload');retention.verify(self)
  def complete_record(self,key):
   require(key=='after','COVER_ONLY_FORWARD_COMPLETE')
   return {**Host.complete_record(self,key),'schemaChanges':0,'crowdfundingCoverFixLive':True,'apiImage':D8.IMAGE,'agentImage':D8.AGENT_IMAGE,'agentPolicyChanged':False,'retentionOwner':FOLDER,'imageReceiptSha256':HOST_RECEIPT_SHA}
  def start(self,key):
   # Persist the latest real container log, including failed launches, without emitting private output.
   import subprocess,threading,time
   stop=threading.Event();name='ido-mobile-candidate-v1-'+X.ID+'-api'
   def capture():
    while not stop.is_set():
     try:
      p=subprocess.run(['/usr/bin/docker','--host','unix:///var/run/docker.sock','logs','--tail','400',name],capture_output=True,timeout=10)
      if p.returncode==0 and p.stdout+p.stderr:
       path=self.folder/'api-start.log';fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_TRUNC|os.O_NOFOLLOW,0o600)
       with os.fdopen(fd,'wb') as f:f.write((p.stdout+p.stderr)[-400000:])
     except Exception as e:print(json.dumps(dict(status='cover-log-capture-unavailable',code=type(e).__name__)),flush=True);return
     stop.wait(.5)
   watcher=threading.Thread(target=capture,daemon=True);watcher.start()
   try:return super().start(key)
   finally:stop.set();watcher.join(11)
  def switch(self):
   self.precheck();self.intent=dict(scope=plan,started=self.window.clock(),review=self.live_review(),progressSha256=sha(self.initial_raw),state=self.reader.read())
   self.folder.mkdir(mode=0o700);C.fsync_directory(self.folder.parent);self.record('intent',self.intent)
   stop_claimed=False;phase='close-and-check-idle'
   try:
    for phase in ('close-and-check-idle','backup-and-restore-rehearsal','stop','select','start','verify-agent-and-schema','retention-handover','verify-and-open'):
     print(json.dumps(dict(status='cover-switch-progress',phase=phase)),flush=True);self.guard()
     if phase=='close-and-check-idle':
      self.close_gates();require(self.health.verify_ready('before',False) is True,'COVER_BASELINE_NOT_READY');self.live_database();self.ai_state(True);self.verify_startup_tls()
     elif phase=='backup-and-restore-rehearsal':self.backup();self.live_database();self.ai_state(True)
     elif phase=='stop':
      self.record('stop-claim',dict(units=list(self.units.UNITS)));stop_claimed=True;self.systemctl('stop',*self.units.UNITS,timeout=630);self.stopped()
     elif phase=='select':self.select()
     elif phase=='start':self.start('after')
     elif phase=='verify-agent-and-schema':self.agent_capabilities();self.ai_state(True);self.erasure_catalog()
     elif phase=='retention-handover':self.swap_retention()
     else:self.reopen('after')
    return dict(status='crowdfunding-cover-live',runtime=AFTER,runtimeManifestSha256=PINS['manifest'],runtimeTemplateSha256=PINS['template'],apiImage=D8.IMAGE,agentImage=D8.AGENT_IMAGE,schema=X.SCHEMA_HEAD,migrationsExecuted=0,policyChanges=0,admissionOpen=True,mobileBuilds=0,paidCalls=0)
   except BaseException as error:
    self.record('failure',dict(phase=phase,code=code(error)));self.cleanup_mode=True
    if not stop_claimed and not self.retention_swapped:
     # No restart or configuration change: reopen the still-running verified old runtime.
     require(self.selected()=='before' and self.health.verify_ready('before',False) is True,'COVER_OLD_NOT_READY')
     gate=self.gates['before'];C.write_new(gate.DIRECTORY/'open.json',gate.RECORD,0o444)
     require(self.health.verify_ready('before',True) is True,'COVER_OLD_REOPEN_FAILED')
     self.record('unchanged-v7-reopened',dict(servicesRestarted=False,admissionOpen=True))
     return dict(status='cover-switch-stopped-before-restart',phase=phase,code=code(error),admissionOpen=True,automaticRetry=False)
    try:
     if self.retention_swapped:retention.disable_own(self)
    finally:self.close_gates();self.stop_if_needed()
    self.record('recovery-required',dict(admissionOpen=False,automaticRetry=False,automaticDatabaseRestore=False))
    return dict(status='cover-switch-recovery-required',phase=phase,code=code(error),admissionOpen=False,automaticRetry=False)
 return Cover
def verify_image_metadata(image,baseline,receipt):
 # The builder records only unified labels in its receipt, while Docker retains
 # all inherited labels. Reproduce its FULL-label check against the pinned baseline.
 require(image['Id']==receipt['apiImage'] and baseline['Id']==receipt['failedApiImage'],'COVER_IMAGE_ID_CHANGED')
 expected=dict(baseline['Config'].get('Labels') or {})
 expected.update({'io.ido.unified.source-commit':receipt['sourceCommit'],'io.ido.unified.source-manifest':receipt['sourceManifestSha256']})
 require({k:v for k,v in expected.items() if k.startswith('io.ido.unified.')}==receipt['labels'],'COVER_IMAGE_PROVENANCE_CHANGED')
 require(image['Config'].get('Labels')==expected,'COVER_IMAGE_LABELS_CHANGED')
 require(len(image['RootFS']['Layers'])==len(baseline['RootFS']['Layers'])==receipt['layers'],'COVER_IMAGE_LAYERS_CHANGED')
 return True

def verify_previous_refusal(C):
 folder=C.PRIVATE/PREVIOUS_JOB
 require(sha(C.read(folder/'run.py',mode=0o400))==PREVIOUS_SCRIPT_SHA,'COVER_PREVIOUS_SCRIPT_CHANGED')
 raw=C.read(folder/'progress.log',limit=16384,mode=0o600)
 rows=[json.loads(line) for line in raw.splitlines() if line.strip()]
 require(rows==[dict(status='cover-switch-refused',code='COVER_IMAGE_LABELS_CHANGED',automaticRetry=False,mobileBuilds=0)],'COVER_PREVIOUS_RESULT_CHANGED')
 require({p.name for p in folder.iterdir()}=={'run.py','progress.log'},'COVER_PREVIOUS_JOB_CHANGED')
 state=dict(line.split('=',1) for line in C.command(['/usr/bin/systemctl','show',PREVIOUS_JOB+'.service','--no-pager','--property=ActiveState,SubState,Result,ExecMainStatus'],timeout=20).decode().splitlines())
 require(state==dict(ActiveState='failed',SubState='failed',Result='exit-code',ExecMainStatus='1'),'COVER_PREVIOUS_UNIT_CHANGED')
 for path in (C.PRIVATE/'crowdfunding-cover-switch-20261110-v1',Path(AFTER)):
  require(not path.exists() and not path.is_symlink(),'COVER_PREVIOUS_MUTATION_DETECTED')
 print(json.dumps(dict(status='cover-previous-refusal-verified',previousJob=PREVIOUS_JOB,logSha256=sha(raw),servicesChanged=False)),flush=True)
 return True

def main(action):
 require(action in ('preflight-cover','switch-cover','prune-creation-review33'),'COVER_ACTION_REQUIRED')
 import resource
 resource.setrlimit(resource.RLIMIT_CORE,(0,0));os.umask(0o077)
 plan_raw=gzip.decompress(base64.b85decode(PLAN_B_ENTRY));require(sha(plan_raw)==PLAN_B_SHA,'COVER_PLAN_B_BYTES_CHANGED')
 X=module('sealed_plan_b',plan_raw,Path(__file__));R=X.load('cover_recovery',X.unpack(X.RECOVERY_ENTRY,X.RECOVERY_SCRIPT_SHA,'COVER_RECOVERY_BYTES_CHANGED'),Path(__file__))
 U=R.sealed_codex(Path(__file__));value,files=U.payload();D1,E,value=U.prepare(value,files)
 common=files['deployment-common.py']
 if action=='prune-creation-review33':common=R.replace_once(common,b"    with tempfile.TemporaryDirectory(prefix='ido-ai-docker-', dir='/run') as config:\n",b"    with tempfile.TemporaryDirectory(prefix='ido-ai-docker-', dir=PRIVATE) as config:\n")
 C=U.load('cover_common',common,Path(D1.BEFORE)/'operations/deployment-common.py');C.target()
 web={n.removeprefix('web/'):b for n,b in files.items() if n.startswith('web/')};read32=lambda n:C.read(Path(D1.BEFORE)/n)
 D7,D8,e7,e8=derive(X,R,U,files,D1,read32,web,plan_raw)
 def check_images():
  # Use the sealed descriptor-based receipt reader; preserve exact raw digest as well.
  receipt_reader=R.replace_once(files['entry-review32.py'],b'        return json.loads(raw)\n',b'        return raw\n')
  reader=U.load('cover_receipt_reader',receipt_reader,'/sealed-cover/receipt.py');reader.RECEIPT_FOLDER=RECEIPT_FOLDER
  receipt_raw=reader.read_image_receipt()
  require(sha(receipt_raw)==HOST_RECEIPT_SHA and json.loads(receipt_raw)==HOST_RECEIPT,'COVER_HOST_RECEIPT_CHANGED')
  require(D8.IMAGE==HOST_RECEIPT['apiImage'],'COVER_IMAGE_BINDING_CHANGED')
  verify_image_metadata(C.inspect('image',D8.IMAGE),C.inspect('image',HOST_RECEIPT['failedApiImage']),HOST_RECEIPT)
  proof=C.transient(['run','--rm','--pull=never','--network=none','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--user=1000:1000','--memory=768m','--pids-limit=128','--label','io.ido.ai-maintenance-execution='+X.ID,'--entrypoint=node',D8.IMAGE,'/app/verify-unified-image.mjs',HOST_RECEIPT['sourceManifestSha256']],D8.IMAGE,timeout=180,limit=16384)
  require(json.loads(proof)==HOST_RECEIPT['apiProof'],'COVER_IMAGE_PROOF_CHANGED');return True
 X.live_tree(C,X.V7_ROOT,e7)
 if action=='prune-creation-review33':X.live_tree(C,AFTER,e8)
 else:
  verify_previous_refusal(C);check_images();initial=C.read(C.PRIVATE/'progress.json',mode=0o600);lease=C.Progress(json.loads(initial)['manifestSha256'])
  try:require(C.read(C.PRIVATE/'progress.json',mode=0o600)==initial,'COVER_LEASE_CHANGED');E.stage(C,types.SimpleNamespace(AFTER=AFTER),e8)
  finally:lease.close()
 view=types.SimpleNamespace(ID=D1.ID,BEFORE=X.V7_ROOT,AFTER=AFTER,PARENT=X.V7['manifest'],OLD_TEMPLATE=X.V7['template'],OLD_IMAGE=D7.IMAGE,IMAGE=D8.IMAGE,OLD_AGENT_IMAGE=D7.AGENT_IMAGE,AGENT_IMAGE=D8.AGENT_IMAGE,IMAGE_SOURCE=D8.IMAGE_SOURCE,SOURCE=D1.SOURCE,OLD_WEB=sha(e7['management-web/management-web-manifest.json']),AUTHORITY=D1.AUTHORITY,OLD_AUTHORITY=D1.OLD_AUTHORITY,sha=D1.sha,canonical=D1.canonical,derive=lambda read,web_read:e8)
 original=E.load
 def components(name,raw,path):
  if name=='mainline_backup':raw=R.replace_once(raw,X.RESTORE_ANCHOR,X.RESTORE_ROLES+X.RESTORE_ANCHOR)
  m=original(name,raw,path)
  if name=='mainline_backup':m.PLAN_B_ROLES=()
  if name=='mainline_switch':
   factory=m.host_class
   m.host_class=lambda *a,**k:cover_class(factory(*a,**k),m,C,X,E,D7,D8,e7,e8,check_images)
  return m
 E.load=components;host=E.compose(C,view,e8,web,value,files)
 try:
  result=host.precheck() if action=='preflight-cover' else host.switch() if action=='switch-cover' else host.maintain()
  result['controllerSource']=CONTROLLER_SOURCE;print(json.dumps(result,sort_keys=True),flush=True)
  return 0 if result['status'] in ('cover-switch-preflight-passed','crowdfunding-cover-live','creation-review33-retention-complete') else 2
 finally:host.close()
if __name__=='__main__':
 try:
  require(len(sys.argv)==2,'COVER_ARGUMENTS');sys.exit(main(sys.argv[1]))
 except BlockingIOError:
  print(json.dumps(dict(status='cover-maintenance-busy',servicesChanged=False)),flush=True);sys.exit(0 if sys.argv[1:] == ['prune-creation-review33'] else 1)
 except Exception as error:
  print(json.dumps(dict(status='cover-switch-refused',code=code(error),automaticRetry=False,mobileBuilds=0)),flush=True);sys.exit(1)
