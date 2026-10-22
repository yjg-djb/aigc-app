"""Controller order/failure tests. Every host/SQL/Docker/crypto backend is fake.

Real filesystem paths are disposable local temporary files; this suite does not
prove a live stop barrier, PostgreSQL backup, or server readiness.
"""
import copy
from dataclasses import dataclass
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import secrets
import shutil
import stat
from types import SimpleNamespace as NS
import unittest
from unittest.mock import patch
from launcher_wiring_fixture import public_files

HERE = Path(__file__).resolve().parent
REPO = Path(os.environ.get('REVIEW11_TEST_REPO', str(HERE.parent.parent)))
spec = importlib.util.spec_from_file_location('release_controller_under_test', HERE / 'release-controller.py')
M = importlib.util.module_from_spec(spec); sys.modules[spec.name] = M; spec.loader.exec_module(M)
SEALED = Path(os.environ.get('REVIEW11_TEST_V4', str(REPO / 'deliverables/creation-review11-release-20261022-process-observation-v4/creation-review11-process-observation-v4.py'))).read_bytes()
PUBLIC_FILES, PUBLIC_PINS = public_files()
OLD = PUBLIC_PINS['templateSha256']
NEW = 'dee81e8dcc22b6c51176e694ef005d33f9507d861aae9d2b7903ff2fa445e64e'
EVENTS = ('entry-closed', 'maintenance-stopped', 'runtime-stopped', 'writers-stopped',
    'database-taken-over', 'scan-verified', 'backup-encrypted', 'restore-verified', 'restore-cleaned',
    'database-returned', 'stage-complete')


def report():
    value = dict(sourceCommit=M.SOURCE, blockerCodes=[], blockingCountsPresent=False, databaseWrites=0,
        rawDatabaseRowsEmitted=False, processScan=dict(incompatibleRows=0, unknownRows=0,
            processBlockersPresent=False, suppliedRowCountsAccounted=True),
        transactionCounts=dict(activeClients=0, idleInTransaction=0, idleInTransactionAborted=0, preparedTransactions=0),
        activityCounts=dict(jobs=0, pendingPayments=2), paymentCounts=dict(pending=2, matchesPriorExpiryFilter=2),
        remainingPending=0, ledger=dict(matched=True), catalogs={k: dict(matched=True) for k in ('recommendation', 'viewingHistory')},
        fullDatabaseIntegrityAudited=False, referenceIntegrityVerified=False, sharedDtoCompatibilityVerified=False)
    for name in ('processDatabaseEnumerationVerified', 'processNecessaryCatalogVerified', 'processModuleSourcesVerified',
        'allProcessStatusesIncluded', 'databaseSnapshotCoversProcessInputs', 'addedProcessScopeCompleteAtSnapshot',
        'addedProcessRollbackCompatibleOnlyAtSnapshot', 'fileAndDatabaseBindingsRecheckedAfterClassification'):
        value[name] = True
    return value


class Fixture:
    def __init__(self):
        self.test_parent = Path(os.environ.get('REVIEW11_CONTROLLER_TEST_TEMP', str(HERE / 'controller-test-temp')))
        self.test_parent.mkdir(exist_ok=True)
        self.base = self.test_parent / secrets.token_hex(16)
        self.base.mkdir(mode=0o755)
        self.root = self.base / 'controller'
        self.calls, self.fail, self.journals, self.logs, self.scans, self.snapshots = [], set(), [], [], [], []
        self.live = report(); self.fresh = report()
        self.selected, self.running, self.admission = 'before', True, True
        self.volume_owned, self.old_timer, self.new_timer = False, True, False
        f = self
        class Common:
            @staticmethod
            def directory(path):
                assert Path(path).is_dir()
            @staticmethod
            def fsync_directory(path):
                assert Path(path).is_dir()
            @staticmethod
            def write_new(path, raw, mode):
                f.hit('write:' + Path(path).name)
                with open(path, 'xb') as stream: stream.write(raw)
            @staticmethod
            def read(path, limit=2*1024*1024, mode=None):
                raw = Path(path).read_bytes(); assert len(raw) <= limit; return raw
        class Host:
            C = Common
            folder = f.root
            cleanup_mode = False
            actions = actionlog = None
            prepared = NS(parent_files=copy.deepcopy(PUBLIC_FILES), recheck=lambda: True)
            health = NS(verify_ready=lambda key, opened: f.ready(key, opened))
            reader = NS(read=lambda: {'runtimeTemplateSha256': OLD if f.selected == 'before' else NEW,
                                     'status': 'running' if f.running else 'stopped'})
            def lease(self): return True
            def guard(self, action='select'):
                assert self.cleanup_mode or M.time.monotonic_ns() < self.deadline_ns
                assert not self.cleanup_mode or action not in ('start','open')
                return self.actions.recheck()
            def selected(self): return f.selected
            def verify_delivery(self, staged=True): return True
            def verify_retention(self): f.hit('preflight-retention'); assert f.old_timer; return True
            def preflight_tls(self): f.hit('preflight-tls'); return {'status':'startup-tls-verified'}
            def preflight_credentials(self): f.hit('preflight-credentials'); return True
            def verify_release_inputs(self): f.hit('release-inputs'); return True
            def verify_startup_tls(self): f.hit('startup-tls'); return True
            def capture_database_identities(self):
                f.hit('identities')
                return {role: {'database': 'ido_mobile_candidate_' + M.ID if role == 'app-db' else 'keycloak',
                        'systemIdentifier':'123456','databaseOid':'16384'} for role in M.ROLES}
            def close_gates(self): f.hit('close-entry'); f.admission=False; return True
            def stop_retention(self): f.hit('stop-timer'); f.old_timer=False; return True
            def stop_runtime(self): f.hit('stop-runtime'); f.running=False; return True
            def stopped(self): assert not f.admission and not f.running; return True
            def credentials(self): return NS(execution_id=self.execution_id, frame=lambda role:bytearray(b'a'*64+b'\n'),close=lambda:None)
            def open_entry(self,key):
                self.guard('open'); f.hit('open:' + key)
                assert f.selected == key and f.running; f.admission=True; return True
            def emergency_close(self): f.hit('emergency-close'); f.admission=False; return True
            def emergency_stop(self):
                f.hit('emergency-stop'); f.running=False; f.old_timer=False; f.new_timer=False; return True
        self.host = Host()
        @dataclass
        class Binding:
            deployment_id:str; execution_id:str; lease_id:str; window_id:str; stop_claim_id:str; plan_sha256:str
        class Journal:
            def __init__(self,root,binding):
                self.root, self.binding, self.events = root, dict(binding.__dict__), []
                f.journals.append(self)
            def persist_intent(self): f.hit('intent'); return {'durableAcknowledged':True}
            def consume_stop_claim(self):
                f.hit('stop-claim'); return {'freshDispatchClaim':True,'executionId':self.binding['execution_id']}
            def append_event(self,name,evidence):
                f.hit('event:' + name); assert name == EVENTS[len(self.events)]
                self.events.append(name)
                Path(self.root, f'event-{len(self.events):06d}.json').write_bytes(M.canonical({'payload':{'event':name,'evidenceSha256':evidence}}))
                return {'durableAcknowledged':True}
            def read_state(self): return {'uncertain':False,'events':list(self.events)}
            def recheck(self): return None
            def close(self): pass
        class Actions:
            def __init__(self,main,J,guard):
                self.main,self.guard_callback,self.pending,self.results=main,guard,None,{}
                self.execution_id=main.binding['execution_id']; self.names=[]; f.logs.append(self)
            def recheck(self): return self.guard_callback()
            guard = recheck
            def claim(self,name,metadata):
                f.hit('claim:' + name); assert self.pending is None and name not in self.names
                self.names.append(name); self.pending=name
                return {'freshDispatchClaim':True,'claimSha256':'c'*64}
            def record(self,name,metadata):
                f.hit('record:' + name); assert self.pending==name
                self.results[name]=metadata; self.pending=None
                return {'durableAcknowledged':True,'recordSha256':'d'*64}
            def read_state(self): return {'uncertain':False,'pending':self.pending,'results':copy.deepcopy(self.results)}
            def close(self): pass
        class Runtime:
            PINS = {'before':dict(PUBLIC_PINS),
                    'after':{'templateSha256':NEW,'manifestSha256':'c'*64}}
            @staticmethod
            def do(host,name,operation):
                host.actions.claim(name,{'scopeSha256':'a'*64}); operation()
                metadata={'verified':True,'resultSha256':'e'*64}
                if name.startswith('db-create-'):
                    role=name.removeprefix('db-create-')
                    metadata.update(role=role,containerId=('1' if role=='app-db' else '2')*64)
                host.actions.record(name,metadata)
            @classmethod
            def stage(cls,host,prepared): cls.do(host,'candidate-stage',lambda:f.hit('candidate-stage'))
            @classmethod
            def select_and_start(cls,host,prepared,target='candidate',fresh_recovery_guard=None):
                key='after' if target=='candidate' else 'before'; prefix='candidate' if key=='after' else 'recovery'
                host.guard('start'); host.stopped(); assert not f.volume_owned
                if key=='before': assert fresh_recovery_guard() is True
                def select(): f.hit(prefix+'-select'); f.selected=key
                def start(): f.hit(prefix+'-start'); f.running=True
                cls.do(host,prefix+'-select',select); cls.do(host,prefix+'-start',start)
            @classmethod
            def install_retention(cls,host,entry):
                f.hit('before-retention-install'); cls.do(host,'retention-install',lambda:f.hit('retention-install'))
            @classmethod
            def enable_retention(cls,host,entry):
                assert host.retention_handoff_guard() is True
                def enable(): f.hit('retention-enable'); f.new_timer=True
                cls.do(host,'retention-enable',enable)
            @staticmethod
            def verify_artifacts(host,key,admission_open=False):
                assert f.ready(key,admission_open); return True
            @classmethod
            def restore_retention(cls,host,entry,fresh_recovery_guard):
                assert fresh_recovery_guard() is True
                def enable(): f.hit('retention-restore'); f.old_timer=True
                cls.do(host,'retention-restore',enable)
        class FixedRuntime:
            @classmethod
            def from_bytes(cls,template,tsha,launcher,lsha,path,scope,execution):
                assert path == M.BEFORE + '/' + M.DATABASE_LAUNCHER
                assert M.sha(template) == tsha and M.sha(launcher) == lsha
                for role in M.ROLES:
                    item=next(v for v in json.loads(template)['compose']['services'][role]['volumes']
                              if v['target']=='/candidate-start.sh')
                    assert item['source'] == path
                return NS(execution_id=execution,scope_sha256=scope,template_sha256=tsha,launcher_sha256=lsha)
        class Boundary:
            def __init__(self,runtime,*args): self.runtime=runtime
            def verify_released(self):
                f.hit('verify-released'); assert not f.volume_owned; return True
        class Lifecycle:
            def __init__(self,boundary,actions,docker,credentials,guard):
                self.boundary,self.actions=boundary,actions
            def takeover(self):
                f.hit('takeover')
                for role in M.ROLES:
                    Runtime.do(f.host,'db-create-'+role,lambda:f.hit('create:'+role))
                    Runtime.do(f.host,'db-start-'+role,lambda:f.hit('start:'+role))
                f.volume_owned=True
                return NS(bindings=(('app-db','1'*64),('identity-db','2'*64)),signature='a'*64,recheck=lambda:True)
            def release(self):
                f.hit('release')
                for role in M.ROLES:
                    Runtime.do(f.host,'db-stop-'+role,lambda:f.hit('db-stop:'+role))
                    Runtime.do(f.host,'db-remove-'+role,lambda:f.hit('db-remove:'+role))
                f.volume_owned=False
                return {'volumesPreserved':True,'bindings':{'app-db':'1'*64,'identity-db':'2'*64}}
            def snapshot(self): return {'knownBindings':{'app-db':'1'*64},'currentLifecycleVerified':False}
            def close_clients(self): pass
        @dataclass
        class Context:
            execution_id:str; lease_id:str; window_id:str; scope_sha256:str; request_nonce:str; issued_ns:int; deadline_ns:int
        class Snapshot:
            def __init__(self): self.index=len(f.snapshots); f.snapshots.append(self)
            def __enter__(self): return self
            def __exit__(self,*args): pass
            def verify(self): return True
        class Observation:
            def __init__(self,raw,boundary,owned,snapshot,context,guard,stopped_template_sha256):
                self.context,self.guard,self.template=context,guard,stopped_template_sha256
                f.scans.append((context,snapshot))
            def observe(self):
                assert self.guard(self.context) is True; f.hit('fresh-scan')
                value=copy.deepcopy(f.fresh)
                value.update(status='creation-review11-maintenance-process-observed',maintenanceBindingVerifiedBeforeAndAfter=True,
                    collectorSha256=M.V4_SHA,executionId=self.context.execution_id,leaseId=self.context.lease_id,
                    windowId=self.context.window_id,scopeSha256=self.context.scope_sha256,requestNonce=self.context.request_nonce,
                    stoppedTemplateSha256=self.template)
                return value
        @dataclass
        class BackupContext:
            execution_id:str; scope_sha256:str; lease_id:str; window_id:str; request_nonce:str; deadline_ns:int
        class Backup:
            def __init__(self,**kwargs): self.context=kwargs['context']; self.guard=kwargs['guard']; self.store=NS(close=lambda:None)
            def run(self):
                f.hit('backup'); assert self.guard(self.context) is True
                result=dict(status='backup-and-restore-verified',executionId=self.context.execution_id,
                    scopeSha256=self.context.scope_sha256,leaseId=self.context.lease_id,windowId=self.context.window_id,
                    sourceDatabaseWrites=0,restorationTargetsIsolated=True,
                    hostKeySealerUsed=True,realLinuxTransportUsed=True,privatePosixStoreUsed=True,
                    databases={role:dict(encrypted=True,restoreVerified=True,restoreContainerRemoved=True,
                        sourceUnchangedAfterCleanup=True) for role in M.ROLES})
                f.host.actions.claim('backup-complete',{'scopeSha256':'a'*64})
                f.hit('backup-complete')
                f.host.actions.record('backup-complete',{'verified':True,'resultSha256':M.digest(result)})
                return result
        def live_collect(*args): f.hit('live-scan'); return copy.deepcopy(f.live)
        def crypto(*args): f.hit('crypto-selftest'); return {'aesGcmKnownAnswerPassed':True}
        self.modules={'journal':NS(Binding=Binding,ReleaseJournal=Journal,EVENTS=EVENTS),
            'actions':NS(DurableActionLog=Actions),'runtime':Runtime,
            'boundary':NS(FixedRuntime=FixedRuntime,DatabaseBoundary=Boundary,DockerReadOnly=lambda:None),
            'lifecycle':NS(DockerLifecycle=lambda runtime:NS(runtime=runtime),MaintenanceDatabases=Lifecycle),
            'v4':NS(PACK={},configure=lambda pack:dict(Snapshot=Snapshot,Docker=lambda s:None,collect=live_collect,EXPECTED={})),
            'observation':NS(ObservationContext=Context,MaintenanceObservation=Observation),
            'backup':NS(BackupContext=BackupContext,MaintenanceBackup=Backup,preflight_backup_dependencies=crypto)}
        self.controller=M.Controller(self.host,self.modules,SEALED,b'authenticated entry fixture')
        # POSIX ownership/mode/flock are covered in the independent Linux suite.
        # The Windows orchestration suite substitutes this FS mode boundary too.
        self.controller._mkdir=lambda name: (self.root/name).mkdir(mode=0o755)
        def create_folder():
            self.root.mkdir(mode=0o755)
            meta=self.root.lstat()
            self.controller.folder_owned=True
            self.controller.folder_identity=(meta.st_dev,meta.st_ino,meta.st_mode,meta.st_uid,meta.st_gid)
        self.controller._create_folder=create_folder

    def hit(self,name):
        self.calls.append(name)
        if name in self.fail:
            self.fail.remove(name)
            raise KeyboardInterrupt('PRIVATE_SENTINEL_NEVER_EMIT')
    def ready(self,key,opened): return self.selected==key and self.running and self.admission is opened
    def close(self):
        self.controller.close()
        resolved=self.base.resolve()
        assert resolved.parent == self.test_parent.resolve() and len(resolved.name)==32
        shutil.rmtree(resolved)


class ControllerTests(unittest.TestCase):
    def make(self):
        f=Fixture(); self.addCleanup(f.close); return f
    def test_forward_complete_full_order_and_eleven_journal_events(self):
        f=self.make(); result=f.controller.run()
        self.assertEqual(result['status'],'creation-review11-runtime-switched-retention-enabled')
        self.assertEqual(f.journals[0].events,list(EVENTS)); self.assertTrue(f.new_timer); self.assertFalse(f.old_timer)
        order=['live-scan','identities','intent','stop-claim','candidate-stage','release-inputs','startup-tls','close-entry',
            'stop-timer','stop-runtime','takeover','fresh-scan','backup','release','candidate-select','candidate-start',
            'retention-install','open:after','write:completion.json','retention-enable','write:final-receipt.json']
        self.assertEqual([n for n in f.calls if n in order],order)
        self.assertFalse(result['rolloutReady']); self.assertTrue(result['manualProductAcceptancePending'])
        self.assertTrue(M.verify_completion(f.host,b'authenticated entry fixture',f.modules))
    def test_broader_audits_false_are_outside_gate_scope(self):
        f=self.make(); self.assertEqual(f.controller.run()['status'],'creation-review11-runtime-switched-retention-enabled')
    def test_live_blockers_never_stop_or_create_intent(self):
        for field,value in [('blockerCodes',['PROCESS_UNKNOWN']),('processDatabaseEnumerationVerified',False),
            ('fileAndDatabaseBindingsRecheckedAfterClassification',False)]:
            f=self.make(); f.live[field]=value; out=f.controller.run()
            self.assertEqual(out['status'],'refused-before-business-stop'); self.assertTrue(f.admission)
            self.assertNotIn('intent',f.calls); self.assertNotIn('close-entry',f.calls)
    def test_non_idle_transaction_and_active_job_block_before_stop(self):
        for section,field in [('transactionCounts','idleInTransaction'),('activityCounts','jobs')]:
            f=self.make(); f.live[section][field]=1
            self.assertEqual(f.controller.run()['status'],'refused-before-business-stop')
    def test_pre_stop_failures_do_not_dispatch_stop(self):
        for point in ('preflight-tls','preflight-credentials','crypto-selftest','live-scan','identities','intent',
                      'stop-claim','candidate-stage','release-inputs','startup-tls'):
            f=self.make(); f.fail.add(point); out=f.controller.run()
            self.assertEqual(out['status'],'refused-before-business-stop',point)
            self.assertNotIn('stop-runtime',f.calls); self.assertNotIn('emergency-stop',f.calls)
            self.assertNotIn('PRIVATE_SENTINEL',json.dumps(out))
    def test_unknown_mutations_close_stop_once_and_never_retry_or_reopen(self):
        for point in ('close-entry','stop-timer','stop-runtime','create:app-db','start:identity-db',
                      'db-remove:app-db','candidate-select','candidate-start','retention-install','open:after','retention-enable'):
            f=self.make(); f.fail.add(point); out=f.controller.run()
            self.assertEqual(out['status'],'recovery-required',point)
            self.assertEqual(f.calls.count(point),1); self.assertEqual(f.calls.count('emergency-close'),1)
            self.assertEqual(f.calls.count('emergency-stop'),1); self.assertFalse(f.admission); self.assertFalse(f.running)
            self.assertNotIn('recovery-start',f.calls); self.assertNotIn('PRIVATE_SENTINEL',json.dumps(out))
    def test_fresh_scan_rejects_unknown_scope_without_backup(self):
        f=self.make(); f.fresh['processScan']['unknownRows']=1; out=f.controller.run()
        self.assertEqual(out['status'],'recovery-required'); self.assertNotIn('backup',f.calls)
        self.assertNotIn('candidate-select',f.calls)
    def test_backup_failure_does_not_release_or_start(self):
        f=self.make(); f.fail.add('backup'); out=f.controller.run()
        self.assertEqual(out['status'],'recovery-required'); self.assertNotIn('release',f.calls)
        self.assertNotIn('candidate-start',f.calls)
    def test_known_forward_failure_after_return_gets_new_recovery_snapshot(self):
        f=self.make(); f.fail.add('before-retention-install'); out=f.controller.run()
        self.assertEqual(out['status'],'candidate-release-failed-previous-runtime-restored')
        self.assertEqual(len(f.scans),2)
        a,b=f.scans
        self.assertNotEqual(a[0].execution_id,b[0].execution_id); self.assertNotEqual(a[0].request_nonce,b[0].request_nonce)
        self.assertIsNot(a[1],b[1]); self.assertEqual(f.selected,'before'); self.assertTrue(f.admission)
        self.assertEqual(f.calls.count('backup'),1)
    def test_recovery_scan_failure_never_reopens_old(self):
        f=self.make(); original=f.controller._fresh_scan
        def fresh(*args,**kwargs):
            if kwargs.get('recovery'): f.fresh['processScan']['unknownRows']=1
            return original(*args,**kwargs)
        f.controller._fresh_scan=fresh; f.fail.add('before-retention-install'); out=f.controller.run()
        self.assertEqual(out['status'],'recovery-required'); self.assertNotIn('recovery-start',f.calls)
        self.assertFalse(f.admission)
    def test_completed_snapshot_cannot_be_replayed(self):
        f=self.make(); f.controller.run()
        with self.assertRaises(M.ControllerRefused): f.controller.run()
        self.assertEqual(f.calls.count('candidate-start'),1)
    def test_existing_fixed_claim_directory_refuses_instead_of_random_retry(self):
        f=self.make(); f.root.mkdir(); (f.root/'journal').mkdir(); out=f.controller.run()
        self.assertEqual(out['status'],'refused-before-business-stop'); self.assertNotIn('stop-runtime',f.calls)
    def test_completion_tampering_blocks_daily(self):
        for name in ('plan.json','fresh-observation.json','backup-proof.json','stage-complete.json','completion.json','final-receipt.json'):
            f=self.make(); self.assertEqual(f.controller.run()['status'],'creation-review11-runtime-switched-retention-enabled')
            path=f.root/name; value=json.loads(path.read_bytes()); value['tampered']=True; path.write_bytes(M.canonical(value))
            with self.assertRaises(M.ControllerRefused,msg=name): M.verify_completion(f.host,b'authenticated entry fixture',f.modules)
    def test_failed_completion_write_never_enables_new_timer(self):
        f=self.make(); f.fail.add('write:completion.json'); out=f.controller.run()
        self.assertNotIn('retention-enable',f.calls)
        self.assertEqual(out['status'],'candidate-release-failed-previous-runtime-restored')
    def test_preflight_is_real_boundary_calls_but_no_controller_files_or_stop(self):
        f=self.make(); result=f.controller.preflight()
        self.assertEqual(result['status'],'creation-review11-controller-preflight-passed')
        self.assertFalse(f.root.exists()); self.assertNotIn('intent',f.calls); self.assertNotIn('stop-runtime',f.calls)
        for name in ('preflight-tls','preflight-credentials','preflight-retention','crypto-selftest','live-scan','identities'):
            self.assertIn(name,f.calls)
        self.assertFalse(result['formalPreflightPassed']); self.assertFalse(result['writerBarrierEstablished'])
    def test_recovery_unknown_start_open_or_retention_uses_final_stop_only_journal(self):
        for point in ('recovery-start','open:before','retention-restore'):
            f=self.make(); f.fail.update(('before-retention-install',point)); out=f.controller.run()
            self.assertEqual(out['status'],'recovery-required'); self.assertEqual(f.calls.count(point),1)
            self.assertEqual(f.calls.count('emergency-close'),2); self.assertEqual(f.calls.count('emergency-stop'),2)
            self.assertEqual(len(f.logs),3); self.assertTrue(f.logs[1].pending)
            self.assertEqual(f.logs[2].names,['emergency-close','emergency-stop'])
            self.assertFalse(f.admission); self.assertFalse(f.running)
    def test_final_containment_failure_reports_unknown_and_does_not_loop(self):
        f=self.make(); f.fail.update(('before-retention-install','recovery-start'))
        original=f.hit
        def hit(name):
            if name=='emergency-stop' and f.calls.count(name)==1:
                f.fail.add(name)
            original(name)
        f.hit=hit; out=f.controller.run()
        self.assertEqual(out['status'],'recovery-required')
        self.assertIsNone(out['writersCurrentlyStoppedVerified'])
        self.assertEqual(f.calls.count('emergency-stop'),2); self.assertEqual(len(f.logs),3)
        self.assertNotIn('PRIVATE_SENTINEL',json.dumps(out))
    def test_expired_forward_window_permits_cleanup_but_no_old_snapshot_restart(self):
        f=self.make(); original=f.hit
        def hit(name):
            original(name)
            if name=='stop-runtime': f.host.deadline_ns=0
        f.hit=hit; out=f.controller.run()
        self.assertEqual(out['status'],'recovery-required'); self.assertFalse(f.admission)
        self.assertNotIn('candidate-start',f.calls); self.assertNotIn('recovery-start',f.calls)
    def test_expired_fresh_recovery_window_stops_without_start(self):
        f=self.make(); f.fail.add('before-retention-install'); original=f.controller._fresh_scan
        def fresh(*args,**kwargs):
            value=original(*args,**kwargs)
            if kwargs.get('recovery'): f.host.deadline_ns=0
            return value
        f.controller._fresh_scan=fresh; out=f.controller.run()
        self.assertEqual(out['status'],'recovery-required'); self.assertNotIn('recovery-start',f.calls)
        self.assertFalse(f.admission)

    @unittest.skipUnless(sys.platform=='linux','actual POSIX journal integration runs in the pinned local Linux container')
    def test_actual_posix_journals_forward_and_three_independent_failure_logs(self):
        support=Path(os.environ.get('REVIEW11_TEST_SUPPORT',str(HERE if (HERE/'posix_release_journal.py').is_file()
                                                             else HERE.parent/'release11-host-adapter')))
        def load(name,path):
            spec=importlib.util.spec_from_file_location(name,path); module=importlib.util.module_from_spec(spec)
            sys.modules[name]=module; spec.loader.exec_module(module); return module
        J=load('controller_posix_J',support/'posix_release_journal.py')
        A=load('controller_posix_A',Path(os.environ.get('REVIEW11_TEST_ACTIONS',str(HERE/'durable_action_log.py'))))
        for fail in (set(),{'before-retention-install','recovery-start'}):
            expected_failure=bool(fail)
            f=self.make(); f.fail=fail
            f.modules['journal'],f.modules['actions']=J,A
            f.controller.m['journal'],f.controller.m['actions']=J,A
            f.controller._create_folder=M.Controller._create_folder.__get__(f.controller)
            f.controller._mkdir=M.Controller._mkdir.__get__(f.controller)
            out=f.controller.run()
            if expected_failure:
                self.assertEqual(out['status'],'recovery-required')
                self.assertTrue((f.root/'recovery-containment-journal-actions'/'action-000004.json').is_file())
                self.assertFalse(f.running); self.assertFalse(f.admission)
            else:
                self.assertEqual(out['status'],'creation-review11-runtime-switched-retention-enabled', (out,f.calls))
                self.assertTrue(M.verify_completion(f.host,b'authenticated entry fixture',f.modules))
                f.controller.close(); f.host.actions=f.host.actionlog=None
                self.assertTrue(M.verify_completion(f.host,b'authenticated entry fixture',f.modules))
        f=self.make()
        f.modules['journal'],f.modules['actions']=J,A
        f.controller.m['journal'],f.controller.m['actions']=J,A
        f.controller._create_folder=M.Controller._create_folder.__get__(f.controller)
        f.controller._mkdir=M.Controller._mkdir.__get__(f.controller)
        append=J.ReleaseJournal.append_event
        def poison(main,event,evidence):
            if event=='entry-closed':
                main._poisoned=True
                raise J.JournalError('EVENT_OUTCOME_UNKNOWN')
            return append(main,event,evidence)
        with patch.object(J.ReleaseJournal,'append_event',poison):
            out=f.controller.run()
        self.assertEqual(out['status'],'recovery-required')
        self.assertTrue(out['failureReceiptDurable'])
        self.assertFalse(f.running); self.assertFalse(f.admission)
        self.assertEqual(f.calls.count('emergency-stop'),1)
        self.assertTrue((f.root/'recovery-plan.json').is_file())


if __name__=='__main__':
    stream=io.StringIO(); result=unittest.TextTestRunner(stream=stream,verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(ControllerTests))
    output={'format':'review11-controller-order-failure-validation-v1','passed':result.wasSuccessful(),
        'testsRun':result.testsRun,'failures':len(result.failures),'errors':len(result.errors),
        'hostSqlDockerCryptoAndJournalsSubstituted':True,'realTemporaryFilesOnly':True,'serverConnected':False,
        'liveBarrierProven':False,'rolloutReady':False,'files':{name:{'bytes':len((HERE/name).read_bytes()),
          'sha256':hashlib.sha256((HERE/name).read_bytes()).hexdigest()} for name in ('release-controller.py','test_release_controller.py')},
        'output':stream.getvalue()}
    (HERE/'release-controller-validation.json').write_text(json.dumps(output,indent=2)+'\n',encoding='utf-8')
    print(stream.getvalue()); raise SystemExit(0 if result.wasSuccessful() else 1)
