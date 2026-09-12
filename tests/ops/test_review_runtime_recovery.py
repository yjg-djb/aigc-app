import copy
import importlib.util
from pathlib import Path
import unittest
from types import SimpleNamespace
from unittest.mock import Mock

SOURCE = Path(__file__).resolve().parents[2] / 'ops/mobile-candidate/recover-review-runtime.py'
spec = importlib.util.spec_from_file_location('review_recovery', SOURCE)
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)


def observation(completed=False):
    return {'maxCalls': 18, 'oldAccepted': True, 'otherCount': 4,
            'count': 5 if completed else 4, 'newState': 'completed' if completed else None,
            'newAllowed': completed, 'newFresh': completed,
            'historySha256': 'a' * 64, 'budgetsSha256': 'b' * 64}


class ReviewRecoveryTests(unittest.TestCase):
    def test_exactly_one_new_proof_allowed(self):
        m.validate_preservation(observation(), observation(True))

    def test_completed_fixed_probe_retry_spends_nothing(self):
        m.validate_preservation(observation(True), observation(True))

    def test_incomplete_dispatch_must_not_retry(self):
        for state in ('started', 'uncertain'):
            with self.subTest(state=state), self.assertRaisesRegex(ValueError, 'RECONCILIATION'):
                m.validate_snapshot({**observation(), 'newState': state, 'count': 5})

    def test_expired_or_rejected_completed_probe_stops(self):
        for key in ('newAllowed', 'newFresh'):
            with self.subTest(key=key), self.assertRaises(ValueError):
                m.validate_snapshot({**observation(True), key: False})

    def test_prior_receipts_and_scope_budget_are_immutable(self):
        for key in ('historySha256', 'budgetsSha256'):
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, 'HISTORICAL'):
                m.validate_preservation(observation(), {**observation(True), key: 'c' * 64})

    def test_changed_budget_or_other_consumption_stops(self):
        for change in ({'maxCalls': 19}, {'otherCount': 5}, {'count': 6}, {'oldAccepted': False}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                m.validate_snapshot({**observation(), **change})

    def test_missing_new_proof_cannot_open(self):
        with self.assertRaisesRegex(ValueError, 'NEW_PROOF_REQUIRED'):
            m.validate_preservation(observation(), observation())

    def test_global_audit_preserved_projection(self):
        original = {'revision': 138, 'phase': 'opened', 'review': {'scopeHash': 'a' * 64},
                    'identityAlipayMaintenance': {'adminRevoked': True}}
        renewed = {**copy.deepcopy(original), 'revision': 143, m.FIELD: {'stage': 'opened'}}
        self.assertEqual(m.preserved(original), m.preserved(renewed))
        renewed['review']['scopeHash'] = 'b' * 64
        self.assertNotEqual(m.preserved(original), m.preserved(renewed))

    def test_acceptance_hash_uses_server_json_order(self):
        self.assertEqual(m.review_identity('a' * 64, '9fb67ced-e0f5-49c9-bdb9-9cdd78c04bbf'),
                         m.sha(b'{"scopeHash":"' + b'a' * 64 + b'","probeId":"9fb67ced-e0f5-49c9-bdb9-9cdd78c04bbf"}'))
        with self.assertRaises(ValueError):
            m.review_identity("scope' OR true", 'x')

    def test_ready_binds_successor_for_original_quota_validator(self):
        run = object.__new__(m.Recovery)
        old_manifest = {'newTemplateSha256': 'a' * 64}
        run.following = {'newTemplateSha256': 'b' * 64}
        run.ctx = SimpleNamespace(A=SimpleNamespace(ready=Mock()), following=old_manifest, parent_delivery={'grantPlanSha256': 'same'})
        run.control = SimpleNamespace(quota=Mock())
        run.R = run.n = run.old = run.live = None
        run.i = SimpleNamespace(AUTHORITY='c' * 64)
        current = {'runtimeTemplateSha256': 'b' * 64}
        run.state = Mock(return_value=(current, None))
        run.ready(False)
        passed_ctx, passed_state = run.control.quota.call_args.args
        self.assertIs(passed_ctx.following, run.following)
        self.assertIs(passed_ctx.parent_delivery, run.ctx.parent_delivery)
        self.assertIs(run.ctx.following, old_manifest)
        self.assertIs(passed_state, current)
        run.state.return_value = ({'runtimeTemplateSha256': 'd' * 64}, None)
        with self.assertRaisesRegex(ValueError, 'TEMPLATE_MISMATCH'):
            run.ready(False)
        self.assertEqual(run.control.quota.call_count, 1)

    def test_resume_completed_proof_never_invokes_provider_helper(self):
        run = object.__new__(m.Recovery)
        run.closed_stopped = Mock()
        run.after = Path('/verified-runtime')
        maintenance = Mock()
        maintenance.operator.side_effect = AssertionError('paid helper must not execute')
        db = SimpleNamespace(C=SimpleNamespace(), Maintenance=Mock(return_value=maintenance))
        run.C = SimpleNamespace(module=Mock(return_value=db), read=Mock(return_value=b'{"compose":{"services":{"api":{"image":"api"},"app-db":{"image":"db"}}}}'))
        run.n = SimpleNamespace(C=SimpleNamespace(credentials=Mock(return_value=Mock())))
        run.following = run.progress = None
        run.derivation = SimpleNamespace(NEW_PROBE='9fb67ced-e0f5-49c9-bdb9-9cdd78c04bbf')
        run.parent = {'review': {'scopeHash': 'c' * 64}}
        receipt = {'status': 'ai-server-review-accepted', 'modelCalls': 0, 'moderationPosts': 1,
                   'scopeHash': 'c' * 64, 'acceptanceId': m.review_identity('c' * 64, run.derivation.NEW_PROBE)}
        run.entry = {'before': observation(), 'receipt': receipt}
        run.snapshot = Mock(side_effect=[observation(True), observation(True)])
        run.update = Mock()
        run.renew()
        maintenance.operator.assert_not_called()
        maintenance.stop_all.assert_called_once()
        self.assertEqual(run.update.call_args.kwargs['receipt'], receipt)


if __name__ == '__main__':
    unittest.main()
