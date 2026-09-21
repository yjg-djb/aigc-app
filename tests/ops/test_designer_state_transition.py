"""Real non-root Linux owner journal, fixed source bundle, and abrupt process exits."""
import copy
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).parents[2]
spec = importlib.util.spec_from_file_location('designer_transition_worker', ROOT / 'ops/designer-orders/maintenance-transition-worker.py')
W = importlib.util.module_from_spec(spec)
spec.loader.exec_module(W)


def sources():
    files = {'old-runtime': '/fixture/old/linux-runtime.py', 'old-state': '/fixture/old/linux-state.py',
             'new-runtime': '/fixture/new/linux-runtime.py', 'new-state': '/fixture/new/linux-state.py',
             'transition': ROOT / 'ops/designer-orders/maintenance-state-transition.py',
             'channel': ROOT / 'ops/mobile-candidate/session-review-transition-channel.py'}
    return {name: Path(path).read_bytes().replace(b'\r\n', b'\n') for name, path in files.items()}


MODULES = W.load_sources(sources())
OLD, NEW, T = (MODULES[k] for k in ('old-state', 'new-state', 'transition'))
DIRECTORY = Path('/var/lib/ido-mobile-candidate-v1')
STATE = DIRECTORY / 'state.json'


def read():
    return json.loads(STATE.read_bytes())


def write(value):
    STATE.write_bytes(OLD.RUNTIME.canonical(value) + b'\n')
    STATE.chmod(0o600)


if len(sys.argv) == 3 and sys.argv[1] == 'crash':
    phase = sys.argv[2]
    replace = T.os.replace
    def interrupted(*args, **kwargs):
        if phase == 'before':
            os._exit(31)
        replace(*args, **kwargs)
        os._exit(32)
    T.os.replace = interrupted
    T.transition(OLD, NEW, read(), lambda: True)
    raise AssertionError('CRASH_NOT_REACHED')


class StateTransitionTests(unittest.TestCase):
    def setUp(self):
        self.assertNotEqual(os.geteuid(), 0)
        self.assertEqual(DIRECTORY.stat().st_mode & 0o777, 0o700)
        self.initial = dict(format=OLD.FORMAT, executionId=T.ID, authoritySha256=T.AUTHORITY,
            runtimeTemplateSha256=T.BEFORE, revision=7, status='stopped', pending=None,
            resources={'container': {}, 'network': {}, 'volume': {
                role: 'ido-mobile-candidate-v1-' + T.ID + '-' + role for role in ('app-db', 'identity-db')}})
        write(self.initial)

    def tearDown(self):
        for path in DIRECTORY.iterdir():
            path.unlink()  # Exact disposable container tmpfs; never host storage.

    def expected(self):
        return {**self.initial, 'runtimeTemplateSha256': T.AFTER, 'revision': 8}

    def test_transition_preserves_resources_and_replay_does_not_rewrite(self):
        self.assertEqual(T.transition(OLD, NEW, read(), lambda: True), self.expected())
        inode = STATE.stat().st_ino
        self.assertEqual(T.transition(OLD, NEW, read(), lambda: True), self.expected())
        self.assertEqual(STATE.stat().st_ino, inode)
        self.assertEqual(read()['resources'], self.initial['resources'])

    def test_real_owner_lock_blocks_second_writer(self):
        journal = OLD.Journal(T.ID, T.AUTHORITY)
        try:
            with self.assertRaisesRegex(OLD.StateError, 'STATE_OWNER_BUSY'):
                T.transition(OLD, NEW, read(), lambda: True)
        finally:
            journal.close()
        self.assertEqual(read(), self.initial)

    def test_abrupt_exit_before_and_after_replace_recovers_without_double_increment(self):
        for phase, code in [('before', 31), ('after', 32)]:
            with self.subTest(phase=phase):
                write(self.initial)
                child = subprocess.run([sys.executable, '-B', __file__, 'crash', phase], timeout=15, capture_output=True)
                self.assertEqual(child.returncode, code, child.stderr.decode())
                self.assertEqual(read(), self.initial if phase == 'before' else self.expected())
                self.assertEqual(T.transition(OLD, NEW, read(), lambda: True), self.expected())
                self.assertEqual(read()['revision'], 8)

    def test_revoked_guard_never_reports_success_and_state_can_be_reobserved(self):
        for fail_at in (1, 2, 3, 4):
            write(self.initial)
            calls = 0
            def guard():
                nonlocal calls
                calls += 1
                return calls < fail_at
            with self.subTest(fail_at=fail_at), self.assertRaises(ValueError):
                T.transition(OLD, NEW, read(), guard)
            self.assertIn(read(), [self.initial, self.expected()])
            self.assertEqual(T.transition(OLD, NEW, read(), lambda: True), self.expected())

    def test_busy_or_foreign_state_and_stale_observation_refused(self):
        for value in ({**self.initial, 'status': 'recovery-required'},
                      {**self.initial, 'runtimeTemplateSha256': '0' * 64}):
            write(value)
            with self.assertRaises(ValueError):
                T.transition(OLD, NEW, read(), lambda: True)
            self.assertEqual(read(), value)
        write({**self.initial, 'revision': 9})
        with self.assertRaises(ValueError):
            T.transition(OLD, NEW, copy.deepcopy(self.initial), lambda: True)

    def test_source_bundle_drift_rejected_before_loading(self):
        for name in W.PINS:
            data = sources()
            data[name] += b'\n'
            with self.subTest(name=name), self.assertRaises(ValueError):
                W.load_sources(data)


if __name__ == '__main__':
    unittest.main()
