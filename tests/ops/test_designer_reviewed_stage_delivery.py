"""Actual protected Linux file staging; no image load, services or databases."""
from pathlib import Path
import unittest
import test_designer_real_progress as F

S = F.module('stage-reviewed-delivery')


class StageDeliveryTests(unittest.TestCase):
    tearDown = F.RealProgressTests.tearDown

    def setUp(self):
        F.RealProgressTests.setUp(self)
        self.addCleanup(setattr, S, 'DEST', S.DEST)
        self.addCleanup(setattr, S, 'STAGING', S.STAGING)
        S.DEST, S.STAGING = self.root / 'candidate', self.root / '.staging'
        self.raw = Path('/fixture/reviewed-candidate.tar.gz').read_bytes()

    def test_real_files_atomic_install_and_replay_leave_gate_closed(self):
        result = S.stage(self.common, self.raw)
        self.assertEqual(result['status'], 'candidate-staged')
        before = (S.DEST / 'ai-deployment-manifest.json').stat().st_ino
        self.assertEqual(S.stage(self.common, self.raw), result)
        self.assertEqual((S.DEST / 'ai-deployment-manifest.json').stat().st_ino, before)
        self.assertEqual(list((S.DEST / 'admission').iterdir()), [])
        self.assertFalse(S.STAGING.exists())

    def test_archive_drift_refuses_before_creating_directories(self):
        with self.assertRaises(ValueError):
            S.stage(self.common, self.raw[:-1] + bytes([self.raw[-1] ^ 1]))
        self.assertFalse(S.DEST.exists() or S.STAGING.exists())

    def test_foreign_destination_is_preserved(self):
        S.DEST.mkdir()
        (S.DEST / 'foreign').write_bytes(b'preserve')
        with self.assertRaises(ValueError):
            S.stage(self.common, self.raw)
        self.assertEqual((S.DEST / 'foreign').read_bytes(), b'preserve')

    def test_interrupted_staging_resumes_but_never_overwrites_a_changed_file(self):
        S.STAGING.mkdir()
        self.common.write_new(S.STAGING / 'ai-deployment-manifest.json',
                              Path('/fixture/candidate/ai-deployment-manifest.json').read_bytes(), 0o444)
        self.assertEqual(S.stage(self.common, self.raw)['status'], 'candidate-staged')
        path = S.DEST / 'runtime/linux-release.py'
        path.chmod(0o644)
        path.write_bytes(b'changed')
        with self.assertRaises(Exception):
            S.stage(self.common, self.raw)
        self.assertEqual(path.read_bytes(), b'changed')


if __name__ == '__main__':
    unittest.main()
