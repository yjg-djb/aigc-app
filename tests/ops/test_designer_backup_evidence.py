"""Actual protected Linux files via pinned common; controlled backup/restore callbacks."""
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('progress_fixture', Path(__file__).with_name('test_designer_real_progress.py'))
F = importlib.util.module_from_spec(spec)
spec.loader.exec_module(F)
B = F.module('maintenance-backup')


class BackupTests(unittest.TestCase):
    tearDown = F.RealProgressTests.tearDown

    def setUp(self):
        F.RealProgressTests.setUp(self)
        self.scope = dict(executionId='a' * 32, databaseIdentity='b' * 64, identityDatabaseIdentity='c' * 64,
                          deliverySha256='d' * 64, image='sha256:' + 'e' * 64, stopIntentSha256='f' * 64)
        self.creates, self.guard_calls = 0, 0
        self.expire_at = 0
        self.archive_valid = True
        self.change_receipt = lambda value: value

        def guard(scope):
            self.assertEqual(scope, self.scope)
            self.guard_calls += 1
            return not self.expire_at or self.guard_calls < self.expire_at

        def create(scope, scope_sha):
            self.creates += 1
            self.assertTrue(self.evidence.intent.exists())
            self.assertEqual(self.evidence.read(self.evidence.intent)['scope'], scope)
            value = dict(format='ido-designer-restored-backup-v1', scopeSha256=scope_sha, run='1' * 32,
                         databases={role: dict(databaseIdentity=identity, archiveSha256='2' * 64, archiveBytes=100,
                                               sourceFingerprint='3' * 64, restoredFingerprint='3' * 64, afterFingerprint='3' * 64)
                                    for role, identity in [('app-db', scope['databaseIdentity']), ('identity-db', scope['identityDatabaseIdentity'])]})
            return self.change_receipt(value)

        self.evidence = B.BackupEvidence(self.common, self.scope, guard, create, lambda receipt: self.archive_valid)

    def test_stop_boundary_written_first_and_completed_backup_reused_without_recreation(self):
        result = self.evidence.ensure()
        self.assertEqual(result, self.evidence.ensure())
        self.assertEqual(self.creates, 1)
        self.assertEqual(self.evidence.intent.stat().st_mode & 0o777, 0o400)
        plan = {key: self.scope[key] for key in ('executionId', 'databaseIdentity', 'deliverySha256', 'image')}
        self.assertEqual(self.evidence.verify_plan({**plan, 'backupSha256': result['backupSha256']}), result)
        with self.assertRaises(ValueError):
            self.evidence.verify_plan({**plan, 'backupSha256': '0' * 64})

    def test_partial_attempt_never_creates_second_backup(self):
        def interrupted(value):
            raise OSError('SYNTHETIC_BACKUP_INTERRUPTED')
        self.change_receipt = interrupted
        with self.assertRaises(OSError):
            self.evidence.ensure()
        with self.assertRaises(ValueError):
            self.evidence.ensure()
        self.assertEqual(self.creates, 1)
        self.assertFalse(self.evidence.complete.exists())

    def test_changed_stop_boundary_cannot_reuse_completed_backup(self):
        self.evidence.ensure()
        other = B.BackupEvidence(self.common, {**self.scope, 'stopIntentSha256': '0' * 64}, lambda _: True,
                                 lambda *_: self.fail('must not recreate'), lambda _: True)
        with self.assertRaises(ValueError):
            other.ensure()

    def test_changed_archive_is_rejected_on_every_verification(self):
        self.evidence.ensure()
        self.archive_valid = False
        with self.assertRaises(ValueError):
            self.evidence.verify()

    def test_failed_restore_or_wrong_database_cannot_publish_completion(self):
        for field in ('databaseIdentity', 'restoredFingerprint', 'afterFingerprint'):
            row = dict(databaseIdentity='b' * 64, archiveSha256='2' * 64, archiveBytes=100,
                       sourceFingerprint='3' * 64, restoredFingerprint='3' * 64, afterFingerprint='3' * 64)
            record = dict(format='ido-designer-restored-backup-v1', scopeSha256=self.evidence.scope_sha, run='1' * 32,
                          databases={'app-db': row, 'identity-db': {**row, 'databaseIdentity': 'c' * 64}})
            record['databases']['app-db'][field] = '0' * 64
            with self.subTest(field=field), self.assertRaises(ValueError):
                self.evidence.check_receipt(record)
        self.assertFalse(self.evidence.complete.exists())

    def test_expired_guard_after_restore_leaves_only_intent(self):
        self.expire_at = 3
        with self.assertRaises(ValueError):
            self.evidence.ensure()
        self.assertTrue(self.evidence.intent.exists())
        self.assertFalse(self.evidence.complete.exists())

    def test_receipt_mutation_is_detected_by_pinned_plan(self):
        result = self.evidence.ensure()
        record = self.evidence.read(self.evidence.complete)
        record['receipt']['run'] = '4' * 32
        self.evidence.complete.chmod(0o600)
        self.evidence.complete.write_bytes(B.canonical(record))
        self.evidence.complete.chmod(0o400)
        with self.assertRaises(ValueError):
            self.evidence.verify(result['backupSha256'])


if __name__ == '__main__':
    unittest.main()
