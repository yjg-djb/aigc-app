"""Runs inside an isolated Linux container; systemd and host guards remain fixtures."""
import os
import stat
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import test_selection_repair as F


class Fixture(F.Fixture):
    def __init__(self, root, **kw):
        super().__init__(root, **kw)
        self.linux_replace = F.R.atomic_replace

    def replace(self, selector, unit, expected, content, pending):
        self.linux_replace(selector, self.runtime.units, unit, expected, content, pending)
        self.actions.append(unit); self.unit_values[unit]["NeedDaemonReload"] = "yes"
        if self.on_write: self.on_write(unit)


class LinuxSelection(unittest.TestCase):
    def fixture(self, **kw):
        temp = tempfile.TemporaryDirectory(); self.addCleanup(temp.cleanup)
        return Fixture(Path(temp.name), **kw)

    def test_real_atomic_alignment_both_directions(self):
        F.SelectionRepair.test_both_targets_preserve_runtime_business_and_original_journal(self)
        f = self.fixture(); U = f.runtime.units
        files = [f.units_root / (u + ".d") / U.DROPIN for u in U.UNITS]
        inodes = [p.stat().st_ino for p in files]
        f.execute()
        for path, before in zip(files, inodes):
            self.assertNotEqual(path.stat().st_ino, before)
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o644)
            self.assertEqual(path.stat().st_uid, 0)
            self.assertEqual({p.name for p in path.parent.iterdir()}, {U.THEME, U.DROPIN})

    def test_real_write_ack_loss_and_fresh_plan(self):
        F.SelectionRepair.test_write_ack_loss_requires_fresh_plan_to_finish_partial(self)

    def test_real_writes_then_reload_ack_loss(self):
        F.SelectionRepair.test_reload_ack_loss_never_replays_or_reports_success(self)

    def test_directory_symlink_and_writable_mode_refused(self):
        for kind in ("symlink", "mode"):
            f = self.fixture(); folder = f.units_root / (F.R.UNITS[0] + ".d")
            if kind == "symlink":
                moved = folder.with_name("original"); folder.rename(moved); folder.symlink_to(moved, target_is_directory=True)
            else: folder.chmod(0o777)
            with self.assertRaises((ValueError, OSError)): f.execute()
            self.assertEqual(f.actions, [])
            self.assertFalse((f.repair.folder / "complete.json").exists())

    def test_expected_bytes_changed_before_atomic_replace_refused(self):
        f = self.fixture(); U = f.runtime.units
        with f.patches():
            f.repair.preflight()
            with self.assertRaises(ValueError):
                f.linux_replace(f.repair.selector, U, U.MAIN, b"wrong-expected-bytes", U.dropins(U.BEFORE)[U.MAIN], f.repair.pending)
        self.assertEqual(f.actions, [])
        self.assertFalse(list(f.units_root.rglob(".review-unit-*")))

    def test_temporary_content_inode_mode_and_extra_file_tampering_refused(self):
        for kind in ("content", "inode", "mode", "extra"):
            f = self.fixture(); U = f.runtime.units; original = f.repair.pending
            def change(value, kind=kind, f=f, original=original, U=U):
                original(value)
                if value is None: return
                path = f.units_root / (value["unit"] + ".d") / value["name"]
                if kind == "content": path.write_bytes(b"changed")
                if kind == "inode":
                    other = path.with_name("replacement")
                    other.write_bytes(value["content"]); other.chmod(0o644); other.replace(path)
                if kind == "mode": path.chmod(0o666)
                if kind == "extra": (path.parent / (".review-unit-" + "f" * 32)).write_bytes(b"foreign")
            f.repair.pending = change
            with self.assertRaises(ValueError): f.execute()
            self.assertEqual(f.actions, [])
            self.assertEqual((f.units_root / (U.MAIN + ".d") / U.DROPIN).read_bytes(), U.dropins(U.AFTER)[U.MAIN])
            self.assertFalse((f.repair.folder / "complete.json").exists())

    def test_ordinary_inspection_never_accepts_live_temporary(self):
        f = self.fixture(); original = f.repair.pending; observations = []
        def observe(value):
            original(value)
            if value is None: return
            with self.assertRaises(ValueError): f.observe()
            observations.append(value["unit"])
        f.repair.pending = observe
        self.assertEqual(f.execute()["unitFilesChanged"], 2)
        self.assertEqual(observations, list(F.R.UNITS))

    def test_directory_fsync_loss_stops_after_actual_rename(self):
        f = self.fixture(); U = f.runtime.units; original = os.fsync
        def fail_directory(fd):
            if stat.S_ISDIR(os.fstat(fd).st_mode): raise OSError("DIRECTORY_FSYNC_ACK_LOST")
            return original(fd)
        with patch.object(F.R.os, "fsync", side_effect=fail_directory), self.assertRaisesRegex(OSError, "DIRECTORY_FSYNC_ACK_LOST"):
            f.execute()
        self.assertEqual(f.actions, [])
        self.assertEqual(f.observe()["selection"]["units"][U.MAIN]["disk"], "before")
        self.assertEqual(f.observe()["selection"]["units"][U.RECOVERY]["disk"], "after")
        self.assertTrue((f.repair.folder / "unit-0-write-claim.json").is_file())
        self.assertFalse((f.repair.folder / "complete.json").exists())
        with self.assertRaisesRegex(ValueError, "ALREADY_CLAIMED"): f.execute()


if __name__ == "__main__":
    unittest.main(verbosity=2)
