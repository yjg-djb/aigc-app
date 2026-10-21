"""Offline wrapper checks using the exact delivered v2 definitions and synthetic I/O.

The real sealed module is loaded with a non-main name. No server, Docker command,
payment provider or SQL execution is performed. Shared helpers only make fake data.
"""

import contextlib
import copy
import hashlib
import io
import json
import os
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import patch

import test_database_observation as helpers

HERE = Path(__file__).resolve().parent
BASE = (
    HERE.parents[1]
    / "deliverables/creation-review11-release-20261021-database-observation-v2"
    / "creation-review11-database-observation-v2.py"
)
BASE_SHA = "09e65ccf5da0494da6fd800d0734ffefda665594ce2ccb4827eabd8c1739062c"
SQL_SHA = "eafc25a7b096a4d3f753f97b6237f09e3f80d471aa7789f933836206ddeaba5b"


def module(raw, name):
    result = types.ModuleType(name)
    exec(compile(raw, name, "exec"), result.__dict__)
    return result


def wrapper():
    return module((HERE / "payment-expiry-observation.py").read_bytes(), "payment_wrapper")


def base():
    raw = BASE.read_bytes()
    if len(raw) != 75683 or hashlib.sha256(raw).hexdigest() != BASE_SHA:
        raise AssertionError("exact delivered v2 fixture changed")
    return module(raw, "sealed_payment_test_base")


def fixture(counts):
    m, w = base(), wrapper()
    e, _state, _template, snapshot, docker = helpers.fixture(m)
    m.EXPECTED = e
    w.configure(m.__dict__)
    response = helpers.result(m, m.EXPECTED)
    response["activity"] = counts
    docker.response = m.canonical(response)
    return m, snapshot, docker


class ConfigurationTests(unittest.TestCase):
    def test_real_v2_only_three_expected_fields_change_and_original_is_preserved(self):
        m, w = base(), wrapper()
        original, original_copy = m.EXPECTED, copy.deepcopy(m.EXPECTED)
        keep = {
            name: m.__dict__[name] for name in ("main", "inputs", "sql_for", "Docker", "Snapshot")
        }
        original_collect = m.collect
        self.assertIs(w.configure(m.__dict__), m.__dict__)
        self.assertIsNot(m.EXPECTED, original)
        self.assertEqual(original, original_copy)
        changed = {name for name in m.EXPECTED if m.EXPECTED[name] != original[name]}
        self.assertEqual(changed, {"activitySql", "activityKeys", "activitySqlSha256"})
        self.assertEqual(set(m.EXPECTED), set(original))
        for name, value in keep.items():
            self.assertIs(m.__dict__[name], value)
        self.assertIsNot(m.collect, original_collect)
        self.assertIs(m.inputs(m.EXPECTED), m.EXPECTED)
        self.assertEqual(m.EXPECTED["activityKeys"], ["pending", "matchesPriorExpiryFilter"])
        self.assertEqual(w.SQL.encode(), (HERE / "payment-expiry.sql").read_bytes())
        self.assertEqual(m.EXPECTED["activitySqlSha256"], SQL_SHA)
        self.assertEqual(len(m.EXPECTED["ledger"]), 127)
        self.assertEqual(len(m.EXPECTED["sourcePins"]), 87)
        sql = m.sql_for(m.EXPECTED)
        self.assertTrue(sql.startswith(b"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;"))
        self.assertTrue(sql.endswith(b"ROLLBACK;\n"))
        self.assertIn(w.SQL.strip()[:-1].encode(), sql)
        self.assertNotIn(b"creativeDeliveryEligibleAnyScope", sql)

    def test_real_docker_query_guard_uses_new_expected_in_same_namespace(self):
        m, w = base(), wrapper()
        old_sql = m.sql_for(m.EXPECTED)
        w.configure(m.__dict__)
        new_sql = m.sql_for(m.EXPECTED)
        calls = []
        m.run = lambda snapshot, argv, data: calls.append((snapshot, argv, data)) or b"{}"
        marker = object()
        client = m.Docker(marker)
        self.assertEqual(client.query("a" * 64, new_sql), b"{}")
        self.assertEqual(len(calls), 1)
        self.assertIs(calls[0][0], marker)
        self.assertEqual(calls[0][2], new_sql)
        self.assertEqual(calls[0][1][:4], ["exec", "-i", "--user", "postgres"])
        with self.assertRaisesRegex(ValueError, "REVIEW11_DATABASE_COMMAND_SCOPE"):
            client.query("a" * 64, old_sql)
        self.assertEqual(len(calls), 1)


class ResultTests(unittest.TestCase):
    def test_actual_collect_success_preserves_checks_and_does_not_claim_old_counts(self):
        m, snapshot, docker = fixture({"pending": 2, "matchesPriorExpiryFilter": 1})
        report = m.collect(snapshot, docker, m.EXPECTED)
        self.assertEqual(len(docker.queries), 1)
        self.assertEqual(len(docker.reads), 6)
        self.assertGreaterEqual(snapshot.checks, 3)
        self.assertEqual(report["format"], "ido-review11-payment-expiry-observation-v1")
        self.assertEqual(report["status"], "creation-review11-payment-expiry-observed")
        self.assertEqual(report["remainingPending"], 1)
        self.assertEqual(report["paymentCounts"], {"pending": 2, "matchesPriorExpiryFilter": 1})
        self.assertNotIn("activityCounts", report)
        self.assertTrue(report["ledger"]["matched"])
        self.assertTrue(report["singleReadOnlyTransaction"])
        for key in (
            "baseActivityCountsRechecked",
            "providerStatusVerified",
            "automaticReleaseAuthorized",
            "writerStabilityVerified",
            "rollbackCompatibilityVerified",
            "formalPreflightPassed",
            "rolloutReady",
            "servicesChanged",
        ):
            self.assertIs(report[key], False)
        self.assertEqual(report["databaseWrites"], 0)
        self.assertEqual(report["baseCollectorSha256"], BASE_SHA)
        self.assertEqual(report["activitySqlSha256"], SQL_SHA)
        self.assertIn("payment rule separately referenced", report["sourcePinsScope"])

    def test_missing_extra_wrong_keys_and_noninteger_or_negative_counts_refused(self):
        for counts in (
            {"pending": 2},
            {"pending": 2, "matchesPriorExpiryFilter": 0, "extra": 0},
            {"jobs": 0, "unknownStates": 0},
            {"pending": -1, "matchesPriorExpiryFilter": 0},
            {"pending": 2, "matchesPriorExpiryFilter": True},
            {"pending": 2.0, "matchesPriorExpiryFilter": 0},
            {"pending": "2", "matchesPriorExpiryFilter": 0},
        ):
            with self.subTest(counts=counts):
                m, snapshot, docker = fixture(counts)
                with self.assertRaisesRegex(ValueError, "REVIEW11_DATABASE_ACTIVITY"):
                    m.collect(snapshot, docker, m.EXPECTED)
                self.assertEqual(len(docker.queries), 1)

    def test_matches_exceeding_pending_never_produces_negative_remaining(self):
        m, snapshot, docker = fixture({"pending": 1, "matchesPriorExpiryFilter": 2})
        with self.assertRaisesRegex(ValueError, "^REVIEW11_DATABASE_PAYMENT_COUNTS$"):
            m.collect(snapshot, docker, m.EXPECTED)
        self.assertEqual(len(docker.queries), 1)

    def test_zero_and_all_matching_are_observations_not_release_authorization(self):
        for pending in (0, 2):
            with self.subTest(pending=pending):
                m, snapshot, docker = fixture(
                    {"pending": pending, "matchesPriorExpiryFilter": pending}
                )
                report = m.collect(snapshot, docker, m.EXPECTED)
                self.assertEqual(report["remainingPending"], 0)
                self.assertIs(report["automaticReleaseAuthorized"], False)
                self.assertIs(report["rolloutReady"], False)

    def test_original_main_failure_remains_nonzero_with_no_success_receipt(self):
        m, snapshot, docker = fixture({"pending": 2, "matchesPriorExpiryFilter": 2})
        response = json.loads(docker.response)
        response["identity"]["databaseOid"] = "99999"
        docker.response = m.canonical(response)
        stream = io.StringIO()
        with (
            patch.object(m, "Snapshot", return_value=contextlib.nullcontext(snapshot)),
            patch.object(m, "Docker", return_value=docker),
            patch.object(m.socket, "gethostname", return_value="ido-staging-app-01"),
            patch.object(m.sys, "argv", ["sealed-test"]),
            patch("resource.setrlimit"),
            contextlib.redirect_stdout(stream),
        ):
            self.assertEqual(m.main(), 1)
        report = json.loads(stream.getvalue())
        self.assertEqual(report["code"], "REVIEW11_DATABASE_IDENTITY")
        self.assertEqual(report["status"], "creation-review11-database-observation-refused")
        self.assertNotIn("paymentCounts", report)
        self.assertIs(report["rolloutReady"], False)
        self.assertEqual(len(docker.queries), 1)


class LoaderTests(unittest.TestCase):
    def setUp(self):
        self.w = wrapper()
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.path = Path(self.folder.name) / "fixed-v2.py"
        self.path.write_bytes(BASE.read_bytes())
        self.w.BASE_PATH = str(self.path)

    def test_exact_bytes_load_nonmain_once_and_propagate_exit_status(self):
        captures = []

        def configure(ns):
            captures.append(ns)
            return {"main": lambda: 7}

        with patch.object(self.w, "configure", side_effect=configure):
            self.assertEqual(self.w.main(), 7)
        self.assertEqual(len(captures), 1)
        self.assertEqual(captures[0]["__name__"], "sealed_review11_payment_base")
        self.assertEqual(len(captures[0]["EXPECTED"]["ledger"]), 127)
        self.assertEqual(self.path.read_bytes(), BASE.read_bytes())

    def test_wrong_size_and_wrong_hash_never_configure(self):
        original = self.path.read_bytes()
        for raw, code in (
            (original[:-1], "PAYMENT_OBSERVATION_BASE_FILE"),
            (original[:-1] + b" ", "PAYMENT_OBSERVATION_BASE_CHANGED"),
        ):
            self.path.write_bytes(raw)
            with (
                patch.object(self.w, "configure") as configure,
                self.assertRaisesRegex(SystemExit, "^" + code + "$"),
            ):
                self.w.main()
            configure.assert_not_called()

    def test_symlink_and_hardlink_never_configure(self):
        linked = self.path.with_name("linked")
        linked.symlink_to(self.path)
        self.w.BASE_PATH = str(linked)
        with patch.object(self.w, "configure") as configure, self.assertRaises(OSError):
            self.w.main()
        configure.assert_not_called()
        linked.unlink()
        os.link(self.path, linked)
        self.w.BASE_PATH = str(self.path)
        with (
            patch.object(self.w, "configure") as configure,
            self.assertRaisesRegex(SystemExit, "^PAYMENT_OBSERVATION_BASE_FILE$"),
        ):
            self.w.main()
        configure.assert_not_called()


if __name__ == "__main__":
    unittest.main()
