"""Linux-only disposable-tmpfs regression; no real host paths are mounted."""
import importlib.util
import os
from pathlib import Path
import sys
import unittest

spec = importlib.util.spec_from_file_location('lifecycle_fs', Path(__file__).with_name('host-lifecycle-observation.py'))
M = importlib.util.module_from_spec(spec)
spec.loader.exec_module(M)
ACTIVE = False


def audit(event, args):
    if not ACTIVE:
        return
    assert event not in ('os.mkdir', 'os.remove', 'os.rmdir', 'os.rename', 'os.chmod', 'os.chown',
                         'os.link', 'os.symlink', 'os.truncate', 'subprocess.Popen', 'os.system'), event
    if event == 'open':
        assert not args[2] & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND)


sys.addaudithook(audit)


class FilesystemTests(unittest.TestCase):
    def setUp(self):
        self.path = M.STATE
        self.raw = b'{"syntheticOnly":true}\n'
        assert sys.platform == 'linux' and os.geteuid() == 0
        assert self.path.parent.stat().st_uid == 1000
        self.create()

    def create(self):
        if self.path.is_symlink() or self.path.exists():
            self.path.unlink()
        self.path.write_bytes(self.raw)
        self.path.chmod(0o600)
        os.chown(self.path, 1000, 1000)

    def tearDown(self):
        global ACTIVE
        ACTIVE = False
        self.path.parent.chmod(0o700)
        os.chown(self.path.parent, 1000, 1000)
        for path in (self.path, self.path.with_name('link'), self.path.with_name('target')):
            if path.is_symlink() or path.exists():
                path.unlink()

    def test_actual_safe_read_no_mutating_events(self):
        global ACTIVE
        before = self.path.stat()
        ACTIVE = True
        try:
            result = M.safe_file(self.path, 1000, 16384)
        finally:
            ACTIVE = False
        self.assertEqual(result, self.raw)
        after = self.path.stat()
        self.assertEqual((before.st_ino, before.st_mtime_ns, before.st_ctime_ns),
                         (after.st_ino, after.st_mtime_ns, after.st_ctime_ns))

    def test_modes_owner_size_and_parent_refused(self):
        for mode in (0o400, 0o644, 0o666):
            self.path.chmod(mode)
            with self.subTest(mode=mode), self.assertRaises(M.Refusal):
                M.safe_file(self.path, 1000, 16384)
            self.path.chmod(0o600)
        os.chown(self.path, 0, 0)
        with self.assertRaises(M.Refusal):
            M.safe_file(self.path, 1000, 16384)
        os.chown(self.path, 1000, 1000)
        with self.assertRaises(M.Refusal):
            M.safe_file(self.path, 1000, len(self.raw) - 1)
        self.path.parent.chmod(0o777)
        with self.assertRaises(M.Refusal):
            M.safe_file(self.path, 1000, 16384)

    def test_symbolic_and_hard_links_refused(self):
        target = self.path.with_name('target')
        self.path.rename(target)
        self.path.symlink_to(target)
        with self.assertRaises(OSError):
            M.safe_file(self.path, 1000, 16384)
        self.path.unlink()
        target.rename(self.path)
        os.link(self.path, self.path.with_name('link'))
        with self.assertRaises(M.Refusal):
            M.safe_file(self.path, 1000, 16384)

    def test_root_progress_and_special_file_refused(self):
        path = M.PROGRESS
        path.write_bytes(self.raw)
        path.chmod(0o600)
        try:
            self.assertEqual(M.safe_file(path, 0, 65536), self.raw)
        finally:
            path.unlink()
        self.path.unlink()
        os.mkfifo(self.path, 0o600)
        os.chown(self.path, 1000, 1000)
        with self.assertRaises(M.Refusal):
            M.safe_file(self.path, 1000, 16384)


if __name__ == '__main__':
    unittest.main()
