"""Real switch guards/unit binding with simulated host Docker/systemd facts."""
import types
import unittest
import test_purchase_switch as F

M = F.F.load(F.F.ROOT / 'ops/designer-orders/purchase-selected-resume.py')


class SelectedTests(F.SwitchTests):
    def setUp(self):
        super().setUp()
        self.switch.select()
        self.current['revision'] = 3181
        self.switch.R_ID, self.switch.R_AUTHORITY = F.M.R.ID, F.M.R.AUTHORITY
        self.patch(M, 'TARGET', self.switch.record['afterTemplateSha256'])
        self.window = self.root / 'purchase-completion-window.json'
        self.common.write_new(self.window, b'{"fixture":"existing-grant"}', 0o400)
        self.window_ok = True
        self.switch.completion_window = types.SimpleNamespace(path=self.window,
            check=lambda *a: self.window_ok)
        self.mutations.clear()
        self.switch.transition.transition_candidate = lambda *a: self.fail('no child allowed')

    def test_observes_without_state_unit_or_window_write_then_starts(self):
        old = self.window.read_bytes()
        M.observe_selected(self.switch)
        self.assertEqual(self.mutations, [])
        self.assertEqual(self.current['revision'], 3181)
        self.assertEqual(self.window.read_bytes(), old)
        self.assertEqual(self.switch.start()['status'], 'purchase-ready-closed')
        self.assertEqual(self.mutations, ['start'])

    def test_expired_window_refused(self):
        self.window_ok = False
        with self.assertRaises(ValueError): M.observe_selected(self.switch)
        self.assertEqual(self.mutations, [])

    def test_old_template_refused(self):
        self.current['runtimeTemplateSha256'] = F.M.R.TEMPLATE
        with self.assertRaises(ValueError): M.observe_selected(self.switch)

    def test_wrong_revision_refused(self):
        self.current['revision'] += 1
        with self.assertRaises(ValueError): M.observe_selected(self.switch)

    def test_existing_start_claim_refused(self):
        self.switch.claim('start')
        with self.assertRaises(ValueError): M.observe_selected(self.switch)

    def test_actual_effective_unit_drift_refused(self):
        self.unit_drift = True
        with self.assertRaises(ValueError): M.observe_selected(self.switch)

    def test_changed_owner_state_between_guards_refused(self):
        guard = self.switch.selected_guard
        calls = []
        def changed():
            result = guard()
            calls.append(1)
            if len(calls) == 2: self.current['revision'] += 1
            return result
        self.switch.selected_guard = changed
        with self.assertRaises(ValueError): M.observe_selected(self.switch)


for name in F.SwitchTests.__dict__:
    if name.startswith('test_') and name not in SelectedTests.__dict__:
        setattr(SelectedTests, name, None)

if __name__ == '__main__': unittest.main()
