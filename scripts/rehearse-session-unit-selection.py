"""Offline Linux file-operation rehearsal; systemctl and outer guard are synthetic."""
import ast
import hashlib
import importlib.util
import json
import os
from pathlib import Path, PurePosixPath
import signal
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

SRC = Path('/work/src')


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, SRC / file)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


assert sys.platform == 'linux' and os.geteuid() == 0
assert not Path('/var/run/docker.sock').exists()
assert hashlib.sha256((SRC / 'deployment-common.py').read_bytes()).hexdigest() == '4aebcbbdb1115a3f9cce3cc706c9dfe484897dd4ccfb644f833d9a5e9adb64d6'
C = load('common', 'deployment-common.py')
U = load('units', 'session-review-unit-switch.py')
BASELINE = {unit: {'unit': b'[Unit]\nDescription=synthetic base\n',
                   'theme': b'[Service]\n# synthetic theme\n'} for unit in U.UNITS}


class Controller:
    def __init__(self):
        self.calls = []
        self.active = b'inactive'
        self.authorized = True
        self.reload_failure = False
        self.stale = False

    def guard(self):
        return self.authorized

    def systemctl(self, *args):
        self.calls.append(args)
        if args == ('daemon-reload',):
            if self.reload_failure:
                raise RuntimeError('synthetic reload response lost')
            return b''
        assert args[0] == 'show' and args[1] in U.UNITS
        if args[2:] == ('--property=ActiveState', '--value'):
            return self.active
        assert args[2:] == ('--property=FragmentPath,DropInPaths,NeedDaemonReload',)
        unit = args[1]
        folder = U.ROOT / (unit + '.d')
        return (f'FragmentPath={U.ROOT / unit}\nDropInPaths={folder / U.THEME} {folder / U.DROPIN}\n'
                f'NeedDaemonReload={"yes" if self.stale else "no"}\n').encode()


class UnitTests(unittest.TestCase):
    def test_temporary_collision_preserves_existing_file(self):
        temporary = self.path().parent / ('.session-unit-' + 'a' * 32)
        temporary.write_bytes(b'not-owned-by-this-call')
        with patch.object(U.secrets, 'token_hex', return_value='a' * 32):
            with self.assertRaises(FileExistsError):
                self.adapter.replace(U.MAIN, U.dropins(U.BEFORE)[U.MAIN], U.dropins(U.AFTER)[U.MAIN])
        self.assertEqual(temporary.read_bytes(), b'not-owned-by-this-call')
        self.assertEqual(self.path().read_bytes(), U.dropins(U.BEFORE)[U.MAIN])

    def test_post_replace_name_reuse_is_not_deleted(self):
        temporary = self.path().parent / ('.session-unit-' + 'b' * 32)
        original = U.os.replace
        def replace(*args, **kwargs):
            original(*args, **kwargs)
            temporary.write_bytes(b'new-owner-after-replace')
        with patch.object(U.secrets, 'token_hex', return_value='b' * 32), patch.object(U.os, 'replace', side_effect=replace):
            self.adapter.replace(U.MAIN, U.dropins(U.BEFORE)[U.MAIN], U.dropins(U.AFTER)[U.MAIN])
        self.assertEqual(temporary.read_bytes(), b'new-owner-after-replace')
        self.assertEqual(self.path().read_bytes(), U.dropins(U.AFTER)[U.MAIN])

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir='/work', prefix='unit-test-')
        self.addCleanup(self.tmp.cleanup)
        U.ROOT = Path(self.tmp.name)
        self.controller = Controller()
        self.adapter = U.UnitSelection(C, self.controller.systemctl, self.controller.guard, BASELINE)
        for unit in U.UNITS:
            (U.ROOT / unit).write_bytes(BASELINE[unit]['unit'])
            folder = U.ROOT / (unit + '.d')
            folder.mkdir()
            (folder / U.THEME).write_bytes(BASELINE[unit]['theme'])
            (folder / U.DROPIN).write_bytes(U.dropins(U.BEFORE)[unit])

    def path(self, unit=U.MAIN):
        return U.ROOT / (unit + '.d') / U.DROPIN

    def test_exact_deployed_renderer(self):
        source = (SRC / 'candidate-deploy.py').read_bytes()
        assert hashlib.sha256(source).hexdigest() == '342b183fcfd0b47b4d8a7fbdd8513bc8a1ed191e95df8979a47b17ed5b179d66'
        node = next(n for n in ast.parse(source).body if isinstance(n, ast.FunctionDef) and n.name == 'dropins')
        for folder in (U.BEFORE, U.AFTER):
            scope = {'C': SimpleNamespace(DEST=PurePosixPath(folder), ID=U.ID), 'MAIN': U.MAIN, 'RECOVERY': U.RECOVERY}
            exec(compile(ast.Module(body=[node], type_ignores=[]), 'verified-renderer', 'exec'), scope)
            self.assertEqual(scope['dropins'](U.AUTHORITY), U.dropins(folder))

    def test_success_idempotent_no_start(self):
        self.assertTrue(self.adapter.select_candidate())
        inodes = [self.path(u).stat().st_ino for u in U.UNITS]
        self.assertTrue(self.adapter.select_candidate())
        self.assertEqual(inodes, [self.path(u).stat().st_ino for u in U.UNITS])
        self.assertEqual({c[0] for c in self.controller.calls}, {'show', 'daemon-reload'})
        self.assertEqual(self.path().stat().st_mode & 0o777, 0o644)

    def test_running_refused_without_write(self):
        self.controller.active = b'active'
        with self.assertRaises(ValueError):
            self.adapter.select_candidate()
        self.assertEqual(self.path().read_bytes(), U.dropins(U.BEFORE)[U.MAIN])

    def test_guard_refused(self):
        self.controller.authorized = False
        with self.assertRaises(ValueError):
            self.adapter.select_candidate()
        self.assertEqual(self.controller.calls, [])

    def test_lease_lost_before_replace_preserves_original(self):
        self.adapter.guard = lambda: not any(U.ROOT.glob('*.d/.session-unit-*'))
        with self.assertRaises(ValueError):
            self.adapter.select_candidate()
        self.assertEqual(self.path().read_bytes(), U.dropins(U.BEFORE)[U.MAIN])
        self.assertEqual(list(U.ROOT.glob('*.d/.session-unit-*')), [])

    def test_orphan_temporary_file_requires_handoff(self):
        (self.path().parent / '.session-unit-interrupted').write_bytes(b'partial')
        with self.assertRaises(ValueError):
            self.adapter.select_candidate()
        self.assertEqual(self.path().read_bytes(), U.dropins(U.BEFORE)[U.MAIN])

    def test_other_unit_tamper_prevents_first_write(self):
        self.path(U.RECOVERY).write_bytes(b'unknown')
        with self.assertRaises(ValueError):
            self.adapter.select_candidate()
        self.assertEqual(self.path().read_bytes(), U.dropins(U.BEFORE)[U.MAIN])

    def test_unexpected_dropin_refused(self):
        (self.path().parent / '99-extra.conf').write_bytes(b'unknown')
        with self.assertRaises(ValueError):
            self.adapter.select_candidate()

    def test_symlink_refused(self):
        self.path().unlink()
        self.path().symlink_to(self.path(U.RECOVERY))
        with self.assertRaises(OSError):
            self.adapter.select_candidate()

    def test_wrong_mode_refused(self):
        self.path().chmod(0o666)
        with self.assertRaises(C.DeployError):
            self.adapter.select_candidate()

    def test_baseline_unit_change_refused(self):
        (U.ROOT / U.MAIN).write_bytes(b'changed')
        with self.assertRaises(ValueError):
            self.adapter.select_candidate()

    def test_lost_reload_response_reconciles(self):
        self.controller.reload_failure = True
        with self.assertRaises(RuntimeError):
            self.adapter.select_candidate()
        self.controller.reload_failure = False
        self.assertTrue(self.adapter.select_candidate())

    def test_stale_effective_units_refused(self):
        self.controller.stale = True
        with self.assertRaises(ValueError):
            self.adapter.select_candidate()

    def test_sigkill_after_first_replacement(self):
        child = subprocess.run([sys.executable, '-I', '-B', __file__, '--kill-after-first', str(U.ROOT)],
                               capture_output=True, timeout=15)
        self.assertEqual(child.returncode, -signal.SIGKILL)
        self.assertEqual(self.path().read_bytes(), U.dropins(U.AFTER)[U.MAIN])
        self.assertEqual(self.path(U.RECOVERY).read_bytes(), U.dropins(U.BEFORE)[U.RECOVERY])
        self.assertTrue(self.adapter.select_candidate())


if __name__ == '__main__':
    if len(sys.argv) == 3 and sys.argv[1] == '--kill-after-first':
        U.ROOT = Path(sys.argv[2])
        assert U.ROOT.parent == Path('/work') and U.ROOT.name.startswith('unit-test-')
        controller = Controller()
        adapter = U.UnitSelection(C, controller.systemctl, controller.guard, BASELINE)
        original = adapter.replace
        def replace(*args):
            original(*args)
            os.kill(os.getpid(), signal.SIGKILL)
        adapter.replace = replace
        adapter.select_candidate()
        raise AssertionError('expected kill')
    result = unittest.TextTestRunner(verbosity=1).run(unittest.defaultTestLoader.loadTestsFromTestCase(UnitTests))
    print(json.dumps({'suite': 'session-unit-selection-linux', 'tests': result.testsRun,
                      'passed': result.wasSuccessful(), 'realFileOperations': True,
                      'systemctlSynthetic': True, 'outerGuardSynthetic': True, 'deployed': False}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
