"""Real boundary/lifecycle validation with explicitly simulated Docker I/O."""
import copy
import importlib.util
import json
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
SUPPORT = Path(os.environ.get('REVIEW11_TEST_SUPPORT', HERE if (HERE / 'test_review11_database_containment.py').is_file()
                             else HERE.parent / 'release11-host-adapter'))
sys.path.insert(0, str(SUPPORT))
import test_review11_database_containment as base
import review11_database_lifecycle as L


class Actions:
    execution_id = 'e' * 32
    def __init__(self):
        self.events, self.pending, self.fail = [], None, None
    def recheck(self):
        return True
    def claim(self, action, metadata):
        if self.fail == ('claim', action):
            raise SystemExit('PRIVATE_SENTINEL')
        assert self.pending is None and not any(e[1] == action for e in self.events)
        self.pending = action
        self.events.append(('claim', action, metadata))
        return {'freshDispatchClaim': True, 'claimSha256': '1' * 64}
    def record(self, action, metadata):
        if self.fail == ('record', action):
            raise RuntimeError('PRIVATE_SENTINEL')
        assert self.pending == action
        self.events.append(('result', action, metadata))
        self.pending = None
        return {'durableAcknowledged': True, 'recordSha256': '2' * 64}


class Credentials:
    execution_id = 'e' * 32
    def __init__(self):
        self.frames, self.closed = [], False
    def frame(self, role):
        value = bytearray(b'c' * 64 + b'\n')
        self.frames.append(value)
        return value
    def close(self):
        self.closed = True


class FakeDocker:
    def __init__(self, fixture):
        self.f, self.runtime = fixture, fixture.runtime
        self.originals = copy.deepcopy(fixture.containers)
        fixture.containers.clear()
        self.calls, self.fail, self.ready_value, self.closed = [], None, True, False
    def call(self, op, role):
        self.calls.append((op, role))
        if self.fail == (op, role):
            raise KeyboardInterrupt('PRIVATE_SENTINEL')
    def create(self, role):
        self.call('create', role)
        identifier = self.f.ids[role]
        value = copy.deepcopy(self.originals[identifier])
        value['State'].update(Status='created', Running=False)
        self.f.containers[identifier] = value
        return identifier
    def start(self, role, identifier, frame):
        self.call('start', role)
        self.f.containers[identifier]['State'].update(Status='running', Running=True)
        return True
    def ready(self, role, identifier):
        self.call('ready', role)
        return self.ready_value
    def stop(self, role, identifier):
        self.call('stop', role)
        self.f.containers[identifier]['State'].update(Status='exited', Running=False)
        return True
    def remove(self, role, identifier):
        self.call('remove', role)
        del self.f.containers[identifier]
        return True
    def close_clients(self):
        self.closed = True
        return True


class Fixture:
    def __init__(self):
        self.f, self.actions, self.credentials = base.Fixture(), Actions(), Credentials()
        self.docker = FakeDocker(self.f)
        self.tick, self.allowed = 0.0, True
        self.manager = L.MaintenanceDatabases(self.f.boundary(), self.actions, self.docker,
            lambda: self.credentials, lambda: self.allowed, clock=lambda: self.tick, sleep=self.sleep)
    def sleep(self, seconds):
        self.tick += seconds


class LifecycleTests(unittest.TestCase):
    def test_dual_create_start_stop_remove_uses_real_boundary_and_preserves_volumes(self):
        f = Fixture()
        before = copy.deepcopy(f.f.volumes)
        owned = f.manager.takeover()
        self.assertTrue(owned.recheck())
        self.assertEqual(owned.source('app-db')['containerId'], f.f.ids['app-db'])
        self.assertTrue(f.credentials.closed)
        self.assertTrue(all(frame == b'\0' * 65 for frame in f.credentials.frames))
        report = f.manager.release()
        self.assertTrue(report['volumesPreserved'])
        self.assertEqual(f.f.volumes, before)
        self.assertFalse(f.f.containers)
        mutations = [entry for entry in f.docker.calls if entry[0] != 'ready']
        self.assertEqual(mutations, [(op, role) for op in ('create', 'start', 'stop', 'remove') for role in L.ROLES])
        self.assertEqual(len(f.actions.events), 16)
        for event in f.actions.events:
            if event[:2] == ('result', 'db-create-app-db'):
                self.assertEqual(event[2]['containerId'], f.f.ids['app-db'])

    def test_partial_second_create_failure_keeps_first_and_never_starts(self):
        f = Fixture(); f.docker.fail = ('create', 'identity-db')
        with self.assertRaises(L.LifecycleRefused): f.manager.takeover()
        self.assertEqual(set(f.f.containers), {f.f.ids['app-db']})
        self.assertFalse(any(op in ('start', 'stop', 'remove') for op, _ in f.docker.calls))
        self.assertEqual(f.manager.snapshot()['status'], 'recovery-required')
        self.assertEqual(f.manager.snapshot()['uncertainAction'], 'db-create-identity-db')

    def test_unknown_create_id_not_adopted_or_retried(self):
        f = Fixture()
        real_create = f.docker.create
        def create(role):
            real_create(role)
            return 'UNKNOWN_PRIVATE_SENTINEL'
        f.docker.create = create
        with self.assertRaises(L.LifecycleRefused) as error: f.manager.takeover()
        self.assertNotIn('PRIVATE', str(error.exception))
        self.assertEqual(f.manager.snapshot()['knownBindings'], {})
        before = list(f.docker.calls)
        with self.assertRaises(L.LifecycleRefused): f.manager.takeover()
        self.assertEqual(f.docker.calls, before)
        self.assertEqual(len(f.f.containers), 1)

    def test_create_binding_persist_failure_prevents_start(self):
        f = Fixture(); f.actions.fail = ('record', 'db-create-app-db')
        with self.assertRaises(L.LifecycleRefused): f.manager.takeover()
        self.assertEqual(f.docker.calls, [('create', 'app-db')])
        self.assertEqual(f.manager.snapshot()['knownBindings'], {'app-db': f.f.ids['app-db']})

    def test_claim_failure_dispatches_no_operation(self):
        f = Fixture(); f.actions.fail = ('claim', 'db-create-app-db')
        with self.assertRaises(L.LifecycleRefused): f.manager.takeover()
        self.assertFalse(f.docker.calls)

    def test_start_interrupt_wipes_frame_and_never_starts_second(self):
        f = Fixture(); f.docker.fail = ('start', 'app-db')
        with self.assertRaises(L.LifecycleRefused): f.manager.takeover()
        self.assertEqual([x for x in f.docker.calls if x[0] == 'start'], [('start', 'app-db')])
        self.assertEqual(f.credentials.frames, [bytearray(65)])
        self.assertTrue(f.credentials.closed)
        self.assertEqual(f.manager.snapshot()['lastVerifiedLifecycle'], dict.fromkeys(L.ROLES, 'created'))

    def test_readiness_timeout_has_one_start_and_no_automatic_cleanup(self):
        f = Fixture(); f.docker.ready_value = False
        with self.assertRaises(L.LifecycleRefused): f.manager.takeover()
        self.assertEqual([x for x in f.docker.calls if x[0] == 'start'], [('start', 'app-db')])
        self.assertFalse(any(op in ('stop', 'remove') for op, _ in f.docker.calls))
        self.assertLessEqual(len([x for x in f.docker.calls if x[0] == 'ready']), 226)

    def test_stop_failure_does_not_remove_or_replay(self):
        f = Fixture(); f.manager.takeover(); f.docker.fail = ('stop', 'identity-db')
        with self.assertRaises(L.LifecycleRefused): f.manager.release()
        self.assertEqual(len(f.f.containers), 2)
        self.assertFalse(any(op == 'remove' for op, _ in f.docker.calls))
        before = list(f.docker.calls)
        with self.assertRaises(L.LifecycleRefused): f.manager.release()
        self.assertEqual(f.docker.calls, before)

    def test_partial_remove_failure_preserves_remaining_owner_and_known_ids(self):
        f = Fixture(); f.manager.takeover(); f.docker.fail = ('remove', 'identity-db')
        with self.assertRaises(L.LifecycleRefused): f.manager.release()
        self.assertEqual(set(f.f.containers), {f.f.ids['identity-db']})
        self.assertEqual(f.manager.snapshot()['knownBindings'], f.f.ids)
        self.assertFalse(f.manager.snapshot()['currentLifecycleVerified'])

    def test_foreign_name_blocks_even_without_volume_attachment(self):
        f = Fixture(); peer = f.f.peer()
        f.f.containers[peer]['Name'] = '/' + f.f.runtime.container_name('app-db')
        with self.assertRaises(L.LifecycleRefused): f.manager.takeover()
        self.assertFalse(f.docker.calls)

    def test_foreign_volume_owner_blocks_second_create(self):
        f = Fixture(); real = f.docker.create
        def create(role):
            identifier = real(role)
            point = f.f.volumes['fixed-old-identity-db']['Mountpoint']
            f.f.peer({'Type': 'bind', 'RW': True, 'Source': point})
            return identifier
        f.docker.create = create
        with self.assertRaises(L.LifecycleRefused): f.manager.takeover()
        self.assertEqual(f.docker.calls, [('create', 'app-db')])

    def test_lease_failure_after_claim_has_zero_mutation(self):
        f = Fixture(); claim = f.actions.claim
        def expire(action, metadata):
            result = claim(action, metadata); f.allowed = False; return result
        f.actions.claim = expire
        with self.assertRaises(L.LifecycleRefused): f.manager.takeover()
        self.assertFalse(f.docker.calls)

    def test_exact_create_spec_excludes_secrets_network_and_volume_deletion(self):
        f = Fixture()
        for role in L.ROLES:
            args = L.create_args(f.f.runtime, role)
            self.assertIn('--pull=never', args)
            self.assertEqual(args[args.index('--network') + 1], 'none')
            self.assertFalse(any('PASSWORD' in arg for arg in args))
            self.assertIn('volume-nocopy', ' '.join(args))
            self.assertEqual(args[-2:], ['/candidate-start.sh', role])

    def test_action_journal_execution_cannot_change(self):
        f = Fixture(); f.actions.execution_id = '0' * 32
        with self.assertRaises(L.LifecycleRefused): f.manager.takeover()
        self.assertFalse(f.docker.calls)

    def test_real_executor_fixed_id_and_single_dispatch_with_simulated_runner(self):
        f = Fixture()
        executor = L.DockerLifecycle.__new__(L.DockerLifecycle)
        executor.runtime = f.f.runtime
        executor._specs = {role: tuple(L.create_args(f.f.runtime, role)) for role in L.ROLES}
        executor._ids, executor._used, executor._clients = {}, set(), []
        calls = []
        def run(args, **kwargs):
            calls.append(args)
            return 0, (f.f.ids['app-db'] + '\n').encode()
        executor._run = run
        identifier = executor.create('app-db')
        self.assertEqual(identifier, f.f.ids['app-db'])
        with self.assertRaises(L.LifecycleRefused): executor.create('app-db')
        with self.assertRaises(L.LifecycleRefused): executor.stop('app-db', '0' * 64)
        self.assertTrue(executor.stop('app-db', identifier))
        self.assertTrue(executor.remove('app-db', identifier))
        self.assertEqual(calls[1:], [['container', 'stop', '--time', '30', identifier],
                                    ['container', 'rm', identifier]])
        self.assertFalse(any('--force' in c or '--volumes' in c for c in calls))


if __name__ == '__main__':
    unittest.main(verbosity=2)
