"""Actual Linux unit file operations; synthetic journal, guard and systemctl."""
import ast
import copy
import hashlib
import importlib.util
import json
import os
from pathlib import Path, PurePosixPath
import signal
import sys
from types import SimpleNamespace
import unittest


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, Path('/work/src') / file)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


H = load('old_unit_tests', 'rehearse-session-unit-selection.py')
N = load('expiry_units', 'order-expiry-unit-switch.py')
H.U = N.BASE
H.__file__ = __file__


class Journal:
    def __init__(self):
        self.entry = {'plan': copy.deepcopy(N.binding.PLAN), 'stage': 'select-intent',
                      'stopAttempted': True, 'startAttempted': False}
        self.valid = True

    def assert_lease(self):
        return self.valid

    def read_entry(self):
        return copy.deepcopy(self.entry)


H.U.UnitSelection = lambda *args: N.UnitSelection(*args, Journal())


class Tests(H.UnitTests):
    def test_exact_deployed_renderer(self):
        for folder, filename, pin in (
            (N.BEFORE, 'candidate-deploy.py', '342b183fcfd0b47b4d8a7fbdd8513bc8a1ed191e95df8979a47b17ed5b179d66'),
            (N.AFTER, 'expiry-candidate-deploy.py', '02a6224102cf03c728acec30a41b63aa3fff0bfa35a15760d1cd95ad2f9e07f6')):
            source = (Path('/work/src') / filename).read_bytes()
            self.assertEqual(hashlib.sha256(source).hexdigest(), pin)
            node = next(n for n in ast.parse(source).body if isinstance(n, ast.FunctionDef) and n.name == 'dropins')
            scope = {'C': SimpleNamespace(DEST=PurePosixPath(folder), ID=H.U.ID), 'MAIN': N.MAIN, 'RECOVERY': N.RECOVERY}
            exec(compile(ast.Module(body=[node], type_ignores=[]), 'verified-renderer', 'exec'), scope)
            self.assertEqual(scope['dropins'](H.U.AUTHORITY), N.dropins(folder))

    def test_wrong_plan_stage_or_lost_lease_prevents_write(self):
        for kind in ('plan', 'stage', 'lease', 'already-started'):
            journal = Journal()
            if kind == 'plan':
                journal.entry['plan']['scope'] = 'old-scope'
            elif kind == 'stage':
                journal.entry['stage'] = 'stopped'
            elif kind == 'lease':
                journal.valid = False
            else:
                journal.entry['startAttempted'] = True
            self.adapter.journal = journal
            with self.assertRaises(ValueError):
                self.adapter.select_candidate()
            self.assertEqual(self.path().read_bytes(), N.dropins(N.BEFORE)[N.MAIN])
        self.assertEqual(self.controller.calls, [])

    def test_previous_release_path_refused(self):
        self.path().write_bytes(self.path().read_bytes().replace(
            N.BEFORE.encode(), b'/srv/ido-mobile-candidate-v1/management-20260913-v2'))
        with self.assertRaises(ValueError):
            self.adapter.select_candidate()
        self.assertNotIn(('daemon-reload',), self.controller.calls)


if __name__ == '__main__':
    if len(sys.argv) == 3 and sys.argv[1] == '--kill-after-first':
        H.U.ROOT = Path(sys.argv[2])
        assert H.U.ROOT.parent == Path('/work') and H.U.ROOT.name.startswith('unit-test-')
        controller = H.Controller()
        adapter = H.U.UnitSelection(H.C, controller.systemctl, controller.guard, H.BASELINE)
        original = adapter.replace
        def replace(*args):
            original(*args)
            os.kill(os.getpid(), signal.SIGKILL)
        adapter.replace = replace
        adapter.select_candidate()
        raise AssertionError('expected kill')
    result = unittest.TextTestRunner().run(unittest.defaultTestLoader.loadTestsFromTestCase(Tests))
    print(json.dumps({'suite': 'order-expiry-unit-selection-linux', 'tests': result.testsRun,
                      'passed': result.wasSuccessful(), 'realFileOperations': True,
                      'journalAndSystemctlSynthetic': True, 'deployed': False}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
