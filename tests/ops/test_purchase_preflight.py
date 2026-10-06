"""Real Linux lock/files; explicit runtime/image/health fixtures, no live host."""
import copy
import fcntl
import importlib.util
import json
from pathlib import Path
import tempfile
import types
import unittest

ROOT = Path(__file__).parents[2]
spec = importlib.util.spec_from_file_location('purchase_preflight', ROOT / 'ops/designer-orders/purchase-preflight.py')
M = importlib.util.module_from_spec(spec)
spec.loader.exec_module(M)


class PreflightTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.root.chmod(0o700)
        self.lock = self.root / 'lock'
        self.lock.touch(mode=0o600)
        self.baseline = dict(format='ido-ai-deployment-progress-v1', executionId='deployment',
                             phase='opened', revision=257, manifestSha256='a'*64,
                             secretNeverPrint='PRIVATE-SENTINEL')
        self.original = json.dumps(self.baseline).encode()
        self.path = self.root / 'progress.json'
        self.path.write_bytes(self.original)
        self.path.chmod(0o600)
        self.files = {'ai-deployment-manifest.json': b'manifest', 'runtime/linux-admission.py': b'gate'}
        self.report = {}
        self.health_calls = self.image_calls = 0
        self.unit_ok = self.image_ok = self.health_ok = True
        self.gate_open = self.drift = False
        self.target = Path('/prepared')
        self.C = types.SimpleNamespace(PRIVATE=self.root, target=lambda: None, directory=lambda _: None,
            canonical=lambda value: json.dumps(value, sort_keys=True, separators=(',', ':')).encode(),
            read=self.read, inspect=self.inspect)
        self.runtime = types.SimpleNamespace(configuration=self.configuration, public_files=lambda: ({}, {}),
            binding=object(), reader=types.SimpleNamespace(read=lambda: {'status':'ready','pending':None},
            states={'before':object()}), gate=types.SimpleNamespace(verify=lambda: True),
            H=types.SimpleNamespace(RuntimeHealth=lambda *args: types.SimpleNamespace(verify_ready=self.ready)))
        self.R = types.SimpleNamespace(ID='deployment', ROOT=Path('/current'), CurrentRuntime=lambda _:self.runtime,
            module=lambda *args: types.SimpleNamespace(DIRECTORY=self.target/'admission', verify=lambda:not not self.gate_open))
        self.D = types.SimpleNamespace(AFTER=str(self.target), PARENT_IMAGE='parent', IMAGE_MANIFEST='manifest',
            receipt_image=lambda *args:M.IMAGE, derive=lambda *args:self.files)
        self.I = types.SimpleNamespace(verify_successor=lambda *args:None)
        self.pin = M.MANIFEST
        M.MANIFEST = M.digest(b'manifest')
        self.addCleanup(setattr, M, 'MANIFEST', self.pin)

    def read(self, path, **kwargs):
        if path == self.path:
            return path.read_bytes()
        name = path.relative_to(self.target).as_posix()
        return b'changed' if self.drift else self.files[name]

    def configuration(self):
        M.require(self.unit_ok, 'UNIT_DRIFT')
        return 'configuration'

    def inspect(self, kind, image):
        self.image_calls += 1
        return dict(Id=image if self.image_ok else 'wrong', Os='linux', Architecture='amd64',
                    Config={'User':'1000:1000'}, RootFS={'Layers':['layer']})

    def ready(self, which, opened):
        self.assertEqual((which, opened), ('after', True))
        self.health_calls += 1
        return self.health_ok

    def run_check(self):
        return M.inspect_host(self.C,self.R,self.D,self.I,b'receipt',self.report)

    def test_observation_keeps_journal_bytes_and_redacts_history(self):
        result = self.run_check()
        self.assertEqual(result['status'], 'purchase-host-preflight-observed')
        self.assertFalse(result['executionReady'])
        self.assertFalse(result['observedBaseline']['reviewedForExecution'])
        self.assertNotIn('PRIVATE-SENTINEL', json.dumps(result))
        self.assertEqual(self.path.read_bytes(), self.original)
        self.assertEqual({p.name for p in self.root.iterdir()}, {'lock','progress.json'})

    def test_existing_lock_excludes_another_owner(self):
        with self.lock.open('r+b') as held:
            fcntl.flock(held.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            with self.assertRaises(BlockingIOError):
                self.run_check()
        self.assertEqual(self.image_calls, 0)

    def test_missing_lock_is_not_created(self):
        self.lock.unlink()
        with self.assertRaises(FileNotFoundError): self.run_check()
        self.assertFalse(self.lock.exists())

    def test_changed_units_stop_before_target_or_health(self):
        self.unit_ok = False
        with self.assertRaisesRegex(ValueError, 'UNIT_DRIFT'): self.run_check()
        self.assertEqual((self.image_calls,self.health_calls), (0,0))

    def test_target_drift_and_open_gate_refuse_health(self):
        for flag in ('drift','gate_open'):
            setattr(self,flag,True)
            with self.assertRaises(ValueError): self.run_check()
            self.assertEqual(self.health_calls,0)
            setattr(self,flag,False)

    def test_wrong_image_refuses_health(self):
        self.image_ok = False
        with self.assertRaisesRegex(ValueError, 'PURCHASE_IMAGE_IDENTITY'): self.run_check()
        self.assertEqual(self.health_calls,0)

    def test_failed_health_does_not_report_complete_and_releases_lock(self):
        self.health_ok = False
        with self.assertRaisesRegex(ValueError, 'PURCHASE_CURRENT_HEALTH'): self.run_check()
        self.assertNotEqual(self.report['status'],'purchase-host-preflight-observed')
        with self.lock.open('r+b') as reopened:
            fcntl.flock(reopened.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)

    def test_prior_attempt_not_silently_adopted(self):
        (self.root/'purchase-session.json').write_text('{}')
        with self.assertRaisesRegex(ValueError, 'PURCHASE_PREVIOUS_ATTEMPT_PRESENT'): self.run_check()
        self.assertEqual(self.image_calls,0)

    def test_baseline_change_during_probe_is_rejected(self):
        def ready(*args):
            changed=copy.deepcopy(self.baseline)
            changed['revision'] += 1
            self.path.write_text(json.dumps(changed))
            return True
        self.runtime.H.RuntimeHealth=lambda *args:types.SimpleNamespace(verify_ready=ready)
        with self.assertRaisesRegex(ValueError,'PURCHASE_PROGRESS_CHANGED'): self.run_check()


if __name__ == '__main__':
    unittest.main()
