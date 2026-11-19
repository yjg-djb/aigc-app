"""Explicit synthetic adapters for release wiring; real bytes/records retained."""
import copy
import io
import json
import os
from pathlib import Path
import tempfile
import types
import unittest
import uuid
from unittest.mock import MagicMock,Mock,patch

import maintenance_backup as B
import production_release_finish as F
import production_http_acceptance as H
import production_owner_v2 as V
import root_runtime_control as C
import test_release_activation as A


class WorkerReplyTests(unittest.TestCase):
    def setUp(self):
        self.client=object.__new__(C.Client)
        self.client.endpoint=MagicMock()
        self.client.endpoint.lstat.return_value=types.SimpleNamespace(st_dev=1,st_ino=2,st_mode=3,st_uid=0,st_gid=0)
        self.client.identity=(1,2,3,0,0)
        self.client.endpoint.__truediv__.return_value.lstat.return_value=types.SimpleNamespace(
            st_mode=C.stat.S_IFSOCK|0o660,st_uid=0,st_gid=1000)
        self.client.operation=str(uuid.uuid4())
        self.client.expires_at=1000
        self.channel=MagicMock()
        self.channel.__enter__.return_value=self.channel
        self.channel.getsockopt.return_value=C.struct.pack('3i',1,0,0)
        self.channel.send.side_effect=len
        self.now=100
        self.delay=90
        def reply(_):
            raw=self.channel.send.call_args.args[0]
            action=json.loads(raw)['action']
            status={'restore-workers':'release-workers-restored','open':'admission-opened','close':'admission-closed'}[action]
            self.now+=self.delay
            return b'',dict(requestSha256=B.sha(raw),result=dict(status=status))
        for ctx in (patch.object(C.socket,'socket',return_value=self.channel),patch.object(C,'receive',side_effect=reply),
                    patch.object(C.time,'monotonic',side_effect=lambda:self.now),patch.object(C.time,'time',side_effect=lambda:self.now)):
            ctx.start()
            self.addCleanup(ctx.stop)

    def test_observed_ninety_second_worker_reply_accepted_once(self):
        self.assertEqual(self.client.request('restore-workers')['status'],'release-workers-restored')
        self.assertEqual([c.args[0] for c in self.channel.settimeout.call_args_list],[30,30,180])
        self.channel.send.assert_called_once()

    def test_late_open_reply_rejected_at_lease_boundary(self):
        self.client.expires_at=self.now+self.delay
        with self.assertRaisesRegex(ValueError,'ROOT_CONTROL_REPLY_DEADLINE'):
            self.client.request('open')
        self.assertEqual(self.channel.settimeout.call_args.args,(self.delay,))
        self.channel.send.assert_called_once()

    def test_expired_lease_prevents_dispatch_but_allows_gate_close(self):
        self.client.expires_at=self.now
        with self.assertRaisesRegex(ValueError,'ROOT_CONTROL_REPLY_DEADLINE'):
            self.client.request('restore-workers')
        self.channel.send.assert_not_called()
        self.assertEqual(self.client.request('close')['status'],'admission-closed')
        self.channel.settimeout.assert_called_once_with(30)

    def test_late_reply_rejected_even_with_time_left_on_lease(self):
        self.delay=181
        with self.assertRaisesRegex(ValueError,'ROOT_CONTROL_REPLY_DEADLINE'):
            self.client.request('restore-workers')
        self.channel.send.assert_called_once()


class RootReleaseTests(unittest.TestCase):
    def setUp(self):
        self.op=str(uuid.uuid4());self.actor=str(uuid.uuid4());self.tmp=tempfile.TemporaryDirectory()
        self.log=B.Directory(self.tmp.name);self.addCleanup(self.log.close);self.addCleanup(self.tmp.cleanup)
        self.c=object.__new__(C.RootRuntimeControl)
        self.c.selection=dict(operationId=self.op,runtimePins={'manifest':'a'*64,'template':'b'*64})
        self.c.peer=Mock(return_value=({'pid':123},{}));self.c.guard=Mock();self.c.log=self.log
        self.c.used=set();self.c.process=None;self.c.prepared=None;self.c.granted=False;self.c.gate=types.SimpleNamespace(verify=lambda:False)
        self.c.release_config=None;self.c.workers=None
        self.config=dict(status='release-configuration',operationId=self.op,actor=self.actor,reason=F.REASON)
        self.workers=dict(status='release-workers-restored',operationId=self.op,runtimePins=self.c.selection['runtimePins'],
            evidenceSha256='e'*64,actualUnitsVerified=True,legacyRetentionSuppressed=True)
        self.c.release_configuration=Mock(return_value=self.config);self.c.restore_workers=Mock(return_value=self.workers)
    def call(self,action):return self.c.dispatch(None,dict(format=C.FORMAT,operationId=self.op,action=action,payload=None))
    def test_real_once_only_records_before_callback_and_open_requires_restoration(self):
        def restore(_):
            self.assertTrue((Path(self.tmp.name)/'restore-workers-attempt.json').exists());return self.workers
        self.c.restore_workers.side_effect=restore
        self.assertEqual(self.call('release-config'),self.config)
        self.assertEqual(self.call('restore-workers'),self.workers)
        self.assertEqual(json.loads(self.log.read('workers-restored.json',65536)),self.workers)
        with self.assertRaisesRegex(ValueError,'NO_REPLAY'):self.call('restore-workers')
        self.c.restore_workers.assert_called_once()
    def test_no_restoration_before_configuration(self):
        with self.assertRaisesRegex(ValueError,'WORKERS_PHASE'):self.call('restore-workers')
        self.c.restore_workers.assert_not_called()
    def test_no_configuration_adapter_refuses(self):
        self.c.release_configuration=None
        with self.assertRaisesRegex(ValueError,'RELEASE_PHASE'):self.call('release-config')
    def test_open_without_workers_refused(self):
        self.call('release-config')
        with self.assertRaisesRegex(ValueError,'WORKERS_REQUIRED'):self.call('open')
    def test_empty_or_wrong_operation_worker_receipt_refused(self):
        self.call('release-config');self.c.restore_workers.return_value={'evidenceSha256':'e'*64}
        with self.assertRaisesRegex(ValueError,'WORKERS'):self.call('restore-workers')
        self.assertIsNone(self.c.workers)
    def test_restoration_lost_reply_not_replayed(self):
        self.call('release-config');self.c.restore_workers.side_effect=TimeoutError('LOST_ACK')
        with self.assertRaises(TimeoutError):self.call('restore-workers')
        with self.assertRaisesRegex(ValueError,'NO_REPLAY'):self.call('restore-workers')
        self.c.restore_workers.assert_called_once();self.assertIsNone(self.c.workers)
    def test_invalid_actor_never_reaches_workers(self):
        self.config['actor']='not-an-admin-id'
        with self.assertRaises(ValueError):self.call('release-config')
        self.c.restore_workers.assert_not_called()
    def test_guard_revoked_after_restore_does_not_confirm(self):
        self.call('release-config');self.c.guard.side_effect=[None,ValueError('REVOKED')]
        with self.assertRaisesRegex(ValueError,'REVOKED'):self.call('restore-workers')
        self.assertIsNone(self.c.workers)
        self.assertFalse((Path(self.tmp.name)/'workers-restored.json').exists())


class FinishTests(unittest.TestCase):
    def setUp(self):
        self.f=A.ActivationTests();self.f.setUp();self.addCleanup(self.f.tearDown)
        self.owner=self.f.owner;self.op=self.owner.phase.operation
        self.owner.inputs.pins=dict(manifest='a'*64,template='b'*64)
        self.owner.phase.value['containers']={r:dict(id=i) for r,i in self.f.ids.items()}
        self.owner.plan['compose']['services']['api']['image']='sha256:'+'1'*64
        self.owner.journal.snapshot={'fixture':'state'}
        self.business=dict(sameOwner=True,migration=dict(operationId=self.op,databaseIds=self.f.ids,
            result=dict(identity={'database':'fixture'})))
        out=B.Directory(self.f.path,fresh=False)
        try:out.write('launch0149-business-'+self.op+'.json',B.canonical(dict(result=self.business)))
        finally:out.close()
        sources={'daily30-control.mjs':b'policy-source','sealed-route-checks.py':b'route-source'}
        self.cont=types.SimpleNamespace(package=types.SimpleNamespace(recheck=Mock(),sources=sources,
            raw=B.canonical(dict(sources={n:dict(sha256=B.sha(b)) for n,b in sources.items()}))),release_root=None)
        self.worker=dict(status='release-workers-restored',operationId=self.op,runtimePins=self.owner.inputs.pins,
            evidenceSha256='e'*64,actualUnitsVerified=True,legacyRetentionSuppressed=True)
        self.root=types.SimpleNamespace(request=Mock(side_effect=self.request),close_admission=lambda _:self.f.kw['close_gate'](),
            handoff=Mock(return_value={'status':'same-process-runtime-handoff-verified'}))
        self.engine=types.SimpleNamespace(command=Mock(),DOCKER=['docker'])
        self.counts=dict(modelCalls=23,generationJobs=19,ledgerRows=137)
        self.route=types.SimpleNamespace(run=Mock(return_value=dict(status='all-required-routes-verified',originalGroups=list(H.ROUTES),privateImagesChecked=10)))
        self.patches=[patch.object(F.ROOT,'Client',return_value=self.root),patch.object(F.A,'transport',side_effect=lambda *a:self.f.kw['execute'](a[-2],a[-1])),
            patch.object(F,'live_journal',side_effect=lambda *_:self.f.journal),patch.object(F,'counts',return_value=self.counts),
            patch.object(F.HTTP,'Acceptance',return_value=self.route)]
        for p in self.patches:p.start();self.addCleanup(p.stop)
    def request(self,action):
        if action=='release-config':return dict(status='release-configuration',operationId=self.op,actor=self.f.actor,reason=F.REASON)
        if action=='restore-workers':return self.worker
        if action=='open':self.f.kw['open_gate']();return {'status':'admission-opened'}
        raise AssertionError(action)
    def run_finish(self):return F.finish(self.cont,self.owner,self.engine,self.business)
    def test_same_owner_policy_http_then_runtime_and_report(self):
        result=self.run_finish()
        self.assertTrue(result['activation']['routes']['noModelOrGenerationDelta'])
        self.assertEqual(result['activation']['routes']['countsBefore']['modelCalls'],23)
        self.assertEqual(self.f.events.count('apply'),1);self.root.handoff.assert_called_once_with(self.owner)
        record=json.loads((self.f.path/('launch0149-release-'+self.op+'.json')).read_bytes())
        self.assertEqual(record['ownerPid'],os.getpid());self.assertFalse(record['deploymentReady'])
    def test_missing_worker_proof_closes_and_stops_without_open(self):
        self.worker.clear()
        with self.assertRaises(F.A.ActivationFailure):self.run_finish()
        self.assertNotIn('open',self.f.events);self.root.handoff.assert_not_called()
        self.assertIn('stop',self.f.events)
    def test_http_failure_closes_before_stop_and_no_handoff(self):
        self.route.run.side_effect=ValueError('RELEASE_HTTP_PRIVATE_IMAGE_ACCEPTANCE_FAILED')
        with self.assertRaises(F.A.ActivationFailure):self.run_finish()
        self.assertLess(self.f.events.index('close'),self.f.events.index('stop'));self.root.handoff.assert_not_called()
    def test_policy_lost_ack_does_not_open_or_republish(self):
        self.f.fail='apply'
        with self.assertRaises(F.A.ActivationFailure):self.run_finish()
        self.assertEqual(self.f.events.count('apply'),1);self.assertNotIn('open',self.f.events)
        self.root.handoff.assert_not_called()
    def test_model_count_delta_rejects_acceptance(self):
        with patch.object(F,'counts',side_effect=[self.counts,dict(self.counts,modelCalls=24)]):
            with self.assertRaisesRegex(F.A.ActivationFailure,'HTTP_CREATED_WORK'):self.run_finish()
        self.root.handoff.assert_not_called()
    def test_source_pin_failure_precedes_policy(self):
        self.cont.package.sources['daily30-control.mjs']=b'changed'
        with self.assertRaisesRegex(ValueError,'SOURCE_PIN'):self.run_finish()
        self.assertEqual(self.f.events,[])
    def test_root_controller_required_before_first_journal_write(self):
        context=types.SimpleNamespace(owner_package={'sources':{'capsule.json':b'{"format":"ido-launch0149-owner-entry-v2"}'}})
        import production_journal_recovery as J
        with patch.object(J,'prepare') as initialize:
            with self.assertRaisesRegex(ValueError,'RELEASE_CONTROLLER_REQUIRED'):
                V.prepare_start(context,b'',None,None,authenticate_release=lambda _:False)
        initialize.assert_not_called()


class LiveJournalTests(unittest.TestCase):
    def test_selected_api_check_and_readonly_counts(self):
        f=A.ActivationTests();f.setUp();self.addCleanup(f.tearDown)
        owner=f.owner;owner.external_guard=Mock();owner.journal.snapshot={'resources':{'container':{'api':'d'*64}}}
        owner.inputs.files={'operations/deletion-journal-control.mjs':b'// reviewed helper'}
        owner.plan['compose']['services']['app-db']={'environment':{'POSTGRES_USER':'fixture','POSTGRES_DB':'fixture'}}
        answers=[B.canonical(dict(status='deletion-journal-verified',initialized=False,keyIncluded=False,**f.journal)),
            B.canonical(dict(modelCalls=9,generationJobs=7,ledgerRows=137))]
        engine=types.SimpleNamespace(DOCKER=['docker'],command=Mock(side_effect=answers))
        self.assertEqual(F.live_journal(owner,engine),f.journal)
        self.assertEqual(F.counts(owner,engine)['modelCalls'],9)
        first=engine.command.call_args_list[0].args[0]
        self.assertEqual(first[:6],['docker','container','exec','--user','1000:1000','d'*64])
        self.assertIn('controlJournal("--check")',first[-1]);self.assertNotIn('--initialize-baseline',first[-1])
        self.assertIn('BEGIN READ ONLY',engine.command.call_args_list[1].args[0][-1])


class HttpProgressTests(unittest.TestCase):
    def test_only_a_completed_route_group_triggers_due_health_check(self):
        source=(Path(H.__file__).parent/'control-source-inputs/sealed-route-checks.py').read_bytes()
        owner=Mock()
        owner.gate.verify.return_value=True
        owner.plan={'compose':{'services':{'api':{'environment':{'APP_RELEASE_SHA':'test'}}}}}
        http=H.Acceptance(owner,source,B.sha(source))
        done=[]
        def first(host):done.append('verified')
        def second(host):raise ValueError('ROUTE_REFUSED')
        http.methods[H.ROUTES[0]]=first
        http.methods[H.ROUTES[1]]=second
        with patch.object(H.time,'monotonic',side_effect=[10,60,61]),self.assertRaisesRegex(ValueError,'ROUTE_REFUSED'):
            http.run()
        self.assertEqual(done,['verified'])
        owner.check.assert_called_once_with()

    def test_fast_group_skips_duplicate_check_and_failed_health_does_not_advance(self):
        http=object.__new__(H.Acceptance);http.owner=Mock();http.last_health_check=100
        http.owner.check.side_effect=ValueError('SERVICE_UNHEALTHY')
        with patch.object(H.time,'monotonic',side_effect=[144,145]):
            http.verified_progress()
            http.owner.check.assert_not_called()
            with self.assertRaisesRegex(ValueError,'SERVICE_UNHEALTHY'):http.verified_progress()
        self.assertEqual(http.last_health_check,100)


class SourceTests(unittest.TestCase):
    def test_original_methods_are_selected_without_running_cli(self):
        source=(Path(H.__file__).parent/'control-source-inputs/sealed-route-checks.py').read_bytes()
        value=H.Acceptance(object(),source,B.sha(source));self.assertEqual(set(value.methods),set(H.ROUTES))
        with self.assertRaisesRegex(ValueError,'SOURCE_PIN'):H.Acceptance(object(),source,'0'*64)
    def test_missing_method_rejected_before_any_request(self):
        raw=b'def host_class():\n class Host: pass\n'
        with self.assertRaisesRegex(ValueError,'METHOD_SET'):H.Acceptance(object(),raw,B.sha(raw))
    def test_crlf_header_injection_rejected_before_network(self):
        value=object.__new__(H.Acceptance)
        with self.assertRaisesRegex(ValueError,'HEADERS'):
            value.request('GET','/api/health',{'Authorization':'value\r\ninjected:true'})
    def test_unbounded_or_other_host_path_rejected(self):
        value=object.__new__(H.Acceptance)
        for path in ('https://example.com','//other.invalid','/api/x\r\n'):
            with self.assertRaisesRegex(ValueError,'REQUEST'):value.request('GET',path)


if __name__=='__main__':unittest.main(verbosity=2)
