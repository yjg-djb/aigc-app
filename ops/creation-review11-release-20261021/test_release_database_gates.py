"""Fixed sealed-v2 definitions plus synthetic I/O; no real SQL or Docker in these tests."""

import contextlib
import copy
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


def module(raw, name):
    result = types.ModuleType(name)
    exec(compile(raw, name, "exec"), result.__dict__)
    return result


def wrapper():
    return module((HERE / "release-database-gates.py").read_bytes(), "release_database_gates")


def base():
    w = wrapper()
    raw = BASE.read_bytes()
    if len(raw) != w.BASE_BYTES or w.sha(raw) != w.BASE_SHA:
        raise AssertionError("fixed delivered v2 fixture changed")
    return module(raw, "sealed_release_database_test_base")


def fixture(**overrides):
    m, w = base(), wrapper()
    w.configure(m.__dict__)
    _, _, _, snapshot, docker = helpers.fixture(m)
    response = helpers.result(m, m.EXPECTED)
    response["activity"] = {key: 0 for key in m.EXPECTED["activityKeys"]}
    response["activity"].update(overrides)
    docker.response = m.canonical(response)
    return m, w, snapshot, docker


class ConfigurationTests(unittest.TestCase):
    def test_fixed_v2_exactly_three_fields_changed_preserves_other_checks(self):
        m, w = base(), wrapper()
        previous, saved = m.EXPECTED, copy.deepcopy(m.EXPECTED)
        functions = {k: m.__dict__[k] for k in ("main", "inputs", "sql_for", "Docker", "Snapshot")}
        original_collect = m.collect
        w.configure(m.__dict__)
        self.assertEqual(previous, saved)
        self.assertIsNot(m.EXPECTED, previous)
        self.assertEqual(
            {k for k in saved if saved[k] != m.EXPECTED[k]},
            {"activitySql", "activityKeys", "activitySqlSha256"},
        )
        for key, value in functions.items():
            self.assertIs(m.__dict__[key], value)
        self.assertIsNot(m.collect, original_collect)
        self.assertEqual(len(m.EXPECTED["ledger"]), 127)
        self.assertEqual(len(m.EXPECTED["sourcePins"]), 87)
        self.assertEqual(len(m.EXPECTED["activityKeys"]), 32)
        self.assertEqual(w.PAYMENT_SQL.encode(), (HERE / "payment-expiry.sql").read_bytes())
        self.assertEqual(w.sha(saved["activitySql"].encode()), w.ACTIVITY_SHA)
        self.assertIs(m.inputs(m.EXPECTED), m.EXPECTED)

    def test_combination_remains_one_readonly_transaction_and_one_statement(self):
        m, w = base(), wrapper()
        old_activity = m.EXPECTED["activitySql"]
        w.configure(m.__dict__)
        sql = m.sql_for(m.EXPECTED).decode()
        self.assertEqual(sql.count("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;"), 1)
        self.assertEqual(sql.count("ROLLBACK;"), 1)
        self.assertTrue(sql.endswith("ROLLBACK;\n"))
        self.assertEqual(m.EXPECTED["activitySql"].count(";"), 1)
        for part in (old_activity, w.PAYMENT_SQL, w.TRANSACTION_SQL):
            self.assertIn("(" + part.strip()[:-1] + ")::jsonb", sql)
        self.assertIn("SET LOCAL row_security=off;", sql)
        self.assertEqual(w.TRANSACTION_SQL.count("pid<>pg_backend_pid()"), 3)
        self.assertIn("database=current_database()", w.TRANSACTION_SQL)

    def test_namespace_query_guard_updates_atomically_with_expected(self):
        m, w = base(), wrapper()
        old_sql = m.sql_for(m.EXPECTED)
        w.configure(m.__dict__)
        new_sql = m.sql_for(m.EXPECTED)
        calls = []
        m.run = lambda snapshot, argv, data: calls.append((snapshot, argv, data)) or b"{}"
        client = m.Docker(object())
        self.assertEqual(client.query("a" * 64, new_sql), b"{}")
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0][2], new_sql)
        for rejected in (old_sql, new_sql + b"SELECT 1;", b"SELECT 1;"):
            with self.assertRaisesRegex(ValueError, "REVIEW11_DATABASE_COMMAND_SCOPE"):
                client.query("a" * 64, rejected)
        self.assertEqual(len(calls), 1)

    def test_changed_base_input_or_rule_never_installs_partial_override(self):
        for change in ("pin", "sql", "second_configuration"):
            with self.subTest(change=change):
                m, w = base(), wrapper()
                if change == "pin":
                    first = next(iter(m.EXPECTED["sourcePins"]))
                    m.EXPECTED["sourcePins"][first]["sha256"] = "a" * 64
                elif change == "sql":
                    w.PAYMENT_SQL = w.PAYMENT_SQL.replace("cancelled", "completed")
                else:
                    w.configure(m.__dict__)
                original, collector = m.EXPECTED, m.collect
                with self.assertRaisesRegex(
                    ValueError, "REVIEW11_DATABASE_GATES_(BASE_INPUT|SQL_SOURCE)"
                ):
                    w.configure(m.__dict__)
                self.assertIs(m.EXPECTED, original)
                self.assertIs(m.collect, collector)


class ObservationTests(unittest.TestCase):
    def test_actual_collect_rechecks_26_and_keeps_limits_when_two_match(self):
        m, w, snapshot, docker = fixture(pendingPayments=2, pending=2, matchesPriorExpiryFilter=2)
        report = m.collect(snapshot, docker, m.EXPECTED)
        self.assertEqual(len(docker.queries), 1)
        self.assertEqual(len(docker.reads), 6)
        self.assertGreaterEqual(snapshot.checks, 3)
        self.assertEqual(report["blockerCodes"], [])
        self.assertEqual(report["remainingPending"], 0)
        self.assertEqual(len(report["activityCounts"]), 26)
        self.assertEqual(report["activityCounts"]["pendingPayments"], 2)
        self.assertEqual(report["paymentCounts"], {"pending": 2, "matchesPriorExpiryFilter": 2})
        self.assertEqual(report["transactionCounts"], dict.fromkeys(w.TRANSACTION_KEYS, 0))
        for key in ("observationOnly", "baseActivityCountsRechecked", "singleReadOnlyTransaction"):
            self.assertIs(report[key], True)
        for key in (
            "writerBarrierEstablished",
            "compatibilityScopeComplete",
            "formalPreflightPassed",
            "rolloutReady",
            "providerStatusVerified",
            "automaticReleaseAuthorized",
            "transactionStatisticsAreMvccRows",
            "writerStabilityVerified",
        ):
            self.assertIs(report[key], False)
        self.assertEqual(
            report["supplementalSqlSources"]["baseExpectedInputsSha256"], w.EXPECTED_SHA
        )
        self.assertEqual(report["databaseWrites"], 0)

    def test_every_original_nonpayment_nonzero_and_all_transaction_states_block(self):
        m, w = base(), wrapper()
        for key in (*m.EXPECTED["activityKeys"], *w.TRANSACTION_KEYS):
            if key == "pendingPayments":
                continue
            with self.subTest(key=key):
                m, w, snapshot, docker = fixture(**{key: 1})
                report = m.collect(snapshot, docker, m.EXPECTED)
                prefix = (
                    "TRANSACTION_NONZERO:" if key in w.TRANSACTION_KEYS else "ACTIVITY_NONZERO:"
                )
                self.assertEqual(report["blockerCodes"], [prefix + key])
                self.assertIs(report["blockingCountsPresent"], True)
                self.assertIs(report["rolloutReady"], False)

    def test_remaining_pending_blocks_without_claiming_provider_status(self):
        m, _, snapshot, docker = fixture(pendingPayments=2, pending=2, matchesPriorExpiryFilter=1)
        report = m.collect(snapshot, docker, m.EXPECTED)
        self.assertEqual(report["remainingPending"], 1)
        self.assertEqual(report["blockerCodes"], ["PAYMENT_RECONCILIATION_REQUIRED"])
        self.assertIs(report["providerStatusVerified"], False)

    def test_missing_extra_wrong_type_negative_and_overflow_counts_fail(self):
        mutations = [
            lambda c: c.pop("jobs"),
            lambda c: c.update(unexpectedCounter=0),
            *[lambda c, v=v: c.update(activeClients=v) for v in (-1, True, 0.0, "0", 2**63)],
        ]
        for mutate in mutations:
            m, _, snapshot, docker = fixture()
            value = json.loads(docker.response)
            mutate(value["activity"])
            docker.response = m.canonical(value)
            with self.assertRaisesRegex(ValueError, "REVIEW11_DATABASE_ACTIVITY_COUNTS"):
                m.collect(snapshot, docker, m.EXPECTED)
            self.assertEqual(len(docker.queries), 1)

    def test_payment_mismatch_or_match_over_pending_fail_without_negative_remainder(self):
        for values in (
            {"pendingPayments": 2, "pending": 1},
            {"pendingPayments": 1, "pending": 1, "matchesPriorExpiryFilter": 2},
        ):
            m, _, snapshot, docker = fixture(**values)
            with self.assertRaisesRegex(ValueError, "REVIEW11_DATABASE_GATES_PAYMENT_COUNTS"):
                m.collect(snapshot, docker, m.EXPECTED)

    def test_changed_inputs_refused_before_io_and_binding_drift_after_query(self):
        m, _, snapshot, docker = fixture()
        changed = copy.deepcopy(m.EXPECTED)
        changed["activityKeys"].reverse()
        with self.assertRaisesRegex(ValueError, "REVIEW11_DATABASE_GATES_INPUT_CHANGED"):
            m.collect(snapshot, docker, changed)
        self.assertEqual(docker.queries, [])
        self.assertEqual(snapshot.reads, [])
        docker.after = lambda kind, value: (
            value.update(restartCount=1) if kind == "container" else None
        )
        with self.assertRaisesRegex(ValueError, "REVIEW11_DATABASE_BINDING_CHANGED"):
            m.collect(snapshot, docker, m.EXPECTED)
        self.assertEqual(len(docker.queries), 1)

    def test_original_main_failure_is_nonzero_and_emits_no_raw_details(self):
        m, _, snapshot, docker = fixture()
        value = json.loads(docker.response)
        value["identity"]["databaseOid"] = "private-raw-sentinel"
        docker.response = m.canonical(value)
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
        self.assertNotIn("private-raw-sentinel", stream.getvalue())
        report = json.loads(stream.getvalue())
        self.assertEqual(report["code"], "REVIEW11_DATABASE_IDENTITY")
        self.assertIs(report["rolloutReady"], False)
        self.assertNotIn("activityCounts", report)


class LoaderTests(unittest.TestCase):
    def test_exact_loader_nonmain_and_wrong_bytes_refused(self):
        w, raw = wrapper(), BASE.read_bytes()
        ns = w.load_base(raw)
        self.assertEqual(ns["__name__"], "sealed_review11_release_database_base")
        self.assertEqual(len(ns["EXPECTED"]["activityKeys"]), 32)
        for bad in (raw[:-1], raw[:-1] + b" ", bytearray(raw)):
            with self.assertRaisesRegex(ValueError, "REVIEW11_DATABASE_GATES_BASE_CHANGED"):
                w.load_base(bad)

    def test_file_loader_rejects_links_size_and_keeps_bytes(self):
        w, raw = wrapper(), BASE.read_bytes()
        with tempfile.TemporaryDirectory() as folder:
            path, link = Path(folder) / "base.py", Path(folder) / "link.py"
            path.write_bytes(raw)
            w.BASE_PATH = str(path)
            with patch.object(w, "load_base", return_value={"main": lambda: 7}) as loader:
                self.assertEqual(w.main(), 7)
                loader.assert_called_once_with(raw)
            self.assertEqual(path.read_bytes(), raw)
            path.write_bytes(raw[:-1])
            with self.assertRaisesRegex(SystemExit, "REVIEW11_DATABASE_GATES_BASE_FILE"):
                w.main()
            path.write_bytes(raw)
            link.symlink_to(path)
            w.BASE_PATH = str(link)
            with self.assertRaises(OSError):
                w.main()
            link.unlink()
            os.link(path, link)
            w.BASE_PATH = str(path)
            with self.assertRaisesRegex(SystemExit, "REVIEW11_DATABASE_GATES_BASE_FILE"):
                w.main()


if __name__ == "__main__":
    unittest.main()
