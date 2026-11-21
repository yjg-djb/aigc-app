"""Fixed-host composition through the original stopped-template handoff.

No CLI, source-pin intake from JSON, plan approval, key reads, database start or
automatic recovery. The final sealed loader must own the plan, live lease and
candidate-source authentication before invoking from_host. It retains this
object and the same journal for the subsequent maintenance owner startup.
"""
import copy,os,pwd,re,socket,sys
from pathlib import Path

import cooperative_unit_control as C
import core_control_sources as K
import full_host_controls as U
import host_unit_control as H
import maintenance_flow as F
import maintenance_journal as M
import old_runtime_resources as V
import root_template_handoff as T

TARGET='/srv/ido-mobile-candidate-v1/launch-readiness-staged-20261114-v1'

def require(ok,code):
 if ok is not True:raise ValueError('PRODUCTION_PREFIX_'+code)

class AdmissionClose:
 """Only remove the authenticated existing open record, once, durably."""
 def __init__(self,journal,older,newer,verify_sources):
  require(type(journal) is M.MaintenanceJournal and callable(verify_sources),'ADMISSION_AUTHORITY')
  self.journal,self.older,self.newer=journal,older,newer
  self.verify_sources=verify_sources;self.used=False;self.pid=os.getpid()
  for inputs in (older,newer):
   require(inputs.modules['linux-admission'].DIRECTORY==inputs.root/'admission','ADMISSION_PATH')
  self.check()
  require(newer.modules['linux-admission'].verify() is False,'CANDIDATE_ALREADY_OPEN')
 def check(self):
  require(self.pid==os.getpid(),'PROCESS');self.journal._check()
  require(self.verify_sources() is True,'SOURCES')
  self.older.recheck();self.newer.recheck();self.journal._check()
 def closed(self):
  self.check()
  require(all(x.modules['linux-admission'].verify() is False for x in (self.older,self.newer)),'ADMISSION_OPEN')
  return True
 def dispatch(self):
  token=self.journal.token
  require(not self.used,'ADMISSION_ALREADY_ATTEMPTED');self.used=True
  require(type(token) is M.Attempt and token.journal is self.journal and token.action=='close-admission'
   and token.dispatched and not token.completed,'ADMISSION_PARENT_ATTEMPT')
  self.check();self.journal._run_allowed('close-admission')
  gate=self.older.modules['linux-admission'];directory=gate.DIRECTORY
  fd=H.directory(directory)
  try:
   identity=M.identity(os.fstat(fd));require(identity==M.identity(directory.lstat()),'ADMISSION_DIRECTORY_CHANGED')
   if gate.verify() is True:
    before=os.stat('open.json',dir_fd=fd,follow_symlinks=False)
    require(H.read(directory/'open.json')==gate.RECORD,'ADMISSION_RECORD_CHANGED')
    self.check();self.journal._run_allowed('close-admission')
    require(M.file_identity(before)==M.file_identity(os.stat('open.json',dir_fd=fd,follow_symlinks=False)),'ADMISSION_RECORD_CHANGED')
    require(identity==M.identity(directory.lstat()),'ADMISSION_DIRECTORY_CHANGED')
    os.unlink('open.json',dir_fd=fd);os.fsync(fd)
   require(identity==M.identity(os.fstat(fd))==M.identity(directory.lstat()),'ADMISSION_DIRECTORY_CHANGED')
   self.closed();self.journal._run_allowed('close-admission')
  finally:os.close(fd)

class MaintenancePrefix:
 """Same-instance admission, host controls, Docker proof and nonroot handoff.

 Internal constructor is also exercised using isolated real local resources.
 Production must use from_host; fixture identities are not a host CLI option.
 """
 def __init__(self,journal,controls,resources,newer,uid,gid,verify_release,*,cold=None):
  require(type(journal) is M.MaintenanceJournal and type(controls) is U.MaintenanceControls
   and type(resources) is V.OldRuntimeResources,'ADAPTER_TYPES')
  require(controls.host.journal is resources.journal is journal and callable(verify_release),'SAME_JOURNAL')
  require(type(uid) is int and uid>0 and type(gid) is int and gid>0 and resources.uid==uid,'OWNER_IDENTITY')
  self.journal,self.controls,self.resources,self.newer=journal,controls,resources,newer
  self.older=resources.inputs;self.uid,self.gid=uid,gid;self.verify_release=verify_release
  self.pid,self.used,self.result,self.stopped=os.getpid(),False,None,None
  self.source_guard()
  self.cold = cold
  binding = (T.binding(self.older,newer,journal.plan['executionId'],journal.plan['authoritySha256'])
             if cold is None else cold.succession_binding(journal.plan['operationId'],newer.pins))
  require(M.sha(M.canonical(binding))==journal.plan['handoffBindingSha256'],'HANDOFF_BINDING')
  self.gate=AdmissionClose(journal,self.older,newer,self.source_guard)
  self.flow=F.MaintenanceFlow(journal,**controls.flow_arguments(),
   close_admission=self.gate.dispatch,verify_admission_closed=self.gate.closed,
   read_owner_state=resources.read_state if cold is None else lambda: resources.read_state(newer),
   verify_resources_stopped=resources.verify_stopped if cold is None else lambda b,a: resources.verify_stopped(b,a,successor=newer),
   capture_resources=resources.capture if cold is None else lambda b: resources.capture_stopped_checkpoint(b,cold,newer))
 def source_guard(self):
  with self.journal.lease.readonly_sources():
   require(self.pid==os.getpid(),'PROCESS');self.journal._check()
   require(self.verify_release() is True,'CANDIDATE_SOURCE_AUTHENTICATION')
   self.controls.proof.verify_sources();self.older.recheck();self.newer.recheck()
   self.journal._check();return True
 def quiescence(self,*,successor=False):
  with self.journal.lease.readonly_sources():
   require(self.stopped is not None,'OWNER_STOP_REQUIRED')
   self.source_guard();self.gate.closed();self.controls.host.verify_stopped()
   for name in F.UNITS:require(C.drained(C.observe(name)),'OWNER_REACTIVATED')
   selected=self.newer if successor or self.cold is not None else self.older
   current=self.resources.read_state(selected)
   expected=copy.deepcopy(self.stopped)
   if successor and self.cold is None:expected.update(runtimeTemplateSha256=self.newer.pins['template'],revision=expected['revision']+1)
   require(current==expected,'STOPPED_STATE_CHANGED')
   self.resources.verify_stopped(self.resources.before,current,successor=self.newer if successor or self.cold is not None else None)
   self.gate.closed();self.journal._check()
   return dict(verified=True,scope='owned-deployment-managed-writers-and-original-resources',
    triggerInventorySha256=self.journal.plan['triggerInventorySha256'],
    hostContractSha256=M.sha(self.controls.host.raw),stateSha256=M.sha(M.canonical(current)),
    volumeMetadataSha256=M.sha(M.canonical(self.resources.volumes)),
    arbitraryRootCommandsFenced=False,physicalVolumeIdentityVerified=False,dataContentsVerified=False)
 def authorize_handoff(self,stage,intent):
  require(stage in ('preflight',*T.STAGES,'completion'),'HANDOFF_STAGE')
  if intent is not None:require(intent['fromState']==self.stopped,'HANDOFF_PREIMAGE')
  self.quiescence(successor=stage in ('after-write','reopened','completion'));return True
 def run(self):
  require(not self.used,'ALREADY_ATTEMPTED');self.used=True
  result=dict(format='ido-launch0149-production-maintenance-prefix-v1',status='refused',
   stage='stop-old-owner',automaticRetry=False,databaseWrites=0,servicesStarted=False,
   completeExecutionPackage=False,wholePackageRehearsal=False,deploymentReady=False)
  self.result=result
  try:
   self.source_guard();stopped=self.flow.run_until_owner_stopped();result['maintenance']=stopped
   require(stopped['status']=='old-owner-stopped-awaiting-quiescence-and-handoff','OWNER_STOP_UNCONFIRMED')
   self.stopped=copy.deepcopy(stopped['stopped']['state']);result['stage']='handoff-template'
   if self.cold is None:
    handoff=T.RootTemplateHandoff(self.journal,self.older,self.newer,self.uid,self.gid,
     authenticate=self.authorize_handoff,read_state=self.resources.read_state,timeout=300)
   else:
    handoff=StoppedManifestHandoff(self)
   result['handoff']=self.flow.continue_through_handoff(stopped,handoff,verify_quiescence=self.quiescence)
   require(result['handoff']['status']=='handoff-confirmed','HANDOFF_UNCONFIRMED')
   self.quiescence(successor=True)
   result.update(status='old-runtime-stopped-and-template-handed-off',stage='awaiting-maintenance-owner-start',
    maintenanceRevision=self.journal.snapshot()['revision'],startupFencesRetained=True,admissionClosed=True)
  except Exception as error:
   # A failed lease/journal check can make snapshot() unavailable. Do not mask
   # the original error or attempt another authorization read in this handler.
   attempted=self.gate.used or self.controls.host.used or self.stopped is not None
   result.update(status='unknown' if attempted else 'refused',
    errorCode=str(error) if type(error) is ValueError and re.fullmatch('[A-Z0-9_]{1,120}',str(error)) else type(error).__name__,
    nextAction='read-only-review-no-replay')
  return result

class StoppedManifestHandoff:
 """Bind the new manifest to an unchanged stopped template under both deployment and owner locks."""
 def __init__(self,prefix):
  self.prefix=prefix
  self.journal=prefix.journal

 def run(self):
  import fcntl
  import stat
  from root_runtime_control import directory
  from stopped_predecessor import StoppedHandoff
  prefix=self.prefix
  plan=self.journal.plan
  require(type(prefix.cold) is StoppedHandoff and plan['format']==M.COLD_PLAN,'COLD_AUTHORITY')
  snap=self.journal.snapshot()
  require(snap['revision']==8 and snap['lastAction']=='verify-writer-quiescence' and snap['lastPhase']=='confirmed','COLD_QUIESCENCE')
  binding=prefix.cold.succession_binding(plan['operationId'],prefix.newer.pins)
  digest=M.sha(M.canonical(binding))
  require(digest==plan['handoffBindingSha256'],'COLD_BINDING')
  root,_=directory(prefix.resources.root,prefix.uid,0o700)
  try:
   fd=os.open('owner.lock',os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK,dir_fd=root)
   try:
    s=os.fstat(fd)
    require(stat.S_ISREG(s.st_mode) and s.st_uid==s.st_gid==prefix.uid and s.st_nlink==1
            and stat.S_IMODE(s.st_mode)==0o600,'COLD_OWNER_LOCK')
    fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
    def verify():
     prefix.cold.verify(plan['operationId'])
     require(os.path.samestat(os.fstat(fd),os.stat('owner.lock',dir_fd=root,follow_symlinks=False))
             and os.path.samestat(os.fstat(root),prefix.resources.root.lstat()),'COLD_LOCK_REPLACED')
     return prefix.quiescence()['stateSha256']==plan['predecessorStateSha256']
    require(verify(),'COLD_PREIMAGE')
    token=self.journal.attempt('handoff-template')
    self.journal.authorize_dispatch(token)
    raw=M.canonical(binding)
    self.journal._write_new('stopped-manifest-succession.json',raw,0o400)
    os.fsync(self.journal.directory)
    def completed(action,outcome,supplied):
     return (action=='handoff-template' and outcome=='confirmed' and supplied==digest
             and self.journal._read('stopped-manifest-succession.json',0o400)==raw and verify())
    self.journal.complete(token,'confirmed',digest,completed)
    return dict(status='handoff-confirmed',kind='adopt-stopped-manifest',stateRevision=plan['predecessorRevision'],
                previousOperationId=prefix.cold.operation,operationId=plan['operationId'],stateWritten=False)
   finally:os.close(fd)
  finally:os.close(root)

def from_host(journal,proof,verify_release,*,cold=None):
 require(sys.platform=='linux' and os.getuid()==os.geteuid()==0 and os.getgid()==os.getegid()==0
  and socket.gethostname().split('.')[0]=='ido-staging-app-01','FIXED_HOST')
 require(type(journal) is M.MaintenanceJournal and type(proof) is U.FullProof
  and callable(verify_release) and verify_release() is True,'SEALED_LOADER_REQUIRED')
 journal._check();p=journal.plan
 require(p['format']==('ido-launch0149-maintenance-plan-v2' if cold is None else M.COLD_PLAN) and p['executionId']==K.ID
  and p['authoritySha256']==K.AUTHORITY and p['sourceCommit']==M.SOURCE,'FIXED_PLAN')
 require(journal.lease.private==Path(K.PRIVATE),'FIXED_LEASE')
 account=pwd.getpwnam('ecs-user');require(account.pw_uid==account.pw_gid==1000,'FIXED_OWNER')
 resources=V.from_host(journal)
 require(str(resources.inputs.root)==K.ROOT and resources.source_scope=='fixed-historical-publisher','FIXED_BASELINE')
 newer=type(resources.inputs)(TARGET,p['toManifestSha256'],p['toTemplateSha256'])
 require(verify_release() is True,'CANDIDATE_SOURCE_AUTHENTICATION')
 controls=U.MaintenanceControls(proof,journal)
 return MaintenancePrefix(journal,controls,resources,newer,account.pw_uid,account.pw_gid,verify_release,cold=cold)

if __name__=='__main__':raise SystemExit('LAUNCH0149_COMPLETE_SEALED_LOADER_REQUIRED')
