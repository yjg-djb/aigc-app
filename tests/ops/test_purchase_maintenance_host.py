"""Actual backup receipt parsing with synthetic engine/environment providers; no live backup."""
import copy
import importlib.util
from pathlib import Path
import tempfile
import types
import unittest

spec = importlib.util.spec_from_file_location('purchase_host', Path(__file__).parents[2] / 'ops/designer-orders/purchase-host.py')
H = importlib.util.module_from_spec(spec)
spec.loader.exec_module(H)


class HostTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.common = types.SimpleNamespace(PRIVATE=Path(self.temp.name),
            read=lambda path, mode: path.read_bytes(), write_new=lambda path, raw, mode: path.write_bytes(raw))
        self.scope = dict(executionId='a'*32, databaseIdentity='b'*64, identityDatabaseIdentity='c'*64,
            deliverySha256='d'*64, image='sha256:'+'e'*64, stopIntentSha256='f'*64)
        scope_sha = H.B.digest({'format':'ido-designer-backup-scope-v1', **self.scope})
        self.receipt = dict(format='ido-designer-restored-backup-v1', scopeSha256=scope_sha, run='a'*32,
            databases={role: dict(databaseIdentity=self.scope[key], archiveSha256='1'*64, archiveBytes=128,
                sourceFingerprint='2'*64, restoredFingerprint='2'*64, afterFingerprint='2'*64)
                for role,key in [('app-db','databaseIdentity'),('identity-db','identityDatabaseIdentity')]})
        self.allowed = True
        self.restore_valid = True
        self.environment_valid = True
        self.reaped = True
        self.verify_calls = 0
        def guard(scope):
            self.assertEqual(scope,self.scope)
            return self.allowed
        def verify(receipt):
            self.verify_calls += 1
            self.assertEqual(receipt,self.receipt)
            return self.restore_valid
        self.backup = H.backup_evidence(self.common,self.scope,guard,lambda scope,sha:copy.deepcopy(self.receipt),verify)
        self.backup.ensure()
        self.backup.create_and_restore = lambda *args: self.fail('inspection must not create a new backup')
        self.plan = {key:self.scope[key] for key in H.BASE if key!='backupSha256'}
        self.plan.update(backupSha256=H.B.digest(self.receipt),configurationSha256='3'*64,restoreReceiptSha256=H.B.digest(self.receipt))
        self.journal = types.SimpleNamespace(C=self.common,plan_sha=H.plan_sha(self.plan),assert_lease=lambda:True)

    def inspector(self):
        self.journal.plan_sha = H.plan_sha(self.plan)
        return H.PurchaseEvidence(self.plan,self.journal,self.backup,
            environment=lambda plan:self.environment_valid, previous_worker=lambda plan:self.reaped)

    def test_existing_receipts_reverified_without_backup_creation(self):
        before = self.verify_calls
        proof = self.inspector().inspect()
        self.assertEqual(proof['planSha256'],H.plan_sha(self.plan))
        self.assertEqual(proof['restoreReceiptSha256'],self.plan['restoreReceiptSha256'])
        self.assertEqual(len(proof),12)
        self.assertGreater(self.verify_calls,before)

    def test_environment_or_reaping_failure_refused(self):
        for field in ('environment_valid','reaped'):
            with self.subTest(field=field):
                setattr(self,field,False)
                with self.assertRaises(ValueError):self.inspector().inspect()
                setattr(self,field,True)

    def test_stopped_writer_boundary_or_restore_proof_failure_refused(self):
        for field in ('allowed','restore_valid'):
            with self.subTest(field=field):
                setattr(self,field,False)
                with self.assertRaises(ValueError):self.inspector().inspect()
                setattr(self,field,True)

    def test_plan_backup_restore_or_delivery_mismatch_refused(self):
        for field in ('backupSha256','restoreReceiptSha256','deliverySha256'):
            with self.subTest(field=field):
                original=self.plan[field];self.plan[field]='0'*64
                with self.assertRaises(ValueError):self.inspector().inspect()
                self.plan[field]=original

    def test_missing_receipt_does_not_create_backup(self):
        self.backup.complete.unlink()
        with self.assertRaises(FileNotFoundError):self.inspector().inspect()

    def test_old_or_extra_field_plan_refused(self):
        for plan in ({key:self.plan[key] for key in H.BASE},{**self.plan,'extra':True}):
            with self.assertRaises(ValueError):H.plan_sha(plan)

    def test_plan_copy_prevents_midflight_mutation(self):
        inspector=self.inspector();self.plan['configurationSha256']='0'*64
        self.assertEqual(inspector.inspect()['configurationSha256'],'3'*64)

    def test_receipt_drift_refused(self):
        record=self.backup.read(self.backup.complete)
        record['receipt']['databases']['app-db']['afterFingerprint']='9'*64
        self.backup.complete.write_bytes(H.B.canonical(record))
        with self.assertRaises(ValueError):self.inspector().inspect()

    def test_legacy_backup_paths_cannot_supply_purchase_evidence(self):
        self.backup.intent = self.common.PRIVATE / 'designer-backup-intent.json'
        with self.assertRaises(ValueError):self.inspector()


if __name__ == '__main__':
    unittest.main()
