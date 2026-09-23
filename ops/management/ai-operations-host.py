"""Continuous-AI host lifecycle bound to the verified phone-login successor.

Verified loader supplies a PRIVATE copy of the existing switch module and all
new modules. Never call the historical web-only apply/recovery or proof renewal.
"""
import copy
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import types

BEFORE='/srv/ido-mobile-candidate-v1/phone-login-20260922-v1'
AFTER='/srv/ido-mobile-candidate-v1/ai-operations-20260923-v1'
OLD_MANIFEST='e343cba73dfcd7a2772dcb1bec4be0140a4bb8e0fe0f89a86fb54fd7cb5afeaa'
NEW_MANIFEST='dace9e2bcf999662e206c9673edb18d1f4b9e879133de5cfcd4fd2648ce86855'
OLD_TEMPLATE='b7aed05aa7389b523e8d98203756e164b359986016747ba4915e7a596bb6c5fa'
NEW_TEMPLATE='3ee7b5f8a156f246c1a9dd251b6ed1a5377520411601779d7325e8165437a52c'
OPERATION_FOLDER='ai-operations-switch-20260923-v1'
MAINTENANCE_ID='eff2b722-7d90-4e09-a78b-8907dfb41d89'
POLICY='ali-green-baseline-none-v1'
LIMITS=dict(dialogue_limit=10000,image_limit=1000,vision_limit=5000,review_limit=5000,alert_percent=80)
SCOPE=dict(format='ido-ai-operations-switch-v1',maintenanceId=MAINTENANCE_ID,beforeManifest=OLD_MANIFEST,
    afterManifest=NEW_MANIFEST,beforeTemplate=OLD_TEMPLATE,afterTemplate=NEW_TEMPLATE,windowSeconds=1800,
    maximumActivationReviews=1,modelImports=0,reopenAfterHealth=True,restoreDatabases=False,
    mobileBuilds=0,limits=LIMITS)

def require(value):
    if value is not True: raise ValueError('AI_OPERATIONS_HOST_REFUSED')
def sha(raw): return hashlib.sha256(raw).hexdigest()


def host_class(base):
    # Only this freshly verified module instance is rebound. Its old review
    # methods stay defined but are never used to authorize continuous activation.
    for key in ('BEFORE','AFTER','OLD_MANIFEST','NEW_MANIFEST','OLD_TEMPLATE','NEW_TEMPLATE','OPERATION_FOLDER'):
        setattr(base,key,globals()[key])

    class Host(base.Switch):
        def __init__(self,entry,verifier,installed_sha,derive,modules):
            self.new=modules;self.cleanup_mode=False;self.resources=None;self.owner=None;self.backup=None
            super().__init__(entry,verifier,installed_sha,derive)
            self.clock=self.module('mobile-candidate/session-review-proof-window.py')
            self.activation=None;self.frozen=None
            self.scope={**copy.deepcopy(SCOPE),'maintenanceSourceSha256':installed_sha}

        def verify_delivery(self):
            require(self.verifier.verify(self.installed_sha)==self.sources)
            require(sha(self.C.read(Path(BEFORE)/'ai-deployment-manifest.json'))==OLD_MANIFEST
                    and sha(self.C.read(Path(AFTER)/'ai-deployment-manifest.json'))==NEW_MANIFEST)
            expected=self.derive.derive(lambda name:self.C.read(Path(BEFORE)/name),
                lambda name:self.C.read(Path(AFTER)/'management-web'/name))
            require(all(self.C.read(Path(AFTER)/name,mode=0o444)==raw for name,raw in expected.items()))
            for image in (self.derive.API,self.derive.AGENT): require(self.C.inspect('image',image)['Id']==image)
            return True

        def check(self):
            self.lease();self.verify_delivery();self.verify_release_inputs()
            require(self.selected()=='before' and self.health.verify_ready('before',True) is True)
            self.live_database();self.binding.baseline_units()
            return dict(status='ai-operations-preflight-passed',scope=self.scope,servicesStopped=0,paidCalls=0)

        def boundary(self):
            self.lease()
            require(callable(self.authorize) and self.authorize(copy.deepcopy(self.scope)) is True)
            require(self.intent is not None and json.loads(self.C.read(self.folder/'intent.json',mode=0o400))==self.intent)
            require(self.intent['scope']==self.scope)
            return True

        def guard(self,action='select'):
            self.boundary()
            elapsed=self.clock.elapsed(self.intent['started'],self.clock.clock())
            require(elapsed<1800 and (action!='start' or elapsed<1140))
            return True

        def stopped_writers(self):
            self.boundary()
            require(all(g.verify() is False for g in self.gates.values()) and self.health.verify_all_stopped() is True)
            return True

        def resource_guard(self):
            self.boundary() if self.cleanup_mode else self.guard()
            return self.stopped_writers()

        def activation_plan(self):
            return dict(maintenanceId=MAINTENANCE_ID,authorizationRef='ai-operations-20260923-v1',deadline=self.intent['deadline'],
                dialogueScope='ai-designer-mobile-20260911-three',dialogueProvider='doubao',dialogueModel='doubao-seed-2-1-pro-260628',
                modelScope='ai-staging-20260911-mobile-34bcd682',modelPolicy='b9d045b128adb358b828040950b73d06d2fd894fae899caf86e663ab8e54ee42',
                reviewScope=self.derive.SCOPE,probeId=self.derive.PROBE_ID,probeSha256=self.new['dispatch'].PNG_SHA,
                probeBytes=1839859,limits=copy.deepcopy(LIMITS))

        def private_common(self):
            # Keep the original Progress lock and historical files untouched.
            # New helper claims/archives live under this operation's own folder.
            values={k:v for k,v in vars(self.C).items() if not k.startswith('__')}
            return types.SimpleNamespace(**{**values,'PRIVATE':self.folder})

        def database_owner(self):
            self.resource_guard()
            C=self.private_common();old=self.runtimes['before']
            launcher=Path(BEFORE)/'release'/C.ID/'service-start.sh'
            start=self.entry.module('ai_old_private_start',self.C.read(Path(BEFORE)/'runtime/linux-start.py'),Path(BEFORE)/'runtime/linux-start.py')
            scope=dict(executionId=C.ID,**self.entry.IDENTITIES,deliverySha256=NEW_MANIFEST,image=self.derive.API,
                       stopIntentSha256=sha(self.C.canonical(self.intent)))
            B=self.loaded['flow'].B;D=self.loaded['flow'].D
            scope_sha=B.digest({'format':'ido-designer-backup-scope-v1',**scope})
            lease=types.SimpleNamespace(assert_lease=self.lease)
            self.resources=D.DatabaseTakeover(C,lease,self.stopped_writers,self.resource_guard,old['template'],launcher,sha(C.read(launcher)),
                scope_sha,start.Attachment,self.C.credentials)
            return C,scope,scope_sha,B

        def prepare_databases(self,reopen=False):
            C,scope,scope_sha,B=self.database_owner()
            self.handoff=self.resources.reopen() if reopen else self.resources.ensure()
            backup_module=self.ctx['backup']
            self.new['snapshot'].configure_backup_owner(backup_module)
            engine=self.loaded['flow'].E.BackupEngine(C,backup_module,scope,scope_sha,
                lambda observed: observed==scope and self.resource_guard(),self.resources.source,self.loaded['host-key'].HostKey(self.C))
            self.backup=B.BackupEvidence(C,scope,lambda observed:observed==scope and self.resource_guard(),engine.create_and_restore,engine.verify_restore)
            evidence=self.backup.ensure()
            database={k:scope[k] for k in ('executionId','databaseIdentity','deliverySha256','image')}
            target=self.runtimes['before']['template']['compose']['services']['app-db']['environment']
            self.frozen=dict(database={**database,'backupSha256':evidence['backupSha256']},activation=self.activation_plan(),policyVersion=POLICY,
                databaseTarget=dict(user=target['POSTGRES_USER'],database=target['POSTGRES_DB']))
            self.record('activation-plan',self.frozen);self.activation=self.frozen['activation']

        def inspect_activation(self):
            self.guard();self.stopped_writers()
            require(self.backup is not None and self.frozen is not None)
            require(json.loads(self.C.read(self.folder/'activation-plan.json',mode=0o400))==self.frozen)
            require(self.backup.verify_plan(self.frozen['database'])['backupRestoreVerified'] is True)
            return True

        def snapshot(self,running=False):
            if not running:
                source=lambda:self.resources.source('app-db');guard=self.resource_guard
            else:
                def guard():
                    self.guard();require(self.selected()=='after' and self.admission() is False
                        and self.binding.verify_effective_units('after') is True);return True
                def source():
                    guard();state=self.reader.read();cid=state['resources']['container']['app-db'];value=self.C.inspect('container',cid)
                    service=self.runtimes['after']['template']['compose']['services']['app-db']
                    require(state['status']=='ready' and value['Id']==cid and value['Image']==service['image'] and value['State']['Running'] is True
                        and value['Config']['Labels'].get('io.ido.mobile-candidate-deployment')==self.C.ID
                        and value['Config']['Labels'].get('io.ido.mobile-candidate-role')=='app-db')
                    return dict(containerId=cid,image=service['image'],user=service['environment']['POSTGRES_USER'],database=service['environment']['POSTGRES_DB'])
            return self.new['readback'].read(self.C,source,self.entry.IDENTITIES['databaseIdentity'],self.activation,guard)

        def completed(self,running=False):
            return self.new['readback'].classify(self.snapshot(running),self.activation,POLICY) is True

        def review_credentials(self):
            self.inspect_activation();secret=self.C.credentials();raw=bytearray()
            try:
                raw=secret.frame('api');value=json.loads(raw)
                return bytearray(self.C.canonical({k:value[k] for k in ('accessKeyId','secretAccessKey')}))
            finally:
                raw[:]=b'\0'*len(raw);secret.close()

        def worker_owner(self):
            root=self.verifier.ROOT
            mounts={'/app/ops/management':root/'management','/app/ops/designer-orders':root/'designer-orders',
                '/app/server/candidates/ai-operations-activation.ts':root/'server/candidates/ai-operations-activation.ts',
                '/app/server/candidates/ai-operations-review-bridge.ts':root/'server/candidates/ai-operations-review-bridge.ts',
                '/candidate/ai-digital-model-v1.png':Path(AFTER)/'operations/ai-digital-model-v1.png'}
            binding=json.loads(self.C.read(self.resources.path('app-db','binding'),mode=0o400))
            require(binding=={**self.resources.specs['app-db'],'containerId':binding['containerId']})
            source=dict(containerId=binding['containerId'],image=binding['image'],**self.frozen['databaseTarget'])
            self.owner=self.new['owner'].Owner(self.C,self.loaded['worker'],self.new['channel'],self.folder,self.frozen,source,mounts,
                lease=self.lease,guard=self.resource_guard if self.cleanup_mode else self.inspect_activation,
                cleanup_guard=self.stopped_writers,verify_sources=self.verify_delivery)
            return mounts

        def activate(self):
            self.inspect_activation();mounts=self.worker_owner();root=self.verifier.ROOT
            def reserved(request):
                return self.new['readback'].classify(self.snapshot(),self.activation,POLICY,reserved=True)==request
            def review(request):
                path=root/'management/ai-operations-review-worker.mjs'
                return self.new['dispatch'].dispatch(self.C,self.folder,path,sha(self.sources['management/ai-operations-review-worker.mjs']),
                    mounts['/candidate/ai-digital-model-v1.png'],request,guard=self.inspect_activation,assert_lease=self.lease,
                    reserved=reserved,credentials=self.review_credentials)
            if self.owner.path('dispatch').exists():
                require(self.owner.recover(self.completed) is True)
            else: require(self.owner.run(self.C.credentials,review,self.completed) is True)
            self.inspect_activation();require(self.completed() is True)
            self.record('activation-verified',dict(planSha256=self.new['owner'].plan_sha(self.frozen),activationVerified=True))
            self.owner.remove_stopped()

        def retire_worker(self):
            self.worker_owner();self.owner.quiesce()
            self.owner.binding=self.owner.read('binding')
            require({k:self.owner.binding[k] for k in self.owner.spec}==self.owner.spec)
            self.owner.remove_stopped()

        def retire(self):
            self.inspect_activation()
            path=self.folder/'database-retirement.json'
            record=dict(planSha256=self.new['owner'].plan_sha(self.frozen),bindings={r:s.binding for r,s in self.handoff.sources.items()})
            if path.exists(): require(json.loads(self.C.read(path,mode=0o400))==record)
            else:
                require(self.completed() is True)
                for source in self.handoff.sources.values(): source.verify()
                self.record('database-retirement',record)
            for role,source in self.handoff.sources.items():
                self.guard();self.stopped_writers()
                cid=source.binding['containerId']
                rows=self.C.docker(['container','ls','-aq','--no-trunc','--filter','id='+cid]).decode().split()
                require(rows in ([],[cid]))
                if rows:
                    source.verify(allow_exited=True)
                    if self.C.inspect('container',cid)['State']['Running']: self.C.docker(['container','stop','--time','30',cid])
                    source.verify(allow_exited=True);self.C.docker(['container','rm',cid])
                self.handoff.released_volume(role)
            require(self.handoff.verify_released() is True)
            self.record('databases-released',dict(planSha256=record['planSha256'],volumesRemoved=False))

        def start(self,key):
            require(key=='after');self.guard('start');self.stopped()
            require(self.selected()=='after' and self.binding.verify_effective_units('after') is True)
            require(json.loads(self.C.read(self.folder/'activation-verified.json',mode=0o400))==dict(planSha256=self.new['owner'].plan_sha(self.frozen),activationVerified=True))
            require(json.loads(self.C.read(self.folder/'databases-released.json',mode=0o400))['planSha256']==self.new['owner'].plan_sha(self.frozen))
            require(not (self.folder/'after-start-claim.json').exists())
            for unit in self.units.UNITS:
                if self.systemctl('show',unit,'--property=ActiveState','--value').strip()==b'failed': self.systemctl('reset-failed',unit)
            self.record('after-start-claim',dict(unit=self.units.MAIN,template=NEW_TEMPLATE))
            self.systemctl('start',self.units.MAIN,timeout=630)
            self.guard('finish');require(self.health.verify_ready('after',False) is True and self.completed(running=True) is True)
            self.live_database()

        def reopen(self,key):
            require(key=='after');self.guard('finish')
            gate=self.gates['after']
            if gate.verify():
                require(json.loads(self.C.read(self.folder/'open-intent.json',mode=0o400))==dict(manifestSha256=NEW_MANIFEST))
                self.close_gates()
            require(self.health.verify_ready('after',False) is True and self.completed(running=True) is True and self.web_health('after') is True)
            self.record('open-intent',dict(manifestSha256=NEW_MANIFEST))
            self.C.write_new(gate.DIRECTORY/'open.json',gate.RECORD,0o444)
            require(self.health.verify_ready('after',True) is True)
            self.record('complete',dict(manifestSha256=NEW_MANIFEST,admissionOpen=True,servicesHealthy=True,
                activationVerified=True,modelRestored=False,displayAccepted=False))

        def apply(self,authorize):
            require(callable(authorize) and authorize(copy.deepcopy(self.scope)) is True)
            self.authorize=authorize;self.check()
            require(not self.folder.exists() and not self.folder.is_symlink())
            started=self.clock.clock()
            self.intent=dict(scope=self.scope,started=started,deadline=datetime.fromtimestamp(started['wall']+1800,timezone.utc).isoformat(timespec='milliseconds').replace('+00:00','Z'),
                progressSha256=sha(self.initial_raw),state=self.reader.read())
            self.folder.mkdir(mode=0o700);self.C.fsync_directory(self.folder.parent);self.record('intent',self.intent)
            try:
                self.guard('stop');self.close_gates();require(self.health.verify_ready('before',False) is True);self.live_database()
                self.record('stop-claim',dict(units=list(self.units.UNITS)))
                self.systemctl('stop',*self.units.UNITS,timeout=630);self.stopped_writers()
                self.prepare_databases();self.activate();self.retire();self.select();self.start('after');self.reopen('after')
                return dict(status='ai-operations-live',displayAccepted=False,modelRestored=False)
            except BaseException:
                self.safe_failure();raise
            finally:
                if self.resources is not None: self.resources.close()

        def cleanup(self,authorize):
            require(callable(authorize) and authorize(copy.deepcopy(self.scope)) is True);self.authorize=authorize
            self.intent=json.loads(self.C.read(self.folder/'intent.json',mode=0o400));self.boundary();self.verify_delivery()
            require(self.intent['progressSha256']==sha(self.initial_raw))
            try:
                self.safe_failure()
                return dict(status='ai-operations-stopped',automaticRetry=False,databasesRestored=False)
            finally:
                if self.resources is not None:self.resources.close()

        def safe_failure(self):
            # Explicit cleanup may outlive the stop window; it can never start
            # a database, repeat review, install schema or overwrite volumes.
            self.cleanup_mode=True;self.boundary();self.close_gates()
            self.systemctl('stop',*self.units.UNITS,timeout=630);self.stopped_writers()
            self.record('failure',dict(admissionOpen=False,automaticRetry=False,databasesRestored=False))
            if self.resources is None:self.database_owner()
            if (self.folder/'activation-plan.json').exists():
                self.frozen=json.loads(self.C.read(self.folder/'activation-plan.json',mode=0o400))
                require(self.frozen['activation']==self.activation_plan())
                self.worker_owner();self.owner.quiesce()
            D=self.loaded['flow'].D
            for role,spec in self.resources.specs.items():
                cid=self.resources.find(role)
                if cid is None:continue
                require(json.loads(self.C.read(self.resources.path(role,'create'),mode=0o400))==dict(format='ido-designer-database-create-v1',spec=spec))
                binding={**spec,'containerId':cid}
                if self.resources.path(role,'binding').exists():
                    require(json.loads(self.C.read(self.resources.path(role,'binding'),mode=0o400))==binding)
                source=D.DatabaseContainment(self.private_common(),types.SimpleNamespace(assert_lease=self.lease),self.stopped_writers,binding,scope_sha256=self.resources.scope_sha)
                state=self.C.inspect('container',cid)['State']
                source.verify(allow_created=state['Status']=='created',allow_exited=state['Status']=='exited')
                if state['Running']:self.C.docker(['container','stop','--time','30',cid])
                state=self.C.inspect('container',cid)['State']
                source.verify(allow_created=state['Status']=='created',allow_exited=state['Status']=='exited')
            self.record('cleanup-complete',dict(admissionOpen=False,ownedProcessesStopped=True,volumesRemoved=False))

        def resume(self,authorize):
            try:return self.resume_inner(authorize)
            except BaseException:
                if self.intent is not None:self.safe_failure()
                raise
            finally:
                if self.resources is not None:self.resources.close()

        def resume_inner(self,authorize):
            require(callable(authorize) and authorize(copy.deepcopy(self.scope)) is True);self.authorize=authorize
            self.intent=json.loads(self.C.read(self.folder/'intent.json',mode=0o400));self.boundary();self.verify_delivery()
            require(self.intent['progressSha256']==sha(self.initial_raw))
            if (self.folder/'complete.json').exists():
                require(json.loads(self.C.read(self.folder/'complete.json',mode=0o400))==dict(manifestSha256=NEW_MANIFEST,admissionOpen=True,
                    servicesHealthy=True,activationVerified=True,modelRestored=False,displayAccepted=False))
                require(self.health.verify_ready('after',True) is True)
                return dict(status='ai-operations-live',replayed=True,displayAccepted=False)
            self.guard();require(not (self.folder/'failure.json').exists())
            self.frozen=json.loads(self.C.read(self.folder/'activation-plan.json',mode=0o400)) if (self.folder/'activation-plan.json').exists() else None
            self.activation=self.activation_plan()
            if self.frozen is not None: require(self.frozen['activation']==self.activation)
            # A started successor may be observed and opened, but never started
            # again after an uncertain dispatch. Its real DB proof is re-read.
            if (self.folder/'after-start-claim.json').exists():
                require(self.frozen is not None and self.selected()=='after')
                self.reopen('after');return dict(status='ai-operations-live',replayed=True,displayAccepted=False)
            self.stopped_writers()
            try:
                if self.selected()=='before':
                    self.prepare_databases(reopen=(self.folder/'database-retirement.json').exists())
                    if (self.folder/'activation-verified.json').exists():
                        require(json.loads(self.C.read(self.folder/'activation-verified.json',mode=0o400))==dict(
                            planSha256=self.new['owner'].plan_sha(self.frozen),activationVerified=True))
                        self.retire_worker()
                    else:self.activate()
                    self.retire();self.select()
                require(self.frozen is not None and self.selected()=='after')
                self.start('after');self.reopen('after')
                return dict(status='ai-operations-live',replayed=True,displayAccepted=False)
            finally:
                if self.resources is not None:self.resources.close()

    return Host
