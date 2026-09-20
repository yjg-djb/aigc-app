"""Real worker from pinned memory sources; account/common/outer guard fixtures."""
import fcntl
import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

SRC = Path('/work/src')
STATE = Path('/var/lib/ido-mobile-candidate-v1')
assert not Path('/var/run/docker.sock').exists()


def load(name):
    spec = importlib.util.spec_from_file_location(name, SRC / (name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


W = load('session-review-transition-worker')
O = load('session-review-switch-operator')
sources = {name: (SRC / ('old/' if name.startswith('old-') else 'new/') /
                       ('linux-runtime.py' if name.endswith('-runtime') else 'linux-state.py')).read_bytes()
           for name in ('old-runtime', 'new-runtime', 'old-state', 'new-state')}
sources.update({name: (SRC / ('session-review-' + ('state-transition' if name == 'transition' else 'transition-channel') + '.py')).read_bytes()
                for name in ('transition', 'channel')})
M = W.load_sources(sources)
T = M['transition']


def baseline():
    return {'format': M['old-state'].FORMAT, 'executionId': T.ID, 'authoritySha256': T.AUTHORITY,
            'runtimeTemplateSha256': T.BEFORE, 'revision': 1806, 'status': 'stopped', 'pending': None,
            'resources': {'container': {}, 'network': {}, 'volume': {
                role: 'ido-mobile-candidate-v1-' + T.ID + '-' + role for role in ('app-db', 'identity-db')}}}


class WorkerTests(unittest.TestCase):
    def setUp(self):
        assert os.geteuid() == 0 and STATE.stat().st_uid == 1000
        for entry in STATE.iterdir():
            entry.unlink()
        state = STATE / 'state.json'
        state.write_text(json.dumps(baseline()))
        state.chmod(0o600)
        os.chown(state, 1000, 1000)
        self.temp = tempfile.TemporaryDirectory(dir='/work', prefix='worker-')
        self.addCleanup(self.temp.cleanup)
        self.fd = os.open(Path(self.temp.name) / 'lease', os.O_CREAT | os.O_EXCL | os.O_RDWR, 0o600)
        self.addCleanup(os.close, self.fd)
        fcntl.flock(self.fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        self.files = {W.PINS[name][0]: raw for name, raw in sources.items()}
        self.account = SimpleNamespace(pw_name='ecs-user', pw_uid=1000, pw_gid=1000, pw_dir='/home/ecs-user')
        account_patch = patch.object(W.pwd, 'getpwnam', return_value=self.account)
        account_patch.start()
        self.addCleanup(account_patch.stop)
        self.calls = 0
        # Container Python is /usr/local/bin/python; production stays fixed.
        original = W.worker_command
        def command(bundle):
            result = original(bundle)
            self.assertEqual(result[:4], ['/usr/bin/python3', '-I', '-B', '-c'])
            result[0] = sys.executable
            return result
        command_patch = patch.object(W, 'worker_command', side_effect=command)
        command_patch.start()
        self.addCleanup(command_patch.stop)
        self.worker = W.StateTransitionWorker(SimpleNamespace(read=self.files.__getitem__), self.fd, self.read)

    def read(self):
        return json.loads((STATE / 'state.json').read_bytes())

    def guard(self):
        self.calls += 1
        return True

    def test_verified_memory_worker_and_idempotent_readback(self):
        self.assertTrue(self.worker.transition_candidate(self.guard))
        self.assertEqual(self.read()['revision'], 1807)
        self.assertEqual((STATE / 'state.json').stat().st_uid, 1000)
        self.assertTrue(self.worker.transition_candidate(self.guard))
        self.assertEqual(self.read()['revision'], 1807)

    def test_each_changed_source_refused_before_execution(self):
        for name, (path, _) in W.PINS.items():
            with self.subTest(name=name):
                original = self.files[path]
                self.files[path] += b'\n'
                with self.assertRaises(ValueError):
                    self.worker.transition_candidate(self.guard)
                self.files[path] = original
                self.assertEqual(self.read()['revision'], 1806)

    def test_missing_source_refused(self):
        self.files.pop(W.PINS['old-state'][0])
        with self.assertRaises(KeyError):
            self.worker.transition_candidate(self.guard)
        self.assertEqual(self.read()['revision'], 1806)

    def test_root_account_refused(self):
        self.account.pw_uid = 0
        with self.assertRaises(ValueError):
            self.worker.transition_candidate(self.guard)

    def test_wrong_home_refused(self):
        self.account.pw_dir = '/tmp/ecs-user'
        with self.assertRaises(ValueError):
            self.worker.transition_candidate(self.guard)

    def test_initial_guard_refuses_before_source_read(self):
        self.files.clear()
        with self.assertRaises(ValueError):
            self.worker.transition_candidate(lambda: False)

    def test_account_changed_at_dispatch_refused(self):
        replacement = SimpleNamespace(**{**vars(self.account), 'pw_uid': 1001})
        with patch.object(W.pwd, 'getpwnam', side_effect=[self.account, replacement]):
            with self.assertRaises(ValueError):
                self.worker.transition_candidate(self.guard)
        self.assertEqual(self.read()['revision'], 1806)

    def test_parent_stale_readback_refuses_without_rollback(self):
        self.worker.read_state = baseline
        with self.assertRaises(ValueError):
            self.worker.transition_candidate(self.guard)
        self.assertEqual(self.read()['revision'], 1807)

    def test_operator_routes_to_worker_before_unit_selection(self):
        operator = O.SwitchOperator.__new__(O.SwitchOperator)
        operator.transition_worker = self.worker
        events = []
        operator.selection_guard = self.guard
        def selected():
            self.assertEqual(self.read()['runtimeTemplateSha256'], T.AFTER)
            events.append('verified-state')
            return True
        operator.host = SimpleNamespace(verify_candidate_state=selected)
        operator.units = SimpleNamespace(select_candidate=lambda: events.append('select-units'))
        operator.verify_candidate_selected = lambda: True
        self.assertTrue(operator.select_candidate_closed())
        self.assertEqual(events, ['verified-state', 'select-units'])

    def test_operator_worker_failure_never_selects_units(self):
        operator = O.SwitchOperator.__new__(O.SwitchOperator)
        operator.transition_worker = self.worker
        operator.selection_guard = self.guard
        operator.host = SimpleNamespace()
        operator.units = SimpleNamespace(select_candidate=lambda: self.fail('must not select units'))
        self.files[W.PINS['channel'][0]] += b'\n'
        with self.assertRaises(ValueError):
            operator.select_candidate_closed()
        self.assertEqual(self.read()['revision'], 1806)


if __name__ == '__main__':
    result = unittest.TextTestRunner().run(unittest.defaultTestLoader.loadTestsFromTestCase(WorkerTests))
    print(json.dumps({'suite': 'session-transition-worker-linux', 'tests': result.testsRun,
                      'passed': result.wasSuccessful(), 'realMemoryWorkerAndState': True,
                      'accountCommonGuardSynthetic': True, 'deployed': False}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
