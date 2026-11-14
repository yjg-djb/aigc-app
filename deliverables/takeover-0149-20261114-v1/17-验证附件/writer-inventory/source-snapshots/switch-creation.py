"""API and private-image edge creation/display switch. Reuses the successful quota switch algorithms.
No policy transaction, schema installation, mobile build, automatic restart or database restore.
"""
import base64,copy,gzip,hashlib,json,os,re,sys,types
from pathlib import Path
PLAN_B_ENTRY=None
PLAN_B_SHA='f6aed0efaf4b1d4eca2db48c22660c7eb5a86bc6ba19ffd41ef3c4ad60f6d67e'
HOST_RECEIPT=None
HOST_RECEIPT_SHA=None
PINS=None
CONTROLLER_SOURCE=None

BEFORE_RECEIPT=None
BEFORE='/srv/ido-mobile-candidate-v1/ai-quota-accounts-20261110-v1'
BEFORE_PINS=None
BEFORE_FOLDER='ai-quota-switch-20261110-v1'
BEFORE_RECEIPT_SHA=None
FOLDER='creation-display-switch-20261111-v1'
PREVIOUS_SCRIPT_SHA=None
AFTER='/srv/ido-mobile-candidate-v1/creation-display-20261111-v1'
RECEIPT_FOLDER='ido-creation-display-api-20261111-v1'
def sha(b):return hashlib.sha256(b).hexdigest()
def require(ok,code='CREATION_SWITCH_REFUSED'):
 if ok is not True:raise ValueError(code)
def code(e):
 s=str(e);return s if re.fullmatch('[A-Z0-9_]{1,100}',s) else type(e).__name__
def module(name,raw,path):
 m=types.ModuleType(name);m.__file__=str(path);exec(compile(raw,str(path),'exec'),m.__dict__);return m
EDGE='release/34bcd68236c945dcaa6c181b1d505867/remote-edge.mjs'
EDGE_BEFORE_SHA='4ca7b67c967a9dc5af86ca9b097cc5646678535a7ffa5b55e9ea57f897c9efb7'
EDGE_AFTER_SHA='91c557035f044f8006062e42512064371177f0cf1cf225081438c16f7376c9b0'
EDGE_ANCHOR=rb'|try-on\/(?:sources\/(?:work|favorite|cart)\/[a-f0-9-]{36}\/content|person-photos\/[a-f0-9-]{36}\/content|(?:person-media|source-media)\/content)'
EDGE_ADDITION=rb'|(?:wearable|vehicle-product)\/(?:sources\/(?:work|favorite|cart)\/[a-f0-9-]{36}\/content|source-media\/content)'
FONT_SHA='b447d7e781f08bc95c4c9f23ba71ed2b8ebb639aa7184485c71c4ca5afcd25c4'
FONT_PROGRAM="""import hashlib,json
from pathlib import Path
p=Path('/app/app/composition/fonts/SmileySans-Oblique.ttf')
print(json.dumps({'font':'smiley-sans','bytes':p.stat().st_size,'sha256':hashlib.sha256(p.read_bytes()).hexdigest()},sort_keys=True))
"""

def canonical(value):return json.dumps(value,sort_keys=True,separators=(',',':'),allow_nan=False).encode()
def pin(raw):return dict(bytes=len(raw),sha256=sha(raw))
def runtime_pins(files):return dict(manifest=sha(files['ai-deployment-manifest.json']),template=sha(files['runtime/linux-runtime-template.json']))
def replace_once(raw,old,new):
 require(raw.count(old)==1,'CREATION_RUNTIME_ANCHOR_CHANGED');return raw.replace(old,new,1)

def patch_edge(raw):
 require(sha(raw)==EDGE_BEFORE_SHA and len(raw)==15863,'CREATION_EDGE_BASELINE_CHANGED')
 require(len(EDGE_ADDITION)==112,'CREATION_EDGE_PATCH_CHANGED')
 changed=replace_once(raw,EDGE_ANCHOR,EDGE_ADDITION+EDGE_ANCHOR)
 require(sha(changed)==EDGE_AFTER_SHA and len(changed)==15975,'CREATION_EDGE_CANDIDATE_CHANGED')
 return changed

def derive_runtime(before,before_pins,before_receipt,receipt):
 """Pure delta from every verified quota runtime byte. Never regenerate the edge from source."""
 require(runtime_pins(before)==before_pins,'CREATION_BEFORE_RUNTIME_PIN')
 prior=json.loads(before['ai-deployment-manifest.json'])
 require(prior['destination']==BEFORE and prior['newTemplateSha256']==before_pins['template'],'CREATION_BEFORE_RUNTIME_SCOPE')
 require(set(prior['files'])==set(before)-{'ai-deployment-manifest.json'},'CREATION_BEFORE_FILE_SET')
 require(all(pin(before[n])==p for n,p in prior['files'].items()),'CREATION_BEFORE_FILE_CHANGED')
 require(receipt['failedApiImage']==before_receipt['apiImage'] and receipt['apiImage']!=before_receipt['apiImage'],'CREATION_API_LINEAGE_CHANGED')
 require(receipt['sourceCommit']!=before_receipt['sourceCommit'],'CREATION_API_SOURCE_UNCHANGED')
 require(prior['creationReview33Release']['image']==before_receipt['apiImage']
  and prior['creationReview33Release']['imageSourceCommit']==before_receipt['sourceCommit'],'CREATION_BEFORE_API_CHANGED')
 # Path relocation is byte-for-byte, including the runtime release-root tuple.
 moved={n:b.replace(BEFORE.encode(),AFTER.encode()).replace(repr(BEFORE.rsplit('/',1)[1]).encode(),repr(AFTER.rsplit('/',1)[1]).encode()) for n,b in before.items()}
 after=dict(moved);after[EDGE]=patch_edge(before[EDGE])
 name='runtime/linux-runtime-template.json';template=json.loads(moved[name]);original=copy.deepcopy(template)
 require(template['compose']['services']['api']['image']==before_receipt['apiImage'],'CREATION_TEMPLATE_API_CHANGED')
 template['compose']['services']['api']['image']=receipt['apiImage']
 launchers=[row for row in template['launchers'] if row['name']=='remote-edge.mjs']
 require(len(launchers)==1 and {k:launchers[0][k] for k in ('bytes','sha256')}==pin(before[EDGE]),'CREATION_EDGE_LAUNCHER_CHANGED')
 launchers[0].update(pin(after[EDGE]));after[name]=canonical(template)
 restored=copy.deepcopy(template);restored['compose']['services']['api']['image']=before_receipt['apiImage']
 next(row for row in restored['launchers'] if row['name']=='remote-edge.mjs').update(pin(before[EDGE]))
 require(restored==original,'CREATION_ENVIRONMENT_CHANGED')
 after['runtime/linux-runtime.py']=replace_once(moved['runtime/linux-runtime.py'],before_pins['template'].encode(),sha(after[name]).encode())
 manifest=json.loads(moved['ai-deployment-manifest.json'])
 manifest.update(parentManifestSha256=before_pins['manifest'],oldTemplateSha256=before_pins['template'],newTemplateSha256=sha(after[name]))
 manifest['creationReview33Release'].update(image=receipt['apiImage'],imageSourceCommit=receipt['sourceCommit'])
 manifest['creationDisplayRepairRelease']=dict(previousImage=before_receipt['apiImage'],image=receipt['apiImage'],imageSourceCommit=receipt['sourceCommit'],
  sourceManifestSha256=receipt['sourceManifestSha256'],agentChanged=False,webChanged=False,schemaChanges=0,policyChanges=0,mobileBuilds=0,
  edgeRoutesChanged=True,edgeBeforeSha256=EDGE_BEFORE_SHA,edgeSha256=EDGE_AFTER_SHA,edgeInsertedBytes=112)
 manifest['files']={n:pin(b) for n,b in sorted(after.items()) if n!='ai-deployment-manifest.json'}
 after['ai-deployment-manifest.json']=canonical(manifest)
 require(set(before)==set(after),'CREATION_FILE_SET_CHANGED')
 require(sorted(n for n in after if moved[n]!=after[n])==sorted([EDGE,'ai-deployment-manifest.json',name,'runtime/linux-runtime.py']),'CREATION_RUNTIME_SCOPE')
 for n,b in after.items():
  if n.endswith('.py'):compile(b,n,'exec')
 return after

def derive(X,R,U,files,D1,read32,web,plan_raw,verify_pin=True):
 # Reconstruct the sealed historical provenance before trusting the actual quota receipt.
 _,_,_,_,p7=X.derive_both(R,U,files,D1,read32,web)
 require(p7==X.V7,'CREATION_PLAN_B_RUNTIME_PIN')
 require(type(BEFORE_RECEIPT) is dict and type(BEFORE_PINS) is dict,'CREATION_BASELINE_NOT_SEALED')
 Y=module('creation_before_derivation',plan_raw,'/sealed-creation/derive.py');Y.V7_ROOT=BEFORE
 proxy=types.SimpleNamespace(**R.__dict__);proxy.HOTFIX_RECEIPT=BEFORE_RECEIPT
 D7=Y.derive_v7(proxy,U,files,D1);e7=D7.derive(read32,web.__getitem__)
 e8=derive_runtime(e7,BEFORE_PINS,BEFORE_RECEIPT,HOST_RECEIPT)
 D8=types.SimpleNamespace(**D7.__dict__);D8.AFTER=AFTER;D8.IMAGE=HOST_RECEIPT['apiImage'];D8.IMAGE_SOURCE=HOST_RECEIPT['sourceCommit']
 D8.derive=lambda read,web_read:e8
 X.V7_ROOT=BEFORE;X.V7=BEFORE_PINS;X.FOLDER=BEFORE_FOLDER
 if verify_pin:require(runtime_pins(e8)==PINS,'CREATION_NEW_RUNTIME_PIN')
 return D7,D8,e7,e8

def validate_ai(X,value,prior=None):
 require(type(value) is dict,'CREATION_AI_STATE_INVALID')
 for key in ('newAllowanceCalls','endedUnresolvedCalls'):
  require(type(value.get(key)) is int and value[key]>=0,'CREATION_AI_COUNTER_INVALID')
 require(type(value.get('operationsEnabled')) is bool,'CREATION_AI_SETTINGS_INVALID')
 expected=X.ai_state(True,True,value['endedUnresolvedCalls'])
 expected.update(newAllowanceCalls=value['newAllowanceCalls'],operationsEnabled=value['operationsEnabled'])
 require(value==expected,'CREATION_AI_BINDING_OR_ACTIVE_WORK_CHANGED')
 if prior is not None:require(value==prior,'CREATION_AI_STATE_CHANGED_DURING_SWITCH')
 return value
def cover_class(Host,S,C,X,E,D7,D8,e7,e8,check_images):
 retention=S.RETENTION
 plan=dict(edgeBeforeSha256=EDGE_BEFORE_SHA,edgeSha256=EDGE_AFTER_SHA,operation=FOLDER,beforeRuntime=X.V7_ROOT,afterRuntime=AFTER,beforeManifest=X.V7['manifest'],afterManifest=PINS['manifest'],apiImage=D8.IMAGE,agentImage=D8.AGENT_IMAGE,sourceCommit=HOST_RECEIPT['sourceCommit'],schemaChanges=0,policyChanges=0,webChanged=False,forwardStarts=1,automaticRetry=False,automaticDatabaseRestore=False,mobileBuilds=0)
 class Cover(Host):
  def __init__(self):
   super().__init__();self.folder=C.PRIVATE/FOLDER;self.plan_b_folder=C.PRIVATE/X.FOLDER;self.retention_swapped=False;self.ai_before=None
  def verify_delivery(self):
   self.lease()
   for root,files_ in ((X.V7_ROOT,e7),(AFTER,e8)):
    require(all(C.read(Path(root)/n,mode=0o444)==b for n,b in files_.items()),'CREATION_RUNTIME_CHANGED')
   require(all(C.inspect('image',i)['Id']==i for i in (D7.IMAGE,D8.IMAGE,D8.AGENT_IMAGE)),'CREATION_IMAGE_MISSING');return True
  def guard(self,action='select'):
   self.lease();require(self.intent is not None and self.intent['scope']==plan and json.loads(C.read(self.folder/'intent.json',mode=0o400))==self.intent,'CREATION_INTENT_CHANGED')
   if self.cleanup_mode:require(action!='start','CREATION_CLEANUP_CANNOT_START');return True
   require(self.window.elapsed(self.intent['started'],self.window.clock())<(1500 if action=='start' else 3600),'CREATION_WINDOW_EXPIRED');return True
  def previous_units(self):return {p:v for p,v in retention.own(self,self.plan_b_folder).items() if p.parent==retention.ROOT}
  def verify_previous(self):
   require(sha(C.read(self.plan_b_folder/'maintenance.py',mode=0o400))==PREVIOUS_SCRIPT_SHA,'CREATION_PREVIOUS_RUNNER_CHANGED')
   expected={**Host.complete_record(self,'after'),'manifestSha256':X.V7['manifest'],'schemaChanges':0,'crowdfundingCoverFixLive':True,'aiQuotaAccountsLive':True,'apiImage':BEFORE_RECEIPT['apiImage'],'agentImage':D7.AGENT_IMAGE,'agentPolicyChanged':False,'retentionOwner':BEFORE_FOLDER,'imageReceiptSha256':BEFORE_RECEIPT_SHA}
   require(json.loads(C.read(self.plan_b_folder/'complete.json',mode=0o400))==expected,'CREATION_PREVIOUS_NOT_COMPLETE')
   for n in ('failure','recovery-required','recovered-v6'):
    p=self.plan_b_folder/(n+'.json');require(not p.exists() and not p.is_symlink(),'CREATION_PREVIOUS_FAILURE')
   retention.verify_files(self,self.previous_units())
   require(retention.unit_state(self,retention.NAME)==(b'enabled',b'active') and retention.unit_state(self,retention.PREVIOUS)==(b'disabled',b'inactive'),'CREATION_RETENTION_STATE')
   require(self.systemctl('show',retention.NAME+'.service','--property=ActiveState','--value').strip() in (b'inactive',b'failed'),'CREATION_RETENTION_RUNNING')
  def ai_state(self,stable=False):
   value=validate_ai(X,S.DATABASE.query(self,X.AI_STATE_SQL),self.ai_before if stable else None)
   if stable and self.ai_before is None:self.ai_before=value
   return value
  def agent_capabilities(self):
   state=self.reader.read();identifier=state['resources']['container']['agent'];v=C.inspect('container',identifier)
   require(v['Image']==D8.AGENT_IMAGE and v['State']['Running'] is True,'CREATION_AGENT_CHANGED')
   env=dict(s.split('=',1) for s in v['Config']['Env']);require({k:env.get(k) for k in X.AGENT_V7}==X.AGENT_V7,'CREATION_AGENT_POLICY_CHANGED')
   require(json.loads(C.docker(['exec',identifier,'python','-I','-B','-c',X.CAPABILITY_PROGRAM],timeout=30,limit=4096))==X.capabilities(True),'CREATION_AGENT_CAPABILITY_FAILED')
   font=json.loads(C.docker(['exec','--user=1000:1000',identifier,'python','-I','-B','-c',FONT_PROGRAM],timeout=30,limit=4096))
   require(font==dict(font='smiley-sans',bytes=2629764,sha256=FONT_SHA),'CREATION_AGENT_FONT_CHANGED')
   require(self.reader.read()==state,'CREATION_AGENT_CHANGED');return True
  def private_image_edge_health(self):
   expected='private, no-store' if self.selected()=='after' else 'no-store'
   identifier='00000000-0000-4000-8000-000000000000'
   for family in ('wearable','vehicle-product'):
    for source in ('work','favorite','cart'):
     status,cache=self.https_cache('GET',f'/api/ai/{family}/sources/{source}/{identifier}/content')
     require(status==401 and cache==expected,'CREATION_PRIVATE_IMAGE_EDGE_NOT_LIVE')
    status,cache=self.https_cache('GET',f'/api/ai/{family}/source-media/content')
    require(status==401 and cache==expected,'CREATION_PRIVATE_MEDIA_EDGE_NOT_LIVE')
    status,cache=self.https_cache('GET',f"/api/ai/{family}/source-media/content?access_token={'A'*43}")
    require(status==404 and cache==expected,'CREATION_PRIVATE_GRANT_EDGE_NOT_LIVE')
   return True
  def model_card_edge_health(self):
   super().model_card_edge_health();return self.private_image_edge_health()
  def erasure_catalog(self):return S.SCHEMA.live(self)
  def roles(self):
   roles=S.DATABASE.query(self,X.ROLES_SQL).get('roles')
   require(type(roles) is list and len(roles)<=50 and all(type(r) is str and re.fullmatch('[a-z_][a-z0-9_]{0,62}',r) for r in roles),'CREATION_RESTORE_ROLES_INVALID')
   return tuple(roles)
  def precheck(self):
   self.lease();self.verify_delivery();self.verify_previous()
   require(not self.folder.exists() and not self.folder.is_symlink(),'CREATION_ALREADY_CLAIMED')
   require(self.selected()=='before' and self.health.verify_ready('before',True) is True and self.gates['after'].verify() is False,'CREATION_BASELINE_NOT_LIVE')
   require(self.binding.verify_effective_units('before') is True,'CREATION_UNITS_CHANGED')
   require(not C.docker(['container','ls','-aq','--filter','label=io.ido.management-backup-rehearsal']).strip(),'CREATION_RESTORE_LEFTOVER')
   self.verify_release_inputs();self.verify_startup_tls();check_images();self.erasure_catalog();self.live_database();self.ai_state();self.agent_capabilities()
   for check in (S.DATABASE.status,S.DATABASE.viewing_status,S.DATABASE.crowdfunding_status):require(check(self) is True,'CREATION_CATALOG_CHANGED')
   S.NATIVE.preflight(self);S.NATIVE.verify(self);self.roles()
   # Run the existing open-entry checks before downtime as well.
   for name in ('checkout_health','account_deletion_health','unified_route_health','material_edge_health','recommendation_health','management_domain_health','mainline_route_health','customization_health','photo_route_health','viewing_history_health','crowdfunding_health','model_card_edge_health'):getattr(self,name)()
   S.NATIVE.route_health(self)
   return dict(status='creation-switch-preflight-passed',runtime=AFTER,pins=PINS,apiImage=D8.IMAGE,agentUnchanged=True,schemaChanges=0,servicesChanged=False,mobileBuilds=0)
  def backup(self):
   S.DATABASE.B.PLAN_B_ROLES=self.roles();self.record('restore-roles',dict(roles=list(S.DATABASE.B.PLAN_B_ROLES)))
   return S.DATABASE.backup(self,upgrade=False)
  def swap_retention(self):
   self.guard();retention.verify_files(self,self.previous_units());self.retention_swapped=True
   self.record('retention-handover-claim',dict(previousRunner=str(self.plan_b_folder/'maintenance.py'),newRunner=str(self.folder/'maintenance.py')))
   self.systemctl('disable','--now',retention.NAME+'.timer');require(retention.unit_state(self,retention.NAME)==(b'disabled',b'inactive'),'CREATION_RETENTION_STOP_FAILED')
   for p in self.previous_units():p.unlink()
   self.systemctl('daemon-reload')
   for p,(raw,mode) in retention.own(self).items():C.write_new(p,raw,mode)
   C.command(['/usr/bin/systemd-analyze','verify',str(retention.ROOT/(retention.NAME+'.service')),str(retention.ROOT/(retention.NAME+'.timer'))],timeout=20)
   self.systemctl('daemon-reload');retention.verify(self)
  def complete_record(self,key):
   require(key=='after','CREATION_ONLY_FORWARD_COMPLETE')
   return {**Host.complete_record(self,key),'schemaChanges':0,'crowdfundingCoverFixLive':True,'aiQuotaAccountsLive':True,'creationDisplayFixLive':True,'privateImageGatewayLive':True,'apiImage':D8.IMAGE,'agentImage':D8.AGENT_IMAGE,'agentPolicyChanged':False,'retentionOwner':FOLDER,'imageReceiptSha256':HOST_RECEIPT_SHA}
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
     except Exception as e:print(json.dumps(dict(status='creation-log-capture-unavailable',code=type(e).__name__)),flush=True);return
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
     print(json.dumps(dict(status='creation-switch-progress',phase=phase)),flush=True);self.guard()
     if phase=='close-and-check-idle':
      self.close_gates();require(self.health.verify_ready('before',False) is True,'CREATION_BASELINE_NOT_READY');self.live_database();self.ai_state(True);self.verify_startup_tls()
     elif phase=='backup-and-restore-rehearsal':self.backup();self.live_database();self.ai_state(True)
     elif phase=='stop':
      self.record('stop-claim',dict(units=list(self.units.UNITS)));stop_claimed=True;self.systemctl('stop',*self.units.UNITS,timeout=630);self.stopped()
     elif phase=='select':self.select()
     elif phase=='start':self.start('after')
     elif phase=='verify-agent-and-schema':self.agent_capabilities();self.ai_state(True);self.erasure_catalog()
     elif phase=='retention-handover':self.swap_retention()
     else:self.reopen('after')
    return dict(status='creation-display-live',runtime=AFTER,runtimeManifestSha256=PINS['manifest'],runtimeTemplateSha256=PINS['template'],apiImage=D8.IMAGE,agentImage=D8.AGENT_IMAGE,schema=X.SCHEMA_HEAD,migrationsExecuted=0,policyChanges=0,admissionOpen=True,mobileBuilds=0,paidCalls=0)
   except BaseException as error:
    self.record('failure',dict(phase=phase,code=code(error)));self.cleanup_mode=True
    if not stop_claimed and not self.retention_swapped:
     # No restart or configuration change: reopen the still-running verified old runtime.
     require(self.selected()=='before' and self.health.verify_ready('before',False) is True,'CREATION_OLD_NOT_READY')
     gate=self.gates['before'];C.write_new(gate.DIRECTORY/'open.json',gate.RECORD,0o444)
     require(self.health.verify_ready('before',True) is True,'CREATION_OLD_REOPEN_FAILED')
     self.record('unchanged-quota-reopened',dict(servicesRestarted=False,admissionOpen=True))
     return dict(status='creation-switch-stopped-before-restart',phase=phase,code=code(error),admissionOpen=True,automaticRetry=False)
    try:
     if self.retention_swapped:retention.disable_own(self)
    finally:self.close_gates();self.stop_if_needed()
    self.record('recovery-required',dict(admissionOpen=False,automaticRetry=False,automaticDatabaseRestore=False))
    return dict(status='creation-switch-recovery-required',phase=phase,code=code(error),admissionOpen=False,automaticRetry=False)
 return Cover
def verify_image_metadata(image,baseline,receipt):
 # The builder records only unified labels in its receipt, while Docker retains
 # all inherited labels. Reproduce its FULL-label check against the pinned baseline.
 require(image['Id']==receipt['apiImage'] and baseline['Id']==receipt['failedApiImage'],'CREATION_IMAGE_ID_CHANGED')
 expected=dict(baseline['Config'].get('Labels') or {})
 expected.update({'io.ido.unified.source-commit':receipt['sourceCommit'],'io.ido.unified.source-manifest':receipt['sourceManifestSha256']})
 require({k:v for k,v in expected.items() if k.startswith('io.ido.unified.')}==receipt['labels'],'CREATION_IMAGE_PROVENANCE_CHANGED')
 require(image['Config'].get('Labels')==expected,'CREATION_IMAGE_LABELS_CHANGED')
 require(len(image['RootFS']['Layers'])==len(baseline['RootFS']['Layers'])==receipt['layers'],'CREATION_IMAGE_LAYERS_CHANGED')
 return True


def main(action):
 require(action in ('preflight-creation','switch-creation','prune-creation-review33'),'CREATION_ACTION_REQUIRED')
 require(all(re.fullmatch('[a-f0-9]{64}',v or '') for v in (BEFORE_RECEIPT_SHA,PREVIOUS_SCRIPT_SHA,HOST_RECEIPT_SHA)),'CREATION_UNSEALED_CONTROLLER')
 import resource
 resource.setrlimit(resource.RLIMIT_CORE,(0,0));os.umask(0o077)
 plan_raw=gzip.decompress(base64.b85decode(PLAN_B_ENTRY));require(sha(plan_raw)==PLAN_B_SHA,'CREATION_PLAN_B_BYTES_CHANGED')
 X=module('sealed_plan_b',plan_raw,Path(__file__));R=X.load('cover_recovery',X.unpack(X.RECOVERY_ENTRY,X.RECOVERY_SCRIPT_SHA,'CREATION_RECOVERY_BYTES_CHANGED'),Path(__file__))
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
  require(sha(receipt_raw)==HOST_RECEIPT_SHA and json.loads(receipt_raw)==HOST_RECEIPT,'CREATION_HOST_RECEIPT_CHANGED')
  require(D8.IMAGE==HOST_RECEIPT['apiImage'],'CREATION_IMAGE_BINDING_CHANGED')
  verify_image_metadata(C.inspect('image',D8.IMAGE),C.inspect('image',HOST_RECEIPT['failedApiImage']),HOST_RECEIPT)
  proof=C.transient(['run','--rm','--pull=never','--network=none','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--user=1000:1000','--memory=768m','--pids-limit=128','--label','io.ido.ai-maintenance-execution='+X.ID,'--entrypoint=node',D8.IMAGE,'/app/verify-unified-image.mjs',HOST_RECEIPT['sourceManifestSha256']],D8.IMAGE,timeout=180,limit=16384)
  require(json.loads(proof)==HOST_RECEIPT['apiProof'],'CREATION_IMAGE_PROOF_CHANGED');return True
 X.live_tree(C,X.V7_ROOT,e7)
 if action=='prune-creation-review33':X.live_tree(C,AFTER,e8)
 else:
  check_images();initial=C.read(C.PRIVATE/'progress.json',mode=0o600);lease=C.Progress(json.loads(initial)['manifestSha256'])
  try:require(C.read(C.PRIVATE/'progress.json',mode=0o600)==initial,'CREATION_LEASE_CHANGED');E.stage(C,types.SimpleNamespace(AFTER=AFTER),e8)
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
  result=host.precheck() if action=='preflight-creation' else host.switch() if action=='switch-creation' else host.maintain()
  result['controllerSource']=CONTROLLER_SOURCE;print(json.dumps(result,sort_keys=True),flush=True)
  return 0 if result['status'] in ('creation-switch-preflight-passed','creation-display-live','creation-review33-retention-complete') else 2
 finally:host.close()
if __name__=='__main__':
 try:
  require(len(sys.argv)==2,'CREATION_ARGUMENTS');sys.exit(main(sys.argv[1]))
 except BlockingIOError:
  print(json.dumps(dict(status='creation-maintenance-busy',servicesChanged=False)),flush=True);sys.exit(0 if sys.argv[1:] == ['prune-creation-review33'] else 1)
 except Exception as error:
  print(json.dumps(dict(status='creation-switch-refused',code=code(error),automaticRetry=False,mobileBuilds=0)),flush=True);sys.exit(1)
