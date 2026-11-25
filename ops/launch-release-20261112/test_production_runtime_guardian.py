"""Explicit root/context fixtures; real private evidence files, no host authority."""
from contextlib import nullcontext
import copy
import json
import os
from pathlib import Path
import tempfile
import types
import unittest
from unittest.mock import Mock,patch
import uuid

import production_runtime_guardian as P


class GuardianTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(dir='/run',prefix='ido-production-guardian-')
        self.root=Path(self.tmp.name);self.root.chmod(0o755)
        self.private=self.root/'private';self.private.mkdir(mode=0o700)
        self.state=self.root/'owner';self.state.mkdir(mode=0o700);os.chown(self.state,1000,1000)
        self.operation=str(uuid.uuid4());self.actor=str(uuid.uuid4())
        self.channel_process=dict(pid=1234,startTicks=777,bootId='test-boot',uids=[1000]*4,gids=[1000]*4,invocationId='f'*32)
        self.process=P.K.runtime_identity(self.channel_process)
        self.ids={'app-db':'a'*64,'identity-db':'b'*64,'api':'c'*64,'agent':'d'*64,'edge':'e'*64,'identity':'f'*64}
        self.pins=dict(manifest='a'*64,template='b'*64)
        self.c=object.__new__(P.X.ReleaseContext)
        self.c.lease=types.SimpleNamespace(private=self.private,assert_held=Mock(return_value=True),readonly_sources=nullcontext)
        self.journal=types.SimpleNamespace(lease=self.c.lease,plan=dict(operationId=self.operation),snapshot=Mock(return_value={'revision':14}))
        self.c.install=types.SimpleNamespace(verify=Mock(return_value=True))
        self.c.journal=self.journal;self.c.entry_install=types.SimpleNamespace(verify=Mock(return_value=True))
        self.gate=types.SimpleNamespace(RECORD=b'gate',verify=Mock(return_value=False))
        self.c.newer=types.SimpleNamespace(recheck=Mock(return_value=True),root=self.root/'runtime',pins=self.pins,modules={'linux-admission':self.gate})
        self.owner=object.__new__(P.S.MaintenanceOwnerStart)
        self.owner.journal=self.journal;self.owner.newer=self.c.newer;self.owner.used=True
        self.owner.s=dict(rootProcess=P.K.process(os.getpid()),main=P.A.MAIN,uid=1000,gid=1000,operationId=self.operation,executionId='execution',authoritySha256='c'*64)
        ready=dict(mainPid='1234',databaseIds={n:self.ids[n] for n in ('app-db','identity-db')})
        completed=dict(maintenanceVerified=True,independentRecoveryVerified=True,operationId=self.operation,databaseIds=ready['databaseIds'],actualLedgerRows=137,containerIds=self.ids)
        self.owner.server=types.SimpleNamespace(enabled=True,failed=False,ready=ready,process=self.channel_process,guard=Mock(),
            authenticate=Mock(return_value=True),completed=completed,continuation=True,listener=object(),serve_one=Mock(),requests=0)
        self.owner.resources=types.SimpleNamespace(root=self.state,read_state=Mock(return_value=dict(resources=dict(container=self.ids),pending=None)))
        self.owner.transition=types.SimpleNamespace(verify=Mock(return_value=True))
        self.c.owner_start=self.owner
        self.coverage={'id':str(uuid.uuid4()),'scope':'a'*64}
        self.c.journal_recovery=types.SimpleNamespace(expected=dict(coverage=self.coverage))
        self.package=types.SimpleNamespace(recheck=Mock(),digest='d'*64)
        self.workers=dict(status='release-workers-restored',operationId=self.operation,runtimePins=self.pins,evidenceSha256='e'*64,
            actualUnitsVerified=True,legacyRetentionSuppressed=True)
        self.tasks=types.SimpleNamespace(context=self.c,authenticate=Mock(return_value=True),restore=Mock(return_value=self.workers),
            verify=Mock(return_value=True),verify_transition=Mock(return_value=True))
        self.exchange=types.SimpleNamespace(context=self.c,exported=False,authenticate=Mock(return_value=True),poll=Mock(return_value='pending'))
        self.patchers=[patch.object(P.G,'self_unit',return_value={'MainPID':str(os.getpid())}),
            patch.object(P.A,'systemd_identity',return_value=dict(MainPID='1234',InvocationID='f'*32,RuntimeMaxUSec='4h',User=P.A.SERVICE_USER,Restart='no',unitFilesSha256='d'*64)),
            patch.object(P.C,'peer_process',return_value=self.process),patch.object(P.C,'runtime_dropin',return_value=self.root/'absent-dropin')]
        for p in self.patchers:p.start()
        self.g=P.ProductionGuardian(self.c,self.package,self.actor,tasks=self.tasks,exchange=self.exchange)
        self.config=self.g.configure()
        self.folder=self.state/('launch0149-activation-'+self.operation);self.folder.mkdir(mode=0o700);os.chown(self.folder,1000,1000)
        self.plan=dict(actor={'id':self.actor},operationId=self.operation,schema=P.A.SCHEMA,planSha256='1'*64,
            nextPolicy=dict(daily={'total':30},reset={'hour':0,'timezone':'Asia/Shanghai'}))
        self.receipt=dict(planSha256='1'*64,actorId=self.actor,operationId=self.operation,policy=self.plan['nextPolicy'],publishedVersion=7)
        self.policy=dict(status='daily30-current-policy-verified',currentPolicyVerified=True,databaseWrites=0,operationId=self.operation,
            actorId=self.actor,schema=P.A.SCHEMA,planSha256='1'*64,receiptSha256=P.B.sha(P.B.canonical(self.receipt)),current={'policy':self.plan['nextPolicy'],'version':7})
        for name,value in {'plan.json':self.plan,'policy-response.json':dict(status='policy-applied',replayed=False,receipt=self.receipt),
            'before-workers.json':dict(policy=self.policy,journal={'coverage':self.coverage}),
            'before-open.json':dict(policy=self.policy,journal={'coverage':self.coverage}),
            'workers-dispatch.json':dict(operationId=self.operation),'workers.json':self.workers,
            'open-dispatch.json':dict(operationId=self.operation,databaseIds=ready['databaseIds'])}.items():self.write(name,value)
    def tearDown(self):
        for p in reversed(self.patchers):p.stop()
        self.tmp.cleanup()
    def write(self,name,value,*,uid=1000):
        path=self.folder/name;path.write_bytes(P.B.canonical(value));os.chown(path,uid,uid);path.chmod(0o400)
    def test_same_context_original_lease_and_exclusive_config(self):
        actual=self.g.prepare(self.config,self.package)
        self.assertIs(actual[0],self.c.lease);self.assertEqual(actual[1],self.config['selection'])
        self.assertEqual(json.loads((self.private/('guardian-config-'+self.operation+'.json')).read_bytes()),self.config)
        with self.assertRaisesRegex(ValueError,'PREPARE_ONCE'):self.g.prepare(self.config,self.package)
        with self.assertRaisesRegex(ValueError,'CONFIGURE_ONCE'):self.g.configure()
    def test_missing_or_foreign_adapter_refuses(self):
        for tasks,exchange in ((None,self.exchange),(self.tasks,None),(types.SimpleNamespace(context=object()),self.exchange)):
            with self.assertRaises(ValueError):P.ProductionGuardian(self.c,self.package,self.actor,tasks=tasks,exchange=exchange)
    def test_changed_context_lease_refuses(self):
        self.c.lease=object()
        with self.assertRaisesRegex(ValueError,'CONTEXT_CHANGED'):self.g.guard()
    def test_source_or_adapter_revocation_propagates(self):
        self.tasks.authenticate.return_value=False
        with self.assertRaisesRegex(ValueError,'ADAPTER_AUTHORITY'):self.g.guard()
    def test_start_gate_only_same_context_before_owner_creation(self):
        del self.c.owner_start;self.c.journal.snapshot.return_value={'revision':10};self.c.owner_package={'selection':{'rootProcess':P.K.process(os.getpid())}}
        self.assertTrue(self.g.authenticate_start(self.c))
        with self.assertRaisesRegex(ValueError,'START_SCOPE'):self.g.authenticate_start(object())
        self.c.owner_start=self.owner
        with self.assertRaisesRegex(ValueError,'START_PHASE'):self.g.authenticate_start(self.c)
    def test_actor_available_only_after_same_process_completion(self):
        self.assertEqual(self.g.release_configuration(self.process)['actor'],self.actor)
        with self.assertRaisesRegex(ValueError,'BUSINESS_INCOMPLETE'):self.g.release_configuration(dict(self.process,pid=111))
        self.owner.server.completed=None
        with self.assertRaisesRegex(ValueError,'BUSINESS_INCOMPLETE'):self.g.release_configuration(self.process)
    def test_changed_container_blocks_release_configuration(self):
        self.owner.resources.read_state.return_value['resources']['container']=dict(self.ids,api='0'*64)
        with self.assertRaisesRegex(ValueError,'CONTAINERS_CHANGED'):self.g.release_configuration(self.process)
    def test_restore_requires_bound_policy_and_real_task_readback(self):
        self.assertEqual(self.g.restore_workers(self.process),self.workers)
        self.tasks.verify.assert_called_once_with(self.workers)
        self.tasks.verify_transition.assert_called()
        self.assertTrue(self.g.authorize_open(self.process))
        with self.assertRaisesRegex(ValueError,'RESTORE_ONCE'):self.g.restore_workers(self.process)
    def test_restore_lost_ack_never_repeats(self):
        self.tasks.restore.side_effect=TimeoutError('test lost acknowledgement')
        with self.assertRaises(TimeoutError):self.g.restore_workers(self.process)
        with self.assertRaisesRegex(ValueError,'RESTORE_ONCE'):self.g.restore_workers(self.process)
        self.assertEqual(self.tasks.restore.call_count,1);self.assertIsNone(self.g.worker_proof)
    def test_worker_false_readback_does_not_open(self):
        self.tasks.verify.return_value=False
        with self.assertRaisesRegex(ValueError,'WORKERS_READBACK'):self.g.restore_workers(self.process)
        with self.assertRaisesRegex(ValueError,'WORKERS_REQUIRED'):self.g.authorize_open(self.process)
    def test_policy_drift_rejected_before_restoring_tasks(self):
        bad=copy.deepcopy(self.policy);bad['current']['version']=99
        self.write('before-workers.json',dict(policy=bad,journal={'coverage':self.coverage}))
        with self.assertRaisesRegex(ValueError,'POLICY_VERIFICATION'):self.g.restore_workers(self.process)
        self.tasks.restore.assert_not_called()
    def test_root_owned_owner_evidence_not_accepted(self):
        self.write('workers-dispatch.json',dict(operationId=self.operation),uid=0)
        with self.assertRaises(ValueError):self.g.restore_workers(self.process)
        self.tasks.restore.assert_not_called()
    def test_wrong_coverage_refuses_open(self):
        self.g.restore_workers(self.process)
        self.write('before-open.json',dict(policy=self.policy,journal={'coverage':{'id':'wrong'}}))
        with self.assertRaisesRegex(ValueError,'JOURNAL_COVERAGE'):self.g.authorize_open(self.process)
    def test_wrong_database_open_dispatch_refuses(self):
        self.g.restore_workers(self.process);self.write('open-dispatch.json',dict(operationId=self.operation,databaseIds={}))
        with self.assertRaisesRegex(ValueError,'OPEN_BINDING'):self.g.authorize_open(self.process)
    def test_no_unclaimed_runtime_dropin(self):
        (self.root/'absent-dropin').write_bytes(P.C.DROPIN_RAW)
        with self.assertRaisesRegex(ValueError,'UNAUTHORIZED_RUNTIME_DROPIN'):self.g.authenticate(self.config['selection'])
    def test_poll_keeps_both_channels_and_does_not_claim_signature(self):
        self.g.control=types.SimpleNamespace(listener=object(),guard=Mock());self.owner.server.completed=None
        with patch.object(P.select,'select',return_value=([self.owner.server.listener],[],[])):
            self.assertTrue(self.g.poll_maintenance())
        self.owner.server.serve_one.assert_called_once_with(advance_pending_receipt=self.g._advance_recovery)
        self.exchange.poll.assert_not_called()
        self.assertIsNone(self.owner.server.completed)
    def test_failed_channel_stops_before_exchange(self):
        self.owner.server.failed=True;self.g.control=types.SimpleNamespace(listener=object(),guard=Mock())
        with self.assertRaisesRegex(ValueError,'OWNER'):self.g.poll_maintenance()
        self.exchange.poll.assert_not_called()
    def test_completed_phase_stops_polling_recovery(self):
        self.g.control=types.SimpleNamespace(listener=object(),guard=Mock())
        with patch.object(P.select,'select',return_value=([],[],[])):self.assertTrue(self.g.poll_maintenance())
        self.exchange.poll.assert_not_called()
    def test_exchange_accepted_string_cannot_replace_signed_proof(self):
        self.g.control=types.SimpleNamespace(listener=object(),guard=Mock());self.owner.server.completed=None
        self.exchange.poll.return_value='accepted';self.c.backup_custody=types.SimpleNamespace(proof=None,receipt=b'fixture')
        self.owner.server.serve_one.side_effect = lambda *, advance_pending_receipt: advance_pending_receipt()
        with patch.object(P.select,'select',return_value=([self.owner.server.listener],[],[])):
            with self.assertRaisesRegex(ValueError,'RECOVERY_PROOF'):self.g.poll_maintenance()
    def test_runtime_acceptance_checks_report_before_lease_release(self):
        self.g.restore_workers(self.process)
        log=Mock();self.g.control=types.SimpleNamespace(log=log,grant_path=self.root/'grant',listener=Mock())
        routes=dict(status='all-required-routes-verified',originalGroups=list(P.F.HTTP.ROUTES),privateImagesChecked=10,
            internalTestAdmissionRetained=True,countsBefore=dict(ledgerRows=137,modelCalls=8,generationJobs=9),
            countsAfter=dict(ledgerRows=137,modelCalls=8,generationJobs=9),noModelOrGenerationDelta=True)
        verified=dict(databaseIds=self.owner.server.ready['databaseIds'],routes=routes,workers=self.workers)
        self.write('verified.json',verified);grant=P.B.canonical({'acceptanceSha256':P.B.sha(P.B.canonical(verified))})
        runtime=dict(status='same-process-runtime-handoff-verified',grantSha256=P.B.sha(grant),databaseIds=verified['databaseIds'],maintenanceWindowReleased=True,coldStartAuthorized=False)
        report=dict(format='ido-launch0149-release-result-v1',operationId=self.operation,ownerPid=self.process['pid'],runtimePins=self.pins,activation=verified,runtime=runtime,deploymentReady=False)
        path=self.state/('launch0149-release-'+self.operation+'.json');path.write_bytes(P.B.canonical(report));path.chmod(0o400);os.chown(path,1000,1000)
        self.assertTrue(self.g.acceptance_ready(self.g.control,{}))
        with patch.object(P.A,'root_grant',return_value=(grant,None)):
            self.assertTrue(self.g.verify_acceptance(self.g.control,dict(grantSha256=P.B.sha(grant))))
        log.write.assert_called_once();self.assertTrue(self.g.accepted)
    def test_opened_new_gate_only_after_this_control_dispatch(self):
        self.c.prefix=types.SimpleNamespace(gate=types.SimpleNamespace(check=Mock(return_value=True)))
        old=types.SimpleNamespace(verify=Mock(return_value=False));self.c.older=types.SimpleNamespace(modules={'linux-admission':old})
        self.assertTrue(self.g.owner_guard())
        self.gate.verify.return_value=True
        with self.assertRaisesRegex(ValueError,'NEW_GATE_UNAUTHORIZED'):self.g.owner_guard()
        self.g.control=types.SimpleNamespace(used={'open'});self.g.worker_proof=self.workers
        self.assertTrue(self.g.owner_guard())
        old.verify.return_value=True
        with self.assertRaisesRegex(ValueError,'OLD_GATE_OPEN'):self.g.owner_guard()
    def test_control_selection_rebinds_owner_guard(self):
        control=object.__new__(P.C.RootRuntimeControl);control.lease=self.c.lease;control.selection=self.config['selection'];control.listener=Mock()
        self.g.control_selected(control)
        self.assertEqual(self.owner.guard,self.g.owner_guard)
        self.assertTrue(self.owner.server.authenticate())
    def test_task_configuration_uses_live_lease_and_distinct_process_shapes(self):
        import production_background_tasks as T
        lock=self.private/'lock';fd=os.open(lock,os.O_RDWR|os.O_CREAT|os.O_EXCL,0o600)
        try:
            self.c.lease.fd=fd;self.c.newer.files={'ai-deployment-manifest.json':P.B.canonical(dict(apiSourceCommit='e'*40))}
            specs={r:dict(image='sha256:'+'d'*64,environment={'POSTGRES_USER':'fixture','POSTGRES_DB':r,'POSTGRES_PASSWORD':'MUST_NOT_BE_EXPORTED'}) for r in ('app-db','identity-db')}
            self.c.newer.modules['linux-docker']=types.SimpleNamespace(RUNTIME=types.SimpleNamespace(render_template=lambda *_:dict(compose={'services':specs})))
            tasks=object.__new__(T.BackgroundTasks);tasks.context=self.c;tasks.operation=self.operation;tasks.guardian=self.g.unit;tasks.root=self.private/'tasks'
            with patch.object(T.G,'self_unit',return_value={'InvocationID':'a'*32}):cfg=tasks._configuration(self.process)
            self.assertEqual(cfg['ownerProcess']['uid'],1000);self.assertEqual(cfg['guardianProcess']['uid'],0)
            self.assertEqual(cfg['lockIdentity'],[os.fstat(fd).st_dev,os.fstat(fd).st_ino]);self.assertNotIn('MUST_NOT_BE_EXPORTED',json.dumps(cfg))
            self.assertEqual(cfg['databases']['app-db']['database'],'app-db')
            with self.assertRaisesRegex(ValueError,'BUSINESS_REQUIRED'):tasks._configuration(self.channel_process)
        finally:os.close(fd)

    def test_absent_report_remains_pending(self):
        self.g.control=object();self.assertFalse(self.g.acceptance_ready(self.g.control,{}))

    def test_selected_channel_wraps_guard_without_wrapping_request_body(self):
        control=object.__new__(P.C.RootRuntimeControl)
        control.lease=self.c.lease;control.selection=self.config['selection'];control.listener=Mock()
        original=self.owner.server.guard;body=self.owner.server.serve_one
        self.g.control_selected(control)
        self.assertIs(self.g.original_channel_guard,original)
        self.assertEqual(self.owner.server.guard,self.g.channel_guard)
        self.assertIs(self.owner.server.serve_one,body)
        self.c.install.verify.reset_mock();self.c.newer.recheck.reset_mock()
        result=self.owner.server.guard()
        self.assertIs(result,original.return_value)
        self.assertEqual(self.c.install.verify.call_count,2)
        self.assertEqual(self.c.newer.recheck.call_count,2)
        self.assertIsNone(self.c._readonly_validation)

    def test_actual_authenticate_refuses_when_final_source_scan_fails(self):
        self.c.newer.recheck.reset_mock()
        self.c.newer.recheck.side_effect=[True,ValueError('TEST_FINAL_SOURCE_CHANGED')]
        with self.assertRaisesRegex(ValueError,'TEST_FINAL_SOURCE_CHANGED'):
            self.g.authenticate(self.config['selection'])
        self.assertIsNone(self.c._readonly_validation)


if __name__=='__main__':unittest.main(verbosity=2)
