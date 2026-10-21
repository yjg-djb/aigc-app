"""Synthetic service/journal responses only; never invoke systemctl, maintenance or database."""
import ast
import base64
import gzip
import hashlib
import importlib.util
import io
import json
import os
import socket
import subprocess
import sys
import tempfile
import types
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
spec = importlib.util.spec_from_file_location(
    "manual_retention_verify", HERE / "verify-retention-repair-run.py"
)
verify = importlib.util.module_from_spec(spec)
spec.loader.exec_module(verify)
BEFORE = 1000000


@unittest.skipUnless(
    sys.platform == "linux" and os.geteuid() == 0 and Path("/.dockerenv").exists(),
    "requires disposable root Linux container with /tmp mode=0700",
)
class RetentionRepairRunTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if socket.gethostname().split(".")[0] == "ido-staging-app-01":
            raise RuntimeError("NEVER_RUN_ON_SERVER")
        packed = (REPO / (
            "deliverables/creation-review10-release-20261020-switch-v1/"
            "creation-review10-switch-20261020-v1.py.gz"
        )).read_bytes()
        if hashlib.sha256(packed).hexdigest() != (
            "94e29de2829493440329d0373b92860e596cf76922f83b3930d1873188a5cb80"
        ):
            raise RuntimeError("PARENT_FIXTURE_CHANGED")
        raw = gzip.decompress(packed)
        nodes = {node.targets[0].id: node.value for node in ast.parse(raw).body
                 if isinstance(node, ast.Assign) and isinstance(node.targets[0], ast.Name)}
        payload = json.loads(gzip.decompress(base64.b85decode(ast.literal_eval(nodes["BUNDLE"]))))
        retention_raw = base64.b64decode(payload["files"]["retention.py"], validate=True)
        if hashlib.sha256(retention_raw).hexdigest() != payload["pins"]["retention.py"]:
            raise RuntimeError("RETENTION_FIXTURE_CHANGED")
        module = types.ModuleType("public_unit_factory")
        exec(compile(retention_raw, "<public-unit-factory>", "exec"), module.__dict__)
        cls.units_raw = dict(zip(("service", "timer"), module.units(
            verify.NAME,
            "IDO recommendation session and viewing history retention (creation-review-10 runtime)",
            verify.TARGET, "prune-creation-review10", verify.ROOT,
        ), strict=True))
        cls.candidate = (REPO / (
            "deliverables/creation-review11-release-20261021-retention-repair-v1/maintenance.py"
        )).read_bytes()

    def setUp(self):
        previous_mask = os.umask(0o077)
        self.addCleanup(os.umask, previous_mask)
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name)
        self.target = self.base / "private" / "maintenance.py"
        self.target.parent.mkdir(mode=0o700)
        self.target.write_bytes(self.candidate)
        self.target.chmod(0o400)
        self.units = self.base / "units"
        self.units.mkdir(mode=0o700)
        for kind, raw in self.units_raw.items():
            path = self.units / (verify.NAME + "." + kind)
            path.write_bytes(raw)
            path.chmod(0o644)
        self.commands = []
        self.shows = {"service": 0, "timer": 0}
        self.old = dict(
            ActiveState="failed", MainPID="0", ExecMainPID="1234", ExecMainCode="1",
            ExecMainStatus="1", ExecMainStartTimestampMonotonic=str(BEFORE - 1000),
            Result="exit-code",
        )
        self.current = dict(
            ActiveState="inactive", MainPID="0", ExecMainPID="4242", ExecMainCode="1",
            ExecMainStatus="0", ExecMainStartTimestampMonotonic=str(BEFORE + 1), Result="success",
        )
        self.start_rc = 0
        self.start_timeout = False
        self.journal_rc = 0
        self.pre_dropins = ""
        self.final_timer_enabled = True
        self.corrupt_after_start = False
        self.message = dict(
            status=verify.COMPLETE, controllerCommit=verify.SOURCE, retentionDays=30,
            viewingHistoryRetentionDays=90, pruned=0, viewingHistoryPruned=0,
        )
        self.rows = None
        for patcher in (
            patch.object(verify, "ROOT", self.target.parent),
            patch.object(verify, "TARGET", self.target),
            patch.object(verify, "UNITS", self.units),
            patch.object(verify.socket, "gethostname", return_value="ido-staging-app-01.fixture"),
            patch.object(verify.time, "clock_gettime_ns", return_value=BEFORE * 1000),
            patch.object(verify.subprocess, "run", side_effect=self.transport),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)

    def row(self, message=None, stamp=BEFORE + 2, pid="4242"):
        return {
            "__MONOTONIC_TIMESTAMP": str(stamp), "_PID": pid,
            "_SYSTEMD_UNIT": verify.NAME + ".service",
            "MESSAGE": json.dumps(self.message if message is None else message),
        }

    def transport(self, args, **kwargs):
        self.assertEqual(kwargs["stdout"], subprocess.PIPE)
        self.assertEqual(kwargs["stderr"], subprocess.DEVNULL)
        self.assertIs(kwargs["check"], False)
        self.commands.append(args)
        if args[:2] == ["/usr/bin/systemctl", "start"]:
            self.assertEqual(args, ["/usr/bin/systemctl", "start", verify.NAME + ".service"])
            self.assertEqual(kwargs["timeout"], 150)
            if self.corrupt_after_start:
                self.target.write_bytes(b"changed fixture")
            if self.start_timeout:
                raise subprocess.TimeoutExpired(args, 150, output=b"SECRET_OUTPUT",
                                                stderr=b"SECRET_ERROR")
            return types.SimpleNamespace(returncode=self.start_rc, stdout=b"IGNORED_START_OUTPUT")
        self.assertEqual(kwargs["timeout"], 20)
        if args[:2] == ["/usr/bin/systemctl", "show"]:
            kind = args[2].rsplit(".", 1)[1]
            self.assertIn(kind, self.shows)
            self.assertEqual(args[2], verify.NAME + "." + kind)
            self.assertEqual(args[3], "--no-pager")
            self.shows[kind] += 1
            fields = dict(
                LoadState="loaded", FragmentPath=str(self.units / args[2]),
                DropInPaths=self.pre_dropins, NeedDaemonReload="no",
            )
            if kind == "service":
                fields.update(self.old if self.shows[kind] == 1 else self.current)
            else:
                fields.update(ActiveState="active", UnitFileState=(
                    "enabled" if self.shows[kind] == 1 or self.final_timer_enabled else "disabled"
                ))
            self.assertEqual(set(args[4].removeprefix("--property=").split(",")), set(fields))
            return types.SimpleNamespace(
                returncode=0,
                stdout="\n".join(key + "=" + value for key, value in fields.items()).encode()
            )
        self.assertEqual(args, [
            "/usr/bin/journalctl", "--boot", "--unit=" + verify.NAME + ".service",
            "--no-pager", "--output=json", "--lines=100",
        ])
        rows = [self.row()] if self.rows is None else self.rows
        return types.SimpleNamespace(
            returncode=self.journal_rc, stdout=b"\n".join(json.dumps(row).encode() for row in rows)
        )

    def invoke(self):
        with redirect_stdout(io.StringIO()) as output:
            code = verify.main()
        result = json.loads(output.getvalue())
        self.assertIs(result["rolloutReady"], False)
        self.assertIs(result["automaticRetry"], False)
        self.assertEqual(code, 0 if result["retentionVerified"] else 1)
        self.assertEqual(result["databaseOutcome"],
                         "verified-complete" if result["retentionVerified"] else "unconfirmed")
        self.assertNotIn("SECRET", output.getvalue())
        starts = [args for args in self.commands if args[:2] == ["/usr/bin/systemctl", "start"]]
        self.assertLessEqual(len(starts), 1)
        self.assertEqual(bool(starts), result["manualRunRequested"])
        return result

    def test_success_zero_counts_binds_one_start_fresh_pid_and_current_boot(self):
        result = self.invoke()
        self.assertTrue(result["retentionVerified"])
        self.assertEqual(result["records"], [self.message])
        self.assertEqual(result["service"]["ExecMainPID"], 4242)
        self.assertEqual(result["beforeMonotonicUs"], BEFORE)
        self.assertEqual(len(self.commands), 6)

    def test_positive_counts_are_preserved(self):
        self.message.update(pruned=5, viewingHistoryPruned=8)
        result = self.invoke()
        self.assertTrue(result["retentionVerified"])
        self.assertEqual(result["records"][0]["pruned"], 5)

    def test_old_log_wrong_pid_or_wrong_unit_cannot_pass(self):
        wrong_unit = self.row()
        wrong_unit["_SYSTEMD_UNIT"] = "different.service"
        for row in (
            self.row(stamp=BEFORE - 1), self.row(stamp=BEFORE),
            self.row(pid="1234"), wrong_unit,
        ):
            with self.subTest(row=row):
                self.rows = [row]
                self.shows = {"service": 0, "timer": 0}
                self.commands = []
                result = self.invoke()
                self.assertFalse(result["retentionVerified"])
                self.assertEqual(result["records"], [])

    def test_boolean_negative_and_missing_counts_cannot_pass(self):
        for values in ({"pruned": True}, {"viewingHistoryPruned": -1}):
            with self.subTest(values=values):
                self.message.update(values)
                result = self.invoke()
                self.assertFalse(result["retentionVerified"])
                self.shows = {"service": 0, "timer": 0}
                self.commands = []
                self.message.update(pruned=0, viewingHistoryPruned=0)
        del self.message["pruned"]
        self.assertFalse(self.invoke()["retentionVerified"])

    def test_wrong_controller_and_retention_days_cannot_pass_or_leak(self):
        for changes in (
            {"controllerCommit": "SECRET_WRONG_CONTROLLER"}, {"retentionDays": 31},
            {"viewingHistoryRetentionDays": 91},
        ):
            original = dict(self.message)
            self.message.update(changes)
            with self.subTest(changes=changes):
                self.assertFalse(self.invoke()["retentionVerified"])
            self.message = original
            self.shows = {"service": 0, "timer": 0}
            self.commands = []

    def test_busy_exit_zero_is_not_retention_success(self):
        self.message = {"status": "creation-review10-retention-skipped-maintenance-busy"}
        result = self.invoke()
        self.assertFalse(result["retentionVerified"])
        self.assertEqual(result["records"], [self.message])

    def test_timeout_is_observed_once_without_claiming_no_database_writes(self):
        self.start_timeout = True
        result = self.invoke()
        self.assertTrue(result["manualRunRequested"])
        self.assertTrue(result["startTimedOut"])
        self.assertFalse(result["retentionVerified"])
        self.assertEqual(result["records"], [self.message])
        self.assertNotIn("databaseWrites", result)

    def test_nonzero_start_cannot_pass_even_with_completion_record(self):
        self.start_rc = 1
        result = self.invoke()
        self.assertFalse(result["retentionVerified"])
        self.assertEqual(result["records"], [self.message])

    def test_missing_or_duplicate_complete_log_is_unconfirmed(self):
        for rows in ([], [self.row(), self.row()]):
            self.rows = rows
            with self.subTest(count=len(rows)):
                self.assertFalse(self.invoke()["retentionVerified"])
            self.shows = {"service": 0, "timer": 0}
            self.commands = []

    def test_service_success_fields_and_new_start_are_all_required(self):
        for key, value in (
            ("ActiveState", "failed"), ("MainPID", "4242"), ("Result", "exit-code"),
            ("ExecMainCode", "2"), ("ExecMainStatus", "1"),
            ("ExecMainStartTimestampMonotonic", str(BEFORE - 1)),
            ("ExecMainStartTimestampMonotonic", self.old["ExecMainStartTimestampMonotonic"]),
        ):
            original = dict(self.current)
            self.current[key] = value
            with self.subTest(key=key, value=value):
                self.assertFalse(self.invoke()["retentionVerified"])
            self.current = original
            self.shows = {"service": 0, "timer": 0}
            self.commands = []

    def test_failed_maintenance_log_outputs_only_safe_fields(self):
        self.message = {
            "status": "creation-review10-switch-failed", "code": "SECRET_ERROR",
            "detail": "SECRET_MESSAGE", "stderr": "SECRET_STDERR",
        }
        result = self.invoke()
        self.assertEqual(result["records"], [
            {"status": "creation-review10-switch-failed", "code": "UNRECOGNIZED_CODE"}
        ])
        self.assertFalse(result["retentionVerified"])

    def test_unrecognized_status_and_non_json_message_are_not_exposed(self):
        non_json = self.row()
        non_json["MESSAGE"] = "SECRET_NOT_JSON"
        self.rows = [self.row({"status": "SECRET_STATUS"}), non_json]
        self.assertEqual(self.invoke()["records"], [])

    def test_journal_failure_preserves_safe_observed_service_state(self):
        self.journal_rc = 1
        result = self.invoke()
        self.assertFalse(result["retentionVerified"])
        self.assertEqual(result["service"]["Result"], "success")
        self.assertEqual(result["code"], "JOURNAL_UNAVAILABLE")

    def test_journal_limit_rejects_more_than_one_hundred_records(self):
        self.rows = [self.row()] * 101
        result = self.invoke()
        self.assertFalse(result["retentionVerified"])
        self.assertEqual(result["code"], "JOURNAL_LIMIT")

    def test_preflight_bad_hash_mode_symlink_or_busy_never_starts(self):
        self.target.write_bytes(b"unknown fixture")
        self.assertFalse(self.invoke()["manualRunRequested"])
        self.assertEqual(self.commands, [])
        self.target.write_bytes(self.candidate)
        self.target.chmod(0o600)
        self.assertFalse(self.invoke()["manualRunRequested"])
        self.target.chmod(0o400)
        original = self.target.parent / "original.py"
        self.target.rename(original)
        self.target.symlink_to(original)
        self.assertFalse(self.invoke()["manualRunRequested"])
        self.target.unlink()
        original.rename(self.target)
        self.old.update(ActiveState="active", MainPID="4242")
        self.assertFalse(self.invoke()["manualRunRequested"])

    def test_preflight_unit_binding_drift_never_starts(self):
        self.pre_dropins = "/SECRET_OVERRIDE.conf"
        result = self.invoke()
        self.assertFalse(result["manualRunRequested"])
        self.assertEqual(result["code"], "UNIT_BINDING_CHANGED")

    def test_wrong_host_never_reads_or_starts_service(self):
        with patch.object(verify.socket, "gethostname", return_value="other-host"):
            result = self.invoke()
        self.assertFalse(result["manualRunRequested"])
        self.assertEqual(self.commands, [])

    def test_final_timer_or_file_drift_invalidates_completion_without_recovery(self):
        self.final_timer_enabled = False
        result = self.invoke()
        self.assertFalse(result["retentionVerified"])
        self.assertEqual(result["records"], [self.message])
        self.assertEqual(result["code"], "TIMER_CHANGED")
        self.final_timer_enabled = True
        self.corrupt_after_start = True
        self.shows = {"service": 0, "timer": 0}
        self.commands = []
        result = self.invoke()
        self.assertFalse(result["retentionVerified"])
        self.assertEqual(result["code"], "FILE_CHANGED")
        self.assertEqual(self.target.read_bytes(), b"changed fixture")

    def test_root_mode_must_remain_0700_before_start(self):
        self.target.parent.chmod(0o755)
        result = self.invoke()
        self.assertFalse(result["manualRunRequested"])
        self.assertEqual(result["code"], "PRIVATE_MODE_CHANGED")
        self.assertEqual(self.commands, [])

    def test_business_error_codes_are_preserved_without_raw_messages(self):
        for code in ("MAINLINE_DATABASE_CHANGED", "MAINLINE_RETENTION_RESULT", "SSLError"):
            self.rows = [self.row({
                "status": "creation-review10-switch-failed", "code": code,
                "detail": "SECRET_DETAIL",
            })]
            safe, complete = verify.records(BEFORE, 4242)
            self.assertEqual(safe, [{"status": "creation-review10-switch-failed", "code": code}])
            self.assertEqual(complete, 0)

    def test_extra_completion_fields_are_not_exposed_or_accepted(self):
        self.message["detail"] = "SECRET_EXTRA_FIELD"
        result = self.invoke()
        self.assertFalse(result["retentionVerified"])
        self.assertNotIn("detail", result["records"][0])


if __name__ == "__main__":
    unittest.main(verbosity=2)
