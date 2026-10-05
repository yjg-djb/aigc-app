"""Linux root-owned disposable filesystem test; no live Progress or server access."""
import copy
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import tempfile
import types
import unittest

source = Path(__file__).parents[2] / 'ops/designer-orders/purchase-journal.py'
spec = importlib.util.spec_from_file_location('purchase_journal', source)
J = importlib.util.module_from_spec(spec)
spec.loader.exec_module(J)


class JournalTests(unittest.TestCase):
    def setUp(self):
        self.assertEqual(os.getuid(), 0)
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.initial = {'revision': 8, 'phase': 'runtime-installed', 'historical': {'preserve': True}, 'designerMigration': {'preserveOldRecord': True}}
        self.path = self.root / 'progress.json'
        self.path.write_bytes(J.canonical(self.initial))
        self.path.chmod(0o600)
        self.lock = self.root / 'lock'
        self.fd = os.open(self.lock, os.O_CREAT | os.O_RDWR, 0o600)
        self.progress = types.SimpleNamespace(fd=self.fd, path=self.path, value=copy.deepcopy(self.initial))
        self.fail_after_replace = False

        def persist(phase, **fields):
            value = {**self.progress.value, **fields, 'phase': phase, 'revision': self.progress.value['revision'] + 1}
            temporary = self.root / 'pending'
            with temporary.open('xb') as stream:
                os.fchmod(stream.fileno(), 0o600)
                stream.write(J.canonical(value))
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(temporary, self.path)
            directory = os.open(self.root, os.O_RDONLY | os.O_DIRECTORY)
            try:
                os.fsync(directory)
            finally:
                os.close(directory)
            if self.fail_after_replace:
                raise OSError('SYNTHETIC_REPLY_LOST')
            self.progress.value = value

        self.progress.set = persist

        def read(path, mode):
            s = path.lstat()
            self.assertTrue(stat.S_ISREG(s.st_mode) and s.st_uid == 0 and s.st_nlink == 1)
            self.assertEqual(stat.S_IMODE(s.st_mode), mode)
            return path.read_bytes()

        def directory(path):
            s = path.lstat()
            self.assertTrue(stat.S_ISDIR(s.st_mode) and s.st_uid == 0)

        self.common = types.SimpleNamespace(PRIVATE=self.root, read=read, directory=directory)
        self.options = dict(baseline_sha256=hashlib.sha256(J.canonical(self.initial)).hexdigest(),
                            baseline_revision=8, baseline_phase='runtime-installed', plan_sha256='a' * 64)
        self.journal = J.PurchaseJournal(self.common, self.progress, **self.options)
        self.intent = {'planSha256': 'a' * 64, 'stage': 'purchase-intent'}
        self.complete = {'planSha256': 'a' * 64, 'stage': 'purchase-complete'}

    def tearDown(self):
        os.close(self.fd)
        self.temp.cleanup()

    def test_durable_compare_and_set_preserves_history(self):
        self.journal.compare_and_set(None, self.intent)
        self.journal.compare_and_set(self.intent, self.complete)
        self.assertEqual(self.journal.read(), self.complete)
        value = json.loads(self.path.read_bytes())
        self.assertEqual(value['historical'], self.initial['historical'])
        self.assertEqual(value['designerMigration'], self.initial['designerMigration'])
        self.assertEqual(value['purchaseMigration']['format'], 'ido-purchase-migration-journal-v1')
        self.assertEqual(value['revision'], 10)
        self.assertEqual(value['phase'], 'runtime-installed')
        with self.assertRaises(ValueError):
            self.journal.compare_and_set(self.intent, self.complete)

    def test_same_real_lock_excludes_other_process(self):
        script = 'import fcntl,sys; f=open(sys.argv[1],"r+"); fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB)'
        result = subprocess.run([sys.executable, '-c', script, str(self.lock)], capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(b'BlockingIOError', result.stderr)

    def test_uncertain_persist_poisoned_until_fresh_process_state(self):
        self.fail_after_replace = True
        with self.assertRaises(OSError):
            self.journal.compare_and_set(None, self.intent)
        with self.assertRaises(ValueError):
            self.journal.read()
        os.close(self.fd)
        self.fd = os.open(self.lock, os.O_RDWR)
        self.progress.fd = self.fd
        self.progress.value = json.loads(self.path.read_bytes())
        self.fail_after_replace = False
        recovered = J.PurchaseJournal(self.common, self.progress, **self.options)
        self.assertEqual(recovered.read(), self.intent)
        recovered.compare_and_set(self.intent, self.complete)
        self.assertEqual(recovered.read(), self.complete)

    def test_replaced_lock_and_wrong_plan_are_refused(self):
        with self.assertRaises(ValueError):
            self.journal.compare_and_set(None, {**self.intent, 'planSha256': 'b' * 64})
        self.lock.rename(self.root / 'old-lock')
        self.lock.write_bytes(b'')
        self.lock.chmod(0o600)
        with self.assertRaises(ValueError):
            self.journal.read()

    def test_disk_drift_and_completion_without_intent_refused(self):
        with self.assertRaises(ValueError):
            self.journal.compare_and_set(None, self.complete)
        self.path.write_bytes(J.canonical({**self.initial, 'unexpected': True}))
        with self.assertRaises(ValueError):
            self.journal.read()


    def test_old_stage_and_old_format_are_refused(self):
        with self.assertRaises(ValueError):
            self.journal.compare_and_set(None, {**self.intent, 'stage': 'migration-intent'})
        self.journal.compare_and_set(None, self.intent)
        value = copy.deepcopy(self.progress.value)
        value['purchaseMigration']['format'] = 'ido-designer-migration-journal-v1'
        self.path.write_bytes(J.canonical(value))
        self.progress.value = value
        with self.assertRaises(ValueError):
            self.journal.read()

    def test_old_history_cannot_change_under_purchase_journal(self):
        value = copy.deepcopy(self.progress.value)
        value['designerMigration']['preserveOldRecord'] = False
        self.path.write_bytes(J.canonical(value))
        self.progress.value = value
        with self.assertRaises(ValueError):
            self.journal.read()


if __name__ == '__main__':
    unittest.main()
