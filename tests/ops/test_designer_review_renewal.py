import copy
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

spec = importlib.util.spec_from_file_location('session_renew', Path(__file__).resolve().parents[2] / 'ops/designer-orders/renew-review.py')
renew = importlib.util.module_from_spec(spec)
spec.loader.exec_module(renew)
SOURCE = Path(renew.__file__).with_suffix('.mjs').read_text(encoding='utf-8')


class Fixture:
    def __init__(self, directory):
        self.directory = directory
        self.events = []
        self.calls = 0
        self.authorize = lambda scope: True
        self.outcome = 'accepted'
        self.break_after_intent = False
        self.lose_after_intent = False
        self.progress = {'revision': 235, 'phase': 'opened'}
        self.ledger = [{'id': str(i), 'checksum': 'a' * 64} for i in range(123)]
        self.value = {'maxCalls': 18, 'otherCount': 13, 'unresolved': 2, 'used': 13,
                      'newState': None, 'newAllowed': False, 'newFresh': False,
                      'scopeHash': renew.SCOPE, 'acceptanceId': renew.sha(json.dumps(
                          {'scopeHash': renew.SCOPE, 'probeId': renew.NEW_PROBE}, separators=(',', ':')).encode()),
                      'historySha256': 'a' * 64, 'budgetsSha256': 'b' * 64}
        self.op = Mock()
        self.op.after = Path('/srv/ido-mobile-candidate-v1/order-expiry-20260921-v1')
        self.op.progress.value = self.progress
        self.op.database.side_effect = lambda sql: copy.deepcopy(self.ledger)
        self.op.state.return_value = ({'status': 'ready', 'pending': None,
            'runtimeTemplateSha256': renew.TEMPLATE_SHA, 'resources': {'container': {'api': 'c' * 64}}}, self.op.after)
        self.op.assert_lease = Mock(side_effect=self.lease)
        self.op.C.inspect.return_value = {'Image': renew.API_IMAGE, 'Id': 'c' * 64, 'State': {'Running': True},
            'Config': {'Labels': {'io.ido.mobile-candidate-deployment': renew.ID, 'io.ido.mobile-candidate-role': 'api'}}}
        self.op.C.read.side_effect = lambda path, **kw: path.read_bytes()
        self.op.C.write_new.side_effect = self.write
        self.frame = bytearray(b'synthetic-private-frame')
        self.op.C.credentials.return_value.frame.return_value = self.frame
        self.op.C.transient.side_effect = self.dispatch

    def lease(self):
        self.events.append('lease')
        if self.lose_after_intent and (self.directory / 'intent.json').exists():
            raise ValueError('LEASE_LOST')

    def write(self, path, raw, mode):
        self.events.append(path.name)
        if path.exists():
            assert path.read_bytes() == raw
        else:
            path.write_bytes(raw)
        if path.name == 'intent.json' and self.break_after_intent:
            raise OSError('synthetic interruption after durable intent')

    def dispatch(self, *args, **kwargs):
        self.events.append('dispatch')
        assert (self.directory / 'intent.json').exists()
        self.calls += 1
        if self.outcome != 'unresolved':
            self.value.update(used=14, newState='completed', newAllowed=True, newFresh=True)
        else:
            self.value.update(used=14, newState='uncertain', unresolved=3)
        if self.outcome in ('reply-lost', 'unresolved'):
            raise TimeoutError('synthetic transport timeout')
        return json.dumps({'status': 'accepted', 'moderationPosts': 1, 'modelCalls': 0,
                           'scopeHash': renew.SCOPE, 'acceptanceId': self.value['acceptanceId']})

    def run(self, mode):
        with patch.object(renew, 'DIRECTORY', self.directory), \
                patch.object(renew.os, 'geteuid', return_value=0, create=True), \
                patch.object(renew.socket, 'gethostname', return_value='ido-staging-app-01'), \
                patch.object(renew.stat, 'S_IMODE', return_value=0o700), \
                patch.object(renew, 'PROGRESS_SHA', renew.sha(renew.canonical(self.progress))), \
                patch.object(renew, 'LEDGER_SHA', renew.sha(renew.canonical([{'id': str(i), 'checksum': 'a' * 64} for i in range(123)]))), \
                patch.object(renew, 'snapshot', side_effect=lambda op: copy.deepcopy(self.value)):
            return renew.run(mode, SOURCE, operator_factory=lambda: self.op, authorize=self.authorize)


class SessionReviewTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.f = Fixture(Path(self.temp.name) / 'review')

    def test_source_and_new_probe_are_fixed(self):
        self.assertEqual(renew.sha(SOURCE.encode()), renew.EXPECTED_NODE_SHA)
        self.assertEqual(SOURCE.count(renew.NEW_PROBE), 1)

    def test_missing_authorization_refuses_before_host_or_intent(self):
        self.f.authorize = None
        with self.assertRaisesRegex(ValueError, 'AUTHORIZATION_REQUIRED'):
            self.f.run('renew')
        self.f.op.acquire.assert_not_called()
        self.assertFalse(self.f.directory.exists())

    def test_revoked_authorization_keeps_intent_and_never_loads_credentials(self):
        scopes = []
        def authorize(scope):
            scopes.append(scope)
            return len(scopes) == 1
        self.f.authorize = authorize
        with self.assertRaisesRegex(ValueError, 'AUTHORIZATION_REQUIRED'):
            self.f.run('renew')
        self.assertTrue((self.f.directory / 'intent.json').exists())
        self.assertEqual(scopes[0], scopes[1])
        self.assertEqual(scopes[0]['maximumAdditionalCalls'], 1)
        self.f.op.C.credentials.assert_not_called()
        self.assertEqual(self.f.calls, 0)

    def test_check_never_loads_credentials_or_dispatches(self):
        self.assertEqual(self.f.run('check')['moderationPosts'], 0)
        self.assertFalse(self.f.directory.exists())
        self.f.op.C.credentials.assert_not_called()
        self.f.op.C.transient.assert_not_called()

    def test_success_preserves_history_then_reconciles_without_redispatch(self):
        result = self.f.run('renew')
        self.assertEqual(result['after']['used'], 14)
        self.assertEqual(result['after']['unresolved'], 2)
        self.assertLess(self.f.events.index('intent.json'), self.f.events.index('dispatch'))
        self.assertEqual(self.f.frame, bytearray(len(self.f.frame)))
        self.f.run('reconcile')
        self.assertEqual(self.f.calls, 1)
        self.f.op.C.credentials.assert_called_once()

    def test_renew_cannot_replay_existing_intent(self):
        self.f.run('renew')
        with self.assertRaisesRegex(ValueError, 'USE_RECONCILE'):
            self.f.run('renew')
        self.assertEqual(self.f.calls, 1)

    def test_interruption_after_intent_never_dispatches_on_resume(self):
        self.f.break_after_intent = True
        with self.assertRaises(OSError):
            self.f.run('renew')
        with self.assertRaises(ValueError):
            self.f.run('reconcile')
        self.assertEqual(self.f.calls, 0)
        self.f.op.C.credentials.assert_not_called()

    def test_lost_reply_reconciles_confirmed_database_receipt(self):
        self.f.outcome = 'reply-lost'
        with self.assertRaises(TimeoutError):
            self.f.run('renew')
        self.assertEqual(self.f.run('reconcile')['status'], 'accepted')
        self.assertEqual(self.f.calls, 1)
        self.assertEqual(self.f.frame, bytearray(len(self.f.frame)))

    def test_uncertain_outcome_never_retries(self):
        self.f.outcome = 'unresolved'
        with self.assertRaises(TimeoutError):
            self.f.run('renew')
        with self.assertRaises(ValueError):
            self.f.run('reconcile')
        self.assertEqual(self.f.calls, 1)

    def test_reconcile_without_intent_cannot_create_one(self):
        with self.assertRaisesRegex(ValueError, 'INTENT_REQUIRED'):
            self.f.run('reconcile')
        self.assertFalse(self.f.directory.exists())

    def test_full_ledger_drift_rejected_even_with_same_count(self):
        self.f.ledger[40]['checksum'] = 'b' * 64
        with self.assertRaisesRegex(ValueError, 'SCHEMA_CHANGED'):
            self.f.run('renew')
        self.assertFalse(self.f.directory.exists())

    def test_lease_loss_after_intent_prevents_credential_loading(self):
        self.f.lose_after_intent = True
        with self.assertRaisesRegex(ValueError, 'LEASE_LOST'):
            self.f.run('renew')
        self.f.op.C.credentials.assert_not_called()

    def test_history_budget_or_stale_proof_cannot_be_reconciled(self):
        self.f.run('renew')
        original = copy.deepcopy(self.f.value)
        for key, value in [('historySha256', 'c' * 64), ('budgetsSha256', 'c' * 64),
                           ('maxCalls', 19), ('otherCount', 14), ('newFresh', False), ('newAllowed', False)]:
            with self.subTest(key=key):
                self.f.value = {**original, key: value}
                with self.assertRaises(ValueError):
                    self.f.run('reconcile')
        self.assertEqual(self.f.calls, 1)

    def test_tampered_intent_is_rejected(self):
        self.f.run('renew')
        path = self.f.directory / 'intent.json'
        value = json.loads(path.read_bytes()); value['maximumAdditionalCalls'] = 2
        path.write_text(json.dumps(value))
        with self.assertRaisesRegex(ValueError, 'INTENT_CHANGED'):
            self.f.run('reconcile')
        self.assertEqual(self.f.calls, 1)

    def test_receipt_write_failure_reconciles_without_another_call(self):
        original_write = self.f.write
        def write(path, raw, mode):
            if path.name == 'receipt.json':
                raise OSError('synthetic disk full')
            return original_write(path, raw, mode)
        self.f.op.C.write_new.side_effect = write
        with self.assertRaises(OSError):
            self.f.run('renew')
        self.f.op.C.write_new.side_effect = original_write
        self.f.run('reconcile')
        self.assertEqual(self.f.calls, 1)

    def test_credential_loading_failure_keeps_intent_without_dispatch(self):
        self.f.op.C.credentials.side_effect = OSError('synthetic credential unavailable')
        with self.assertRaises(OSError):
            self.f.run('renew')
        with self.assertRaises(ValueError):
            self.f.run('reconcile')
        self.assertEqual(self.f.calls, 0)
        self.f.op.progress.close.assert_called()

    def test_unowned_completed_proof_cannot_be_adopted(self):
        self.f.value.update(used=14, newState='completed', newAllowed=True, newFresh=True)
        with self.assertRaisesRegex(ValueError, 'UNOWNED_PROOF'):
            self.f.run('renew')
        self.assertFalse((self.f.directory / 'intent.json').exists())
        self.f.op.C.credentials.assert_not_called()

    def test_runtime_drift_cannot_create_intent(self):
        state, folder = self.f.op.state.return_value
        self.f.op.state.return_value = ({**state, 'runtimeTemplateSha256': '0' * 64}, folder)
        with self.assertRaisesRegex(ValueError, 'RUNTIME_CHANGED'):
            self.f.run('renew')
        self.assertFalse(self.f.directory.exists())


if __name__ == '__main__':
    unittest.main()
