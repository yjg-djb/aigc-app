"""Synthetic adapter tests, not Linux/systemd or deployed acceptance."""
import copy
import importlib.util
from pathlib import Path
import unittest

SOURCE = Path(__file__).resolve().parents[2] / 'ops/mobile-candidate/session-review-switch-flow.py'
SPEC = importlib.util.spec_from_file_location('switch_flow', SOURCE)
FLOW = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(FLOW)


class Adapter:
    def __init__(self, admission=True):
        self.entry = None
        self.admission = admission
        self.original = True
        self.selected = False
        self.candidate = False
        self.calls = []
        self.fail = {}
        self.counts = {}

    def event(self, name):
        self.calls.append(name)
        self.counts[name] = self.counts.get(name, 0) + 1
        if self.fail.get(name) == self.counts[name]:
            raise RuntimeError('synthetic fault')
        return True

    def assert_maintenance_authorization(self, plan, mode):
        return self.event('authorized') and plan == FLOW.PLAN

    def assert_lease_and_plan(self, plan):
        return self.event('lease') and plan == FLOW.PLAN

    def read_entry(self):
        self.event('read')
        return copy.deepcopy(self.entry)

    def write_entry(self, entry):
        self.event('write-before:' + entry['stage'])
        self.entry = copy.deepcopy(entry)
        self.event('write-after:' + entry['stage'])

    def inspect_original_admission(self):
        return self.admission

    def verify_original_running(self, admission):
        return self.event('old-ready:' + str(admission)) and self.original and self.admission == admission

    def verify_restart_prerequisites(self, plan):
        return self.event('prerequisites') and plan == FLOW.PLAN

    def verify_idle(self):
        return self.event('idle')

    def close_owned_admission(self):
        self.event('close')
        self.admission = False
        return True

    def open_owned_admission(self):
        self.event('open')
        self.admission = True
        return True

    def stop_original_runtime(self):
        assert self.entry['stopAttempted'] and not self.admission
        self.event('stop')
        self.original = False
        return self.event('stop-after')

    def verify_all_stopped(self):
        return self.event('stopped') and not self.original and not self.candidate

    def select_candidate_closed(self):
        assert not self.original and not self.candidate and not self.admission
        self.event('select')
        self.selected = True
        return self.event('select-after')

    def verify_candidate_selected(self):
        return self.event('selected') and self.selected

    def start_candidate_once(self):
        assert self.entry['startAttempted'] and self.selected and not self.admission
        self.event('start')
        self.candidate = True
        return self.event('start-after')

    def verify_candidate_ready(self, admission):
        return self.event('new-ready:' + str(admission)) and self.candidate and self.admission == admission


class SwitchTests(unittest.TestCase):
    def rejected(self, ops, mode='apply'):
        with self.assertRaises(FLOW.SwitchFailed) as result:
            FLOW.execute(ops, mode)
        return result.exception.report

    def test_success_and_completed_resume(self):
        ops = Adapter()
        self.assertEqual(FLOW.execute(ops, 'apply')['status'], 'candidate-ready')
        mutations = [ops.counts.get(k, 0) for k in ('close', 'stop', 'select', 'start', 'open')]
        FLOW.execute(ops, 'finish')
        self.assertEqual(mutations, [ops.counts.get(k, 0) for k in ('close', 'stop', 'select', 'start', 'open')])
        self.assertEqual(ops.counts['start'], 1)

    def test_originally_closed_stays_closed(self):
        ops = Adapter(False)
        FLOW.execute(ops, 'apply')
        self.assertFalse(ops.admission)
        self.assertNotIn('open', ops.calls)

    def test_no_authorization_no_mutation(self):
        ops = Adapter()
        ops.fail['authorized'] = 1
        self.rejected(ops)
        self.assertEqual(ops.calls, ['authorized'])

    def test_expired_before_close_leaves_running(self):
        ops = Adapter()
        ops.fail['prerequisites'] = 1
        self.rejected(ops)
        self.assertTrue(ops.original and ops.admission)
        self.assertNotIn('close', ops.calls)

    def test_expired_after_close_restores_running_only(self):
        ops = Adapter()
        ops.fail['prerequisites'] = 2
        self.assertFalse(self.rejected(ops)['handoffRequired'])
        self.assertTrue(ops.original and ops.admission)
        self.assertNotIn('stop', ops.calls)
        self.assertNotIn('start', ops.calls)

    def test_restore_health_failure_closes_again(self):
        ops = Adapter()
        ops.fail.update({'idle': 2, 'old-ready:True': 2})
        self.assertTrue(self.rejected(ops)['handoffRequired'])
        self.assertFalse(ops.admission)
        self.assertTrue(ops.original)

    def test_prepared_write_unknown_requires_handoff(self):
        ops = Adapter()
        ops.fail['write-after:prepared'] = 1
        self.assertTrue(self.rejected(ops)['handoffRequired'])
        self.assertNotIn('close', ops.calls)

    def test_stop_intent_write_unknown_never_reopens(self):
        ops = Adapter()
        ops.fail['write-after:stop-intent'] = 1
        self.assertTrue(self.rejected(ops)['handoffRequired'])
        self.assertFalse(ops.admission)
        self.assertNotIn('stop', ops.calls)
        self.rejected(ops, 'recover')  # Still running: recovery must not stop it.
        self.assertNotIn('start', ops.calls)

    def test_stop_response_lost_forward_recovery(self):
        ops = Adapter()
        ops.fail['stop-after'] = 1
        self.rejected(ops)
        FLOW.execute(ops, 'recover')
        self.assertEqual(ops.counts['stop'], 1)
        self.assertEqual(ops.counts['start'], 1)

    def test_partial_selection_reconciles_forward(self):
        ops = Adapter()
        ops.fail['select-after'] = 1
        self.rejected(ops)
        FLOW.execute(ops, 'recover')
        self.assertEqual(ops.counts['start'], 1)
        self.assertFalse(ops.original)

    def test_unknown_start_accepted_finish_without_restart(self):
        ops = Adapter()
        ops.fail['start-after'] = 1
        self.rejected(ops)
        self.rejected(ops, 'recover')
        FLOW.execute(ops, 'finish')
        self.assertEqual(ops.counts['start'], 1)

    def test_unknown_start_not_ready_does_not_retry(self):
        ops = Adapter()
        ops.fail['start'] = 1
        self.rejected(ops)
        self.rejected(ops, 'finish')
        self.rejected(ops, 'recover')
        self.assertEqual(ops.counts['start'], 1)
        self.assertFalse(ops.admission)

    def test_started_journal_failure_can_finish(self):
        ops = Adapter()
        ops.fail['write-after:started'] = 1
        self.rejected(ops)
        FLOW.execute(ops, 'finish')
        self.assertEqual(ops.counts['start'], 1)

    def test_open_health_failure_closes_and_finish(self):
        ops = Adapter()
        ops.fail['new-ready:True'] = 1
        self.rejected(ops)
        self.assertFalse(ops.admission)
        FLOW.execute(ops, 'finish')
        self.assertEqual(ops.counts['start'], 1)

    def test_invalid_stage_flags_rejected_without_actions(self):
        ops = Adapter()
        ops.entry = {'plan': copy.deepcopy(FLOW.PLAN), 'stage': 'prepared',
                     'originalAdmissionOpen': True, 'startAttempted': True, 'stopAttempted': False}
        self.rejected(ops, 'finish')
        self.assertNotIn('close', ops.calls)

    def test_duplicate_apply_never_restarts(self):
        ops = Adapter()
        FLOW.execute(ops, 'apply')
        previous = len(ops.calls)
        self.rejected(ops)
        self.assertEqual(ops.calls[previous:], ['authorized', 'lease', 'read'])

    def test_lost_lease_after_stop_intent_no_stop(self):
        ops = Adapter()
        original = ops.assert_lease_and_plan
        def lease(plan):
            if ops.entry and ops.entry['stage'] == 'stop-intent':
                return False
            return original(plan)
        ops.assert_lease_and_plan = lease
        self.assertTrue(self.rejected(ops)['handoffRequired'])
        self.assertNotIn('stop', ops.calls)

    def test_journal_readback_mismatch_no_stop(self):
        ops = Adapter()
        original = ops.read_entry
        def read():
            entry = original()
            if entry and entry['stage'] == 'stop-intent':
                entry['originalAdmissionOpen'] = False
            return entry
        ops.read_entry = read
        self.assertTrue(self.rejected(ops)['handoffRequired'])
        self.assertNotIn('stop', ops.calls)
        self.assertFalse(ops.admission)


if __name__ == '__main__':
    unittest.main()
