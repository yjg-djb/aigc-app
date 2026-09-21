import hashlib
import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

spec = importlib.util.spec_from_file_location('entry', Path(__file__).resolve().parents[2] / 'ops/mobile-candidate/session-review-entry.py')
E = importlib.util.module_from_spec(spec)
spec.loader.exec_module(E)


class EntryTests(unittest.TestCase):
    def setUp(self):
        self.value = {'revision': 214, 'phase': 'opened', 'manifestSha256': 'fixture'}
        self.raw = json.dumps(self.value).encode()
        canonical = lambda v: json.dumps(v, sort_keys=True).encode()
        self.C = Mock(PRIVATE=Path('/fixture'))
        self.C.read.return_value = self.raw
        self.progress = self.C.Progress.return_value
        self.op = Mock()
        self.op.read_entry.return_value = None
        self.op.assert_lease_and_plan = Mock(return_value=True)
        self.op.host.verify_ready.return_value = True
        self.op.execute.return_value = {'status': 'complete'}
        self.binding = Mock()
        self.binding.verify_effective_units.return_value = True
        self.modules = {'journal': SimpleNamespace(FIELD='sessionReviewSwitch', canonical=canonical,
                         BASELINE_SHA=hashlib.sha256(canonical(self.value)).hexdigest()),
                        'host': Mock(), 'flow': SimpleNamespace(PLAN={'schema': 'fixed'}),
                        'window': SimpleNamespace(clock=Mock())}
        self.modules['host'].build_with_database.return_value = self.op
        self.preflight = Mock()
        self.preflight.run.return_value = {'selected': 'before', 'businessIdle': True,
                                          'newReviewPresent': False, 'admissionOpen': True}
        self.load = patch.object(E, 'load_preflight', return_value=self.preflight)
        self.load.start(); self.addCleanup(self.load.stop)
        self.context = patch.object(E, 'context', return_value=(self.C, self.modules, self.binding, {}, {}))
        self.context.start(); self.addCleanup(self.context.stop)

    def request(self, mode):
        return {'mode': mode, 'authorization': None if mode == 'check' else E.SCOPE}

    def test_check_never_dispatches_or_authorizes(self):
        result = E.execute(self.request('check'))
        self.assertEqual(result['status'], 'switch-entry-check-passed')
        self.op.execute.assert_not_called()
        authorize = self.modules['host'].build_with_database.call_args.args[6]
        self.assertFalse(authorize(self.modules['flow'].PLAN, 'apply'))
        self.progress.close.assert_called_once()

    def test_missing_proof_refuses_before_lease(self):
        with self.assertRaises(ValueError): E.execute(self.request('apply'))
        self.C.Progress.assert_not_called()

    def test_apply_dispatches_once_with_exact_scope(self):
        self.preflight.run.return_value['newReviewPresent'] = True
        E.execute(self.request('apply'))
        self.op.execute.assert_called_once_with('apply')
        authorize = self.modules['host'].build_with_database.call_args.args[6]
        self.assertTrue(authorize(self.modules['flow'].PLAN, 'apply'))
        self.assertFalse(authorize({'schema': 'wrong'}, 'apply'))
        self.assertFalse(authorize(self.modules['flow'].PLAN, 'recover'))
        self.progress.close.assert_called_once()

    def test_dispatch_failure_releases_without_retry(self):
        self.preflight.run.return_value['newReviewPresent'] = True
        self.op.execute.side_effect = RuntimeError('fixture')
        with self.assertRaises(RuntimeError): E.execute(self.request('apply'))
        self.op.execute.assert_called_once()
        self.progress.close.assert_called_once()

    def test_changed_journal_refuses_and_releases(self):
        self.C.read.side_effect = [self.raw, b'changed']
        with self.assertRaises(ValueError): E.execute(self.request('check'))
        self.op.execute.assert_not_called()
        self.progress.close.assert_called_once()

    def test_existing_journal_refuses_apply(self):
        self.preflight.run.return_value['newReviewPresent'] = True
        self.op.read_entry.return_value = {'stage': 'start-intent'}
        with self.assertRaises(ValueError): E.execute(self.request('apply'))
        self.op.execute.assert_not_called()

    def test_finish_uses_existing_journal_without_ready_preflight(self):
        self.op.read_entry.return_value = {'stage': 'start-intent'}
        E.execute(self.request('finish'))
        self.preflight.run.assert_not_called()
        self.op.execute.assert_called_once_with('finish')
        self.progress.close.assert_called_once()

    def test_recover_without_journal_refused(self):
        with self.assertRaises(ValueError): E.execute(self.request('recover'))
        self.op.execute.assert_not_called()

    def test_bad_requests_refused_before_loading(self):
        with patch.object(E, 'load_preflight') as load:
            for request in ({'mode': 'renew', 'authorization': E.SCOPE},
                            {'mode': 'apply', 'authorization': None},
                            {'mode': 'check', 'authorization': E.SCOPE},
                            {'mode': 'apply', 'authorization': E.SCOPE, 'skip': True}):
                with self.subTest(request=request), self.assertRaises(ValueError): E.execute(request)
            load.assert_not_called()


if __name__ == '__main__':
    unittest.main()
