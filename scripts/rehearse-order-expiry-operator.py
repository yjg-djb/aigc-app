"""Combined real Linux files/locks; synthetic host, DB, systemctl and authority."""
import hashlib
import importlib.util
import json
from pathlib import Path
import unittest
from unittest.mock import patch


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


T = load('original_operator_tests', '/work/src/rehearse-session-switch-operator.py')
O = load('expiry_operator', '/work/ops/mobile-candidate/order-expiry-switch-operator.py')
X = load('expiry_context', '/work/ops/mobile-candidate/order-expiry-context.py')
T.H.J, T.H.F = O.J, O.F.FLOW
T.H.BASE.update(revision=225, sessionReviewSwitch={'syntheticHistory': True})
O.J.BASE.BASELINE_SHA = hashlib.sha256(O.J.canonical(T.H.BASE)).hexdigest()
T.U, T.W = O.U.BASE, O.W
T.SC.Systemctl.dispatch_prefix = 'order-expiry-'


class Backup:
    def __init__(self):
        self.created = 0
        self.fail = False
        self.running = set()

    def start(self, role):
        self.running.add(role)

    def backup(self):
        self.created += 1
        if self.fail:
            raise ValueError('synthetic backup failure')
        return {'synthetic': True, 'planSha256': O.B.BASE.PLAN}

    def verify_backup(self, receipt):
        assert receipt == {'synthetic': True, 'planSha256': O.B.BASE.PLAN}

    def close(self):
        self.running.clear()


class Tests(T.OperatorTests):
    def dispatch(self, mode):
        self.progress.close()
        def build(context, progress, authorization):
            self.progress = progress
            self.host.authorize = authorization
            self.operator = self.make()
            return self.operator
        with patch.object(X, 'build', build):
            return X.execute({'common': T.H.C, 'modules': {'operator': O}},
                             {'mode': mode, 'authorization': O.F.PLAN['scope']})

    def test_entry_with_real_journal_apply_then_finish(self):
        self.assertEqual(self.dispatch('apply')['status'], 'candidate-ready')
        calls = list(self.host.fake.calls)
        self.assertEqual(self.dispatch('finish')['status'], 'candidate-ready')
        self.assertEqual(calls, self.host.fake.calls)
        self.assertEqual(self.backup.created, 1)
        self.assertIsNone(self.progress.fd)

    def test_entry_recovers_partial_transition_without_second_stop(self):
        self.host.transition_failure = True
        with self.assertRaises(T.H.F.SwitchFailed):
            self.dispatch('apply')
        self.assertIsNone(self.progress.fd)
        self.assertFalse(self.host.opened)
        self.host.transition_failure = False
        self.assertEqual(self.dispatch('recover')['status'], 'candidate-ready')
        self.assertEqual(sum(a == 'stop' for a, _, _ in self.host.fake.calls), 1)
        self.assertEqual(sum(a == 'start' for a, _, _ in self.host.fake.calls), 1)
        self.assertEqual(self.backup.created, 1)

    def make(self):
        if not hasattr(self, 'backup'):
            self.backup = Backup()
        self.host.verify_image_delivery = lambda plan: plan == O.F.PLAN and self.host.files
        self.host.verify_schema_and_agent_storage = lambda plan: plan == O.F.PLAN
        O.U.BASE.ROOT = T.U.ROOT
        return O.SwitchOperator(T.H.C, self.progress, self.host, T.BASELINE, lambda: self.backup,
                                sample=lambda: dict(self.host.now))

    def test_backup_once_and_old_history_preserved(self):
        old_clock = T.H.C.PRIVATE / 'session-review-clock.json'
        old_clock.write_bytes(b'historical evidence unchanged')
        old_clock.chmod(0o400)
        self.operator.execute('apply')
        self.assertEqual(self.backup.created, 1)
        self.assertFalse(self.backup.running)
        self.assertEqual(self.progress.value['sessionReviewSwitch'], {'syntheticHistory': True})
        self.assertTrue((T.H.C.PRIVATE / 'order-expiry-clock.json').exists())
        self.assertEqual(old_clock.read_bytes(), b'historical evidence unchanged')

    def test_expired_provider_proof_never_stops_service(self):
        original = self.host.database
        def expired(sql):
            proof = original(sql)
            proof['completedAt'] = proof['databaseNow'] - O.W.DAY
            return proof
        self.host.database = expired
        self.rejected()
        self.assertTrue(self.host.opened and self.host.running)
        self.assertEqual(self.backup.created, 0)
        self.assertFalse(any(a == 'stop' for a, _, _ in self.host.fake.calls))

    def test_failed_backup_prevents_selection_and_start(self):
        self.backup.fail = True
        self.rejected()
        self.assertEqual(self.host.transitions, 0)
        self.assertFalse(self.host.opened or self.host.running or self.backup.running)
        self.assertFalse(any(a == 'start' for a, _, _ in self.host.fake.calls))
        self.backup.fail = False
        self.reopen()
        self.operator = self.make()
        self.rejected('recover')
        self.assertEqual(self.backup.created, 1)

    def test_schema_changed_after_start_keeps_admission_closed(self):
        checks = []
        def schema(plan):
            checks.append((self.host.running, self.host.target))
            return plan == O.F.PLAN and not (self.host.running and self.host.target == 'after')
        self.host.verify_schema_and_agent_storage = schema
        self.rejected()
        self.assertIn((True, 'after'), checks)
        self.assertTrue(self.host.running)
        self.assertFalse(self.host.opened)
        self.assertNotEqual(self.operator.read_entry()['stage'], 'complete')
        self.assertEqual(sum(a == 'start' for a, _, _ in self.host.fake.calls), 1)

    def test_image_delivery_changed_after_start_keeps_admission_closed(self):
        self.host.verify_image_delivery = lambda plan: plan == O.F.PLAN and not (
            self.host.running and self.host.target == 'after')
        self.rejected()
        self.assertTrue(self.host.running)
        self.assertFalse(self.host.opened)
        self.assertNotEqual(self.operator.read_entry()['stage'], 'complete')

    def test_finish_rechecks_schema_without_second_start(self):
        self.host.fake.after_start = True
        self.rejected()
        self.reopen()
        self.operator = self.make()
        self.host.verify_schema_and_agent_storage = lambda plan: False
        self.rejected('finish')
        self.assertFalse(self.host.opened)
        self.assertEqual(sum(a == 'start' for a, _, _ in self.host.fake.calls), 1)


if __name__ == '__main__':
    result = unittest.TextTestRunner().run(unittest.defaultTestLoader.loadTestsFromTestCase(Tests))
    print(json.dumps({'tests': result.testsRun, 'passed': result.wasSuccessful(),
                      'realLocksJournalsReceiptsUnits': True, 'hostDatabaseSystemctlSynthetic': True,
                      'deployed': False}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
