import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('opening', Path(__file__).parents[2] /
                                             'ops/designer-orders/open-reviewed-candidate.py')
M = importlib.util.module_from_spec(spec)
spec.loader.exec_module(M)


class Gate:
    def __init__(self):
        self.opened = False
        self.actions = []

    def admission(self):
        return self.opened

    def set_admission(self, value):
        self.actions.append(value)
        self.opened = value
        return True


class OpeningTests(unittest.TestCase):
    def test_success_requires_closed_and_open_health(self):
        gate, observed = Gate(), []
        def health(value):
            observed.append(value)
            return gate.opened == value
        self.assertTrue(M.publish(gate, health, lambda: True)['admissionOpened'])
        self.assertEqual(observed, [False, True])
        self.assertEqual(gate.actions, [True])

    def test_precheck_failure_never_opens(self):
        gate = Gate()
        with self.assertRaises(ValueError):
            M.publish(gate, lambda opened: False, lambda: True)
        self.assertEqual(gate.actions, [])

    def test_failed_postcheck_recloses(self):
        gate = Gate()
        with self.assertRaises(ValueError):
            M.publish(gate, lambda opened: not opened, lambda: True)
        self.assertFalse(gate.opened)
        self.assertEqual(gate.actions, [True, False])

    def test_lost_guard_after_open_recloses(self):
        gate = Gate()
        with self.assertRaises(ValueError):
            M.publish(gate, lambda opened: True, lambda: not gate.opened)
        self.assertEqual(gate.actions, [True, False])

    def test_already_open_is_not_adopted(self):
        gate = Gate()
        gate.opened = True
        with self.assertRaises(ValueError):
            M.publish(gate, lambda opened: True, lambda: True)
        self.assertEqual(gate.actions, [])


if __name__ == '__main__':
    unittest.main()
