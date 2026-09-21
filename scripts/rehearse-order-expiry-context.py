"""Actual bundle/runtime loader integration; host reads/image inspect are fixtures."""
import hashlib
import importlib.util
import json
from pathlib import Path
import shutil
import tempfile
from types import SimpleNamespace
import unittest


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


X = load('context', '/bundle/mobile-candidate/order-expiry-context.py')
V = load('verifier', '/bundle/mobile-candidate/order-expiry-installation.py')
PIN = hashlib.sha256(Path('/bundle/order-expiry-tools-manifest.json').read_bytes()).hexdigest()
BEFORE = Path('/srv/ido-mobile-candidate-v1/management-session-review-20260920-v1')
AFTER = Path('/srv/ido-mobile-candidate-v1/order-expiry-20260921-v1')
TOOLS = Path('/srv/ido-mobile-candidate-v1/order-expiry-tools-20260921-v1')


class Tests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir='/work')
        self.addCleanup(self.tmp.cleanup)
        V.ROOT = Path(self.tmp.name) / 'tools'
        shutil.copytree('/bundle', V.ROOT)
        V.ROOT.chmod(0o755)
        for p in V.ROOT.rglob('*'):
            p.chmod(0o755 if p.is_dir() else 0o444)
        self.changed = None
        def read(path):
            for prefix, folder in ((BEFORE, Path('/old')), (AFTER, Path('/new')), (TOOLS, V.ROOT)):
                if path.is_relative_to(prefix):
                    raw = (folder / path.relative_to(prefix)).read_bytes()
                    return raw + b'\n' if path == self.changed else raw
            raise AssertionError('Unexpected read: ' + str(path))
        self.image_user = '1000:1000'
        def inspect(kind, image):
            self.assertEqual(kind, 'image')
            self.assertEqual(image, 'sha256:7a8117250553f56a24ece39aa3cfb72f1303a72f2317392cffa7173681947e3e')
            return {'Id': image, 'Config': {'User': self.image_user}}
        prior = {'common': SimpleNamespace(read=read, inspect=inspect)}
        for key, filename in (('admission', 'session-review-admission'), ('health', 'session-review-health'),
                              ('renewal', 'renew-session-review')):
            prior[key] = load('prior_' + key, Path('/prior') / (filename + '.py'))
        self.old_sources = {'session-review-evidence.py': Path('/prior/session-review-evidence.py').read_bytes()}
        self.old_sources['session-review-admission.py'] = Path('/prior/session-review-admission.py').read_bytes()
        self.reverified = 0
        def verify_old():
            self.reverified += 1
            return dict(self.old_sources)
        old = SimpleNamespace(ROOT=Path('/prior'), verify_installation=verify_old)
        # Prior-installation trust is synthetic here. Actual code is loaded,
        # but this is not an acceptance of the remote pinned preflight.
        self.preflight = SimpleNamespace(load_verified=lambda: (old, dict(self.old_sources), prior))

    def test_real_modules_and_runtime_pair_load_without_dispatch(self):
        context = X.prepare(V, PIN, self.preflight)
        self.assertEqual(context['modules']['operator'].F.PLAN['scope'], 'order-expiry-image-only-0123')
        self.assertEqual(set(context['gates']), {'before', 'after'})
        self.assertEqual(context['runtimes']['after']['manifest']['schema'], '0123_management_account_domains')
        self.assertIs(context['modules']['window'], context['modules']['operator'].W)
        self.assertEqual(self.reverified, 1)
        self.assertEqual(context['modules']['admission'].DIRECTORIES,
                         {'before': BEFORE / 'admission', 'after': AFTER / 'admission'})

    def test_changed_candidate_runtime_refused(self):
        self.changed = AFTER / 'runtime/linux-runtime.py'
        with self.assertRaises(ValueError): X.prepare(V, PIN, self.preflight)

    def test_wrong_image_user_refused(self):
        self.image_user = '0:0'
        with self.assertRaises(ValueError): X.prepare(V, PIN, self.preflight)

    def test_wrong_bundle_pin_prevents_prior_load(self):
        self.preflight.load_verified = lambda: self.fail('prior loaded before bundle verification')
        with self.assertRaises(ValueError): X.prepare(V, '0' * 64, self.preflight)

    def test_changed_worker_source_refused(self):
        self.changed = TOOLS / 'mobile-candidate/order-expiry-state-transition.py'
        with self.assertRaises(ValueError): X.prepare(V, PIN, self.preflight)


if __name__ == '__main__':
    unittest.main()
