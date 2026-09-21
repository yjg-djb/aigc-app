"""Real Linux immutable bundle files; no live host or service dispatch."""
import hashlib
import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


V = load('verifier', '/bundle/mobile-candidate/order-expiry-installation.py')
PIN = hashlib.sha256(Path('/bundle/order-expiry-tools-manifest.json').read_bytes()).hexdigest()


class Tests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir='/work', prefix='bundle-')
        self.addCleanup(self.tmp.cleanup)
        V.ROOT = Path(self.tmp.name) / 'tools'
        shutil.copytree('/bundle', V.ROOT)
        # Windows bind mounts may report writable directory modes. Model the
        # actual install's root-owned 0755 directories inside Linux tmpfs.
        V.ROOT.chmod(0o755)
        for path in V.ROOT.rglob('*'):
            if path.is_dir():
                path.chmod(0o755)
        for path in V.ROOT.rglob('*.py'):
            path.chmod(0o444)
        (V.ROOT / V.MANIFEST).chmod(0o444)

    def test_all_modules_verified_before_loading_operator(self):
        sources = V.verify(PIN)
        self.assertEqual(len(sources), 31)
        op = load('operator', V.ROOT / 'mobile-candidate/order-expiry-switch-operator.py')
        self.assertEqual(op.F.PLAN['scope'], 'order-expiry-image-only-0123')
        context = load('context', V.ROOT / 'mobile-candidate/order-expiry-context.py')
        with self.assertRaises(ValueError):
            context.build({}, None, None)
        self.assertEqual(V.verify(PIN), sources)

    def test_each_changed_file_rejected(self):
        sources = V.verify(PIN)
        for name, raw in sources.items():
            path = V.ROOT / name
            path.write_bytes(raw + b'\n')
            try:
                with self.assertRaises(ValueError):
                    V.verify(PIN)
            finally:
                path.write_bytes(raw)

    def test_wrong_manifest_pin_refused(self):
        with self.assertRaises(ValueError):
            V.verify('a' * 64)

    def test_missing_file_refused(self):
        (V.ROOT / 'mobile-candidate/order-expiry-host.py').unlink()
        with self.assertRaises(ValueError):
            V.verify(PIN)

    def test_extra_file_and_directory_refused(self):
        extra = V.ROOT / 'extra.py'
        extra.write_bytes(b'pass')
        with self.assertRaises(ValueError):
            V.verify(PIN)
        extra.unlink()
        (V.ROOT / 'extra').mkdir()
        with self.assertRaises(ValueError):
            V.verify(PIN)

    def test_writable_file_refused(self):
        (V.ROOT / 'mobile-candidate/order-expiry-host.py').chmod(0o644)
        with self.assertRaises(ValueError):
            V.verify(PIN)

    def test_symlink_refused(self):
        path = V.ROOT / 'mobile-candidate/order-expiry-host.py'
        path.unlink()
        path.symlink_to('/bundle/mobile-candidate/order-expiry-host.py')
        with self.assertRaises(OSError):
            V.verify(PIN)

    def test_apply_cli_is_not_exposed(self):
        result = subprocess.run([sys.executable, '-I', '-B',
            str(V.ROOT / 'mobile-candidate/order-expiry-entry.py'), '--apply', PIN],
            capture_output=True, timeout=10)
        self.assertEqual(result.returncode, 1)
        self.assertEqual(json.loads(result.stdout)['status'], 'refused')

    def test_execute_cli_rejects_missing_scope_and_oversized_request(self):
        for request in (b'{}', b'{"mode":"apply","authorization":null}', b'x' * 2049):
            result = subprocess.run([sys.executable, '-I', '-B',
                str(V.ROOT / 'mobile-candidate/order-expiry-entry.py'), '--execute', PIN],
                input=request, capture_output=True, timeout=10)
            self.assertEqual(result.returncode, 1)
            self.assertEqual(json.loads(result.stdout)['status'], 'refused')


if __name__ == '__main__':
    result = unittest.TextTestRunner().run(unittest.defaultTestLoader.loadTestsFromTestCase(Tests))
    print(json.dumps({'tests': result.testsRun, 'passed': result.wasSuccessful(),
                      'realBundleFiles': True, 'serverCheckExecuted': False, 'deployed': False}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
