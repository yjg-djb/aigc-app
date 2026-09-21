"""Actual pinned Progress in disposable Linux storage; never a live deployment."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).parents[2]


def module(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'ops/designer-orders' / (name + '.py'))
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


L, J = module('maintenance-common'), module('maintenance-journal')
MANIFEST = 'b' * 64
INTENT = {'planSha256': 'a' * 64, 'stage': 'migration-intent'}
COMPLETE = {**INTENT, 'stage': 'migration-complete'}


def options(baseline):
    return dict(baseline_sha256=baseline, baseline_revision=8,
                baseline_phase='runtime-installed', plan_sha256='a' * 64)


def child():
    common = L.load_common(sys.argv[2])
    # Test-only relocation. All implementation bytes have already been checked.
    common.PRIVATE = Path(sys.argv[3])
    progress = common.Progress(MANIFEST)
    journal = J.MaintenanceJournal(common, progress, **options(sys.argv[4]))
    original = common.fsync_directory
    calls = 0

    def checkpoint(path):
        nonlocal calls
        original(path)
        calls += 1
        # First: pending file is durable, before replace. Second: replacement is durable.
        if calls == int(sys.argv[5]):
            print('CRASH_POINT_READY', flush=True)
            signal.pause()

    common.fsync_directory = checkpoint
    journal.compare_and_set(None, INTENT)
    raise AssertionError('CRASH_POINT_NOT_REACHED')


class RealProgressTests(unittest.TestCase):
    def setUp(self):
        self.assertEqual(os.getuid(), 0)
        self.temp = tempfile.TemporaryDirectory(dir='/run')
        self.root = Path(self.temp.name)
        self.source = self.root / 'deployment-common.py'
        shutil.copyfile(os.environ['DESIGNER_TEST_COMMON_PATH'], self.source)
        self.source.chmod(0o444)
        self.common = L.load_common(self.source)
        self.common.PRIVATE = self.root / 'private'
        self.common.PRIVATE.mkdir(mode=0o700)
        self.initial = dict(format='ido-ai-deployment-progress-v1', executionId=self.common.ID,
                            manifestSha256=MANIFEST, phase='runtime-installed', revision=8,
                            historical={'preserve': True})
        self.common.write_new(self.common.PRIVATE / 'progress.json', self.common.canonical(self.initial), 0o600)
        self.baseline = hashlib.sha256(J.canonical(self.initial)).hexdigest()

    def tearDown(self):
        self.temp.cleanup()

    def test_actual_progress_round_trip(self):
        progress = self.common.Progress(MANIFEST)
        try:
            journal = J.MaintenanceJournal(self.common, progress, **options(self.baseline))
            journal.compare_and_set(None, INTENT)
            journal.compare_and_set(INTENT, COMPLETE)
        finally:
            progress.close()
        recovered = self.common.Progress(MANIFEST)
        try:
            journal = J.MaintenanceJournal(self.common, recovered, **options(self.baseline))
            self.assertEqual(journal.read(), COMPLETE)
            self.assertEqual(recovered.value['historical'], self.initial['historical'])
        finally:
            recovered.close()

    def crash_and_recover(self, point):
        process = subprocess.Popen([sys.executable, '-B', __file__, 'child', str(self.source),
                                    str(self.common.PRIVATE), self.baseline, str(point)],
                                   stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        try:
            # Bounded readiness wait, so a broken child cannot hang acceptance.
            import selectors
            with selectors.DefaultSelector() as selector:
                selector.register(process.stdout, selectors.EVENT_READ)
                self.assertTrue(selector.select(timeout=10), 'child readiness timeout')
                self.assertEqual(process.stdout.readline().strip(), 'CRASH_POINT_READY')
            process.kill()
            process.communicate(timeout=10)
            self.assertEqual(process.returncode, -signal.SIGKILL)
            recovered = self.common.Progress(MANIFEST)
            try:
                journal = J.MaintenanceJournal(self.common, recovered, **options(self.baseline))
                self.assertEqual(journal.read(), None if point == 1 else INTENT)
                if point == 1:
                    journal.compare_and_set(None, INTENT)
                journal.compare_and_set(INTENT, COMPLETE)
                self.assertEqual(journal.read(), COMPLETE)
                self.assertEqual(recovered.value['revision'], 10)
            finally:
                recovered.close()
        finally:
            if process.poll() is None:
                process.kill()
            process.communicate(timeout=10)

    def test_kill_before_replace_keeps_baseline_and_releases_lock(self):
        self.crash_and_recover(1)

    def test_kill_after_replace_recovers_intent_and_releases_lock(self):
        self.crash_and_recover(2)

    def test_changed_source_is_rejected_before_execution(self):
        self.source.chmod(0o644)
        self.source.write_bytes(self.source.read_bytes() + b'\nraise RuntimeError("must not execute")\n')
        with self.assertRaisesRegex(ValueError, 'COMMON_REFUSED'):
            L.load_common(self.source)

    def test_symlink_and_writable_source_refused(self):
        link = self.root / 'link.py'
        link.symlink_to(self.source)
        with self.assertRaises(OSError):
            L.load_common(link)
        self.source.chmod(0o666)
        with self.assertRaises(ValueError):
            L.load_common(self.source)


if __name__ == '__main__':
    if len(sys.argv) > 1 and sys.argv[1] == 'child':
        child()
    else:
        unittest.main()
