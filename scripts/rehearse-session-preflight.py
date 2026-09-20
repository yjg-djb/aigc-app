"""Real pinned loading/files/read-only Host inspection; external service fixtures."""
import hashlib
import json
import os
from pathlib import Path
import tempfile
import subprocess
import sys
import base64
import unittest
from unittest.mock import patch
import importlib.util

SRC = Path('/work/src')


def load(name):
    spec = importlib.util.spec_from_file_location(name, SRC / (name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


P = load('session-review-preflight')
L = load('rehearse-session-installation')
B = load('rehearse-session-combined')


class LoaderTests(L.InstallationTests):
    def setUp(self):
        super().setUp()
        self.boot = tempfile.TemporaryDirectory(dir='/work', prefix='bootstrap-')
        self.addCleanup(self.boot.cleanup)
        self.verifier = Path(self.boot.name) / 'session-review-installation.py'
        self.verifier.write_bytes((SRC / self.verifier.name).read_bytes())
        self.verifier.chmod(0o444)
        p = patch.object(P, 'VERIFIER', self.verifier)
        p.start(); self.addCleanup(p.stop)
        original = P.module
        def module(name, raw, path):
            result = original(name, raw, path)
            if name == 'installation':
                result.ROOT = self.root  # Test location; pinned code unchanged.
            return result
        p = patch.object(P, 'module', module)
        p.start(); self.addCleanup(p.stop)

    def test_loader_pins_then_loads_verified_memory(self):
        verifier, sources, modules = P.load_verified()
        self.assertEqual(len(sources), 18)
        self.assertEqual(set(modules), set(P.ALIASES))
        self.assertEqual(verifier.MANIFEST_PIN, P.MANIFEST_PIN)
        self.assertEqual(modules['host'].ID, B.H.ID)

    def test_loader_modified_verifier_never_executes(self):
        self.verifier.chmod(0o600)
        self.verifier.write_bytes(self.verifier.read_bytes() + b'\nraise RuntimeError("untrusted")\n')
        self.verifier.chmod(0o444)
        with patch.object(P, 'module', side_effect=AssertionError('must not execute')):
            with self.assertRaises(ValueError): P.load_verified()

    def test_loader_writable_verifier_refused(self):
        self.verifier.chmod(0o644)
        with self.assertRaises(ValueError): P.load_verified()

    def test_loader_source_tamper_rejected_before_tools_execute(self):
        self.file.chmod(0o600)
        self.file.write_bytes(self.file.read_bytes() + b'\n')
        self.file.chmod(0o444)
        with self.assertRaises(ValueError): P.load_verified()

    def test_loader_cli_rejects_mutation_option(self):
        result = subprocess.run([sys.executable, '-I', '-B', str(SRC / 'session-review-preflight.py'), '--apply'],
                                capture_output=True, timeout=5)
        self.assertEqual(result.returncode, 1)
        self.assertEqual(json.loads(result.stdout), {'status': 'refused', 'code': 'SESSION_PREFLIGHT_REFUSED'})
        self.assertEqual(result.stderr, b'')


class PreflightTests(B.CombinedTests):
    def setUp(self):
        super().setUp()
        original = B.HEALTH.RuntimeHealth
        def health(*args, **kwargs):
            value = original(*args, **kwargs)
            value.request = self.request
            return value
        p = patch.object(B.HEALTH, 'RuntimeHealth', health)
        p.start(); self.addCleanup(p.stop)

    def files(self):
        return {str(path): (path.stat().st_mode, path.stat().st_uid, hashlib.sha256(path.read_bytes()).hexdigest())
                for folder in (B.C.PRIVATE, B.STATE) for path in folder.rglob('*') if path.is_file()}

    def check(self):
        return P.inspect_context({**self.modules, 'common': B.C, 'host': B.H}, self.binding,
                                 self.runtimes, {'before': B.GATE, 'after': B.GATE}, lambda: not self.denied)

    def test_preflight_success_has_no_persistent_mutation(self):
        before = self.files()
        report = self.check()
        self.assertEqual(report['status'], 'read-only-inspection-complete')
        self.assertTrue(report['newReviewPresent'])
        self.assertFalse(report['maintenanceAuthorized'] or report['leaseAcquired'])
        self.assertEqual(self.files(), before)
        self.assertFalse(any(action in ('stop', 'start', 'reset-failed') for action, _, _ in self.sim.fake.calls))
        self.assertEqual(self.sql_calls, 3)

    def test_preflight_busy_refuses_without_closing(self):
        self.busy = True
        before = self.files()
        with self.assertRaises(ValueError): self.check()
        self.assertEqual(self.files(), before)
        self.assertTrue(self.host.admission())

    def test_preflight_missing_new_review_reports_without_dispatch(self):
        self.current.update(used=12, newState=None, newAllowed=False, newFresh=False)
        before = self.files()
        report = self.check()
        self.assertFalse(report['newReviewPresent'])
        self.assertFalse(report['maintenanceAuthorized'])
        self.assertEqual(self.files(), before)

    def test_preflight_changed_files_refuse_before_queries(self):
        self.denied = True
        with self.assertRaises(ValueError): self.check()
        self.assertEqual(self.sql_calls, 0)

    def test_preflight_journal_change_during_query_refused(self):
        original = B.C.docker
        def changed(*args, **kwargs):
            result = original(*args, **kwargs)
            path = B.C.PRIVATE / 'progress.json'
            value = json.loads(path.read_bytes())
            value['revision'] += 1
            path.write_text(json.dumps(value))
            return result
        with patch.object(B.C, 'docker', changed):
            with self.assertRaises(ValueError): self.check()
        self.assertTrue(self.host.admission())

    def test_preflight_run_assembles_pinned_runtime_sources(self):
        derive = load('derive-session-review-runtime')
        old = {key: base64.b64decode(value) for key, value in json.loads((SRC / 'public.json').read_bytes()).items()}
        new = derive.derive(old.__getitem__)
        folders = {'before': Path('/srv/ido-mobile-candidate-v1/management-20260913-v2'),
                   'after': Path('/srv/ido-mobile-candidate-v1/management-session-review-20260920-v1')}
        original_read = B.C.read
        def read(path, **kwargs):
            for key, folder in folders.items():
                if path.is_relative_to(folder) and str(path.relative_to(folder)) in old:
                    return (old if key == 'before' else new)[str(path.relative_to(folder))]
            return original_read(path, **kwargs)
        manifest = json.loads((SRC / 'session-review-tools-manifest.json').read_bytes())
        sources = {name: (SRC / name).read_bytes() for name in manifest['files']}
        modules = {**self.modules, 'common': B.C, 'host': B.H, 'derive': derive,
                   'binding': type('Binding', (), {'BEFORE': folders['before'], 'AFTER': folders['after'],
                                                 'RuntimeBinding': lambda *args: self.binding})}
        verifier = type('Verifier', (), {'verify_installation': lambda _: sources})()
        original_request = self.request
        release = json.loads(old['ai-deployment-manifest.json'])['apiSourceCommit']
        def request(path):
            status, raw = original_request(path)
            if path == B.HEALTH.API:
                raw = json.dumps({**json.loads(raw), 'releaseSha': release}).encode()
            return status, raw
        before = self.files()
        with patch.object(P, 'load_verified', return_value=(verifier, sources, modules)), \
             patch.object(P, 'verifier_bytes', return_value=b'verifier-tested-separately'), \
             patch.object(B.C, 'read', read), patch.object(self, 'request', request):
            self.assertEqual(P.run()['status'], 'read-only-inspection-complete')
        self.assertEqual(self.files(), before)


if __name__ == '__main__':
    suite = unittest.TestSuite()
    for cls, prefix in [(LoaderTests, 'test_loader_'), (PreflightTests, 'test_preflight_')]:
        for name in unittest.defaultTestLoader.getTestCaseNames(cls):
            if name.startswith(prefix): suite.addTest(cls(name))
    result = unittest.TextTestRunner().run(suite)
    print(json.dumps({'suite': 'session-preflight-linux', 'tests': result.testsRun, 'passed': result.wasSuccessful(),
                      'realPinnedLoaderAndFiles': True, 'externalServicesSynthetic': True, 'deployed': False}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
