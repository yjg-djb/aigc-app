"""Actual execute/Flow/Progress/proof dispatch; DB and service executors are fixtures.

This verifies orchestration, not a live-host or business acceptance result.
"""
import hashlib
import json
import types
import unittest
import test_designer_host_entry as H

F = H.F


class HostDispatchTests(unittest.TestCase):
    new_flow = H.HostEntryTests.new_flow
    tearDown = H.HostEntryTests.tearDown
    backup = F.MaintenanceFlowTests.backup

    def setUp(self):
        H.HostEntryTests.setUp(self)
        self.dispatches, self.lock_fds = [], []
        self.context['backup'] = object()  # Archive execution boundary below is explicit.
        self.interrupt_migration = False
        self.verifier.ROOT = self.root
        old_root = '/srv/ido-mobile-candidate-v1/order-expiry-20260921-v1/'
        files = {'release/' + self.common.ID + '/service-start.sh': b'# fixture startup',
                 'runtime/linux-start.py': b'Attachment = object\n'}
        self.context['runtimes']['after']['manifest']['files'] = {
            key: dict(bytes=len(value), sha256=hashlib.sha256(value).hexdigest()) for key, value in files.items()}
        self.context['runtimes']['after']['template'] = {'fixture': 'old-template'}
        read = self.common.read
        self.common.read = lambda path, *args, **kwargs: (files[str(path)[len(old_root):]]
            if str(path).startswith(old_root) else read(path, *args, **kwargs))
        self.common.credentials = lambda: self.fail('Dispatch fixture must not decrypt credentials')
        self.loaded['host-key'] = types.SimpleNamespace(HostKey=lambda C: object())
        self.loaded['transition-worker'].StateTransitionWorker = lambda C, fd, state: object()
        # Use the real old stop observation; no fixture can declare writers stopped.
        self.loaded['flow'].S.TransitionStopGuard = lambda ctx, progress, *args: F.FLOW.S.RuntimeStopGuard(ctx, progress)
        self.loaded['flow'].J = F.FLOW.J
        test = self

        class Resource:
            def __init__(self, C, observer, *args):
                test.assertIs(C, test.common)
                self.C, self.observer = C, observer
                self.sources = {}
            def reopen(self):
                test.dispatches.append('reopen')
                self.observer.assert_lease()
                return object()
            def close(self):
                test.dispatches.append('close-resource')
        self.loaded['flow'].D = types.SimpleNamespace(DatabaseTakeover=Resource)

        class Flow(F.FLOW.MaintenanceFlow):
            def __init__(self, *args, **kwargs):
                super().__init__(*args, **kwargs)
                test.flow = self
                test.lock_fds.append(self.progress.fd)
            def prepare_with_takeover(self, *args, observer, **kwargs):
                test.dispatches.append('takeover')
                plan, journal, evidence = self.prepare_migration(test.backup)
                return plan, journal, evidence, Resource(self.C, observer), object()
            def migrate_with_worker(self, resources, *args, recover=False):
                test.dispatches.append('recover-migration' if recover else 'migration')
                self.guard('migration')
                self.stop_guard.verify()
                journal = self.journal(self.read(self.frozen))
                entry = journal.read()
                if entry is None:
                    journal.compare_and_set(None, dict(planSha256=journal.plan_sha, stage='migration-intent'))
                path = self.C.PRIVATE / 'designer-worker-dispatch.json'
                if not path.exists():
                    self.C.write_new(path, b'{"fixture":"dispatch"}', 0o400)
                if test.interrupt_migration:
                    raise OSError('FIXTURE_WORKER_INTERRUPTED')
                entry = journal.read()
                if entry['stage'] == 'migration-intent':
                    journal.compare_and_set(entry, dict(planSha256=journal.plan_sha, stage='migration-complete'))
            def finish_candidate(self, *args, cleanup_only=False):
                test.dispatches.append('finish-cleanup' if cleanup_only else 'finish')
                if cleanup_only:
                    self._boundary('cleanup')
                else:
                    self.guard('start')
                self.stop_guard.verify()
                test.assertEqual(self.journal(self.read(self.frozen)).read()['stage'], 'migration-complete')
                path = self.C.PRIVATE / 'designer-database-retirement.json'
                if not path.exists():
                    self.C.write_new(path, b'{"fixture":"retired"}', 0o400)
                return {'fixture': 'finish-cleanup' if cleanup_only else 'finish'}
            def cleanup_worker(self, *args):
                self._boundary('cleanup')
                self.stop_guard.verify()
                test.dispatches.append('cleanup-worker')
                return {'fixture': 'worker-cleaned'}
        self.loaded['flow'].MaintenanceFlow = Flow

    def execute(self, mode):
        return self.E.execute(self.verifier, 'f' * 64, mode=mode,
            authorize=lambda action, scope: self.allowed and scope['executionId'] == self.common.ID)

    def test_apply_then_resume_preserves_proof_and_skips_completed_migration(self):
        self.assertEqual(self.execute('apply'), {'fixture': 'finish'})
        self.assertEqual(self.dispatches, ['takeover', 'migration', 'finish', 'close-resource'])
        proof = (self.common.PRIVATE / 'designer-review-clock.json').read_bytes()
        intent = self.flow.intent.read_bytes()
        self.assertIsNone(self.progress.fd)
        self.assertEqual(self.execute('resume'), {'fixture': 'finish'})
        self.assertEqual(self.dispatches[-3:], ['reopen', 'finish', 'close-resource'])
        self.assertEqual(self.events.count('proof'), 1)
        self.assertEqual((self.common.PRIVATE / 'designer-review-clock.json').read_bytes(), proof)
        self.assertEqual(self.flow.intent.read_bytes(), intent)
        self.assertEqual(self.stops, 1)
        self.assertEqual(self.progress.value['revision'], 237)
        self.assertIsNone(self.progress.fd)

    def test_interrupted_migration_resumes_under_original_intent(self):
        self.interrupt_migration = True
        with self.assertRaises(OSError):
            self.execute('apply')
        intent = self.flow.intent.read_bytes()
        self.assertIsNone(self.progress.fd)
        self.interrupt_migration = False
        self.assertEqual(self.execute('resume'), {'fixture': 'finish'})
        self.assertIn('recover-migration', self.dispatches)
        self.assertEqual(self.events.count('proof'), 1)
        self.assertEqual(self.flow.intent.read_bytes(), intent)
        self.assertEqual(self.stops, 1)

    def test_cleanup_routes_by_retirement_without_new_proof_or_migration(self):
        self.interrupt_migration = True
        with self.assertRaises(OSError):
            self.execute('apply')
        progress = self.common.read(self.common.PRIVATE / 'progress.json', mode=0o600)
        self.assertEqual(self.execute('cleanup'), {'fixture': 'worker-cleaned'})
        self.assertEqual(self.dispatches[-3:], ['reopen', 'cleanup-worker', 'close-resource'])
        self.assertEqual(self.common.read(self.common.PRIVATE / 'progress.json', mode=0o600), progress)
        self.interrupt_migration = False
        self.execute('resume')
        self.assertEqual(self.execute('cleanup'), {'fixture': 'finish-cleanup'})
        self.assertEqual(self.dispatches[-3:], ['reopen', 'finish-cleanup', 'close-resource'])
        self.assertEqual(self.events.count('proof'), 1)
        self.assertEqual(self.stops, 1)

    def test_expired_host_cleanup_preserves_proof_and_refuses_resume(self):
        self.execute('apply')
        path = self.common.PRIVATE / 'designer-review-clock.json'
        raw = path.read_bytes()
        after = json.loads(raw)['after']
        self.window.clock = lambda: {**after, 'uptime': after['uptime'] + 1801, 'wall': after['wall'] + 1801}
        self.assertEqual(self.execute('cleanup'), {'fixture': 'finish-cleanup'})
        self.assertEqual(path.read_bytes(), raw)
        before = list(self.dispatches)
        with self.assertRaises(ValueError):
            self.execute('resume')
        self.assertEqual(self.dispatches, before)
        self.assertEqual(self.events.count('proof'), 1)
        self.assertIsNone(self.progress.fd)


if __name__ == '__main__':
    unittest.main()
