"""Real recovery/lease/worker validators with explicit isolated daemon fixtures."""
import types
import unittest
import test_purchase_abort_before_install as T

R = T.A.load('purchase-return-unstarted')


class UnstartedTests(T.ReturnTests):
    def setUp(self):
        super().setUp()
        self.freeze()
        receipt = dict(fixture='existing-sealed-backup')
        frozen = self.s.flow.frozen()
        frozen['plan']['backupSha256'] = frozen['plan']['restoreReceiptSha256'] = T.A.P.F.B.digest(receipt)
        frozen['planSha256'] = T.A.P.F.H.plan_sha(frozen['plan'])
        self.s.flow.path.write_bytes(self.C.canonical(frozen))
        self.C.write_new(self.C.PRIVATE/'purchase-backup-complete.json', self.C.canonical(dict(
            boundary=self.s.read(self.C.PRIVATE/'purchase-backup-intent.json'), receipt=receipt)), 0o400)
        self.cid = self.helper()
        (self.C.PRIVATE/'purchase-worker-dispatch.json').unlink()
        self.containers[self.cid]['State'] = dict(self.state('created'),
            StartedAt='0001-01-01T00:00:00Z', FinishedAt='0001-01-01T00:00:00Z')
        self.containers[self.cid]['RestartCount'] = 0
        self.fixture.now.update(uptime=3000, wall=3900)
        self.original_records = {p.name:p.read_bytes() for p in self.C.PRIVATE.glob('*.json')}

    def returning(self):
        value = R.recovery_class(T.A)(self.context, self.s.directory, self.messages.append)
        def ready(which, opened):
            self.assertEqual(which, 'before'); self.assertTrue(self.fixture.running)
            self.assertEqual(self.fixture.runtime.gate.verify(), opened)
            if not self.health_ok: raise ValueError('fixture-unhealthy')
            return True
        value.health = types.SimpleNamespace(verify_ready=ready)
        return value

    def test_expired_never_started_return_preserves_plan_backup_and_progress(self):
        result = self.returning().run()
        self.assertTrue(result['admissionOpened']); self.assertFalse(result['purchaseInstalled'])
        self.assertFalse(result['installationWindowRenewed'])
        self.assertEqual(self.mutations[0], ('rm', self.cid))
        self.assertEqual(self.mutations.count('start'), 1)
        self.assertTrue(all((self.C.PRIVATE/n).read_bytes()==raw for n,raw in self.original_records.items()))
        self.assertEqual(self.returning().run(), result)
        self.assertEqual(self.mutations.count('start'), 1)

    def test_dispatch_and_started_timestamp_refuse_without_mutation(self):
        path = self.C.PRIVATE/'purchase-worker-dispatch.json'; self.C.write_new(path,b'{}',0o400)
        with self.assertRaisesRegex(ValueError, 'INSTALLATION_MAY_HAVE_STARTED'): self.returning()
        path.unlink()
        self.containers[self.cid]['State']['StartedAt'] = '2026-10-06T08:00:00Z'
        with self.assertRaisesRegex(ValueError, 'NOT_NEVER_STARTED'): self.returning()
        self.assertEqual(self.mutations, [])

    def test_lost_worker_remove_reply_resumes_same_claim(self):
        self.fail_after_remove = True
        with self.assertRaises(TimeoutError): self.returning().run()
        self.assertFalse(self.fixture.running)
        self.assertTrue(self.returning().run()['admissionOpened'])
        self.assertEqual(self.mutations.count(('rm', self.cid)), 1)

    def test_missing_worker_without_prior_recovery_claim_refuses(self):
        del self.containers[self.cid]
        with self.assertRaisesRegex(ValueError, 'WORKER_DISAPPEARED'): self.returning()
        self.assertEqual(self.mutations, [])

    def test_changed_worker_command_refuses(self):
        self.containers[self.cid]['Config']['Cmd'] = ['foreign']
        with self.assertRaises(ValueError): self.returning()
        self.assertEqual(self.mutations, [])

    def test_changed_backup_binding_refuses(self):
        path = self.C.PRIVATE/'purchase-backup-complete.json'
        value = self.s.read(path); value['receipt']['fixture']='changed'; path.write_bytes(self.C.canonical(value))
        with self.assertRaises(ValueError): self.returning()
        self.assertEqual(self.mutations, [])

    def test_second_database_mismatch_refuses_before_removal(self):
        self.containers['8'*64]['Config']['Cmd']=['foreign']
        with self.assertRaises(ValueError): self.returning().run()
        self.assertEqual(self.mutations, [])

    def test_unhealthy_original_service_keeps_access_closed(self):
        self.health_ok=False
        with self.assertRaisesRegex(ValueError,'fixture-unhealthy'): self.returning().run()
        self.assertFalse(self.fixture.runtime.gate.verify()); self.assertEqual(self.mutations.count('start'),1)
        self.health_ok=True
        self.assertTrue(self.returning().run()['admissionOpened'])
        self.assertEqual(self.mutations.count('start'),1)


for name in dir(T.ReturnTests):
    if name.startswith('test_') and name not in UnstartedTests.__dict__: setattr(UnstartedTests,name,None)

if __name__=='__main__': unittest.main()
