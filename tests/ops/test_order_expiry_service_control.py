"""Linux receipt files are real; journal/guard/systemctl are synthetic."""
import copy
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('expiry_services', ROOT / 'ops/mobile-candidate/order-expiry-service-control.py')
S = importlib.util.module_from_spec(spec)
spec.loader.exec_module(S)


class Journal:
    def __init__(self):
        self.value = {'plan': copy.deepcopy(S.binding.PLAN), 'stage': 'start-intent',
                      'stopAttempted': True, 'startAttempted': True}
        self.valid = True

    def assert_lease(self):
        return self.valid

    def read_entry(self):
        return copy.deepcopy(self.value)


class Common:
    def __init__(self, path):
        self.PRIVATE = path
        self.calls = []
        self.active = False
        self.timeout = False

    canonical = staticmethod(lambda value: json.dumps(value, sort_keys=True).encode())
    directory = staticmethod(lambda path: None)

    @staticmethod
    def fsync_directory(path):
        fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)

    @staticmethod
    def read(path, mode):
        assert path.stat().st_mode & 0o777 == mode
        return path.read_bytes()

    def command(self, args, **kwargs):
        action = args[1]
        if action == 'show':
            state = 'active' if self.active and args[2] == S.MAIN else 'inactive'
            return f'LoadState=loaded\nActiveState={state}\nResult=success\n'.encode()
        self.calls.append(action)
        assert (self.PRIVATE / f'order-expiry-{action}-dispatch.json').exists()
        if self.timeout:
            raise TimeoutError('synthetic unknown outcome')
        self.active = action == 'start'
        return b''


@unittest.skipUnless(os.name == 'posix' and getattr(os, 'geteuid', lambda: -1)() == 0,
                     'requires isolated Linux root filesystem')
class Tests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.c = Common(Path(self.tmp.name))
        self.j = Journal()
        self.s = S.ServiceControl(self.c, self.j, lambda action: True)

    def test_old_receipts_preserved_new_start_once(self):
        old = self.c.PRIVATE / 'session-review-start-dispatch.json'
        old.write_bytes(b'old receipt')
        self.s.start_candidate_once()
        self.assertEqual(old.read_bytes(), b'old receipt')
        receipt = json.loads((self.c.PRIVATE / 'order-expiry-start-dispatch.json').read_bytes())
        self.assertEqual(receipt['format'], 'ido-order-expiry-service-dispatch-v1')
        self.assertEqual(receipt['entry']['plan'], S.binding.PLAN)
        with self.assertRaises(ValueError):
            self.s.start_candidate_once()
        self.assertEqual(self.c.calls, ['start'])

    def test_uncertain_start_blocks_new_controller(self):
        self.c.timeout = True
        with self.assertRaises(TimeoutError):
            self.s.start_candidate_once()
        with self.assertRaises(FileExistsError):
            S.ServiceControl(self.c, self.j, lambda action: True).start_candidate_once()
        self.assertEqual(self.c.calls, ['start'])

    def test_wrong_plan_and_lost_lock_issue_no_commands(self):
        for bad in ('plan', 'lock'):
            self.j = Journal()
            if bad == 'plan':
                self.j.value['plan']['scope'] = 'old-scope'
            else:
                self.j.valid = False
            with self.assertRaises(ValueError):
                S.ServiceControl(self.c, self.j, lambda action: True).start_candidate_once()
        self.assertEqual(self.c.calls, [])
        self.assertEqual(list(self.c.PRIVATE.iterdir()), [])

    def test_guard_revoked_after_claim_prevents_start(self):
        self.s.guard = lambda action: not (self.c.PRIVATE / 'order-expiry-start-dispatch.json').exists()
        with self.assertRaises(ValueError):
            self.s.start_candidate_once()
        self.assertEqual(self.c.calls, [])

    def test_stop_has_separate_one_shot_claim(self):
        self.j.value.update(stage='stop-intent', startAttempted=False)
        self.s.stop_original_runtime()
        with self.assertRaises(FileExistsError):
            self.s.stop_original_runtime()
        self.assertEqual(self.c.calls, ['stop'])

    def test_symlink_claim_refused_without_touching_target(self):
        target = self.c.PRIVATE / 'untouched'
        target.write_bytes(b'keep')
        (self.c.PRIVATE / 'order-expiry-start-dispatch.json').symlink_to(target)
        with self.assertRaises(FileExistsError):
            self.s.start_candidate_once()
        self.assertEqual(target.read_bytes(), b'keep')
        self.assertEqual(self.c.calls, [])


if __name__ == '__main__':
    unittest.main()
