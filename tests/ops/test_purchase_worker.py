"""Purchase dispatch claims with synthetic daemon/host facts; no live deployment."""
import copy
import importlib.util
import json
from pathlib import Path
import tempfile
import types
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('purchase_worker', Path(__file__).parents[2] / 'ops/designer-orders/purchase-worker.py')
W = importlib.util.module_from_spec(spec)
spec.loader.exec_module(W)


class PurchaseWorkerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.plan = dict(executionId='a'*32, databaseIdentity='b'*64, deliverySha256='c'*64,
                         image='sha256:'+'d'*64, backupSha256='e'*64,
                         configurationSha256='f'*64, restoreReceiptSha256='e'*64)
        self.sha = W.HOST.plan_sha(self.plan)
        self.entry = None
        self.held = self.allowed = self.sources_valid = True
        self.created = self.started = self.secrets = 0
        self.cid = '1'*64
        self.exists = False
        self.state = dict(Status='created', Running=False, Restarting=False, Paused=False, ExitCode=0)
        self.common = types.SimpleNamespace(ID=self.plan['executionId'], PRIVATE=Path(self.temp.name),
            canonical=lambda value: json.dumps(value, sort_keys=True, separators=(',', ':')).encode(),
            read=lambda path, mode: path.read_bytes(), write_new=lambda path, raw, mode: path.write_bytes(raw),
            inspect=lambda kind, key: dict(Id=self.plan['image'], Config=dict(Labels={}, Env=['PATH=/usr/bin'])),
            docker=self.docker)
        def cas(before, after):
            self.assertTrue(self.held)
            self.assertEqual(self.entry, before)
            self.entry = copy.deepcopy(after)
        self.journal = types.SimpleNamespace(plan_sha=self.sha, assert_lease=lambda:self.held,
                                              read=lambda:copy.deepcopy(self.entry), compare_and_set=cas)
        self.patch = patch.object(W, 'container_state', lambda *_: copy.deepcopy(self.state))
        self.patch.start(); self.addCleanup(self.patch.stop)
        self.worker = self.make()

    def docker(self, args, **kwargs):
        if args[:2] == ['container', 'ls']:
            return (self.cid if self.exists else '').encode()
        if args[:2] == ['container', 'create']:
            self.assertFalse(self.exists); self.exists = True; self.created += 1
            return self.cid.encode()
        raise AssertionError(args)

    def make(self, plan=None):
        return W.PurchaseWorker(self.common, self.journal, plan or self.plan,
            dict(containerId='2'*64, user='synthetic', database='app_test'),
            str(Path(self.temp.name).resolve()), lambda:self.sources_valid, lambda:self.allowed)

    def target(self):
        return dict(state='target', databaseIdentity=self.plan['databaseIdentity'], admissionOpened=False)

    def credentials(self):
        self.secrets += 1
        return types.SimpleNamespace(execution_id=self.plan['executionId'], close=lambda:None)

    def completed(self, common, binding, journal, evidence, guard, reconcile, secret):
        self.started += 1; self.state.update(Status='exited', Running=False)
        self.entry = dict(planSha256=self.sha, stage='purchase-complete')
        self.assertTrue(guard()); self.assertTrue(reconcile(0, True))
        return dict(status='purchase-complete', admissionOpened=False)

    def test_purchase_plan_namespace_and_no_secret_persisted(self):
        binding = self.worker.ensure()
        self.assertEqual(binding['command'][0], '/app/ops/designer-orders/purchase-entry.ts')
        self.assertEqual(json.loads(binding['command'][1]), self.plan)
        self.assertEqual(binding['labels']['io.ido.purchase-migration.plan'], self.sha)
        self.assertEqual(binding['name'], 'ido-purchase-migration-' + self.plan['executionId'])
        self.assertEqual(self.secrets, 0)
        self.assertFalse(any(p.name.startswith('designer-worker-') for p in self.common.PRIVATE.iterdir()))

    def test_legacy_plan_and_changed_configuration_refused_before_create(self):
        for key in ['configurationSha256', 'restoreReceiptSha256']:
            plan = {k:v for k,v in self.plan.items() if k != key}
            with self.assertRaises(ValueError): self.make(plan)
        with self.assertRaises(ValueError): self.make(dict(self.plan, configurationSha256='0'*64))
        self.assertEqual(self.created, 0)

    def test_source_or_lease_or_window_loss_prevents_create(self):
        for attribute in ['sources_valid', 'held', 'allowed']:
            setattr(self, attribute, False)
            with self.assertRaises(ValueError): self.worker.ensure()
            setattr(self, attribute, True)
        self.assertEqual(self.created, 0)

    def test_create_reply_loss_recovers_same_never_started_container(self):
        original = self.common.docker
        def lost(args, **kwargs):
            result = original(args, **kwargs)
            if args[:2] == ['container', 'create']: raise OSError('synthetic lost create reply')
            return result
        self.common.docker = lost
        with self.assertRaises(OSError): self.worker.ensure()
        self.common.docker = original
        self.assertEqual(self.make().ensure()['containerId'], self.cid)
        self.assertEqual(self.created, 1)

    def test_unclaimed_named_container_is_never_adopted(self):
        self.exists = True
        with self.assertRaises(ValueError): self.worker.ensure()

    def test_only_one_dispatch_and_completed_replay_needs_fresh_target(self):
        with patch.object(W, 'run_verified_container', side_effect=self.completed):
            self.worker.run_once(lambda:None, self.target, self.credentials)
            self.make().run_once(lambda:None, self.target, self.credentials)
            with self.assertRaises(ValueError):
                self.make().run_once(lambda:None, lambda:dict(self.target(), state='source'), self.credentials)
        self.assertEqual((self.created, self.started, self.secrets), (1, 1, 1))

    def test_claim_before_start_failure_cannot_redispatch(self):
        with patch.object(W, 'run_verified_container', side_effect=OSError('synthetic lost dispatch reply')):
            with self.assertRaises(OSError): self.worker.run_once(lambda:None, self.target, self.credentials)
        with patch.object(W, 'run_verified_container') as run:
            with self.assertRaises(ValueError): self.make().run_once(lambda:None, self.target, self.credentials)
            run.assert_not_called()
        self.assertEqual(self.secrets, 1)

    def test_old_ledger_outcome_and_non_boolean_admission_are_not_purchase_success(self):
        self.assertFalse(self.worker.target(dict(self.target(), schema='0138_designer_order_intents')))
        self.assertFalse(self.worker.target(dict(self.target(), admissionOpened=0)))
        self.assertFalse(self.worker.target(dict(self.target(), databaseIdentity='0'*64)))

    def test_claim_recovery_updates_only_same_purchase_intent(self):
        self.worker.ensure()
        self.worker.record('dispatch', dict(format='ido-purchase-worker-dispatch-v1', binding=self.worker.binding))
        self.entry = dict(planSha256=self.sha, stage='purchase-intent')
        self.state.update(Status='exited')
        with patch.object(W, 'recover_verified_container', return_value={'outcome':self.target()}):
            result = self.make().recover(lambda:None, self.target)
        self.assertEqual(result, dict(status='purchase-complete', admissionOpened=False))
        self.assertEqual(self.entry['stage'], 'purchase-complete')
        self.assertEqual(self.started, 0)

    def test_unowned_target_cannot_fabricate_completed_journal(self):
        self.worker.ensure()
        self.worker.record('dispatch', dict(format='ido-purchase-worker-dispatch-v1', binding=self.worker.binding))
        with patch.object(W, 'recover_verified_container', return_value={'outcome':self.target()}):
            with self.assertRaises(ValueError): self.make().recover(lambda:None, self.target)
        self.assertIsNone(self.entry)


if __name__ == '__main__': unittest.main()
