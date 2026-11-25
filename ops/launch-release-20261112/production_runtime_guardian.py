"""Same-process production bridge into the existing root guardian lifecycle.

The final sealed host entry supplies the task controller and nonblocking Windows
exchange. Neither receipt flags nor fixture defaults can supply these adapters.
This module does not install a unit, acquire another lease or launch a server CLI.
"""
import copy
import json
import os
from pathlib import Path
import select
import uuid

import maintenance_backup as B
import maintenance_owner_channel as K
import production_owner_start as S
import production_owner_v2 as V
import production_release_context as X
import production_release_finish as F
import release_activation as A
import root_runtime_control as C
import runtime_guardian as G


def require(ok,code):B.require(ok,'PRODUCTION_GUARDIAN_'+code)


class ProductionGuardian:
    def __init__(self,context,package,actor,*,tasks,exchange):
        require(type(context) is X.ReleaseContext and callable(getattr(package,'recheck',None)),'CONTEXT')
        require(str(uuid.UUID(actor))==actor,'ACTOR')
        require(getattr(tasks,'context',None) is context and all(callable(getattr(tasks,n,None))
            for n in ('authenticate','restore','verify','verify_transition')),'TASK_ADAPTER')
        require(getattr(exchange,'context',None) is context and type(getattr(exchange,'exported',None)) is bool and all(callable(getattr(exchange,n,None))
            for n in ('authenticate','poll')),'EXCHANGE_ADAPTER')
        self.context,self.package,self.actor,self.tasks,self.exchange=context,package,actor,tasks,exchange
        self.pid=os.getpid();self.operation=context.journal.plan['operationId']
        require(str(uuid.UUID(self.operation))==self.operation and context.journal.lease is context.lease,'LEASE')
        self.unit='ido-launch0149-guardian-'+uuid.UUID(self.operation).hex+'.service'
        self.control=self.config=self.worker_proof=self.process=None
        self.started=False;self.accepted=False;self.restore_attempted=False;self.prepared=False
        self.original_authenticate=None;self.original_channel_guard=None;self.selected_owner=None
        self.guard()

    def guard(self):
        require(os.getuid()==os.geteuid()==0 and os.getgid()==os.getegid()==0 and self.pid==os.getpid(),'PROCESS')
        c=self.context
        require(c.journal.lease is c.lease and c.journal.plan['operationId']==self.operation,'CONTEXT_CHANGED')
        self.package.recheck();c.verify();c.entry_install.verify()
        require(self.tasks.authenticate() is True and self.exchange.authenticate() is True,'ADAPTER_AUTHORITY')
        require(G.self_unit({'guardianUnit':self.unit},'serve')['MainPID']==str(self.pid),'SELF_UNIT')
        return True

    def authenticate_start(self,context):
        require(context is self.context and not self.started and not self.restore_attempted,'START_SCOPE')
        self.guard()
        require(context.journal.snapshot()['revision']==10 and not hasattr(context,'owner_start'),'START_PHASE')
        require(context.owner_package['selection']['rootProcess']==K.process(self.pid),'ROOT_PROCESS')
        return True

    def _owner(self):
        owner=self.context.owner_start
        require(type(owner) is S.MaintenanceOwnerStart and owner.journal is self.context.journal
            and owner.newer is self.context.newer and owner.used and owner.server.enabled
            and not owner.server.failed and owner.server.ready is not None,'OWNER')
        require(owner.s['rootProcess']==K.process(self.pid) and owner.s['main']==A.MAIN
            and owner.s['uid']==owner.s['gid']==1000 and owner.s['operationId']==self.operation,'OWNER_SELECTION')
        if self.selected_owner is not None:require(owner is self.selected_owner,'OWNER_CHANGED')
        require(owner.server.process is not None,'OWNER_PROCESS')
        if self.process is not None:require(K.runtime_identity(owner.server.process)==self.process,'OWNER_PROCESS_CHANGED')
        return owner

    def configure(self):
        require(self.config is None and not self.started,'CONFIGURE_ONCE');self.guard()
        owner=self._owner();owner.server.guard()
        require(self.context.journal.snapshot()['revision']==14,'DATABASE_PHASE')
        manager=A.systemd_identity();process=C.peer_process(int(manager['MainPID']),1000,manager['InvocationID'])
        require(process==K.runtime_identity(owner.server.process) and manager['RuntimeMaxUSec']==C.MAINTENANCE_RUNTIME,'MANAGER')
        require(manager['User']==A.SERVICE_USER and manager['Restart']=='no','MANAGER')
        self.process=copy.deepcopy(process);self.selected_owner=owner
        gate=self.context.newer.modules['linux-admission'];require(gate.verify() is False,'GATE_OPEN')
        selection=dict(executionId=owner.s['executionId'],operationId=self.operation,authoritySha256=owner.s['authoritySha256'],
            runtimePins=copy.deepcopy(self.context.newer.pins),ownerDirectory=str(owner.resources.root),
            admissionDirectory=str(self.context.newer.root/'admission'),endpointDirectory=str(F.endpoint(self.operation)),
            initialUnitFilesSha256=manager['unitFilesSha256'])
        self.config=dict(selection=selection,leaseDirectory=str(self.context.lease.private),
            recordDirectory=str(self.context.lease.private/('guardian-'+self.operation)),ownerUnit=A.MAIN,
            ownerUser=A.SERVICE_USER,guardianUnit=self.unit,stopTimeoutSeconds=300,handoffTimeoutSeconds=14400,
            admissionRecordHex=gate.RECORD.hex())
        # ExecStopPost can authenticate this exact scope against the sealed
        # operation before touching admission. It must not reconstruct an owner
        # while the gate is still open. No restart authority is recorded here.
        with_record=B.Directory(self.context.lease.private,fresh=False)
        try:with_record.write('guardian-config-'+self.operation+'.json',B.canonical(self.config))
        finally:with_record.close()
        return copy.deepcopy(self.config)

    def authenticate(self,selection):
        with self.context.readonly_validation():
            return self._authenticate(selection)

    def _authenticate(self,selection):
        self.guard();owner=self._owner()
        require(self.config is not None and selection==self.config['selection'],'SELECTION')
        path=C.runtime_dropin();optional=None
        if path.exists():
            require(self.control is not None and 'prepare' in self.control.used,'UNAUTHORIZED_RUNTIME_DROPIN')
            fd,_=C.directory(path.parent,0,0o755)
            try:require(C.read_at(fd,C.DROPIN_NAME,0,0o444)==C.DROPIN_RAW,'RUNTIME_DROPIN')
            finally:os.close(fd)
            optional=(path,C.DROPIN_RAW)
        if self.restore_attempted:
            # The task controller owns the exact per-unit transition, including
            # partial restoration. No global bypass of old writer fences.
            require(self.tasks.verify_transition(owner.transition,optional) is True,'TASK_TRANSITION')
        else:require(owner.transition.verify(runtime_dropin=optional) is True,'TRANSITION')
        return True

    def prepare(self,config,package):
        require(not self.prepared and config==self.config and package is self.package,'PREPARE_ONCE')
        self.authenticate(config['selection']);self.prepared=True
        return self.context.lease,copy.deepcopy(config['selection']),self.authenticate,self.context.newer.modules['linux-admission']

    def control_selected(self,control):
        require(self.control is None and type(control) is C.RootRuntimeControl and control.lease is self.context.lease
            and control.selection==self.config['selection'],'CONTROL')
        self.control=control;control.listener.settimeout(.001)
        owner=self._owner();self.original_authenticate=owner.server.authenticate
        owner.server.authenticate=lambda:self.authenticate(self.config['selection'])
        # Only RootControl.guard is read-only. Do not wrap serve_one, custody,
        # read_state or dispatch: the request body stays between fresh scans.
        self.original_channel_guard=owner.server.guard
        owner.server.guard=self.channel_guard
        owner.guard=self.owner_guard

    def channel_guard(self):
        require(callable(self.original_channel_guard),'CHANNEL_GUARD_REQUIRED')
        with self.context.readonly_validation():
            return self.original_channel_guard()

    def owner_guard(self):
        # The old gate stays closed; only this root control may open the new one.
        c=self.context;c.verify();c.prefix.gate.check()
        require(c.older.modules['linux-admission'].verify() is False,'OLD_GATE_OPEN')
        if c.newer.modules['linux-admission'].verify() is True:
            require(self.control is not None and 'open' in self.control.used and self.worker_proof is not None,'NEW_GATE_UNAUTHORIZED')
        return True

    def _completed(self,process):
        self.authenticate(self.config['selection']);owner=self._owner()
        require(process==self.process and owner.server.completed is not None,'BUSINESS_INCOMPLETE')
        value=owner.server.completed
        require(value['maintenanceVerified'] is True and value['independentRecoveryVerified'] is True
            and value['operationId']==self.operation and value['databaseIds']==owner.server.ready['databaseIds']
            and value['actualLedgerRows']==137,'BUSINESS_BINDING')
        state=owner.resources.read_state(self.context.newer)
        require(state['resources']['container']==value['containerIds'] and state['pending'] is None,'CONTAINERS_CHANGED')
        return owner

    def _evidence(self,owner,name):
        raw=V.OwnerEvidence(owner.resources.root,1000).read('launch0149-activation-'+self.operation+'/'+name,131072)
        value=json.loads(raw);require(raw==B.canonical(value),'EVIDENCE_ENCODING');return value,raw

    def release_configuration(self,process):
        self._completed(process)
        return F.configuration(dict(status='release-configuration',operationId=self.operation,actor=self.actor,reason=F.REASON),self.operation)

    def policy(self,owner,name):
        before,raw=self._evidence(owner,name);plan,_=self._evidence(owner,'plan.json')
        response,_=self._evidence(owner,'policy-response.json');receipt=response['receipt'];policy=before['policy']
        require(response['status']=='policy-applied' and response['replayed'] is False and response.get('cleanupFailed') is not True,'POLICY_RESPONSE')
        require(plan['actor']['id']==self.actor and plan['operationId']==self.operation and plan['schema']==A.SCHEMA
            and plan['nextPolicy']['daily']=={'total':30} and plan['nextPolicy']['reset']=={'hour':0,'timezone':'Asia/Shanghai'},'POLICY_PLAN')
        require(receipt['planSha256']==plan['planSha256'] and receipt['actorId']==self.actor and receipt['operationId']==self.operation
            and receipt['policy']==plan['nextPolicy'],'POLICY_RECEIPT')
        require(policy['status']=='daily30-current-policy-verified' and policy['currentPolicyVerified'] is True
            and policy['databaseWrites']==0 and policy['operationId']==self.operation and policy['actorId']==self.actor
            and policy['schema']==A.SCHEMA and policy['planSha256']==plan['planSha256']
            and policy['receiptSha256']==B.sha(B.canonical(receipt)) and policy['current']['policy']==plan['nextPolicy']
            and policy['current']['version']==receipt['publishedVersion'],'POLICY_VERIFICATION')
        return before,raw

    def restore_workers(self,process):
        owner=self._completed(process);require(not self.restore_attempted,'RESTORE_ONCE')
        self.policy(owner,'before-workers.json')
        dispatch,_=self._evidence(owner,'workers-dispatch.json')
        require(dispatch==dict(operationId=self.operation),'WORKERS_DISPATCH')
        self.restore_attempted=True
        value=F.workers(self.tasks.restore(copy.deepcopy(process)),self.operation,self.context.newer.pins)
        require(self.tasks.verify(copy.deepcopy(value)) is True,'WORKERS_READBACK')
        self.worker_proof=value;self.authenticate(self.config['selection']);return copy.deepcopy(value)

    def authorize_open(self,process):
        owner=self._completed(process);require(self.worker_proof is not None,'WORKERS_REQUIRED')
        require(self.tasks.verify(copy.deepcopy(self.worker_proof)) is True,'WORKERS_CHANGED')
        before,_=self.policy(owner,'before-open.json')
        workers,_=self._evidence(owner,'workers.json');dispatch,_=self._evidence(owner,'open-dispatch.json')
        require(workers==self.worker_proof and dispatch==dict(operationId=self.operation,databaseIds=owner.server.ready['databaseIds']),'OPEN_BINDING')
        baseline=self.context.journal_recovery.expected
        require(before['journal']['coverage']==baseline['coverage'],'JOURNAL_COVERAGE')
        require(self.context.newer.modules['linux-admission'].verify() is False,'GATE_ALREADY_OPEN')
        return True

    def poll_maintenance_and_authenticate(self):
        # This contract is available only to the sealed root guardian loop.
        # Keep the public poll hook for the existing test timing boundary.
        return self.poll_maintenance()

    def poll_maintenance(self):
        owner=self._owner();require(self.control is not None,'CONTROL_REQUIRED')
        before=owner.server.requests
        require(type(before) is int and before>=0,'MAINTENANCE_REQUEST_COUNTER')
        # Either channel wakes this wait immediately. Give the owner time to
        # prepare its next request without an intervening full idle check;
        # this is not a larger maintenance window or a cached authority proof.
        ready,_,_=select.select([owner.server.listener,self.control.listener],[],[],.5)
        if owner.server.listener in ready:
            # Both export and acceptance advance on the owner's authenticated
            # recovery-status request. The owner issues that request after it
            # publishes recovery-request.json, before a ZIP exists. Doing work
            # between requests can stall its next ordinary health check.
            if owner.server.continuation and owner.server.completed is None:
                owner.server.serve_one(advance_pending_receipt=self._advance_recovery)
            else:
                owner.server.serve_one()
        require(not owner.server.failed,'MAINTENANCE_FAILED')
        after=owner.server.requests
        require(type(after) is int and after in (before,before+1),'MAINTENANCE_REQUEST_COUNTER')
        if after==before:
            # No successful request means no pre/post authentication evidence:
            # idle and rejected unauthenticated traffic must still check all
            # source/unit/lease gates before recovery work or watchdog notify.
            self.control.guard()
        # Server increments requests only after its full post-request guard.
        # Its pre/post guards both invoke this guardian's authenticate; neither
        # is removed. A failed send marks the channel failed and is rejected
        # above. No result is cached or reused by a later loop iteration.
        return True

    def _advance_recovery(self):
        status=self.exchange.poll()
        require(status in ('pending','accepted','not-ready'),'EXCHANGE_RESULT')
        if status=='accepted':
            custody=self.context.backup_custody
            require(custody.proof is not None and custody.receipt is not None
                and self.context.journal_recovery.verified(custody.receipt) is True,'RECOVERY_PROOF')

    def acceptance_ready(self,control,value):
        require(control is self.control,'ACCEPTANCE_CONTROL')
        try:self._release_record()
        except FileNotFoundError:return False
        return True

    def _release_record(self):
        owner=self._owner();raw=V.OwnerEvidence(owner.resources.root,1000).read('launch0149-release-'+self.operation+'.json',131072)
        value=json.loads(raw);require(raw==B.canonical(value),'RELEASE_ENCODING')
        require(set(value)=={'format','operationId','ownerPid','runtimePins','activation','runtime','deploymentReady'}
            and value['format']=='ido-launch0149-release-result-v1' and value['operationId']==self.operation
            and value['ownerPid']==self.process['pid'] and value['runtimePins']==self.context.newer.pins
            and value['deploymentReady'] is False,'RELEASE_BINDING')
        return value,raw

    def verify_acceptance(self,control,value):
        require(control is self.control and not self.accepted,'ACCEPTANCE_ONCE')
        owner=self._completed(self.process);report,raw=self._release_record()
        verified,verified_raw=self._evidence(owner,'verified.json');runtime=report['runtime'];routes=verified['routes']
        require(B.sha(verified_raw)==json.loads(A.root_grant(control.grant_path)[0])['acceptanceSha256']
            and report['activation']==verified and verified['databaseIds']==owner.server.completed['databaseIds'],'ACCEPTANCE_BINDING')
        require(routes['originalGroups']==list(F.HTTP.ROUTES) and routes['privateImagesChecked']==10
            and routes['status']=='all-required-routes-verified' and routes['internalTestAdmissionRetained'] is True
            and routes['countsBefore']==routes['countsAfter'] and routes['countsBefore']['ledgerRows']==137
            and routes['noModelOrGenerationDelta'] is True,'HTTP_ACCEPTANCE')
        require(runtime['status']=='same-process-runtime-handoff-verified' and runtime['grantSha256']==value['grantSha256']
            and runtime['databaseIds']==owner.server.ready['databaseIds'] and runtime['maintenanceWindowReleased'] is True
            and runtime['coldStartAuthorized'] is False,'RUNTIME_ACCEPTANCE')
        require(verified['workers']==self.worker_proof and self.tasks.verify(copy.deepcopy(self.worker_proof)) is True,'WORKERS_ACCEPTANCE')
        control.log.write('production-accepted.json',B.canonical(dict(operationId=self.operation,reportSha256=B.sha(raw),
            maintenance=copy.deepcopy(owner.server.completed),runtime=value)))
        self.accepted=True;control.listener.settimeout(.2);return True

    def run(self):
        require(not self.started and self.config is not None,'RUN_ONCE');self.started=True
        return G.serve(copy.deepcopy(self.config),self.package,self)


def from_context(context,package,actor,*,exchange):
    """Production factory: real task controller, no optional fixture fallback."""
    from production_background_tasks import BackgroundTasks
    return ProductionGuardian(context,package,actor,tasks=BackgroundTasks(context),exchange=exchange)


if __name__=='__main__':raise SystemExit('LAUNCH0149_COMPLETE_SEALED_CONTROLLER_REQUIRED')
