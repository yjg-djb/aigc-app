"""Real Linux file checks for the pinned 18-file tool bundle; no execution."""
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

SRC = Path('/work/src')
spec = importlib.util.spec_from_file_location('installation', SRC / 'session-review-installation.py')
V = importlib.util.module_from_spec(spec)
spec.loader.exec_module(V)


class InstallationTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir='/work', prefix='installation-')
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.manifest = json.loads((SRC / V.MANIFEST).read_bytes())
        for name in [V.MANIFEST, *self.manifest['files']]:
            path = self.root / name
            path.write_bytes((SRC / name).read_bytes())
            path.chmod(0o444)
        self.file = self.root / next(iter(self.manifest['files']))
        for obj, key, value in [(V, 'ROOT', self.root), (V.socket, 'gethostname', lambda: 'ido-staging-app-01')]:
            item = patch.object(obj, key, value)
            item.start(); self.addCleanup(item.stop)

    def test_real_bundle_verified_without_execution(self):
        sources = V.verify_installation()
        self.assertEqual(len(sources), 18)
        self.assertEqual(set(sources), set(self.manifest['files']))
        self.assertEqual(sources[self.file.name], self.file.read_bytes())

    def test_wrong_host_refused(self):
        with patch.object(V.socket, 'gethostname', return_value='other-host'):
            with self.assertRaises(ValueError): V.verify_installation()

    def test_missing_file_refused(self):
        self.file.unlink()
        with self.assertRaises(ValueError): V.verify_installation()

    def test_extra_file_refused(self):
        (self.root / 'extra.py').write_text('raise RuntimeError("must not execute")')
        with self.assertRaises(ValueError): V.verify_installation()

    def test_changed_source_refused(self):
        self.file.chmod(0o600)
        self.file.write_bytes(self.file.read_bytes() + b'\n')
        self.file.chmod(0o444)
        with self.assertRaises(ValueError): V.verify_installation()

    def test_writable_source_refused(self):
        self.file.chmod(0o644)
        with self.assertRaises(ValueError): V.verify_installation()

    def test_wrong_owner_refused(self):
        os.chown(self.file, 1000, 1000)
        with self.assertRaises(ValueError): V.verify_installation()

    def test_symlink_refused(self):
        self.file.unlink()
        self.file.symlink_to(SRC / self.file.name)
        with self.assertRaises(OSError): V.verify_installation()

    def test_hardlink_refused(self):
        os.link(self.file, self.root.parent / (self.root.name + '-extra'))
        self.addCleanup((self.root.parent / (self.root.name + '-extra')).unlink)
        with self.assertRaises(ValueError): V.verify_installation()

    def test_changed_manifest_refused(self):
        path = self.root / V.MANIFEST
        path.chmod(0o600)
        path.write_bytes(path.read_bytes() + b'\n')
        path.chmod(0o444)
        with self.assertRaises(ValueError): V.verify_installation()


if __name__ == '__main__':
    result = unittest.TextTestRunner().run(unittest.defaultTestLoader.loadTestsFromTestCase(InstallationTests))
    print(json.dumps({'suite': 'session-installation-linux', 'tests': result.testsRun,
                      'passed': result.wasSuccessful(), 'realFiles': True, 'hostnameSynthetic': True, 'deployed': False}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
