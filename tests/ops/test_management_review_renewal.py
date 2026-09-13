import copy
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('renew', Path(__file__).resolve().parents[2] / 'ops/management/renew-startup-review.py')
renew = importlib.util.module_from_spec(spec)
spec.loader.exec_module(renew)


class ReviewRenewalTests(unittest.TestCase):
    def before(self):
        return {'maxCalls': 18, 'otherCount': 10, 'unresolved': 2, 'used': 10,
                'newState': None, 'newAllowed': False, 'newFresh': False,
                **{key: 'a' * 64 for key in ('scopeHash', 'acceptanceId', 'historySha256', 'budgetsSha256')}}

    def after(self):
        return {**self.before(), 'used': 11, 'newState': 'completed', 'newAllowed': True, 'newFresh': True}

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
                           ('maxCalls', 19), ('otherCount', 9), ('unresolved', 0), ('used', 12)]:
            after = copy.deepcopy(self.after())
            after[key] = value
            with self.assertRaises(ValueError):
                renew.preserve(self.before(), after)


if __name__ == '__main__':
    unittest.main()
