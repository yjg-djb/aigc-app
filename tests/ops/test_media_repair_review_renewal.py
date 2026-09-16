import copy
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import Mock, patch

spec = importlib.util.spec_from_file_location('renew', Path(__file__).resolve().parents[2] / 'ops/media-repair/renew-startup-review.py')
renew = importlib.util.module_from_spec(spec)
spec.loader.exec_module(renew)


class ReviewRenewalTests(unittest.TestCase):
    def before(self):
        return {'maxCalls': 18, 'otherCount': 11, 'unresolved': 2, 'used': 11,
                'newState': None, 'newAllowed': False, 'newFresh': False,
                **{key: 'a' * 64 for key in ('scopeHash', 'acceptanceId', 'historySha256', 'budgetsSha256')}}

    def after(self):
        return {**self.before(), 'used': 12, 'newState': 'completed', 'newAllowed': True, 'newFresh': True}

    def test_one_new_proof_preserves_old_uncertain_receipts_and_budget(self):
        renew.preserve(self.before(), self.after())
        renew.preserve(self.after(), self.after())

    def test_unknown_or_started_dispatch_cannot_be_retried(self):
        for state in ['started', 'uncertain', 'failed']:
            with self.assertRaisesRegex(ValueError, 'UNCERTAIN_DO_NOT_RETRY'):
                renew.validate({**self.before(), 'newState': state})

    def test_deny_stale_or_missing_proof_cannot_complete(self):
        for value in [self.before(), {**self.after(), 'newFresh': False}, {**self.after(), 'newAllowed': False}]:
            with self.assertRaises(ValueError):
                renew.validate(value, after=True)

    def test_budget_reset_old_receipt_rewrite_or_unrelated_consumption_rejected(self):
        for key, value in [('historySha256', 'b' * 64), ('budgetsSha256', 'b' * 64),
                           ('scopeHash', 'b' * 64), ('acceptanceId', 'b' * 64),
                           ('maxCalls', 19), ('otherCount', 9), ('unresolved', 0), ('used', 13)]:
            after = copy.deepcopy(self.after())
            after[key] = value
            with self.assertRaises(ValueError):
                renew.preserve(self.before(), after)

    def test_probe_source_is_fixed_and_contains_no_model_or_restart_entrypoint(self):
        source = (Path(renew.__file__).with_suffix('.mjs')).read_text()
        self.assertEqual(renew.sha(source.encode()), renew.EXPECTED_NODE_SHA)
        self.assertEqual(source.count(renew.NEW_PROBE), 1)
        self.assertIn("if (++moderationPosts > 1) throw Error('REVIEW_CALL_LIMIT')", source)
        self.assertIn('modelCalls: 0', source)
        self.assertNotIn('systemctl', source)

    def test_check_does_not_load_credentials_or_create_intent(self):
        source = Path(renew.__file__).with_suffix('.mjs').read_text()
        progress = {'revision': 214, 'phase': 'opened'}
        op = Mock()
        op.progress.value = progress
        op.after = Path('/srv/ido-mobile-candidate-v1/management-20260913-v2')
        op.state.return_value = ({'status': 'ready'}, op.after)
        op.database.return_value = {'schema': '0123_management_account_domains', 'count': 123}
        with patch.object(renew.os, 'geteuid', return_value=0, create=True), \
                patch.object(renew.socket, 'gethostname', return_value='ido-staging-app-01'), \
                patch.object(renew, 'load_control', return_value=op), \
                patch.object(renew, 'PROGRESS_SHA', renew.sha(renew.canonical(progress))), \
                patch.object(renew, 'snapshot', return_value=self.before()):
            result = renew.run('check', source)
        self.assertEqual(result['moderationPosts'], 0)
        self.assertTrue(result['readOnly'])
        op.C.credentials.assert_not_called()
        op.C.write_new.assert_not_called()
        op.C.transient.assert_not_called()
        op.progress.close.assert_called_once()


if __name__ == '__main__':
    unittest.main()
