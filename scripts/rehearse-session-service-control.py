"""Actual journal/dispatch files, synthetic systemctl; never invokes a service."""
import importlib.util
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import unittest

SRC = Path('/work/src')


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, SRC / file)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


H = load('journal_rehearsal', 'rehearse-session-switch-journal.py')
S = load('service_control', 'session-review-service-control.py')


class Systemctl:
    dispatch_prefix = 'session-review-'
    def __init__(self):
        self.state = {u: {'LoadState': 'loaded', 'ActiveState': 'inactive', 'Result': 'success'} for u in S.UNITS}
        self.calls = []
        self.fail = None
        self.after_start = False
        self.keep_running = False

    def command(self, args, *, timeout, limit):
        assert args[0] == '/usr/bin/systemctl' and limit == 16384
        action, *rest = args[1:]
        self.calls.append((action, rest, timeout))
        if action == 'show':
            assert rest[0] in S.UNITS and rest[1:] == ['--property=LoadState,ActiveState,Result', '--all']
            return ''.join(f'{k}={v}\n' for k, v in self.state[rest[0]].items()).encode()
        assert action in ('start', 'stop', 'reset-failed')
        dispatch = 'stop' if action == 'stop' else 'start'
        assert (H.C.PRIVATE / (self.dispatch_prefix + dispatch + '-dispatch.json')).is_file()
        if self.fail == action:
            raise TimeoutError('synthetic command outcome unknown')
        if action == 'start':
            assert rest == [S.MAIN] and timeout == 630
            self.state[S.MAIN]['ActiveState'] = 'active'
            if self.after_start:
                raise TimeoutError('synthetic lost response after start')
        elif action == 'stop':
            assert rest == list(S.UNITS) and timeout == 520
            if not self.keep_running:
                for value in self.state.values():
                    value['ActiveState'] = 'inactive'
        else:
            assert len(rest) == 1 and rest[0] in S.UNITS
            self.state[rest[0]].update(ActiveState='inactive', Result='success')
        return b''


class ServiceTests(unittest.TestCase):
    reopen = H.JournalTests.reopen
    steps = H.JournalTests.steps

    def setUp(self):
        H.JournalTests.setUp(self)
        self.fake = Systemctl()
        previous = H.C.command
        H.C.command = self.fake.command
        self.addCleanup(setattr, H.C, 'command', previous)
        self.allowed = True
        self.control = S.ServiceControl(H.C, self.journal, lambda action: self.allowed)

    def test_combined_flow_and_durable_journal(self):
        services = H.Services(self.journal)
        services.start_candidate_once = self.control.start_candidate_once
        services.stop_original_runtime = self.control.stop_original_runtime
        H.F.execute(services, 'apply')
        self.assertEqual(self.journal.read_entry()['stage'], 'complete')
        self.assertEqual([a for a, _, _ in self.fake.calls if a != 'show'], ['stop', 'start'])

    def test_no_start_without_intent(self):
        self.steps(('prepared',))
        with self.assertRaises(ValueError):
            self.control.start_candidate_once()
        self.assertEqual(self.fake.calls, [])

    def test_guard_denies_all_commands(self):
        self.steps()
        self.allowed = False
        with self.assertRaises(ValueError):
            self.control.start_candidate_once()
        self.assertEqual(self.fake.calls, [])

    def test_start_timeout_claim_blocks_new_instance(self):
        self.steps()
        self.fake.fail = 'start'
        with self.assertRaises(TimeoutError):
            self.control.start_candidate_once()
        self.reopen()
        control = S.ServiceControl(H.C, self.journal, lambda action: True)
        with self.assertRaises(FileExistsError):
            control.start_candidate_once()
        self.assertEqual(sum(a == 'start' for a, _, _ in self.fake.calls), 1)

    def test_lost_success_response_does_not_repeat(self):
        self.steps()
        self.fake.after_start = True
        with self.assertRaises(TimeoutError):
            self.control.start_candidate_once()
        with self.assertRaises(ValueError):
            self.control.start_candidate_once()
        self.assertEqual(sum(a == 'start' for a, _, _ in self.fake.calls), 1)

    def test_reset_only_failed_unit(self):
        self.steps()
        self.fake.state[S.MAIN].update(ActiveState='failed', Result='exit-code')
        self.control.start_candidate_once()
        self.assertEqual([(a, units) for a, units, _ in self.fake.calls if a != 'show'],
                         [('reset-failed', [S.MAIN]), ('start', [S.MAIN])])

    def test_reset_failure_leaves_claim(self):
        self.steps()
        self.fake.state[S.MAIN].update(ActiveState='failed', Result='exit-code')
        self.fake.fail = 'reset-failed'
        with self.assertRaises(TimeoutError):
            self.control.start_candidate_once()
        self.assertFalse(any(a == 'start' for a, _, _ in self.fake.calls))
        self.assertTrue((H.C.PRIVATE / 'session-review-start-dispatch.json').exists())

    def test_stop_must_be_observed_stopped(self):
        self.steps(H.STEPS[:4])
        self.fake.state[S.MAIN]['ActiveState'] = 'active'
        self.fake.keep_running = True
        with self.assertRaises(ValueError):
            self.control.stop_original_runtime()

    def test_unknown_stop_not_repeated(self):
        self.steps(H.STEPS[:4])
        self.fake.fail = 'stop'
        with self.assertRaises(TimeoutError):
            self.control.stop_original_runtime()
        with self.assertRaises(FileExistsError):
            self.control.stop_original_runtime()

    def test_missing_unit_refused(self):
        self.steps()
        self.fake.state[S.RECOVERY]['LoadState'] = 'not-found'
        with self.assertRaises(ValueError):
            self.control.start_candidate_once()
        self.assertFalse((H.C.PRIVATE / 'session-review-start-dispatch.json').exists())

    def test_lease_lost_after_claim_prevents_start(self):
        self.steps()
        self.control.guard = lambda action: not (H.C.PRIVATE / 'session-review-start-dispatch.json').exists()
        with self.assertRaises(ValueError):
            self.control.start_candidate_once()
        self.assertFalse(any(a == 'start' for a, _, _ in self.fake.calls))

    def test_kill_after_durable_claim_prevents_dispatch(self):
        self.steps()
        self.progress.close()
        child = subprocess.run([sys.executable, '-I', '-B', __file__, '--kill-claim', str(H.C.PRIVATE)],
                               capture_output=True, timeout=15)
        self.assertEqual(child.returncode, -signal.SIGKILL, child.stderr)
        self.reopen()
        control = S.ServiceControl(H.C, self.journal, lambda action: True)
        with self.assertRaises(FileExistsError):
            control.start_candidate_once()
        self.assertFalse(any(a == 'start' for a, _, _ in self.fake.calls))


if __name__ == '__main__':
    if len(sys.argv) == 3:
        assert sys.argv[1] == '--kill-claim'
        H.C.PRIVATE = Path(sys.argv[2])
        assert H.C.PRIVATE.parent == Path('/work') and H.C.PRIVATE.name.startswith('journal-test-')
        progress = H.C.Progress('a' * 64)
        journal = H.J.SwitchJournal(H.C, progress, H.F.PLAN)
        H.C.command = Systemctl().command
        original = H.C.fsync_directory
        def sync(path):
            original(path)
            os.kill(os.getpid(), signal.SIGKILL)
        H.C.fsync_directory = sync
        S.ServiceControl(H.C, journal, lambda action: True).start_candidate_once()
        raise AssertionError('expected kill')
    result = unittest.TextTestRunner().run(unittest.defaultTestLoader.loadTestsFromTestCase(ServiceTests))
    print(json.dumps({'suite': 'session-service-control-linux', 'tests': result.testsRun,
                      'passed': result.wasSuccessful(), 'realJournalAndClaims': True,
                      'systemctlSynthetic': True, 'guardSynthetic': True, 'deployed': False}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
