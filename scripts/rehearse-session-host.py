"""Real state reader/worker; synthetic Host external service adapters."""
import fcntl
import importlib.util
import json
import os
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch

SRC = Path('/work/src')


def load(name):
    spec = importlib.util.spec_from_file_location(name, SRC / (name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


R = load('rehearse-session-transition-worker')
H = load('session-review-host')


class Gate:
    def __init__(self, common, modules, selected, guard):
        self.selected, self.guard, self.opened = selected, guard, False

    def admission(self):
        return self.opened

    def set_admission(self, opened):
        self.guard(opened, self.selected())
        self.opened = opened
        return True


class Health:
    def __init__(self, common, binding, runtimes, read_state, admission):
        self.read_state, self.admission = read_state, admission


class Evidence:
    def __init__(self, common, journal, renewal, database):
        self.journal, self.database = journal, database


class HostTests(R.WorkerTests):
    def setUp(self):
        super().setUp()
        self.reader = H.StateReader({'before': R.M['old-state'], 'after': R.M['new-state']})
        self.events = []
        self.entry = {'stage': 'close-intent', 'originalAdmissionOpen': True, 'stopAttempted': False}
        modules = {'admission': SimpleNamespace(Admission=Gate), 'health': SimpleNamespace(RuntimeHealth=Health),
                   'evidence': SimpleNamespace(ReviewEvidence=Evidence), 'renewal': object(), 'worker': R.W}
        runtimes = {key: {'state': R.M[prefix + '-state'], 'manifest': {'newTemplateSha256': pin}}
                    for key, prefix, pin in [('before', 'old', R.T.BEFORE), ('after', 'new', R.T.AFTER)]}
        self.host = H.Host(SimpleNamespace(read=self.files.__getitem__), modules, runtimes, {},
                           SimpleNamespace(), lambda plan, mode: True, lambda sql: '', lambda state: True)
        self.op = SimpleNamespace(host=self.host, transition_worker=None, plan={'fixed': True}, mode='apply',
            journal=SimpleNamespace(assert_lease=lambda: True, progress=SimpleNamespace(fd=self.fd)),
            assert_lease_and_plan=lambda plan: self.events.append('lease') or True, read_entry=lambda: dict(self.entry),
            verify_original_running=lambda opened: self.events.append('old-ready') or True,
            verify_restart_prerequisites=lambda plan: self.events.append('proof') or True,
            verify_candidate_selected=lambda: self.events.append('selected') or True,
            verify_candidate_ready=lambda opened: self.events.append('new-ready') or True)
        self.host.attach(self.op)

    def write(self, value):
        (R.STATE / 'state.json').write_text(json.dumps(value))

    def test_root_reader_works_while_owner_lock_held(self):
        fd = os.open(R.STATE / 'owner.lock', os.O_CREAT | os.O_RDWR, 0o600)
        try:
            os.fchown(fd, 1000, 1000)
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            self.assertEqual(self.reader.read(), R.baseline())
            other = os.open(R.STATE / 'owner.lock', os.O_RDWR)
            try:
                with self.assertRaises(BlockingIOError):
                    fcntl.flock(other, fcntl.LOCK_EX | fcntl.LOCK_NB)
            finally:
                os.close(other)
        finally:
            os.close(fd)

    def test_attached_worker_uses_independent_root_reader(self):
        self.assertTrue(self.op.transition_worker.transition_candidate(self.guard))
        self.assertEqual(self.host.selected(), 'after')
        self.assertTrue(self.host.verify_candidate_state())
        self.assertTrue(self.host.verify_selectable_state())
        self.assertEqual(self.reader.read()['revision'], 1807)

    def test_wrong_owner_or_mode_refused(self):
        state = R.STATE / 'state.json'
        os.chown(state, 0, 0)
        state.chmod(0o644)
        os.chown(state, 1000, 1000)
        with self.assertRaises(ValueError):
            self.reader.read()
        os.chown(state, 0, 0)
        state.chmod(0o600)
        with self.assertRaises(ValueError):
            self.reader.read()

    def test_symlink_and_fifo_refused(self):
        state = R.STATE / 'state.json'
        state.rename(R.STATE / 'original')
        state.symlink_to('original')
        with self.assertRaises(OSError):
            self.reader.read()
        state.unlink()
        os.mkfifo(state, 0o600)
        with self.assertRaises(ValueError):
            self.reader.read()

    def test_hardlink_refused(self):
        os.link(R.STATE / 'state.json', R.STATE / 'extra')
        with self.assertRaises(ValueError):
            self.reader.read()

    def test_oversized_state_refused(self):
        (R.STATE / 'state.json').write_bytes(b' ' * (H.LIMIT + 1))
        with self.assertRaises(ValueError):
            self.reader.read()

    def test_replacement_during_read_refused(self):
        original = os.read
        replaced = False
        def race(fd, count):
            nonlocal replaced
            raw = original(fd, count)
            if raw and not replaced:
                replaced = True
                temporary = R.STATE / 'replacement'
                temporary.write_text(json.dumps(R.baseline()))
                temporary.chmod(0o600)
                os.chown(temporary, 1000, 1000)
                temporary.replace(R.STATE / 'state.json')
            return raw
        with patch.object(H.os, 'read', side_effect=race):
            with self.assertRaises(ValueError):
                self.reader.read()

    def test_unknown_template_refused(self):
        self.write({**R.baseline(), 'runtimeTemplateSha256': 'a' * 64})
        with self.assertRaises(ValueError):
            self.reader.read()

    def test_attach_twice_refused(self):
        with self.assertRaises(ValueError):
            self.host.attach(self.op)

    def test_close_needs_lease_but_not_proof(self):
        self.assertTrue(self.host.set_admission(False))
        self.assertEqual(self.events, ['lease'])

    def test_open_after_stop_requires_new_state_and_stage(self):
        self.entry.update(stopAttempted=True, stage='open-intent')
        with self.assertRaises(ValueError):
            self.host.set_admission(True)
        self.assertFalse(self.host.admission())
        self.op.transition_worker.transition_candidate(self.guard)
        self.events.clear()
        self.assertTrue(self.host.set_admission(True))
        self.assertEqual(self.events, ['lease', 'proof', 'selected', 'new-ready'])

    def test_old_restore_checks_health_without_restart_proof(self):
        self.assertTrue(self.host.set_admission(True))
        self.assertEqual(self.events, ['lease', 'old-ready'])

    def test_no_authorization_refuses_gate_write(self):
        self.host.authorization = lambda plan, mode: False
        with self.assertRaises(ValueError):
            self.host.set_admission(True)
        self.assertFalse(self.host.admission())

    def test_original_closed_cannot_be_opened(self):
        self.entry['originalAdmissionOpen'] = False
        with self.assertRaises(ValueError):
            self.host.set_admission(True)
        self.assertFalse(self.host.admission())

    def test_expired_proof_refuses_open_but_allows_close(self):
        self.op.transition_worker.transition_candidate(self.guard)
        self.entry.update(stopAttempted=True, stage='open-intent')
        self.op.verify_restart_prerequisites = lambda plan: False
        with self.assertRaises(ValueError):
            self.host.set_admission(True)
        self.assertFalse(self.host.admission())
        self.assertTrue(self.host.set_admission(False))

    def test_swapped_state_modules_refused(self):
        with self.assertRaises(ValueError):
            H.StateReader({'before': R.M['new-state'], 'after': R.M['old-state']})

    def test_database_factory_rechecks_authorization_on_each_query(self):
        callbacks = {}
        class Database:
            def __init__(inner, common, runtimes, read_state, guard, renewal, window):
                inner.guard = guard
            def database(inner, sql):
                self.assertTrue(inner.guard())
                return {'checked': True}
            def verify_idle(inner, state):
                self.assertTrue(inner.guard())
                return True
        def build(*args):
            callbacks['database'], callbacks['idle'] = args[7:9]
            return self.op
        modules = {'database': SimpleNamespace(Database=Database), 'renewal': object(), 'window': object()}
        with patch.object(H, 'build', side_effect=build):
            self.assertIs(H.build_with_database(None, None, modules, {}, {}, None, None, None), self.op)
        self.assertEqual(callbacks['database']('synthetic query'), {'checked': True})
        self.assertTrue(callbacks['idle']({}))
        self.host.authorization = lambda plan, mode: False
        with self.assertRaises(ValueError):
            callbacks['database']('synthetic query')
        with self.assertRaises(ValueError):
            callbacks['idle']({})


if __name__ == '__main__':
    result = unittest.TextTestRunner().run(unittest.defaultTestLoader.loadTestsFromTestCase(HostTests))
    print(json.dumps({'suite': 'session-host-linux', 'tests': result.testsRun, 'passed': result.wasSuccessful(),
                      'realRootStateReaderAndWorker': True, 'externalHostAdaptersSynthetic': True, 'deployed': False}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
