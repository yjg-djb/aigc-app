"""Isolated root Linux file/lock tests; no Docker, services, DB or secrets."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import select
import subprocess
import sys
import unittest
import uuid

import deployment_lease as L


class LeaseTests(unittest.TestCase):
    def setUp(self):
        self.base = Path('/run/ido-lease-test-' + uuid.uuid4().hex)
        self.base.mkdir(mode=0o700)
        self.identity = (self.base.stat().st_dev, self.base.stat().st_ino)
        self.private = self.base / 'private'
        self.private.mkdir(mode=0o700)
        self.record = dict(format='ido-ai-deployment-progress-v1', executionId=L.EXECUTION,
                           manifestSha256=L.MANIFEST, phase='opened', revision=289,
                           history='synthetic-' * 8100)
        self.raw = json.dumps(self.record, sort_keys=True).encode()
        self.write('progress.json', self.raw)
        self.write('lock', b'')
        self.handles = []

    def tearDown(self):
        for handle in reversed(self.handles):
            handle.close()
        observed = self.base.lstat()
        if (observed.st_dev, observed.st_ino) != self.identity or self.base.parent != Path('/run'):
            raise RuntimeError('TEST_CLEANUP_SCOPE')
        # Exact test-owned root, no source/business directories or volumes.
        shutil.rmtree(self.base)

    def write(self, name, raw):
        target = self.private / name
        with target.open('wb') as stream:
            stream.write(raw)
        target.chmod(0o600)

    def acquire(self, **overrides):
        args = dict(private=self.private, execution=L.EXECUTION, manifest=L.MANIFEST,
                    expected_sha256=hashlib.sha256(self.raw).hexdigest(),
                    verify_sources=lambda: True, authenticate_progress=lambda raw: raw == self.raw)
        args.update(overrides)
        result = L._Lease(**args)
        self.handles.append(result)
        return result

    def other_process_lock(self, expected):
        script = '''import fcntl,os,sys
fd=os.open(sys.argv[1],os.O_RDONLY|os.O_NOFOLLOW)
try:
 fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
 print('acquired')
except BlockingIOError:
 print('busy')
finally:
 os.close(fd)
'''
        value = subprocess.run([sys.executable, '-B', '-c', script, str(self.private / 'lock')],
                               capture_output=True, text=True, timeout=5, check=True)
        self.assertEqual(value.stdout.strip(), expected)

    def test_real_exclusion_then_release_and_80k_progress(self):
        before = {p.name: (p.read_bytes(), p.stat().st_mtime_ns) for p in self.private.iterdir()}
        held = self.acquire()
        self.assertGreater(len(self.raw), 65536)
        self.other_process_lock('busy')
        self.assertTrue(held.assert_held())
        self.assertFalse(held.report()['writersQuiescent'])
        self.assertFalse(held.report()['deploymentReady'])
        held.close()
        held.close()
        self.other_process_lock('acquired')
        after = {p.name: (p.read_bytes(), p.stat().st_mtime_ns) for p in self.private.iterdir()}
        self.assertEqual(before, after)

    def test_second_acquirer_is_busy(self):
        self.acquire()
        with self.assertRaisesRegex(ValueError, 'DEPLOYMENT_LEASE_BUSY'):
            self.acquire()

    def test_missing_lock_is_never_created(self):
        (self.private / 'lock').unlink()
        with self.assertRaises(FileNotFoundError):
            self.acquire()
        self.assertFalse((self.private / 'lock').exists())

    def test_missing_progress_is_never_created(self):
        (self.private / 'progress.json').unlink()
        with self.assertRaises(FileNotFoundError):
            self.acquire()
        self.other_process_lock('acquired')
        self.assertFalse((self.private / 'progress.json').exists())

    def test_failed_authentication_releases_lock(self):
        with self.assertRaisesRegex(ValueError, 'PROGRESS_AUTHENTICATION'):
            self.acquire(authenticate_progress=lambda _: False)
        self.other_process_lock('acquired')

    def test_source_check_before_open(self):
        (self.private / 'lock').unlink()
        with self.assertRaisesRegex(ValueError, 'SOURCE_AUTHENTICATION'):
            self.acquire(verify_sources=lambda: False)

    def test_progress_pin_mismatch(self):
        with self.assertRaisesRegex(ValueError, 'PROGRESS_CHANGED'):
            self.acquire(expected_sha256='0' * 64)
        self.other_process_lock('acquired')

    def test_progress_change_poison_is_permanent(self):
        held = self.acquire()
        self.write('progress.json', b'changed')
        with self.assertRaisesRegex(ValueError, 'PROGRESS_CHANGED'):
            held.assert_held()
        self.write('progress.json', self.raw)
        with self.assertRaisesRegex(ValueError, 'NOT_HELD'):
            held.assert_held()
        self.other_process_lock('busy')

    def test_lock_replacement_detected(self):
        held = self.acquire()
        (self.private / 'lock').rename(self.private / 'old-lock')
        self.write('lock', b'')
        with self.assertRaisesRegex(ValueError, 'LOCK_CHANGED'):
            held.assert_held()

    def test_directory_replacement_detected(self):
        held = self.acquire()
        self.private.rename(self.base / 'old-private')
        self.private.mkdir(mode=0o700)
        self.write('lock', b'')
        self.write('progress.json', self.raw)
        with self.assertRaisesRegex(ValueError, 'DIRECTORY_CHANGED'):
            held.assert_held()

    def test_lock_permissions_change_detected(self):
        held = self.acquire()
        (self.private / 'lock').chmod(0o644)
        with self.assertRaisesRegex(ValueError, 'LOCK_METADATA'):
            held.assert_held()

    def test_progress_symlink_refused(self):
        (self.private / 'progress.json').rename(self.private / 'target')
        (self.private / 'progress.json').symlink_to('target')
        with self.assertRaises(OSError):
            self.acquire()

    def test_lock_hardlink_refused(self):
        os.link(self.private / 'lock', self.private / 'alias')
        with self.assertRaisesRegex(ValueError, 'LOCK_METADATA'):
            self.acquire()

    def test_progress_hardlink_refused(self):
        os.link(self.private / 'progress.json', self.private / 'alias')
        with self.assertRaisesRegex(ValueError, 'PROGRESS_METADATA'):
            self.acquire()

    def test_parent_symlink_refused(self):
        alias = self.base / 'alias'
        alias.symlink_to('private')
        with self.assertRaises(OSError):
            self.acquire(private=alias)

    def test_world_writable_ancestor_refused(self):
        self.base.chmod(0o777)
        with self.assertRaisesRegex(ValueError, 'DIRECTORY_METADATA'):
            self.acquire()

    def test_duplicate_json_key_refused(self):
        self.raw = self.raw[:-1] + b',"revision":289}'
        self.write('progress.json', self.raw)
        with self.assertRaisesRegex(ValueError, 'JSON_DUPLICATE'):
            self.acquire()

    def test_wrong_progress_lineage_refused(self):
        self.record['manifestSha256'] = '0' * 64
        self.raw = json.dumps(self.record).encode()
        self.write('progress.json', self.raw)
        with self.assertRaisesRegex(ValueError, 'PROGRESS_SCOPE'):
            self.acquire()

    def test_progress_over_original_4mib_limit_refused(self):
        self.write('progress.json', b' ' * (L.LIMIT + 1))
        with self.assertRaisesRegex(ValueError, 'PROGRESS_METADATA'):
            self.acquire()

    def test_source_invalidation_poison(self):
        valid = [True]
        held = self.acquire(verify_sources=lambda: valid[0])
        valid[0] = False
        with self.assertRaisesRegex(ValueError, 'SOURCE_AUTHENTICATION'):
            held.assert_held()
        valid[0] = True
        with self.assertRaisesRegex(ValueError, 'NOT_HELD'):
            held.assert_held()

    def test_source_callback_cannot_hide_same_call_progress_change(self):
        mutate = [False]
        def source_check():
            if mutate[0]:
                self.write('progress.json', b'changed')
            return True
        held = self.acquire(verify_sources=source_check)
        mutate[0] = True
        with self.assertRaisesRegex(ValueError, 'PROGRESS_CHANGED'):
            held.assert_held()
        mutate[0] = False
        self.write('progress.json', self.raw)
        with self.assertRaisesRegex(ValueError, 'NOT_HELD'):
            held.assert_held()

    def test_crashed_holder_releases_kernel_lock_without_replay(self):
        script = '''import fcntl,os,sys
fd=os.open(sys.argv[1],os.O_RDONLY|os.O_NOFOLLOW)
fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
print('held',flush=True)
sys.stdin.buffer.read(1)
'''
        process = subprocess.Popen([sys.executable, '-B', '-c', script, str(self.private / 'lock')],
                                   stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        try:
            self.assertTrue(select.select([process.stdout], [], [], 5)[0])
            self.assertEqual(process.stdout.readline(), b'held\n')
            with self.assertRaisesRegex(ValueError, 'DEPLOYMENT_LEASE_BUSY'):
                self.acquire()
            process.kill()
            process.communicate(timeout=5)
            self.assertLess(process.returncode, 0)
            held = self.acquire()
            self.assertTrue(held.assert_held())
            self.assertEqual((self.private / 'progress.json').read_bytes(), self.raw)
        finally:
            if process.poll() is None:
                process.kill()
                process.communicate(timeout=5)
            for stream in (process.stdin, process.stdout, process.stderr):
                stream.close()

    def test_fork_child_cannot_claim_or_release_parent_lease(self):
        held = self.acquire()
        child = os.fork()
        if child == 0:
            try:
                try:
                    held.assert_held()
                except ValueError as error:
                    if str(error) != 'DEPLOYMENT_LEASE_NOT_HELD':
                        os._exit(31)
                else:
                    os._exit(32)
                held.close()
                os._exit(0)
            except BaseException:
                os._exit(33)
        _, status = os.waitpid(child, 0)
        self.assertEqual(os.waitstatus_to_exitcode(status), 0)
        self.other_process_lock('busy')
        self.assertTrue(held.assert_held())


if __name__ == '__main__':
    if os.name != 'posix' or os.geteuid() != 0:
        raise SystemExit('TEST_ROOT_LINUX_REQUIRED')
    unittest.main(verbosity=2)
