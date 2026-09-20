"""Linux journal rehearsal using actual Progress/flock; services are synthetic."""
import copy
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import unittest

SRC = Path('/work/src')
assert sys.platform == 'linux' and os.geteuid() == 0 and not Path('/var/run/docker.sock').exists()
assert hashlib.sha256((SRC / 'deployment-common.py').read_bytes()).hexdigest() == '4aebcbbdb1115a3f9cce3cc706c9dfe484897dd4ccfb644f833d9a5e9adb64d6'


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, SRC / file)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


C = load('common', 'deployment-common.py')
J = load('journal', 'session-review-switch-journal.py')
F = load('flow', 'session-review-switch-flow.py')
BASE = {'format': 'ido-ai-deployment-progress-v1', 'executionId': C.ID, 'manifestSha256': 'a' * 64,
        'revision': 214, 'phase': 'opened', 'historicalAudit': {'unchanged': True}}
# Synthetic history only: do not pretend to have exercised the live baseline.
J.BASELINE_SHA = hashlib.sha256(J.canonical(BASE)).hexdigest()


def entry(stage, opened=True):
    return {'plan': copy.deepcopy(F.PLAN), 'stage': stage, 'originalAdmissionOpen': opened,
            'stopAttempted': stage in ('stop-intent', 'stopped', 'select-intent', 'selected',
                                      'start-intent', 'started', 'open-intent', 'complete'),
            'startAttempted': stage in ('start-intent', 'started', 'open-intent', 'complete')}


STEPS = ('prepared', 'close-intent', 'closed', 'stop-intent', 'stopped', 'select-intent', 'selected', 'start-intent')


class Services:
    def __init__(self, journal):
        self.journal = journal
        self.started = 0
        self.calls = []

    def read_entry(self):
        return self.journal.read_entry()

    def write_entry(self, value):
        self.journal.write_entry(value)

    def assert_lease_and_plan(self, plan):
        assert plan == F.PLAN
        return self.journal.assert_lease()

    def inspect_original_admission(self):
        return True

    def start_candidate_once(self):
        assert self.read_entry()['stage'] == 'start-intent'
        self.started += 1
        return True

    def stop_original_runtime(self):
        assert self.read_entry()['stage'] == 'stop-intent'
        return True

    def __getattr__(self, name):
        assert name in {'assert_maintenance_authorization', 'verify_original_running', 'verify_restart_prerequisites',
                        'verify_idle', 'close_owned_admission', 'verify_all_stopped', 'select_candidate_closed',
                        'verify_candidate_selected', 'verify_candidate_ready', 'open_owned_admission'}
        def call(*args):
            self.calls.append(name)
            return True
        return call


class JournalTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir='/work', prefix='journal-test-')
        self.addCleanup(self.tmp.cleanup)
        C.PRIVATE = Path(self.tmp.name)
        C.write_new(C.PRIVATE / 'progress.json', J.canonical(BASE), 0o600)
        self.progress = None
        self.reopen()
        self.addCleanup(lambda: self.progress.close())

    def reopen(self):
        if self.progress:
            self.progress.close()
        self.progress = C.Progress('a' * 64)
        self.journal = J.SwitchJournal(C, self.progress, F.PLAN)

    def steps(self, stages=STEPS):
        for stage in stages:
            self.journal.write_entry(entry(stage))

    def test_flow_integration_preserves_history(self):
        services = Services(self.journal)
        self.assertEqual(F.execute(services, 'apply')['status'], 'candidate-ready')
        self.assertEqual(services.started, 1)
        self.reopen()
        self.assertEqual(self.journal.read_entry()['stage'], 'complete')
        self.assertEqual(self.progress.value['historicalAudit'], BASE['historicalAudit'])
        resumed = Services(self.journal)
        F.execute(resumed, 'finish')
        self.assertEqual(resumed.started, 0)

    def test_stage_skip_rejected(self):
        with self.assertRaises(ValueError):
            self.journal.write_entry(entry('start-intent'))
        self.assertIsNone(self.journal.read_entry())

    def test_start_flag_cannot_be_erased(self):
        self.steps()
        with self.assertRaises(ValueError):
            self.journal.write_entry(entry('select-intent'))

    def test_plan_changed_rejected(self):
        value = entry('prepared')
        value['plan']['schema'] = 'unapproved'
        with self.assertRaises(ValueError):
            self.journal.write_entry(value)

    def test_closed_original_cannot_open(self):
        for stage in STEPS:
            self.journal.write_entry(entry(stage, False))
        with self.assertRaises(ValueError):
            self.journal.write_entry(entry('open-intent', False))
        self.journal.write_entry(entry('complete', False))

    def test_before_stop_recovery_is_terminal(self):
        self.steps(('prepared', 'close-intent', 'closed', 'prior-running-restored'))
        self.reopen()
        with self.assertRaises(ValueError):
            self.journal.write_entry(entry('stop-intent'))

    def test_forward_selection_recovery_preserves_stop_intent(self):
        self.steps(STEPS[:-1])
        self.reopen()
        services = Services(self.journal)
        F.execute(services, 'recover')
        self.assertEqual(services.started, 1)
        stages = [event['entry']['stage'] for event in self.progress.value[J.FIELD]['events']]
        self.assertEqual(stages.count('stop-intent'), 1)
        self.assertEqual(stages.count('start-intent'), 1)
        self.assertEqual(stages.count('select-intent'), 2)

    def test_original_gate_cannot_change(self):
        self.steps(('prepared',))
        with self.assertRaises(ValueError):
            self.journal.write_entry(entry('close-intent', False))

    def test_history_tamper_rejected_after_reopen(self):
        self.progress.value['historicalAudit']['unchanged'] = False
        self.progress.path.write_bytes(J.canonical(self.progress.value))
        with self.assertRaises(ValueError):
            self.reopen()

    def test_disk_changed_while_owned_rejected(self):
        self.progress.path.write_bytes(J.canonical({**BASE, 'revision': 215}))
        with self.assertRaises(ValueError):
            self.journal.read_entry()

    def test_invalid_event_revision_rejected(self):
        self.steps(('prepared',))
        self.progress.value[J.FIELD]['events'][0]['revision'] = 999
        self.progress.path.write_bytes(J.canonical(self.progress.value))
        with self.assertRaises(ValueError):
            self.reopen()

    def test_failed_write_handle_poisoned_but_disk_recoverable(self):
        original = self.progress.set
        def fail(*args, **kwargs):
            original(*args, **kwargs)
            raise OSError('synthetic lost acknowledgement')
        self.progress.set = fail
        with self.assertRaises(OSError):
            self.journal.write_entry(entry('prepared'))
        with self.assertRaises(ValueError):
            self.journal.read_entry()
        self.reopen()
        self.assertEqual(self.journal.read_entry()['stage'], 'prepared')

    def test_lock_replaced_rejected(self):
        (C.PRIVATE / 'lock').rename(C.PRIVATE / 'old-lock')
        (C.PRIVATE / 'lock').touch(mode=0o600)
        with self.assertRaises(ValueError):
            self.journal.read_entry()

    def test_concurrent_process_cannot_acquire(self):
        result = subprocess.run([sys.executable, '-I', '-B', __file__, '--contend', str(C.PRIVATE)],
                                capture_output=True, timeout=15)
        self.assertEqual(result.returncode, 73, result.stderr)

    def test_sigkill_after_start_intent_never_restarts(self):
        self.progress.close()
        result = subprocess.run([sys.executable, '-I', '-B', __file__, '--kill-start-intent', str(C.PRIVATE)],
                                capture_output=True, timeout=15)
        self.assertEqual(result.returncode, -signal.SIGKILL, result.stderr)
        self.reopen()
        self.assertEqual(self.journal.read_entry()['stage'], 'start-intent')
        services = Services(self.journal)
        with self.assertRaises(F.SwitchFailed):
            F.execute(services, 'recover')
        F.execute(services, 'finish')
        self.assertEqual(services.started, 0)


if __name__ == '__main__':
    if len(sys.argv) == 3:
        C.PRIVATE = Path(sys.argv[2])
        assert C.PRIVATE.parent == Path('/work') and C.PRIVATE.name.startswith('journal-test-')
        if sys.argv[1] == '--contend':
            try:
                progress = C.Progress('a' * 64)
            except BlockingIOError:
                raise SystemExit(73)
            progress.close()
            raise SystemExit(1)
        assert sys.argv[1] == '--kill-start-intent'
        progress = C.Progress('a' * 64)
        journal = J.SwitchJournal(C, progress, F.PLAN)
        for stage in STEPS:
            journal.write_entry(entry(stage))
        os.kill(os.getpid(), signal.SIGKILL)
    result = unittest.TextTestRunner().run(unittest.defaultTestLoader.loadTestsFromTestCase(JournalTests))
    print(json.dumps({'suite': 'session-switch-journal-linux', 'tests': result.testsRun,
                      'passed': result.wasSuccessful(), 'realProgressAndFlock': True,
                      'servicesSynthetic': True, 'baselineSynthetic': True, 'deployed': False}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
