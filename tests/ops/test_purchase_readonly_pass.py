"""Full service checks fence a read-only pass; intervening drift still refuses."""
import copy
import unittest

import test_purchase_stopped_writers as F


class ReadonlyPassTests(unittest.TestCase):
    setUpClass = classmethod(F.WritersTests.setUpClass.__func__)
    patch = F.WritersTests.patch
    close = F.WritersTests.close
    new = F.WritersTests.new
    session = F.WritersTests.session
    docker = F.WritersTests.docker
    database = F.WritersTests.database
    state = staticmethod(F.WritersTests.state)

    def setUp(self):
        F.WritersTests.setUp(self)
        self.database('app-db');self.database('identity-db')

    def during_read(self, mutate):
        inspect = self.C.inspect
        once = [True]
        def changed(kind, identifier):
            value = inspect(kind, identifier)
            if kind == 'container' and identifier == '7'*64 and once[0]:
                once[0] = False
                mutate()
            return value
        self.C.inspect = changed
        before = self.fixture.stops
        self.C.write_new = lambda *args: self.fail('read-only pass must not write records')
        with self.assertRaises(ValueError):
            self.boundary.verify(self.scope)
        self.assertFalse(once[0])
        self.assertEqual(self.fixture.stops, before)

    def test_two_full_stopped_checks_per_pass_and_no_reuse_between_passes(self):
        stopped = self.s.runtime.stopped
        calls = []
        def measured():
            calls.append(True)
            return stopped()
        self.s.runtime.stopped = measured
        self.assertTrue(self.boundary.verify(self.scope))
        self.assertEqual(len(calls), 2)
        self.assertTrue(self.boundary.verify(self.scope))
        self.assertEqual(len(calls), 4)
        self.fixture.argv_drift = True
        with self.assertRaises(ValueError):
            self.boundary.verify(self.scope)

    def test_effective_unit_drift_during_read_is_refused_before_return(self):
        self.during_read(lambda: setattr(self.fixture, 'argv_drift', True))

    def test_reopened_original_gate_during_read_is_refused(self):
        self.during_read(lambda: setattr(self.fixture, 'opened', True))

    def test_source_drift_during_read_is_refused(self):
        self.during_read(lambda: setattr(self, 'verified', False))

    def test_expired_window_during_read_is_refused(self):
        self.during_read(lambda: setattr(self.s.stop.clock, 'elapsed', lambda *args: 1800))

    def test_changed_stop_claim_during_read_is_refused(self):
        original = self.s.read(self.s.stop.intent)
        def mutate():
            value = copy.deepcopy(original)
            value['windowSeconds'] -= 1
            self.s.stop.intent.chmod(0o600)
            self.s.stop.intent.write_bytes(self.C.canonical(value))
            self.s.stop.intent.chmod(0o400)
        self.during_read(mutate)


if __name__ == '__main__':unittest.main()
