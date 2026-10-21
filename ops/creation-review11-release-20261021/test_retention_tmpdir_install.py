"""Independent Linux tests using public bytes and synthetic systemctl-show responses only."""

import ast
import base64
import fcntl
import gzip
import hashlib
import importlib.util
import io
import json
import os
import socket
import stat
import sys
import tempfile
import types
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
PARENT = REPO / (
    "deliverables/creation-review10-release-20261020-switch-v1/"
    "creation-review10-switch-20261020-v1.py.gz"
)
CANDIDATE = REPO / (
    "deliverables/creation-review11-release-20261021-retention-repair-v1/maintenance.py"
)
PARENT_ARCHIVE_SHA = "94e29de2829493440329d0373b92860e596cf76922f83b3930d1873188a5cb80"
spec = importlib.util.spec_from_file_location(
    "retention_tmpdir_installer", HERE / "install-retention-tmpdir-repair.py"
)
installer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)


@unittest.skipUnless(
    sys.platform == "linux" and os.geteuid() == 0 and Path("/.dockerenv").exists(),
    "requires a disposable root Linux container, with /tmp mounted mode=0700",
)
class RetentionTmpdirInstallTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if socket.gethostname().split(".")[0] == "ido-staging-app-01":
            raise RuntimeError("NEVER_RUN_ON_SERVER")
        archive = PARENT.read_bytes()
        if hashlib.sha256(archive).hexdigest() != PARENT_ARCHIVE_SHA:
            raise RuntimeError("PUBLIC_PARENT_ARCHIVE_CHANGED")
        cls.original = gzip.decompress(archive)
        cls.candidate = CANDIDATE.read_bytes()
        if installer.sha(cls.original) != installer.OLD:
            raise RuntimeError("PUBLIC_PARENT_SOURCE_CHANGED")
        if installer.sha(cls.candidate) != installer.NEW:
            raise RuntimeError("PUBLIC_CANDIDATE_CHANGED")
        nodes = {
            node.targets[0].id: node.value
            for node in ast.parse(cls.original).body
            if isinstance(node, ast.Assign) and isinstance(node.targets[0], ast.Name)
        }
        payload = json.loads(gzip.decompress(base64.b85decode(ast.literal_eval(nodes["BUNDLE"]))))
        retention_raw = base64.b64decode(payload["files"]["retention.py"], validate=True)
        if installer.sha(retention_raw) != payload["pins"]["retention.py"]:
            raise RuntimeError("PUBLIC_RETENTION_MODULE_CHANGED")
        retention = types.ModuleType("public_retention_unit_factory")
        # This verified module only defines constants/functions. No maintenance entry is executed.
        exec(compile(retention_raw, "<public-retention-unit-factory>", "exec"), retention.__dict__)
        cls.production_root = installer.ROOT
        cls.unit_bytes = dict(zip(
            ("service", "timer"),
            retention.units(
                installer.NAME,
                "IDO recommendation session and viewing history retention "
                "(creation-review-10 runtime)",
                installer.TARGET,
                "prune-creation-review10",
                installer.ROOT,
            ),
            strict=True,
        ))
        if {key: installer.sha(raw) for key, raw in cls.unit_bytes.items()} != installer.PINS:
            raise RuntimeError("PUBLIC_UNIT_BYTES_CHANGED")

    def setUp(self):
        previous_mask = os.umask(0o077)
        self.addCleanup(os.umask, previous_mask)
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name)
        self.root = self.base / "private"
        self.root.mkdir(mode=0o700)
        self.folder = self.root / "creation-review10-switch-20261020-v1"
        self.folder.mkdir(mode=0o700)
        self.target = self.folder / "maintenance.py"
        self.backup = self.folder / "maintenance.before-tmpdir-repair-20261021.py"
        self.units = self.base / "systemd"
        self.units.mkdir(mode=0o700)
        self.put(self.root / "lock", b"", 0o600)
        self.put(self.target, self.original)
        for kind, raw in self.unit_bytes.items():
            self.put(self.units / (installer.NAME + "." + kind), raw, 0o644)
        self.commands = []
        self.service = {"ActiveState": "failed", "MainPID": "0"}
        self.timer = {"ActiveState": "active", "UnitFileState": "enabled"}
        self.second_state_running = False
        for patcher in (
            patch.object(installer, "ROOT", self.root),
            patch.object(installer, "FOLDER", self.folder),
            patch.object(installer, "TARGET", self.target),
            patch.object(installer, "BACKUP", self.backup),
            patch.object(installer, "UNITS", self.units),
            patch.object(
                installer.socket, "gethostname", return_value="ido-staging-app-01.fixture"
            ),
            patch.object(installer.subprocess, "run", side_effect=self.systemctl),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)

    @staticmethod
    def put(path, raw, mode=0o400):
        path.write_bytes(raw)
        path.chmod(mode)

    def systemctl(self, args, **kwargs):
        properties = (
            "LoadState,ActiveState,MainPID,FragmentPath,DropInPaths,NeedDaemonReload,UnitFileState"
        )
        self.assertEqual(args[:2], ["/usr/bin/systemctl", "show"])
        self.assertEqual(args[3:], ["--no-pager", "--property=" + properties])
        self.assertEqual(kwargs, {"capture_output": True, "timeout": 15, "check": True})
        kind = args[2].rsplit(".", 1)[1]
        self.assertIn(kind, ("service", "timer"))
        self.assertEqual(args[2], installer.NAME + "." + kind)
        values = dict(
            LoadState="loaded", ActiveState="inactive", MainPID="0",
            FragmentPath=str(self.units / args[2]), DropInPaths="",
            NeedDaemonReload="no", UnitFileState="static",
        )
        values.update(self.service if kind == "service" else self.timer)
        if self.second_state_running and len(self.commands) >= 2 and kind == "service":
            values.update(ActiveState="active", MainPID="4242")
        self.commands.append(args)
        return types.SimpleNamespace(
            stdout="\n".join(key + "=" + value for key, value in values.items()).encode()
        )

    def invoke(self, restore=False):
        with redirect_stdout(io.StringIO()) as output:
            installer.main(restore=restore)
        receipt = json.loads(output.getvalue())
        saved = self.folder / receipt["receiptFile"]
        raw = saved.read_bytes()
        self.assertTrue(raw.endswith(b"\n"))
        self.assertFalse(raw.endswith(b"\\n"))
        self.assertEqual(json.loads(raw), {
            key: value for key, value in receipt.items() if key != "receiptFile"
        })
        self.assertFalse(receipt["cleanupTriggered"])
        self.assertFalse(receipt["rolloutReady"])
        self.assertEqual(stat.S_IMODE(saved.stat().st_mode), 0o400)
        self.assertEqual(saved.stat().st_nlink, 1)
        return receipt

    def refuse_preserving_target(self, expected, operation=None):
        metadata = self.target.lstat()
        raw = self.target.read_bytes()
        with self.assertRaises(expected):
            (operation or installer.main)()
        self.assertEqual(self.target.read_bytes(), raw)
        self.assertEqual(self.target.lstat().st_ino, metadata.st_ino)
        self.assertEqual(self.target.lstat().st_mode, metadata.st_mode)

    def test_real_transform_matches_public_candidate_exactly(self):
        self.assertEqual(installer.transform(self.original), self.candidate)

    def test_install_is_atomic_and_backup_is_0400_single_link(self):
        before_inode = self.target.stat().st_ino
        original_replace = os.replace
        target_replaces = []

        def replace(source, destination):
            if Path(destination) == self.target:
                self.assertEqual(self.target.read_bytes(), self.original)
                self.assertEqual(Path(source).read_bytes(), self.candidate)
                self.assertEqual(stat.S_IMODE(Path(source).stat().st_mode), 0o400)
                target_replaces.append((Path(source), Path(destination)))
            return original_replace(source, destination)

        with self.target.open("rb") as old_descriptor:
            with patch.object(installer.os, "replace", side_effect=replace):
                receipt = self.invoke()
            self.assertEqual(old_descriptor.read(), self.original)
        self.assertEqual(len(target_replaces), 1)
        self.assertNotEqual(self.target.stat().st_ino, before_inode)
        self.assertEqual(self.target.read_bytes(), self.candidate)
        self.assertEqual(self.backup.read_bytes(), self.original)
        for path in (self.target, self.backup):
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o400)
            self.assertEqual(path.stat().st_nlink, 1)
            self.assertEqual(path.stat().st_uid, 0)
        self.assertEqual(receipt["phase"], "installed")
        self.assertEqual(receipt["beforeSha256"], installer.OLD)
        self.assertEqual(receipt["afterSha256"], installer.NEW)
        self.assertEqual(len(self.commands), 4)

    def test_repeated_install_preserves_target_and_backup_inodes(self):
        self.invoke()
        target_inode, backup_inode = self.target.stat().st_ino, self.backup.stat().st_ino
        receipt = self.invoke()
        self.assertEqual(self.target.stat().st_ino, target_inode)
        self.assertEqual(self.backup.stat().st_ino, backup_inode)
        self.assertEqual(receipt["beforeSha256"], installer.NEW)
        self.assertEqual(receipt["afterSha256"], installer.NEW)
        self.assertEqual(receipt["phase"], "installed")

    def test_restore_and_repeated_restore_keep_verified_backup(self):
        self.invoke()
        backup_inode = self.backup.stat().st_ino
        receipt = self.invoke(restore=True)
        self.assertEqual(self.target.read_bytes(), self.original)
        self.assertEqual(receipt["phase"], "restored")
        self.assertEqual(receipt["action"], "restore")
        self.assertEqual(receipt["beforeSha256"], installer.NEW)
        self.assertEqual(receipt["afterSha256"], installer.OLD)
        target_inode = self.target.stat().st_ino
        self.invoke(restore=True)
        self.assertEqual(self.target.stat().st_ino, target_inode)
        self.assertEqual(self.backup.stat().st_ino, backup_inode)

    def test_unknown_current_hash_is_refused_without_backup(self):
        self.put(self.target, b"unknown maintenance source")
        self.refuse_preserving_target(SystemExit)
        self.assertFalse(self.backup.exists())

    def test_existing_wrong_backup_is_refused_and_preserved(self):
        self.put(self.backup, b"unrelated old source")
        self.refuse_preserving_target(SystemExit)
        self.assertEqual(self.backup.read_bytes(), b"unrelated old source")

    def test_candidate_without_original_backup_cannot_be_installed_or_restored(self):
        self.put(self.target, self.candidate)
        for restore in (False, True):
            self.refuse_preserving_target(
                FileNotFoundError, lambda restore=restore: installer.main(restore=restore)
            )
        self.assertFalse(self.backup.exists())

    def test_active_service_and_nonzero_pid_are_refused(self):
        for state, pid in (("active", "0"), ("activating", "42"), ("failed", "42")):
            self.service.update(ActiveState=state, MainPID=pid)
            with self.subTest(state=state, pid=pid):
                self.refuse_preserving_target(SystemExit)
        self.assertFalse(self.backup.exists())

    def test_inactive_or_disabled_timer_is_refused(self):
        for state, enabled in (("inactive", "enabled"), ("active", "disabled")):
            self.timer.update(ActiveState=state, UnitFileState=enabled)
            with self.subTest(state=state, enabled=enabled):
                self.refuse_preserving_target(SystemExit)

    def test_unit_bytes_or_effective_binding_drift_is_refused(self):
        service = self.units / (installer.NAME + ".service")
        self.put(service, self.unit_bytes["service"] + b"\n", 0o644)
        self.refuse_preserving_target(SystemExit)
        self.put(service, self.unit_bytes["service"], 0o644)
        self.service["DropInPaths"] = "/synthetic/unapproved.conf"
        self.refuse_preserving_target(SystemExit)

    def test_running_on_second_state_check_keeps_prepared_receipt_and_old_target(self):
        self.second_state_running = True
        self.refuse_preserving_target(SystemExit)
        audits = list(self.folder.glob(".retention-tmpdir-*"))
        self.assertEqual(len(audits), 1)
        receipt = json.loads(audits[0].read_bytes())
        self.assertEqual(receipt["phase"], "prepared")
        self.assertFalse(receipt["cleanupTriggered"])
        self.assertFalse(receipt["rolloutReady"])
        self.assertEqual(self.backup.read_bytes(), self.original)

    def test_busy_real_flock_is_refused_without_calling_systemctl(self):
        with (self.root / "lock").open("rb") as held:
            fcntl.flock(held, fcntl.LOCK_EX | fcntl.LOCK_NB)
            self.refuse_preserving_target(BlockingIOError)
        self.assertEqual(self.commands, [])
        self.assertFalse(self.backup.exists())

    def test_target_symlink_is_refused_without_modifying_its_referent(self):
        other = self.folder / "other.py"
        self.put(other, self.original)
        self.target.unlink()
        self.target.symlink_to(other)
        self.refuse_preserving_target(OSError)
        self.assertTrue(self.target.is_symlink())
        self.assertEqual(other.read_bytes(), self.original)

    def test_backup_symlink_and_broken_symlink_are_refused(self):
        other = self.folder / "other.py"
        for exists in (True, False):
            if exists:
                self.put(other, self.original)
            elif other.exists():
                other.unlink()
            self.backup.symlink_to(other)
            with self.subTest(referent_exists=exists):
                self.refuse_preserving_target(OSError)
            self.assertTrue(self.backup.is_symlink())
            self.backup.unlink()

    def test_lock_symlink_is_refused(self):
        lock = self.root / "lock"
        other = self.root / "other-lock"
        self.put(other, b"", 0o600)
        lock.unlink()
        lock.symlink_to(other)
        self.refuse_preserving_target(OSError)
        self.assertEqual(self.commands, [])

    def test_target_and_backup_hardlinks_are_refused(self):
        extra = self.folder / "hardlink"
        os.link(self.target, extra)
        self.refuse_preserving_target(SystemExit)
        extra.unlink()
        self.put(self.backup, self.original)
        os.link(self.backup, extra)
        self.refuse_preserving_target(SystemExit)
        self.assertEqual(self.backup.stat().st_nlink, 2)

    def test_wrong_file_modes_are_refused(self):
        for path, bad_mode, good_mode in (
            (self.target, 0o600, 0o400),
            (self.root / "lock", 0o400, 0o600),
        ):
            path.chmod(bad_mode)
            with self.subTest(path=path.name):
                self.refuse_preserving_target(SystemExit)
            path.chmod(good_mode)
        self.put(self.backup, self.original, 0o600)
        self.refuse_preserving_target(SystemExit)

    def test_private_root_must_be_0700(self):
        self.root.chmod(0o755)
        self.refuse_preserving_target(SystemExit)
        self.assertEqual(self.commands, [])

    def test_writable_or_symlink_parent_directory_is_refused(self):
        self.units.chmod(0o777)
        self.refuse_preserving_target(SystemExit)
        self.units.chmod(0o700)
        actual = self.base / "actual-systemd"
        self.units.rename(actual)
        self.units.symlink_to(actual, target_is_directory=True)
        self.refuse_preserving_target(SystemExit)

    def test_non_root_target_owner_is_refused(self):
        os.chown(self.target, 1000, 1000)
        self.refuse_preserving_target(SystemExit)

    def test_final_candidate_hash_mismatch_refuses_before_any_file_write(self):
        with patch.object(installer, "SOURCE", "b" * 40):
            self.refuse_preserving_target(SystemExit)
        self.assertFalse(self.backup.exists())
        self.assertEqual(list(self.folder.glob(".retention-tmpdir-*")), [])

    def test_identity_ignores_atime_but_preserves_every_mutation_field(self):
        names = (
            "st_dev", "st_ino", "st_mode", "st_uid", "st_gid", "st_nlink",
            "st_size", "st_mtime_ns", "st_ctime_ns",
        )
        values = {name: index for index, name in enumerate(names)}
        first = types.SimpleNamespace(**values, st_atime=1, st_atime_ns=1000000000)
        accessed = types.SimpleNamespace(**values, st_atime=2, st_atime_ns=2000000000)
        self.assertEqual(installer.identity(first), installer.identity(accessed))
        for name in names:
            changed = types.SimpleNamespace(**{**values, name: values[name] + 1})
            with self.subTest(field=name):
                self.assertNotEqual(installer.identity(first), installer.identity(changed))

    def test_read_accepts_access_time_changes_without_weakening_file_identity(self):
        real_fstat = os.fstat
        calls = []

        def metadata(fd):
            actual = real_fstat(fd)
            fields = {name: getattr(actual, name) for name in (
                "st_dev", "st_ino", "st_mode", "st_uid", "st_gid", "st_nlink",
                "st_size", "st_mtime_ns", "st_ctime_ns",
            )}
            calls.append(fd)
            return types.SimpleNamespace(**fields, st_atime_ns=len(calls), st_atime=len(calls))

        with patch.object(installer.os, "fstat", side_effect=metadata):
            self.assertEqual(installer.read(self.target), self.original)
        self.assertGreaterEqual(len(calls), 2)


if __name__ == "__main__":
    unittest.main(verbosity=2)
