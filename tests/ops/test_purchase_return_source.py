"""Original recovery boundaries with explicit synthetic Docker/SQL fixtures."""
import copy
import types
import unittest
import test_purchase_return_unstarted as U

T = U.T
R = T.A.load('purchase-return-source')


class SourceReturnTests(U.UnstartedTests):
    def setUp(self):
        super().setUp()
        binding = self.s.read(self.C.PRIVATE/'purchase-worker-binding.json')
        self.C.write_new(self.C.PRIVATE/'purchase-worker-dispatch.json', self.C.canonical(dict(
            format='ido-purchase-worker-dispatch-v1', binding=binding)), 0o400)
        self.containers[self.cid]['State'].update(Status='exited', ExitCode=1,
            StartedAt='2026-10-06T09:19:46Z', FinishedAt='2026-10-06T09:19:57Z')
        self.original_records = {p.name:p.read_bytes() for p in self.C.PRIVATE.glob('*.json')}
        self.outcome = 'source'; self.probes = 0
        self.context.credentials = lambda: None  # Readback fixture never decrypts.
        def reader(worker, source, credentials):
            def read():
                worker.check()
                self.assertEqual(source('app-db')['containerId'], '7'*64)
                self.probes += 1
                if self.outcome == 'error': raise TimeoutError('fixture SQL unavailable')
                return dict(state=self.outcome, databaseIdentity=worker.plan['databaseIdentity'], admissionOpened=False)
            return read
        self.patch(T.A.P.F.R, 'PurchaseReadback', reader)

    def returning(self):
        value = R.recovery_class(T.A)(self.context, self.s.directory, self.messages.append)
        def ready(which, opened):
            self.assertEqual(which, 'before'); self.assertTrue(self.fixture.running)
            self.assertEqual(self.fixture.runtime.gate.verify(), opened)
            if not self.health_ok: raise ValueError('fixture-unhealthy')
            return True
        value.health = types.SimpleNamespace(verify_ready=ready)
        return value

    def test_source_readback_precedes_release_and_records_stay_unchanged(self):
        result = self.returning().run()
        self.assertEqual(self.probes, 1)
        self.assertEqual(result['recoveryKind'], 'failed-worker-source-database-verified')
        self.assertTrue(result['admissionOpened']); self.assertFalse(result['purchaseInstalled'])
        self.assertEqual(self.mutations[0], ('rm', self.cid))
        self.assertTrue(all((self.C.PRIVATE/n).read_bytes()==raw for n,raw in self.original_records.items()))
        self.assertEqual(self.returning().run(), result)
        self.assertEqual(self.mutations.count('start'), 1)

    def test_target_partial_or_unavailable_readback_never_releases(self):
        for state in ('target', 'unknown', 'error'):
            self.outcome = state
            with self.assertRaises((ValueError, TimeoutError)): self.returning().run()
            self.assertEqual(self.mutations, [])
            self.assertFalse((self.C.PRIVATE/'purchase-failed-source-return-intent.json').exists())

    def test_running_or_restarted_worker_refuses(self):
        original = copy.deepcopy(self.containers[self.cid])
        for field, value in (('Running', True), ('ExitCode', 0), ('OOMKilled', True)):
            self.containers[self.cid]['State'][field] = value
            with self.assertRaises(ValueError): self.returning()
            self.containers[self.cid] = copy.deepcopy(original)
        self.containers[self.cid]['RestartCount'] = 1
        with self.assertRaises(ValueError): self.returning()
        self.assertEqual(self.mutations, [])

    def test_changed_dispatch_or_new_journal_refuses(self):
        path = self.C.PRIVATE/'purchase-worker-dispatch.json'; raw = path.read_bytes()
        path.write_bytes(b'{}')
        with self.assertRaises(ValueError): self.returning()
        path.write_bytes(raw)
        sha = self.s.flow.frozen()['planSha256']
        self.context.journal = T.A.I.J.PurchaseJournal(self.C, self.context.progress, **T.A.I.BASELINE, plan_sha256=sha)
        self.context.journal.compare_and_set(None, dict(planSha256=sha, stage='purchase-intent'))
        with self.assertRaises(ValueError): self.returning()
        self.assertEqual(self.mutations, [])

    def test_lost_remove_reply_resumes_without_repeating_installation(self):
        self.fail_after_remove = True
        with self.assertRaises(TimeoutError): self.returning().run()
        self.assertTrue(self.returning().run()['admissionOpened'])
        self.assertEqual(self.mutations.count(('rm', self.cid)), 1)
        self.assertEqual(self.probes, 1)

    def test_source_change_on_existing_intent_refuses(self):
        value = self.returning()
        self.C.write_new(value.path('failed-source-return-intent'), self.C.canonical(value.return_proof), 0o400)
        self.outcome = 'target'
        with self.assertRaises(ValueError): value.run()
        self.assertEqual(self.mutations, [])

    def test_foreign_worker_and_changed_second_database_refuse(self):
        self.containers['c'*64] = copy.deepcopy(self.containers[self.cid])
        self.containers['c'*64]['Id'] = 'c'*64
        with self.assertRaises(ValueError): self.returning()
        del self.containers['c'*64]
        self.containers['8'*64]['Config']['Cmd'] = ['foreign']
        with self.assertRaises(ValueError): self.returning().run()
        self.assertEqual(self.mutations, [])

    def test_health_failure_keeps_access_closed(self):
        self.health_ok = False
        with self.assertRaises(ValueError): self.returning().run()
        self.assertFalse(self.fixture.runtime.gate.verify())
        self.health_ok = True
        self.assertTrue(self.returning().run()['admissionOpened'])
        self.assertEqual(self.mutations.count('start'), 1)


for name in dir(U.UnstartedTests):
    if name.startswith('test_') and name not in SourceReturnTests.__dict__: setattr(SourceReturnTests, name, None)

if __name__ == '__main__': unittest.main()
