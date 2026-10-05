"""Delivery rejects contamination, missing files and overwrites; stdlib only."""
import importlib.util
import io
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('purchase_delivery', ROOT / 'ops/designer-workspace/prepare-purchase-delivery.py')
delivery = importlib.util.module_from_spec(spec)
spec.loader.exec_module(delivery)


class DeliveryTests(unittest.TestCase):
    def test_archive_is_repeatable_exact_and_has_shared_dependencies(self):
        files = delivery.assemble()
        first = delivery.tar_bytes(files)
        self.assertEqual(first, delivery.tar_bytes(files))
        with tarfile.open(fileobj=io.BytesIO(first), mode='r:gz') as archive:
            self.assertEqual({m.name: archive.extractfile(m).read() for m in archive}, files)
        for name in ('ops/designer-orders/maintenance-readback.ts', 'ops/designer-orders/maintenance-backup.py',
                     'ops/designer-orders/maintenance-migration.ts', 'ops/designer-orders/atomic-migration.ts',
                     'clients/phone-registration/login-hint.ts'):
            self.assertIn(name, files)
        self.assertFalse(any(name.startswith('apps/mobile/') or '/.env' in name for name in files))

    def check_fault(self, fault):
        files = {'server/a.ts': b'fixed', delivery.MANIFEST: b'fixed-manifest'}
        with tempfile.TemporaryDirectory(dir=ROOT / '.tmp') as folder, patch.object(delivery, 'assemble', return_value=files):
            destination = Path(folder) / 'delivery'
            delivery.prepare(destination)
            source = destination / 'source'
            if fault == 'edit':
                (source / 'server/a.ts').write_bytes(b'changed')
            elif fault == 'missing':
                (source / 'server/a.ts').unlink()
            else:
                (source / '.env').write_bytes(b'not-for-delivery')
            with self.assertRaisesRegex(ValueError, 'SOURCE_'):
                delivery.verify(source)

    def test_edited_file_refused(self):
        self.check_fault('edit')

    def test_missing_file_refused(self):
        self.check_fault('missing')

    def test_extra_environment_file_refused(self):
        self.check_fault('extra')

    def test_existing_delivery_is_preserved(self):
        with tempfile.TemporaryDirectory(dir=ROOT / '.tmp') as folder, patch.object(delivery, 'assemble', return_value={delivery.MANIFEST: b'fixed'}):
            destination = Path(folder) / 'delivery'
            delivery.prepare(destination)
            original = (destination / 'purchase-source.tar.gz').read_bytes()
            with self.assertRaises(FileExistsError):
                delivery.prepare(destination)
            self.assertEqual((destination / 'purchase-source.tar.gz').read_bytes(), original)

    def test_unsafe_paths_refused(self):
        for name in ('../a', '/a', 'a\\b', 'a/.env.local', 'a/../b'):
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, 'UNSAFE_SOURCE_PATH'):
                delivery.safe_name(name)


if __name__ == '__main__':
    unittest.main()
