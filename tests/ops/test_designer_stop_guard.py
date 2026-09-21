"""Real Progress/RuntimeHealth; controlled runtime, admission and systemd/Docker observations."""
import copy
import importlib.util
from pathlib import Path
import types
import unittest


def load(path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


ROOT = Path(__file__).parents[2]
F = load(Path(__file__).with_name('test_designer_real_progress.py'))
G = load(ROOT / 'ops/designer-orders/maintenance-stop-guard.py')
H = load(ROOT / 'ops/mobile-candidate/session-review-health.py')


class StopGuardTests(unittest.TestCase):
    def setUp(self):
        F.RealProgressTests.setUp(self)
        self.progress = self.common.Progress(F.MANIFEST)
        self.state = {'runtimeTemplateSha256': G.TEMPLATE, 'status': 'stopped', 'pending': None,
                      'resources': {'container': {}, 'network': {}, 'volume': {
                          role: 'ido-mobile-candidate-v1-' + H.ID + '-' + role for role in ('app-db', 'identity-db')}}}
        self.opened = False
        self.unit = b'inactive'
        self.peers = {'container': b'', 'network': b''}
        self.calls = []

        def command(args, **kwargs):
            self.calls.append(args)
            self.assertEqual(args[:2], ['/usr/bin/systemctl', 'show'])
            self.assertIn(args[2], [H.MAIN, H.RECOVERY])
            self.assertEqual(args[3:], ['--property=ActiveState', '--value'])
            return self.unit

        def docker(args):
            self.calls.append(args)
            self.assertEqual(args[1], 'ls')
            self.assertIn('label=io.ido.mobile-candidate-deployment=' + H.ID, args)
            return self.peers[args[0]]

        self.common.command, self.common.docker = command, docker
        state_module = types.SimpleNamespace(validate=lambda *_: None)
        context = {'common': self.common, 'binding': object(), 'runtimes': {
            'before': {'manifest': {'newTemplateSha256': '0' * 64}, 'state': state_module},
            'after': {'manifest': {'newTemplateSha256': G.TEMPLATE, 'schema': '0123_management_account_domains'}, 'state': state_module}},
            'modules': {
                'operator': types.SimpleNamespace(F=types.SimpleNamespace(PLAN={'afterManifest': G.MANIFEST})),
                'host': types.SimpleNamespace(StateReader=lambda _: types.SimpleNamespace(read=lambda: copy.deepcopy(self.state))),
                'health': H, 'admission': types.SimpleNamespace(DIRECTORIES={'before': Path('/before'), 'after': Path('/after')})},
            'gates': {'before': types.SimpleNamespace(verify=lambda _: False),
                      'after': types.SimpleNamespace(verify=lambda _: self.opened)}}
        self.guard = G.RuntimeStopGuard(context, self.progress)

    def tearDown(self):
        self.progress.close()
        F.RealProgressTests.tearDown(self)

    def test_stopped_state_requires_both_units_and_both_resource_lists(self):
        self.assertTrue(self.guard.verify())
        self.assertEqual(len(self.calls), 4)
        self.assertTrue(self.guard.assert_lease())
        self.assertEqual(self.progress.value, self.initial)

    def test_ready_or_open_admission_refused(self):
        self.state['status'] = 'ready'
        with self.assertRaises(ValueError):
            self.guard.verify()
        self.state['status'] = 'stopped'
        self.opened = True
        with self.assertRaises(ValueError):
            self.guard.verify()

    def test_active_unit_refused(self):
        self.unit = b'active'
        with self.assertRaises(ValueError):
            self.guard.verify()

    def test_container_or_network_residue_refused(self):
        for kind in self.peers:
            self.peers[kind] = b'owned-resource-remains'
            with self.subTest(kind=kind), self.assertRaises(ValueError):
                self.guard.verify()
            self.peers[kind] = b''

    def test_foreign_template_or_pending_transition_refused(self):
        self.state['runtimeTemplateSha256'] = '0' * 64
        with self.assertRaises(ValueError):
            self.guard.verify()
        self.state['runtimeTemplateSha256'] = G.TEMPLATE
        self.state['pending'] = {'operation': 'stop'}
        with self.assertRaises(ValueError):
            self.guard.verify()

    def test_progress_disk_drift_refused_before_runtime_operations(self):
        self.progress.path.write_bytes(self.common.canonical({**self.initial, 'revision': 9}))
        with self.assertRaises(ValueError):
            self.guard.verify()
        self.assertEqual(self.calls, [])


if __name__ == '__main__':
    unittest.main()
