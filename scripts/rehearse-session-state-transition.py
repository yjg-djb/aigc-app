"""Offline non-root Linux rehearsal; outer maintenance guard is synthetic."""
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
assert sys.platform == 'linux' and os.geteuid() == 1000 and not Path('/var/run/docker.sock').exists()


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


for folder, runtime_sha in [('old', '7548b2e56772712edaeea6e357bd78834580891ac77328881d41476c3d1903fe'),
                            ('new', '6adddfefe58d0fd75fe58533abaac837cbdab3bc16777e72df8210c3a6edb6e6')]:
    for file, digest in [('linux-state.py', 'bb88e338bcdb8682f3a312bd33384e004205929149c493fdf92a64a7f1f95a04'),
                         ('linux-runtime.py', runtime_sha)]:
        assert hashlib.sha256((SRC / folder / file).read_bytes()).hexdigest() == digest
OLD = load('old_state', SRC / 'old/linux-state.py')
NEW = load('new_state', SRC / 'new/linux-state.py')
T = load('transition', SRC / 'session-review-state-transition.py')


def select_directory(path):
    assert path.parent == Path('/work') and path.name.startswith('state-test-')
    OLD.PARTS = NEW.PARTS = path.parts[1:]


def baseline():
    return {'format': OLD.FORMAT, 'executionId': T.ID, 'authoritySha256': T.AUTHORITY,
            'runtimeTemplateSha256': T.BEFORE, 'revision': 1806, 'status': 'stopped', 'pending': None,
            'resources': {'container': {}, 'network': {}, 'volume': {
                role: 'ido-mobile-candidate-v1-' + T.ID + '-' + role for role in ('app-db', 'identity-db')}}}


class StateTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir='/work', prefix='state-test-')
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name)
        select_directory(self.path)
        self.before = baseline()
        self.write(self.before)

    def write(self, value):
        path = self.path / 'state.json'
        path.write_bytes(OLD.RUNTIME.canonical(value) + b'\n')
        path.chmod(0o600)

    def transition(self, observed=None, guard=lambda: True):
        return T.transition(OLD, NEW, self.before if observed is None else observed, guard)

    def test_only_template_and_revision_change(self):
        result = self.transition()
        self.assertEqual(result, {**self.before, 'revision': 1807, 'runtimeTemplateSha256': T.AFTER})
        self.assertEqual((self.path / 'state.json').stat().st_uid, 1000)
        self.assertEqual((self.path / 'state.json').stat().st_mode & 0o777, 0o600)

    def test_already_selected_no_rewrite(self):
        result = self.transition()
        before = (self.path / 'state.json').stat()
        self.assertEqual(self.transition(result), result)
        after = (self.path / 'state.json').stat()
        self.assertEqual((before.st_ino, before.st_mtime_ns), (after.st_ino, after.st_mtime_ns))

    def test_successor_changed_during_guard_rejected(self):
        value = self.transition()
        calls = 0
        def guard():
            nonlocal calls
            calls += 1
            if calls == 2:
                self.write({**value, 'revision': value['revision'] + 1})
            return True
        with self.assertRaises(NEW.StateError):
            self.transition(value, guard)

    def test_exclusive_temp_collision_preserves_existing_file(self):
        original = T.secrets.token_hex
        T.secrets.token_hex = lambda size: 'collision'
        self.addCleanup(setattr, T.secrets, 'token_hex', original)
        path = self.path / '.session-transition-collision'
        path.write_bytes(b'preexisting')
        with self.assertRaises(FileExistsError):
            self.transition()
        self.assertEqual(path.read_bytes(), b'preexisting')

    def test_pending_operation_rejected(self):
        value = copy.deepcopy(self.before)
        value.update(status='recovery-required', pending={'kind': 'container', 'role': 'api'})
        self.write(value)
        with self.assertRaises(ValueError):
            self.transition(value)

    def test_not_stopped_rejected(self):
        value = {**self.before, 'status': 'starting'}
        self.write(value)
        with self.assertRaises(ValueError):
            self.transition(value)

    def test_missing_volume_rejected(self):
        value = copy.deepcopy(self.before)
        del value['resources']['volume']['identity-db']
        self.write(value)
        with self.assertRaises(ValueError):
            self.transition(value)

    def test_changed_volume_rejected(self):
        value = copy.deepcopy(self.before)
        value['resources']['volume']['identity-db'] = 'another-volume'
        self.write(value)
        with self.assertRaises(OLD.StateError):
            self.transition(value)

    def test_stale_observation_rejected(self):
        self.write({**self.before, 'revision': 1807})
        with self.assertRaises(ValueError):
            self.transition()

    def test_guard_lost_before_replace(self):
        def guard():
            return not list(self.path.glob('.session-transition-*'))
        with self.assertRaises(ValueError):
            self.transition(guard=guard)
        self.assertEqual(json.loads((self.path / 'state.json').read_bytes()), self.before)
        self.assertEqual(list(self.path.glob('.session-transition-*')), [])

    def test_state_changed_before_replace(self):
        def guard():
            if list(self.path.glob('.session-transition-*')):
                self.write({**self.before, 'revision': 1807})
            return True
        with self.assertRaises(OLD.StateError):
            self.transition(guard=guard)

    def test_symlink_rejected(self):
        state = self.path / 'state.json'
        state.rename(self.path / 'original')
        state.symlink_to(self.path / 'original')
        with self.assertRaises(OLD.StateError):
            self.transition()

    def test_mode_rejected(self):
        (self.path / 'state.json').chmod(0o644)
        with self.assertRaises(OLD.StateError):
            self.transition()

    def test_revision_overflow_rejected(self):
        value = {**self.before, 'revision': 2147483647}
        self.write(value)
        with self.assertRaises(NEW.StateError):
            self.transition(value)

    def test_other_process_owns_lock(self):
        owner = OLD.Journal(T.ID, T.AUTHORITY)
        try:
            result = self.child('--contend')
            self.assertEqual(result.returncode, 73, result.stderr)
        finally:
            owner.close()

    def child(self, mode):
        return subprocess.run([sys.executable, '-I', '-B', __file__, mode, str(self.path)],
                              capture_output=True, timeout=15)

    def test_kill_after_replace_reconciles_without_second_revision(self):
        result = self.child('--kill-after-replace')
        self.assertEqual(result.returncode, -signal.SIGKILL, result.stderr)
        persisted = json.loads((self.path / 'state.json').read_bytes())
        self.assertEqual(persisted['runtimeTemplateSha256'], T.AFTER)
        self.assertEqual(self.transition(persisted)['revision'], 1807)


if __name__ == '__main__':
    if len(sys.argv) == 3:
        path = Path(sys.argv[2])
        select_directory(path)
        observed = json.loads((path / 'state.json').read_bytes())
        if sys.argv[1] == '--contend':
            try:
                T.transition(OLD, NEW, observed, lambda: True)
            except OLD.StateError as error:
                raise SystemExit(73 if str(error) == 'STATE_OWNER_BUSY' else 1)
            raise SystemExit(1)
        assert sys.argv[1] == '--kill-after-replace'
        original = os.replace
        def replace(*args, **kwargs):
            original(*args, **kwargs)
            os.kill(os.getpid(), signal.SIGKILL)
        os.replace = replace
        T.transition(OLD, NEW, observed, lambda: True)
        raise AssertionError('kill required')
    result = unittest.TextTestRunner().run(unittest.defaultTestLoader.loadTestsFromTestCase(StateTests))
    print(json.dumps({'suite': 'session-state-transition-linux', 'tests': result.testsRun, 'passed': result.wasSuccessful(),
                      'uid': os.geteuid(), 'realStateJournal': True, 'guardSynthetic': True, 'deployed': False}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
