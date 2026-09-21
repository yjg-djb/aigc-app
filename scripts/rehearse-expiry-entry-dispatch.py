"""Entry lifecycle tests: synthetic common/operator; no host/service commands."""
import hashlib
import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('context', Path(__file__).resolve().parents[1] /
                                              'ops/mobile-candidate/order-expiry-context.py')
X = importlib.util.module_from_spec(spec)
spec.loader.exec_module(X)


class Tests(unittest.TestCase):
    def test_admission_pair_uses_current_roots_without_mutating_prior(self):
        path = Path(__file__).resolve().parents[1] / 'ops/mobile-candidate/session-review-admission.py'
        original = X.module('old', path.read_bytes(), path)
        snapshot = dict(original.DIRECTORIES)
        adapter = X.admission_pair(path.read_bytes(), path, Path('/current'), Path('/candidate'))
        self.assertEqual(adapter.DIRECTORIES, {'before': Path('/current/admission'),
                                              'after': Path('/candidate/admission')})
        self.assertEqual(original.DIRECTORIES, snapshot)

    def setUp(self):
        self.actions = []
        self.raw = json.dumps({'revision': 225, 'phase': 'opened', 'manifestSha256': 'fixture',
                               'sessionReviewSwitch': {'historical': True}}).encode()
        canonical = lambda v: json.dumps(v, sort_keys=True, separators=(',', ':')).encode()
        journal = SimpleNamespace(FIELD='orderExpirySwitch', canonical=canonical, BASE=SimpleNamespace(
            BASELINE_REVISION=225, BASELINE_SHA=hashlib.sha256(canonical(json.loads(self.raw))).hexdigest()))
        self.plan = {'scope': 'order-expiry-image-only-0123'}
        self.entry, self.fail, self.race = None, False, False
        def progress(manifest):
            self.assertEqual(manifest, 'fixture')
            self.actions.append('lock')
            if self.race: self.raw += b' '
            return SimpleNamespace(close=lambda: self.actions.append('close'))
        common = SimpleNamespace(PRIVATE=Path('/fixture'), read=lambda *a, **k: self.raw, Progress=progress)
        self.ctx = {'common': common, 'modules': {'operator': SimpleNamespace(F=SimpleNamespace(PLAN=self.plan), J=journal)}}
        def build(ctx, progress, authorization):
            self.actions.append('build')
            self.authorize = authorization
            def execute(mode):
                self.actions.append(mode)
                if self.fail: raise RuntimeError('synthetic dispatch failure')
                return {'status': 'fixture-result'}
            return SimpleNamespace(assert_lease_and_plan=lambda p: p == self.plan,
                                   read_entry=lambda: self.entry, execute=execute)
        mock = patch.object(X, 'build', build)
        mock.start(); self.addCleanup(mock.stop)

    def request(self, mode='apply', scope='order-expiry-image-only-0123'):
        return {'mode': mode, 'authorization': scope}

    def test_apply_closes_lock_and_binds_authorization(self):
        self.assertEqual(X.execute(self.ctx, self.request())['status'], 'fixture-result')
        self.assertEqual(self.actions, ['lock', 'build', 'apply', 'close'])
        self.assertTrue(self.authorize(self.plan, 'apply'))
        self.assertFalse(self.authorize(self.plan, 'recover'))
        self.assertFalse(self.authorize({'scope': 'other'}, 'apply'))

    def test_recover_and_finish_preserve_existing_entry(self):
        for mode in ('recover', 'finish'):
            self.actions.clear(); self.entry = {'existing': True}
            X.execute(self.ctx, self.request(mode))
            self.assertEqual(self.actions, ['lock', 'build', mode, 'close'])

    def test_no_scope_no_lock(self):
        with self.assertRaises(ValueError): X.execute(self.ctx, self.request(scope=None))
        self.assertEqual(self.actions, [])

    def test_invalid_mode_no_lock(self):
        with self.assertRaises(ValueError): X.execute(self.ctx, self.request('reset'))
        self.assertEqual(self.actions, [])

    def test_extra_arguments_refused(self):
        with self.assertRaises(ValueError): X.execute(self.ctx, {**self.request(), 'force': True})
        self.assertEqual(self.actions, [])

    def test_baseline_change_no_lock(self):
        self.raw = self.raw.replace(b'true', b'false')
        with self.assertRaises(ValueError): X.execute(self.ctx, self.request())
        self.assertEqual(self.actions, [])

    def test_race_after_lock_closes_without_build(self):
        self.race = True
        with self.assertRaises(ValueError): X.execute(self.ctx, self.request())
        self.assertEqual(self.actions, ['lock', 'close'])

    def test_apply_refuses_existing_attempt(self):
        self.entry = {'existing': True}
        with self.assertRaises(ValueError): X.execute(self.ctx, self.request())
        self.assertEqual(self.actions, ['lock', 'build', 'close'])

    def test_recover_refuses_missing_attempt(self):
        with self.assertRaises(ValueError): X.execute(self.ctx, self.request('recover'))
        self.assertEqual(self.actions, ['lock', 'build', 'close'])

    def test_dispatch_failure_closes_without_retry(self):
        self.fail = True
        with self.assertRaises(RuntimeError): X.execute(self.ctx, self.request())
        self.assertEqual(self.actions, ['lock', 'build', 'apply', 'close'])


if __name__ == '__main__':
    unittest.main()
