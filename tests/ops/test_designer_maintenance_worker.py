"""Real unprivileged direct children, real Progress and private pipes in disposable Linux."""
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('progress_fixture', Path(__file__).with_name('test_designer_real_progress.py'))
F = importlib.util.module_from_spec(spec)
spec.loader.exec_module(F)
W = F.module('maintenance-worker')

CHILD = r'''
import json,os,sys,time
assert os.geteuid() == 65534 and os.getgroups() == []
assert os.fstat(int(sys.argv[2])).st_uid == 0
mode=sys.argv[1]
if mode == 'timeout': time.sleep(30)
if mode == 'early-exit': sys.exit(0)
sequence=0
def call(op,args=None):
 global sequence
 sequence+=1
 print(json.dumps(dict(session='e'*32,sequence=sequence,planSha256='a'*64,operation=op,args=args)),flush=True)
 reply=json.loads(sys.stdin.readline())
 assert reply['ok'] is True
call('begin')
if mode != 'empty-end':
 intent=dict(planSha256='a'*64,stage='migration-intent')
 complete=dict(planSha256='a'*64,stage='migration-complete')
 call('cas',dict(before=None,after=intent))
 if mode == 'intent-exit': sys.exit(23)
 call('cas',dict(before=intent,after=complete))
call('end')
if mode == 'trailing-output': print('UNEXPECTED',flush=True)
'''


class WorkerTests(unittest.TestCase):
    setUp = F.RealProgressTests.setUp
    tearDown = F.RealProgressTests.tearDown

    def test_missing_kill_capability_rejects_before_spawn(self):
        cap = next(line.split(':')[1].strip() for line in Path('/proc/self/status').read_text().splitlines() if line.startswith('CapEff:'))
        if int(cap, 16) & (1 << 5):
            self.skipTest('run this case in a container without CAP_KILL')
        progress = self.common.Progress(F.MANIFEST)
        try:
            journal = F.J.MaintenanceJournal(self.common, progress, **F.options(self.baseline))
            with patch.object(W.subprocess, 'Popen') as spawn:
                with self.assertRaisesRegex(ValueError, 'WORKER_REFUSED'):
                    W.run_verified_worker([sys.executable, '-c', 'pass'], 65534, 65534, journal, lambda: {}, lambda *_: True)
                spawn.assert_not_called()
            self.assertTrue(journal.assert_lease())
        finally:
            progress.close()

    def exercise(self, mode, *, reconciled=True, success=False):
        progress = self.common.Progress(F.MANIFEST)
        journal = F.J.MaintenanceJournal(self.common, progress, **F.options(self.baseline))
        observed = []

        def reconcile(code, ended):
            self.assertIsInstance(code, int)  # Reaped before database readback.
            self.assertTrue(journal.assert_lease())
            script = 'import fcntl,sys; f=open(sys.argv[1],"r+"); fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB)'
            rival = subprocess.run([sys.executable, '-c', script, str(self.common.PRIVATE / 'lock')], capture_output=True)
            self.assertNotEqual(rival.returncode, 0)
            self.assertIn(b'BlockingIOError', rival.stderr)
            observed.append((code, ended, journal.read()))
            return reconciled

        try:
            command = [sys.executable, '-B', '-c', CHILD, mode, str(progress.fd)]
            if success:
                self.assertEqual(W.run_verified_worker(command, 65534, 65534, journal, lambda: {}, reconcile),
                                 {'status': 'migration-complete', 'admissionOpened': False})
            else:
                with self.assertRaisesRegex(ValueError, 'WORKER_REFUSED'):
                    W.run_verified_worker(command, 65534, 65534, journal, lambda: {}, reconcile,
                                          timeout=0.5 if mode == 'timeout' else 5)
            self.assertEqual(len(observed), 1)
            self.assertTrue(journal.assert_lease())  # Function never closes caller-owned lease.
            self.assertEqual(progress.value['phase'], 'runtime-installed')
            return observed[0]
        finally:
            progress.close()

    def test_success_requires_complete_journal_exit_and_readback(self):
        self.assertEqual(self.exercise('success', success=True)[:2], (0, True))

    def test_timeout_kills_child_before_locked_reconciliation(self):
        self.assertEqual(self.exercise('timeout')[:2], (-9, False))

    def test_zero_exit_without_protocol_end_is_not_success(self):
        self.assertEqual(self.exercise('early-exit')[:2], (0, False))

    def test_intent_remains_on_failed_worker(self):
        code, ended, journal = self.exercise('intent-exit')
        self.assertEqual((code, ended), (23, False))
        self.assertEqual(journal, F.INTENT)

    def test_protocol_end_without_complete_journal_is_not_success(self):
        self.assertIsNone(self.exercise('empty-end')[2])

    def test_negative_database_readback_is_not_success(self):
        self.exercise('success', reconciled=False)

    def test_trailing_stdout_is_not_success(self):
        self.exercise('trailing-output')


if __name__ == '__main__':
    unittest.main()
