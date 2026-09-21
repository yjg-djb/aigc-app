"""Real Linux Progress/flock and expiry journal; synthetic history and services.

Run only in an isolated root container with source files in /work/src.
Reuses all original journal fault tests, including competing process and SIGKILL.
"""
import copy
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import signal
import sys
import unittest


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, Path('/work/src') / file)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


H = load('original_journal_rehearsal', 'rehearse-session-switch-journal.py')
J = load('expiry_journal', 'order-expiry-switch-journal.py')
S = load('expiry_services', 'order-expiry-service-control.py')
LIVE_PIN = J.BASE.BASELINE_SHA
H.J = J
H.F = J.binding.FLOW
H.BASE.update(revision=225, sessionReviewSwitch={'historicalFixture': 'retained'})
# Fixture pin changes only this test process, never the production module file.
J.BASE.BASELINE_SHA = hashlib.sha256(J.canonical(H.BASE)).hexdigest()
H.__file__ = __file__


class Tests(H.JournalTests):
    def test_real_journal_and_dispatch_receipts_together(self):
        calls = []
        active = False

        def command(args, **kwargs):
            nonlocal active
            action = args[1]
            if action == 'show':
                state = 'active' if active and args[2] == S.MAIN else 'inactive'
                return f'LoadState=loaded\nActiveState={state}\nResult=success\n'.encode()
            self.assertIn(action, ('stop', 'start'))
            receipt = json.loads((H.C.PRIVATE / f'order-expiry-{action}-dispatch.json').read_bytes())
            self.assertEqual(receipt['entry'], self.journal.read_entry())
            calls.append(action)
            active = action == 'start'
            return b''

        original = H.C.command
        H.C.command = command
        self.addCleanup(setattr, H.C, 'command', original)
        control = S.ServiceControl(H.C, self.journal, lambda action: True)
        services = H.Services(self.journal)
        services.stop_original_runtime = control.stop_original_runtime
        services.start_candidate_once = control.start_candidate_once
        H.F.execute(services, 'apply')
        self.reopen()
        self.assertEqual(self.journal.read_entry()['stage'], 'complete')
        H.F.execute(H.Services(self.journal), 'finish')
        self.assertEqual(calls, ['stop', 'start'])

    def test_old_switch_history_survives_new_events(self):
        old = copy.deepcopy(self.progress.value['sessionReviewSwitch'])
        self.steps()
        self.reopen()
        self.assertEqual(self.progress.value['sessionReviewSwitch'], old)
        record = self.progress.value[J.FIELD]
        self.assertEqual(record['format'], 'ido-order-expiry-switch-v1')
        self.assertEqual(record['events'][0]['revision'], 226)

    def test_old_switch_history_tamper_refused(self):
        self.progress.value['sessionReviewSwitch']['historicalFixture'] = 'changed'
        self.progress.path.write_bytes(J.canonical(self.progress.value))
        with self.assertRaises(ValueError):
            self.reopen()

    def test_old_plan_refused_at_construction(self):
        bad = copy.deepcopy(H.F.PLAN)
        bad['scope'] = 'old-scope'
        with self.assertRaises(ValueError):
            J.SwitchJournal(H.C, self.progress, bad)

    def test_live_baseline_does_not_accept_fixture(self):
        fixture_pin = J.BASE.BASELINE_SHA
        try:
            J.BASE.BASELINE_SHA = LIVE_PIN
            with self.assertRaises(ValueError):
                J.SwitchJournal(H.C, self.progress, H.F.PLAN)
        finally:
            J.BASE.BASELINE_SHA = fixture_pin


if __name__ == '__main__':
    if len(sys.argv) == 3:
        H.C.PRIVATE = Path(sys.argv[2])
        assert H.C.PRIVATE.parent == Path('/work') and H.C.PRIVATE.name.startswith('journal-test-')
        if sys.argv[1] == '--contend':
            try:
                progress = H.C.Progress('a' * 64)
            except BlockingIOError:
                raise SystemExit(73)
            progress.close()
            raise SystemExit(1)
        assert sys.argv[1] == '--kill-start-intent'
        progress = H.C.Progress('a' * 64)
        journal = J.SwitchJournal(H.C, progress, H.F.PLAN)
        for stage in H.STEPS:
            journal.write_entry(H.entry(stage))
        os.kill(os.getpid(), signal.SIGKILL)
    result = unittest.TextTestRunner().run(unittest.defaultTestLoader.loadTestsFromTestCase(Tests))
    print(json.dumps({'suite': 'order-expiry-journal-linux', 'tests': result.testsRun,
                      'passed': result.wasSuccessful(), 'realProgressAndFlock': True,
                      'servicesSynthetic': True, 'baselineSynthetic': True, 'deployed': False}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
