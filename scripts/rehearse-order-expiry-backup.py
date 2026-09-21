"""Real Linux receipt files; synthetic database backup and journal adapters."""
import copy
import importlib.util
import json
import os
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


assert os.geteuid() == 0 and not Path('/var/run/docker.sock').exists()
B = load('expiry_backup', '/work/ops/mobile-candidate/order-expiry-backup.py')
C = load('common', '/work/deployment-common.py')


class Journal:
    def __init__(self):
        self.entry = {'plan': copy.deepcopy(B.binding.PLAN), 'stage': 'stop-intent',
                      'stopAttempted': True, 'startAttempted': False}
        self.progress = SimpleNamespace(value={'orderExpirySwitch': {'events': [
            {'revision': 229, 'entry': copy.deepcopy(self.entry)}]}})
        self.valid = True

    def assert_lease(self):
        return self.valid

    def read_entry(self):
        return copy.deepcopy(self.entry)


class Backend:
    def __init__(self):
        self.calls = []
        self.fail = None
        self.running = set()

    def start(self, role):
        self.calls.append(role)
        self.running.add(role)

    def backup(self):
        self.calls.append('backup')
        if self.fail == 'backup':
            raise TimeoutError('synthetic lost backup response')
        return {'planSha256': B.BASE.PLAN, 'synthetic': True}

    def verify_backup(self, receipt):
        self.calls.append('verify')
        if self.fail == 'verify' or receipt != {'planSha256': B.BASE.PLAN, 'synthetic': True}:
            raise ValueError('synthetic invalid backup')

    def close(self):
        self.calls.append('close')
        if self.fail == 'close':
            raise RuntimeError('synthetic cleanup failed')
        self.running.clear()


class Tests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir='/work', prefix='expiry-backup-')
        self.addCleanup(self.tmp.cleanup)
        C.PRIVATE = Path(self.tmp.name)
        self.journal = Journal()
        self.backend = Backend()
        self.subject = B.FinalBackup(C, self.journal, lambda: self.backend,
                                     lambda: not self.backend.running)

    def test_create_once_then_verify_same_stop_boundary(self):
        self.assertTrue(self.subject.ensure())
        self.journal.entry['stage'] = 'selected'
        self.assertTrue(self.subject.ensure())
        self.assertEqual(self.backend.calls.count('backup'), 1)
        self.assertEqual(self.subject.complete.stat().st_mode & 0o777, 0o400)
        self.assertFalse(self.backend.running)

    def test_unknown_backup_blocks_retry_and_closes_databases(self):
        self.backend.fail = 'backup'
        with self.assertRaises(TimeoutError):
            self.subject.ensure()
        self.assertFalse(self.subject.complete.exists())
        self.assertFalse(self.backend.running)
        self.backend.fail = None
        with self.assertRaises(ValueError):
            self.subject.ensure()
        self.assertEqual(self.backend.calls.count('backup'), 1)

    def test_cleanup_failure_never_publishes_completion(self):
        self.backend.fail = 'close'
        with self.assertRaises(RuntimeError):
            self.subject.ensure()
        self.assertFalse(self.subject.complete.exists())

    def test_failed_restore_verification_never_publishes(self):
        self.backend.fail = 'verify'
        with self.assertRaises(ValueError):
            self.subject.ensure()
        self.assertFalse(self.subject.complete.exists())
        self.assertFalse(self.backend.running)

    def test_other_stop_boundary_cannot_reuse_receipt(self):
        self.subject.ensure()
        self.journal.progress.value['orderExpirySwitch']['events'][0]['revision'] += 1
        with self.assertRaises(ValueError):
            self.subject.ensure()
        self.assertEqual(self.backend.calls.count('backup'), 1)

    def test_cannot_create_late_or_without_lease(self):
        self.journal.entry['stage'] = 'selected'
        with self.assertRaises(ValueError):
            self.subject.ensure()
        self.journal.entry['stage'] = 'stop-intent'
        self.journal.valid = False
        with self.assertRaises(ValueError):
            self.subject.ensure()
        self.assertEqual(self.backend.calls, [])

    def test_receipt_tampering_rejected(self):
        self.subject.ensure()
        record = self.subject.read(self.subject.complete)
        record['receipt']['planSha256'] = 'old-plan'
        self.subject.complete.chmod(0o600)
        self.subject.complete.write_bytes(C.canonical(record))
        self.subject.complete.chmod(0o400)
        with self.assertRaises(ValueError):
            self.subject.verify()

    def test_migration_always_forbidden(self):
        maintenance = B.Maintenance.__new__(B.Maintenance)
        for mode in ('inspect', 'rehearse', 'apply'):
            with self.assertRaises(ValueError):
                maintenance.migrate(mode)


if __name__ == '__main__':
    result = unittest.TextTestRunner().run(unittest.defaultTestLoader.loadTestsFromTestCase(Tests))
    print(json.dumps({'tests': result.testsRun, 'passed': result.wasSuccessful(),
                      'realReceiptFiles': True, 'databaseAndJournalSynthetic': True, 'deployed': False}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
