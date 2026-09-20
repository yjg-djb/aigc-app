"""Public binding checks using captured live unit bytes/output and runtime files.
No live systemctl, host mutation or credential access.
"""
import base64
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest

SRC = Path('/work/src')
assert os.geteuid() == 0 and not Path('/var/run/docker.sock').exists()
assert hashlib.sha256((SRC / 'deployment-common.py').read_bytes()).hexdigest() == '4aebcbbdb1115a3f9cce3cc706c9dfe484897dd4ccfb644f833d9a5e9adb64d6'


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, SRC / file)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


C = load('common', 'deployment-common.py')
D = load('derive', 'derive-session-review-runtime.py')
U = load('units', 'session-review-unit-switch.py')
B = load('binding', 'session-review-runtime-binding.py')
F = load('flow', 'session-review-switch-flow.py')
PUBLIC = {name: base64.b64decode(raw) for name, raw in json.loads((SRC / 'public.json').read_bytes()).items()}
LIVE = json.loads((SRC / 'units.json').read_text(encoding='utf-8-sig'))
CANDIDATE = D.derive(lambda name: PUBLIC[name])


class BindingTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir='/work', prefix='binding-')
        self.addCleanup(self.tmp.cleanup)
        root = Path(self.tmp.name)
        B.BEFORE, B.AFTER, B.ROOT = root / 'old', root / 'new', root / 'units'
        for folder, files in [(B.BEFORE, PUBLIC), (B.AFTER, CANDIDATE)]:
            folder.mkdir()
            for name, raw in files.items():
                path = folder / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(raw)
        B.ROOT.mkdir()
        for name, value in LIVE['files'].items():
            path = B.ROOT / name
            path.parent.mkdir(parents=True, exist_ok=True)
            raw = base64.b64decode(value['base64'])
            assert B.sha(raw) == value['sha256']
            path.write_bytes(raw)
        self.outputs = {unit: raw.replace('/etc/systemd/system', str(B.ROOT)) for unit, raw in LIVE['effective'].items()}
        self.commands = []
        C.command = self.command
        self.binding = B.RuntimeBinding(C, D, U)

    def command(self, args, **kwargs):
        self.commands.append(args)
        assert args[:2] == ['/usr/bin/systemctl', 'show'] and args[2] in U.UNITS
        assert kwargs == {'timeout': 15, 'limit': 32768}
        return self.outputs[args[2]].encode()

    def test_current_actual_bytes_and_output(self):
        self.assertTrue(self.binding.verify_effective_units('before'))
        self.assertEqual(len(self.commands), 2)

    def test_all_runtime_bytes_match(self):
        self.assertTrue(self.binding.verify_public_files(F.PLAN))
        self.assertEqual(self.commands, [])

    def test_candidate_effective_binding(self):
        for unit in U.UNITS:
            (B.ROOT / (unit + '.d') / U.DROPIN).write_bytes(U.dropins(U.AFTER)[unit])
            self.outputs[unit] = self.outputs[unit].replace(U.BEFORE, U.AFTER)
        self.assertTrue(self.binding.verify_effective_units('after'))

    def test_old_file_changed(self):
        (B.BEFORE / 'runtime/linux-state.py').write_bytes(b'changed')
        with self.assertRaises(ValueError):
            self.binding.verify_public_files(F.PLAN)

    def test_candidate_file_changed(self):
        (B.AFTER / 'operations/api-start.mjs').write_bytes(b'changed')
        with self.assertRaises(ValueError):
            self.binding.verify_public_files(F.PLAN)

    def test_base_unit_changed(self):
        (B.ROOT / U.MAIN).write_bytes(b'changed')
        with self.assertRaises(ValueError):
            self.binding.verify_effective_units('before')

    def test_extra_dropin_refused(self):
        (B.ROOT / (U.MAIN + '.d') / '99-extra.conf').write_bytes(b'changed')
        with self.assertRaises(ValueError):
            self.binding.verify_effective_units('before')

    def test_disk_new_effective_old_refused(self):
        for unit in U.UNITS:
            (B.ROOT / (unit + '.d') / U.DROPIN).write_bytes(U.dropins(U.AFTER)[unit])
        with self.assertRaises(ValueError):
            self.binding.verify_effective_units('after')

    def test_pending_reload_refused(self):
        self.outputs[U.MAIN] = self.outputs[U.MAIN].replace('NeedDaemonReload=no', 'NeedDaemonReload=yes')
        with self.assertRaises(ValueError):
            self.binding.verify_effective_units('before')

    def test_wrong_effective_command_refused(self):
        self.outputs[U.MAIN] = self.outputs[U.MAIN].replace('--run ', '--recover ')
        with self.assertRaises(ValueError):
            self.binding.verify_effective_units('before')

    def test_missing_required_stop_command_refused(self):
        self.outputs[U.MAIN] = '\n'.join(line for line in self.outputs[U.MAIN].splitlines() if not line.startswith('ExecStopPost='))
        with self.assertRaises(ValueError):
            self.binding.verify_effective_units('before')

    def test_extra_recovery_stop_command_refused(self):
        self.outputs[U.RECOVERY] += 'ExecStopPost={ path=/bin/true ; argv[]=/bin/true ; ignore_errors=no ; }\n'
        with self.assertRaises(ValueError):
            self.binding.verify_effective_units('before')

    def test_duplicate_property_refused(self):
        self.outputs[U.MAIN] += 'NeedDaemonReload=no\n'
        with self.assertRaises(ValueError):
            self.binding.verify_effective_units('before')

    def test_ignore_errors_refused(self):
        self.outputs[U.MAIN] = self.outputs[U.MAIN].replace('ignore_errors=no', 'ignore_errors=yes')
        with self.assertRaises(ValueError):
            self.binding.verify_effective_units('before')

    def test_symlink_file_refused(self):
        path = B.AFTER / 'operations/api-start.mjs'
        path.unlink()
        path.symlink_to(B.BEFORE / 'operations/api-start.mjs')
        with self.assertRaises(OSError):
            self.binding.verify_public_files(F.PLAN)


if __name__ == '__main__':
    result = unittest.TextTestRunner().run(unittest.defaultTestLoader.loadTestsFromTestCase(BindingTests))
    print(json.dumps({'suite': 'session-runtime-binding-linux', 'tests': result.testsRun, 'passed': result.wasSuccessful(),
                      'capturedLiveUnits': True, 'effectiveQueriesReplayed': True, 'deployed': False}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
