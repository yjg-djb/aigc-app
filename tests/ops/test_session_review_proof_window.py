"""Deterministic clock/database tests; no live proof or authorization."""
import copy
import importlib.util
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'ops/mobile-candidate' / file)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


W = load('proof_window', 'session-review-proof-window.py')
F = load('switch_flow', 'session-review-switch-flow.py')


class WindowTests(unittest.TestCase):
    def setUp(self):
        self.before = {'bootId': '12345678-1234-1234-1234-123456789abc', 'uptime': 1000, 'wall': 1800000000}
        self.after = self.advance(1)
        self.proof = {'databaseNow': self.before['wall'] + 0.5, 'acceptanceId': W.ACCEPTANCE,
                      'scopeHash': W.SCOPE, 'state': 'completed', 'purpose': 'probe', 'decision': 'allow',
                      'completedAt': self.before['wall'] - 3600}

    def advance(self, seconds):
        return {**self.before, 'uptime': self.before['uptime'] + seconds, 'wall': self.before['wall'] + seconds}

    def capture(self):
        samples = iter([self.before, self.after])
        return W.capture(lambda sql: self.proof, F.PLAN, lambda: next(samples))

    def test_capture_and_offline_checks(self):
        evidence = self.capture()
        for action, seconds in [('prepare', 1), ('stop', 200), ('select', 550), ('start', 800), ('finish', 1400)]:
            self.assertTrue(W.check(evidence, F.PLAN, action, self.advance(seconds)))

    def test_query_fixed_to_new_proof(self):
        self.assertIn(W.ACCEPTANCE, W.SQL)
        self.assertNotIn('UPDATE', W.SQL)
        self.assertNotIn('INSERT', W.SQL)

    def test_missing_proof(self):
        self.proof = None
        with self.assertRaises(ValueError):
            self.capture()

    def test_wrong_proof_binding(self):
        for field in ('acceptanceId', 'scopeHash', 'state', 'purpose', 'decision'):
            original = self.proof[field]
            self.proof[field] = 'wrong'
            with self.subTest(field=field), self.assertRaises(ValueError):
                self.capture()
            self.proof[field] = original

    def test_expired_proof(self):
        self.proof['completedAt'] = self.proof['databaseNow'] - W.DAY
        with self.assertRaises(ValueError):
            self.capture()

    def test_future_completion(self):
        self.proof['completedAt'] = self.proof['databaseNow'] + 1
        with self.assertRaises(ValueError):
            self.capture()

    def test_insufficient_recovery_margin(self):
        self.proof['completedAt'] = self.proof['databaseNow'] - W.DAY + 2100
        with self.assertRaises(ValueError):
            self.capture()

    def test_latency_consumes_proof_lifetime(self):
        self.proof['completedAt'] = self.proof['databaseNow'] - W.DAY + 2110
        self.after = self.advance(15)
        with self.assertRaises(ValueError):
            self.capture()

    def test_slow_query(self):
        self.after = self.advance(16)
        with self.assertRaises(ValueError):
            self.capture()

    def test_database_clock_mismatch(self):
        self.proof['databaseNow'] += 10
        with self.assertRaises(ValueError):
            self.capture()

    def test_reboot_invalidates(self):
        current = {**self.advance(5), 'bootId': '87654321-1234-1234-1234-123456789abc'}
        with self.assertRaises(ValueError):
            W.check(self.capture(), F.PLAN, 'stop', current)

    def test_backward_uptime_invalidates(self):
        with self.assertRaises(ValueError):
            W.check(self.capture(), F.PLAN, 'stop', self.advance(0))

    def test_wall_clock_jumps_both_directions(self):
        for delta in (-10, 10):
            current = self.advance(5)
            current['wall'] += delta
            with self.subTest(delta=delta), self.assertRaises(ValueError):
                W.check(self.capture(), F.PLAN, 'stop', current)

    def test_stage_time_boundaries(self):
        evidence = self.capture()
        for action, reserve in W.RESERVE.items():
            boundary = 1801 - reserve
            self.assertTrue(W.check(evidence, F.PLAN, action, self.advance(boundary)))
            with self.subTest(action=action), self.assertRaises(ValueError):
                W.check(evidence, F.PLAN, action, self.advance(boundary + 0.01))

    def test_deadline_tamper(self):
        evidence = self.capture()
        evidence['deadlineUptime'] += 86400
        with self.assertRaises(ValueError):
            W.check(evidence, F.PLAN, 'start', self.advance(1000))

    def test_plan_change(self):
        plan = {**F.PLAN, 'schema': 'another'}
        with self.assertRaises(ValueError):
            W.check(self.capture(), plan, 'stop', self.advance(1))

    def test_nonfinite_and_boolean_timestamps(self):
        for value in (float('nan'), float('inf'), True, -1):
            self.proof['completedAt'] = value
            with self.subTest(value=value), self.assertRaises(ValueError):
                self.capture()

    def test_snapshot_does_not_alias_inputs(self):
        evidence = self.capture()
        saved = copy.deepcopy(evidence)
        self.proof['decision'] = 'changed'
        self.before['wall'] = 0
        self.assertEqual(evidence, saved)


if __name__ == '__main__':
    unittest.main()
