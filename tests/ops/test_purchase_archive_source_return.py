"""Byte-preserving failed-source-return archive with actual recovery validators."""
import copy
import types
import unittest
from unittest.mock import patch
import test_purchase_return_source as F

A = F.T.A.load('purchase-archive-returned')
S = F.T.A.load('purchase-archive-source-return')


class SourceArchiveTests(F.SourceReturnTests):
    def setUp(self):
        super().setUp()
        self.worker_original = copy.deepcopy(self.containers[self.cid])
        self.returning().run()
        self.context.close(); self.context = self.new()
        self.names = S.archive_class(A).names
        self.saved = {n:(self.C.PRIVATE/n).read_bytes() for n in self.names}
        self.progress = self.fixture.path.read_bytes()
        self.mutations_before = list(self.mutations)

    def archiver(self):
        owner = self
        class Healthy(F.R.recovery_class(F.T.A)):
            def __init__(self, *args):
                super().__init__(*args)
                def ready(which, opened):
                    owner.assertEqual((which, opened), ('before', True))
                    owner.assertTrue(owner.fixture.running and owner.fixture.runtime.gate.verify())
                    if not owner.health_ok: raise ValueError('FIXTURE_UNHEALTHY')
                    return True
                self.health = types.SimpleNamespace(verify_ready=ready)
        return S.archive_class(A)(self.context, Healthy, self.s.directory, self.messages.append)

    def preserved(self, archive):
        self.assertEqual(self.fixture.path.read_bytes(), self.progress)
        self.assertEqual(self.mutations, self.mutations_before)
        self.assertEqual({n:(archive.folder/n).read_bytes() for n in self.names}, self.saved)
        self.assertFalse(any(p.name.startswith('purchase-') for p in self.C.PRIVATE.iterdir()))

    def test_all_22_records_preserved_with_no_new_database_or_service_action(self):
        archive = self.archiver(); result = archive.run()
        self.assertEqual(result['records'], 22); self.preserved(archive)
        self.assertEqual(self.archiver().run(), result); self.preserved(archive)

    def test_partial_rename_resumes_with_exact_original_recovery_facts(self):
        archive = self.archiver(); rename = A.os.rename; count = []
        def interrupted(source, target):
            rename(source, target); count.append(source)
            if len(count) == 18: raise TimeoutError('FIXTURE_RENAME_LOST')
        with patch.object(A.os, 'rename', side_effect=interrupted):
            with self.assertRaises(TimeoutError): archive.run()
        self.archiver().run(); self.preserved(archive)

    def test_unknown_later_record_or_missing_source_proof_blocks_before_archive(self):
        path = self.C.PRIVATE/'purchase-switch.json'; self.C.write_new(path, b'{}', 0o400)
        with self.assertRaisesRegex(ValueError, 'UNKNOWN_RECORD'): self.archiver().run()
        path.unlink()
        (self.C.PRIVATE/'purchase-failed-source-return-worker-removed.json').unlink()
        with self.assertRaises(ValueError): self.archiver().run()
        self.assertEqual(self.mutations, self.mutations_before)

    def test_changed_archived_dispatch_and_duplicate_refuse(self):
        archive = self.archiver(); archive.run()
        name = 'purchase-worker-dispatch.json'
        self.C.write_new(self.C.PRIVATE/name, self.saved[name], 0o400)
        with self.assertRaisesRegex(ValueError, 'MISSING_OR_DUPLICATED'): self.archiver().run()
        (self.C.PRIVATE/name).unlink()
        target = archive.folder/name; target.chmod(0o600)
        target.write_bytes(self.saved[name]+b' '); target.chmod(0o400)
        with self.assertRaisesRegex(ValueError, 'RECORD_CHANGED'): self.archiver().run()

    def test_unhealthy_service_or_reappeared_worker_refuses(self):
        self.health_ok = False
        with self.assertRaisesRegex(ValueError, 'FIXTURE_UNHEALTHY'): self.archiver().run()
        self.health_ok = True
        self.containers[self.cid] = self.worker_original
        with self.assertRaises(ValueError): self.archiver().run()


for name in dir(F.SourceReturnTests):
    if name.startswith('test_') and name not in SourceArchiveTests.__dict__: setattr(SourceArchiveTests,name,None)

if __name__ == '__main__': unittest.main()
