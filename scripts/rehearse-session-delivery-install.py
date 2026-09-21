"""Linux filesystem rehearsal only; no service, database or network operations."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import signal
import stat
import tempfile
import unittest
from unittest.mock import patch

SRC = Path('/work/src')
spec = importlib.util.spec_from_file_location('installer', SRC / 'install-session-review-delivery.py')
I = importlib.util.module_from_spec(spec)
spec.loader.exec_module(I)


class InstallTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir='/work')
        self.addCleanup(self.tmp.cleanup)
        self.base = Path(self.tmp.name)
        self.k = I.checker(SRC / 'check-session-review-delivery.py')
        self.k.BASE = self.base
        p = patch.object(self.k.socket, 'gethostname', return_value='ido-staging-app-01')
        p.start(); self.addCleanup(p.stop)
        self.archive = (SRC / 'payload.tar').read_bytes()
        self.inventory = (SRC / 'delivery.json').read_bytes()

    def install(self):
        return I.install(self.k, self.archive, self.inventory)

    def test_exact_files_modes_empty_gate_and_no_staging_after_success(self):
        result = self.install()
        self.assertEqual(result['files'], 104)
        self.assertFalse(result['preflightExecuted'])
        record = json.loads(self.inventory)
        self.assertEqual({p.relative_to(self.base).as_posix() for p in self.base.rglob('*')}, set(record['files']) | set(record['directories']))
        for name, expected in record['files'].items():
            path = self.base / name
            self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(), expected['sha256'])
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o444)
        self.assertEqual(list((self.base / self.k.TARGETS[0] / 'admission').iterdir()), [])
        with self.assertRaises(ValueError): self.install()

    def test_invalid_archive_has_no_writes(self):
        self.archive += b'x'
        with self.assertRaises(ValueError): self.install()
        self.assertEqual(list(self.base.iterdir()), [])

    def test_dangling_target_symlink_is_preserved(self):
        path = self.base / self.k.TARGETS[1]
        path.symlink_to('/nonexistent-install-test')
        with self.assertRaises(ValueError): self.install()
        self.assertTrue(path.is_symlink())
        self.assertEqual(len(list(self.base.iterdir())), 1)

    def test_collision_at_atomic_publication_preserves_foreign_directory(self):
        publish = I.rename_function()
        def collision(fd, name, target):
            (self.base / name).mkdir()
            (self.base / name / 'foreign').write_text('preserve')
            publish(fd, name, target)
        with patch.object(I, 'rename_function', return_value=collision):
            with self.assertRaises(OSError): self.install()
        self.assertEqual((self.base / self.k.TARGETS[0] / 'foreign').read_text(), 'preserve')
        self.assertFalse((self.base / self.k.TARGETS[1]).exists())
        self.assertEqual(len(list(self.base.glob('.session-review-stage-*'))), 1)

    def test_sigkill_after_first_publication_keeps_evidence_and_blocks_retry(self):
        publish = I.rename_function()
        pid = os.fork()
        if pid == 0:
            def interrupted(fd, name, target):
                publish(fd, name, target)
                os.kill(os.getpid(), signal.SIGKILL)
            with patch.object(I, 'rename_function', return_value=interrupted):
                self.install()
            os._exit(99)
        _, status = os.waitpid(pid, 0)
        self.assertTrue(os.WIFSIGNALED(status))
        self.assertEqual(os.WTERMSIG(status), signal.SIGKILL)
        self.assertTrue((self.base / self.k.TARGETS[0]).is_dir())
        self.assertFalse((self.base / self.k.TARGETS[1]).exists())
        self.assertEqual(len(list(self.base.glob('.session-review-stage-*'))), 1)
        with self.assertRaises(ValueError): self.install()

    def test_existing_partial_stage_is_not_deleted_or_reused(self):
        prior = self.base / '.session-review-stage-prior'
        prior.mkdir(); (prior / 'evidence').write_text('preserve')
        with self.assertRaises(ValueError): self.install()
        self.assertEqual((prior / 'evidence').read_text(), 'preserve')
        self.assertEqual(list(self.base.iterdir()), [prior])

    def test_file_write_failure_publishes_nothing(self):
        with patch.object(I.os, 'write', side_effect=OSError('synthetic disk full')):
            with self.assertRaises(OSError): self.install()
        self.assertTrue(all(not (self.base / name).exists() for name in self.k.TARGETS))
        self.assertEqual(len(list(self.base.glob('.session-review-stage-*'))), 1)

    def test_checker_source_must_match_fixed_pin(self):
        path = self.base / 'checker.py'
        path.write_text('raise Exception("untrusted source must not execute")')
        with self.assertRaisesRegex(ValueError, 'PIN_MISMATCH'): I.checker(path)


if __name__ == '__main__':
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(InstallTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    print(json.dumps({'tests': result.testsRun, 'failures': len(result.failures), 'errors': len(result.errors),
                      'externalServices': 'not_called', 'storage': 'temporary_tmpfs'}))
    raise SystemExit(not result.wasSuccessful())
