"""Real root -> uid1000 pipes, inherited flock and state migration; synthetic guard."""
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import time
import unittest

SRC = Path('/work/src')
assert not Path('/var/run/docker.sock').exists()


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


for folder, pin in [('old', '7548b2e56772712edaeea6e357bd78834580891ac77328881d41476c3d1903fe'),
                    ('new', '6adddfefe58d0fd75fe58533abaac837cbdab3bc16777e72df8210c3a6edb6e6')]:
    assert hashlib.sha256((SRC / folder / 'linux-runtime.py').read_bytes()).hexdigest() == pin
    assert hashlib.sha256((SRC / folder / 'linux-state.py').read_bytes()).hexdigest() == 'bb88e338bcdb8682f3a312bd33384e004205929149c493fdf92a64a7f1f95a04'
OLD = load('old', SRC / 'old/linux-state.py')
NEW = load('new', SRC / 'new/linux-state.py')
T = load('transition', SRC / 'session-review-state-transition.py')
P = load('channel', SRC / 'session-review-transition-channel.py')


def set_path(path):
    assert path.parent == Path('/work') and path.name.startswith('channel-')
    OLD.PARTS = NEW.PARTS = path.parts[1:]


def read(path):
    return json.loads((path / 'state.json').read_bytes())


def command(path, mode='normal'):
    return [sys.executable, '-I', '-B', __file__, '--worker', str(path), mode]


def baseline():
    return {'format': OLD.FORMAT, 'executionId': T.ID, 'authoritySha256': T.AUTHORITY,
            'runtimeTemplateSha256': T.BEFORE, 'revision': 1806, 'status': 'stopped', 'pending': None,
            'resources': {'container': {}, 'network': {}, 'volume': {
                role: 'ido-mobile-candidate-v1-' + T.ID + '-' + role for role in ('app-db', 'identity-db')}}}


class ChannelTests(unittest.TestCase):
    def setUp(self):
        assert os.geteuid() == 0
        self.tmp = tempfile.TemporaryDirectory(dir='/work', prefix='channel-')
        self.path = Path(self.tmp.name)
        self.addCleanup(self.tmp.cleanup)
        os.chown(self.path, 1000, 1000)
        set_path(self.path)
        state = self.path / 'state.json'
        state.write_bytes(P.canonical(baseline()))
        state.chmod(0o600)
        os.chown(state, 1000, 1000)
        self.lock = self.path / 'maintenance.lock'
        self.fd = os.open(self.lock, os.O_RDWR | os.O_CREAT | os.O_EXCL, 0o600)
        self.addCleanup(os.close, self.fd)
        fcntl.flock(self.fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        self.guards = 0

    def guard(self):
        self.guards += 1
        another = os.open(self.lock, os.O_RDWR)
        try:
            with self.assertRaises(BlockingIOError):
                fcntl.flock(another, fcntl.LOCK_EX | fcntl.LOCK_NB)
        finally:
            os.close(another)
        return True

    def run_worker(self, mode='normal', guard=None, observed=None, timeout=10):
        return P.run_worker(command(self.path, mode), 1000, 1000, self.fd,
                            read(self.path) if observed is None else observed, guard or self.guard,
                            lambda result: NEW.validate(result, T.ID, T.AUTHORITY) == read(self.path), timeout)

    def test_real_cross_user_transition(self):
        result = self.run_worker()
        self.assertEqual(result['runtimeTemplateSha256'], T.AFTER)
        self.assertEqual((self.path / 'state.json').stat().st_uid, 1000)
        self.assertEqual(result['revision'], 1807)
        self.assertEqual(self.guards, 6)

    def test_same_successor_does_not_repeat_revision(self):
        self.run_worker()
        self.assertEqual(self.run_worker()['revision'], 1807)

    def test_denied_before_write(self):
        def guard():
            self.guards += 1
            return self.guards < 4
        with self.assertRaises(ValueError):
            self.run_worker(guard=guard)
        self.assertEqual(read(self.path)['revision'], 1806)

    def test_observed_state_mismatch(self):
        with self.assertRaises(ValueError):
            self.run_worker(observed={**baseline(), 'revision': 999})
        self.assertEqual(read(self.path)['revision'], 1806)

    def test_parent_readback_rejection_preserves_successor(self):
        with self.assertRaises(ValueError):
            P.run_worker(command(self.path), 1000, 1000, self.fd, read(self.path),
                         self.guard, lambda result: False, 10)
        self.assertEqual(read(self.path)['revision'], 1807)
        self.assertEqual(self.run_worker()['revision'], 1807)

    def test_guard_rejection_after_replace_preserves_successor(self):
        def guard():
            self.guards += 1
            return self.guards < 5
        with self.assertRaises(ValueError):
            self.run_worker(guard=guard)
        self.assertEqual(read(self.path)['revision'], 1807)
        self.assertEqual(self.run_worker()['revision'], 1807)

    def test_timeout_cleans_worker(self):
        with self.assertRaises(ValueError):
            self.run_worker('stall', timeout=0.2)
        self.assertEqual(read(self.path)['revision'], 1806)

    def test_wrong_nonce(self):
        with self.assertRaises(ValueError):
            self.run_worker('wrong-nonce')

    def test_out_of_order_sequence(self):
        with self.assertRaises(ValueError):
            self.run_worker('wrong-sequence')

    def test_duplicate_keys(self):
        with self.assertRaises(ValueError):
            self.run_worker('duplicate-keys')

    def test_parent_death_before_replace(self):
        fcntl.flock(self.fd, fcntl.LOCK_UN)
        child = subprocess.run([sys.executable, '-I', '-B', __file__, '--die-parent', str(self.path)],
                               capture_output=True, timeout=15)
        self.assertEqual(child.returncode, -signal.SIGKILL, child.stderr)
        deadline = time.monotonic() + 3
        while True:
            try:
                fcntl.flock(self.fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                self.assertLess(time.monotonic(), deadline)
                time.sleep(0.01)
        self.assertEqual(read(self.path)['revision'], 1806)


if __name__ == '__main__':
    if len(sys.argv) >= 3:
        path = Path(sys.argv[2])
        set_path(path)
        if sys.argv[1] == '--die-parent':
            fd = os.open(path / 'maintenance.lock', os.O_RDWR)
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            count = 0
            def guard():
                global count
                count += 1
                if count == 4:
                    os.kill(os.getpid(), signal.SIGKILL)
                return True
            P.run_worker(command(path), 1000, 1000, fd, read(path), guard, lambda value: False, 10)
            raise AssertionError('expected parent kill')
        assert sys.argv[1] == '--worker' and os.geteuid() == 1000
        mode = sys.argv[3]
        if mode == 'stall':
            time.sleep(30)
        if mode in ('wrong-nonce', 'wrong-sequence', 'duplicate-keys'):
            channel = P.Channel(0, 1, time.monotonic() + 10)
            begin = channel.receive()
            if mode == 'duplicate-keys':
                os.write(1, b'{"kind":"guard","kind":"result"}\n')
            else:
                channel.send({'kind': 'guard', 'nonce': 'wrong' if mode == 'wrong-nonce' else begin['nonce'],
                              'sequence': 2 if mode == 'wrong-sequence' else 1})
            raise SystemExit(0)
        P.serve(T.transition, OLD, NEW, lambda: read(path))
        raise SystemExit(0)
    result = unittest.TextTestRunner().run(unittest.defaultTestLoader.loadTestsFromTestCase(ChannelTests))
    print(json.dumps({'suite': 'session-transition-channel-linux', 'tests': result.testsRun, 'passed': result.wasSuccessful(),
                      'realRootToUID1000': True, 'realPipesFlockStateMigration': True, 'maintenanceGuardSynthetic': True, 'deployed': False}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
