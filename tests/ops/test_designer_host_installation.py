"""Actual root-owned Linux bundle verification; no live services or credential reads."""
import hashlib
import io
import importlib.util
import json
import os
from pathlib import Path
import shutil
import tempfile
import tarfile
import types
import unittest

ROOT = Path(__file__).parents[2]


def load(path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class HostInstallationTests(unittest.TestCase):
    def setUp(self):
        self.assertEqual(os.geteuid(), 0)
        self.temp = tempfile.TemporaryDirectory(dir='/run')
        self.root = Path(self.temp.name)
        self.V = load(ROOT / 'ops/designer-orders/maintenance-installation.py')
        self.V.ROOT = self.root
        self.V.socket = types.SimpleNamespace(gethostname=lambda: 'ido-staging-app-01')
        files = {}
        for name in self.V.FILES:
            path = self.root / name
            path.parent.mkdir(exist_ok=True, mode=0o755)
            raw = (ROOT / 'ops' / name).read_bytes().replace(b'\r\n', b'\n')
            path.write_bytes(raw)
            path.chmod(0o444)
            files[name] = dict(bytes=len(raw), sha256=hashlib.sha256(raw).hexdigest())
        raw = json.dumps(dict(format='ido-designer-maintenance-tools-v1', sourceCommit='1' * 40,
            files=files), sort_keys=True, separators=(',', ':')).encode()
        self.manifest = self.root / self.V.MANIFEST
        self.manifest.write_bytes(raw)
        self.manifest.chmod(0o444)
        self.sha = hashlib.sha256(raw).hexdigest()

    def tearDown(self):
        self.temp.cleanup()

    def test_complete_bundle_loads_real_algorithms_without_dispatch(self):
        sources = self.V.verify(self.sha)
        self.assertEqual(set(sources), self.V.FILES)
        for name in ('flow', 'runtime-binding', 'transition-worker', 'worker', 'host-key', 'host-entry', 'review'):
            load(self.root / ('designer-orders/maintenance-' + name + '.py'))
        self.assertEqual(self.V.verify(self.sha), sources)

    def test_untrusted_digest_or_host_refused(self):
        with self.assertRaises(ValueError):
            self.V.verify('0' * 64)
        self.V.socket = types.SimpleNamespace(gethostname=lambda: 'unrelated-host')
        with self.assertRaises(ValueError):
            self.V.verify(self.sha)

    def test_missing_extra_or_changed_file_refused(self):
        path = self.root / 'designer-orders/maintenance-flow.py'
        raw = path.read_bytes()
        path.unlink()
        with self.assertRaises((ValueError, FileNotFoundError)):
            self.V.verify(self.sha)
        path.write_bytes(raw + b'\n')
        path.chmod(0o444)
        with self.assertRaises(ValueError):
            self.V.verify(self.sha)
        path.write_bytes(raw)
        extra = self.root / 'foreign.py'
        extra.write_bytes(b'pass\n')
        with self.assertRaises(ValueError):
            self.V.verify(self.sha)

    def test_writable_file_directory_symlink_and_hardlink_refused(self):
        path = self.root / 'designer-orders/maintenance-flow.py'
        for mode in (0o644, 0o664):
            path.chmod(mode)
            with self.assertRaises(ValueError):
                self.V.verify(self.sha)
        path.chmod(0o444)
        path.parent.chmod(0o777)
        with self.assertRaises(ValueError):
            self.V.verify(self.sha)
        path.parent.chmod(0o755)
        outside = self.root.parent / (self.root.name + '-outside')
        try:
            os.link(path, outside)
            with self.assertRaises(ValueError):
                self.V.verify(self.sha)
            outside.unlink()
            shutil.copyfile(path, outside)
            path.unlink()
            path.symlink_to(outside)
            with self.assertRaises((ValueError, OSError)):
                self.V.verify(self.sha)
        finally:
            outside.unlink(missing_ok=True)

    def test_duplicate_manifest_keys_and_nonfinite_values_refused(self):
        for raw in (b'{"files":{},"files":{}}', b'{"value":NaN}', b'{"value":Infinity}'):
            with self.assertRaises(ValueError):
                self.V.decode(raw)

    def archive(self):
        stream = io.BytesIO()
        with tarfile.open(fileobj=stream, mode='w:gz') as archive:
            for name in sorted(self.V.FILES | {self.V.MANIFEST}):
                raw = (self.root / name).read_bytes()
                info = tarfile.TarInfo(name)
                info.size, info.mode = len(raw), 0o444
                archive.addfile(info, io.BytesIO(raw))
        return stream.getvalue()

    def test_atomic_install_resume_and_exact_replay(self):
        raw = self.archive()
        archive_sha = hashlib.sha256(raw).hexdigest()
        self.V.ROOT = self.root / 'installed'
        verify = self.V.verify_at
        self.V.verify_at = lambda *args: (_ for _ in ()).throw(OSError('TEST_INTERRUPTED_BEFORE_PUBLISH'))
        with self.assertRaises(OSError):
            self.V.install(raw, archive_sha, self.sha)
        self.assertFalse(self.V.ROOT.exists())
        stage = self.root / '.installed.staging'
        inode = (stage / self.V.MANIFEST).stat().st_ino
        self.V.verify_at = verify
        self.assertEqual(self.V.install(raw, archive_sha, self.sha)['status'], 'maintenance-tools-installed')
        self.assertEqual((self.V.ROOT / self.V.MANIFEST).stat().st_ino, inode)
        self.assertEqual(self.V.install(raw, archive_sha, self.sha)['status'], 'maintenance-tools-already-installed')
        self.assertFalse(stage.exists())

    def test_corrupt_archive_and_foreign_destination_preserved(self):
        raw = self.archive()
        self.V.ROOT = self.root / 'installed'
        with self.assertRaises(ValueError):
            self.V.install(raw, '0' * 64, self.sha)
        self.assertFalse(self.V.ROOT.exists())
        self.V.ROOT.mkdir(mode=0o755)
        foreign = self.V.ROOT / 'foreign'
        foreign.write_bytes(b'preserve')
        with self.assertRaises((ValueError, FileNotFoundError)):
            self.V.install(raw, hashlib.sha256(raw).hexdigest(), self.sha)
        self.assertEqual(foreign.read_bytes(), b'preserve')


if __name__ == '__main__':
    unittest.main()
