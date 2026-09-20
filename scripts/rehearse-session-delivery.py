"""Validate the deterministic delivery using captured public source fixtures."""
import argparse
import base64
import copy
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tarfile
import unittest

spec = importlib.util.spec_from_file_location('builder', Path(__file__).with_name('build-session-review-delivery.py'))
B = importlib.util.module_from_spec(spec)
spec.loader.exec_module(B)
spec = importlib.util.spec_from_file_location('checker', Path(__file__).with_name('check-session-review-delivery.py'))
K = importlib.util.module_from_spec(spec)
spec.loader.exec_module(K)


class DeliveryTests(unittest.TestCase):
    def test_repeat_build_is_byte_identical(self):
        self.assertEqual(B.prepare(SNAPSHOT, COMMON), (ARCHIVE, RECORD))

    def test_exact_file_inventory_and_permissions(self):
        with tarfile.open(fileobj=io.BytesIO(ARCHIVE)) as archive:
            members = archive.getmembers()
            self.assertEqual(len({m.name for m in members}), len(members))
            files = {m.name: m for m in members if m.isfile()}
            self.assertEqual(set(files), set(RECORD['files']))
            self.assertEqual(len(files), 104)
            self.assertTrue(all(m.uid == m.gid == m.mtime == 0 for m in members))
            self.assertTrue(all(m.isfile() or m.isdir() for m in members))
            for name, member in files.items():
                raw = archive.extractfile(member).read()
                self.assertEqual(member.mode, 0o444)
                self.assertEqual(RECORD['files'][name], {'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest(), 'mode': '0444'})

    def test_gate_empty_and_no_service_operations(self):
        with tarfile.open(fileobj=io.BytesIO(ARCHIVE)) as archive:
            gate = 'management-session-review-20260920-v1/admission'
            self.assertTrue(archive.getmember(gate).isdir())
            self.assertFalse(any(m.name.startswith(gate + '/') for m in archive.getmembers()))
        self.assertEqual(RECORD['serviceOperations'], [])
        self.assertFalse(RECORD['maintenanceAuthorized'] or RECORD['installed'] or RECORD['mobileBuild'])

    def test_changed_common_refused(self):
        with self.assertRaises(ValueError): B.prepare(SNAPSHOT, COMMON + b'\n')

    def test_changed_original_runtime_refused(self):
        snapshot = json.loads(SNAPSHOT)
        raw = base64.b64decode(snapshot['runtime/linux-runtime.py'])
        snapshot['runtime/linux-runtime.py'] = base64.b64encode(raw + b'\n').decode()
        with self.assertRaises(ValueError): B.prepare(json.dumps(snapshot).encode(), COMMON)

    def test_independent_checker_accepts_exact_archive(self):
        raw = (json.dumps(RECORD, sort_keys=True, indent=2) + '\n').encode()
        self.assertEqual(K.verify(ARCHIVE, raw), RECORD)

    def test_independent_checker_rejects_archive_tampering(self):
        raw = (json.dumps(RECORD, sort_keys=True, indent=2) + '\n').encode()
        with self.assertRaises(ValueError): K.verify(ARCHIVE[:-1] + b'x', raw)

    def test_independent_checker_rejects_inventory_tampering(self):
        raw = (json.dumps(RECORD, sort_keys=True, indent=2) + '\n ').encode()
        with self.assertRaises(ValueError): K.verify(ARCHIVE, raw)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--snapshot', type=Path, required=True)
    parser.add_argument('--common', type=Path, required=True)
    args = parser.parse_args()
    SNAPSHOT, COMMON = args.snapshot.read_bytes(), args.common.read_bytes()
    ARCHIVE, RECORD = B.prepare(SNAPSHOT, COMMON)
    result = unittest.TextTestRunner().run(unittest.defaultTestLoader.loadTestsFromTestCase(DeliveryTests))
    print(json.dumps({'tests': result.testsRun, 'passed': result.wasSuccessful(), 'files': len(RECORD['files']),
                      'archiveSha256': RECORD['archiveSha256'], 'installed': False}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
