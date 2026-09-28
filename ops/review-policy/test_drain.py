"""Offline evidence validation and standalone readback, without credentials or writes."""
import copy
import importlib.util
import json
import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import patch


def load(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


drain, readback = load("drain"), load("readback")
NOW = datetime(2026, 9, 28, tzinfo=UTC)


def empty(now=NOW):
    return {"protocol_version": 1, "observed_at": now.isoformat(),
            "counters": dict.fromkeys(drain.COUNTERS, 0)}


class Drain(unittest.TestCase):
    def test_zero_is_only_snapshot_evidence(self):
        self.assertEqual(drain.assess(empty(), now=NOW), {
            "drained": True, "blockers": [], "scope": "snapshot_only",
            "deploymentAuthorized": False,
        })

    def test_every_busy_category_is_explicit(self):
        for key in drain.COUNTERS:
            with self.subTest(key=key):
                snapshot = empty()
                snapshot["counters"][key] = 2
                before = copy.deepcopy(snapshot)
                result = drain.assess(snapshot, now=NOW)
                self.assertFalse(result["drained"])
                self.assertEqual(result["blockers"], [{"kind": key, "count": 2}])
                self.assertEqual(snapshot, before)

    def test_malformed_counts_never_become_zero(self):
        for value in (-1, True, "0", None, 0.1, 2**53):
            with self.subTest(value=value):
                snapshot = empty()
                snapshot["counters"]["apiActive"] = value
                with self.assertRaisesRegex(ValueError, "EVIDENCE_INVALID"):
                    drain.assess(snapshot, now=NOW)
        for snapshot in (None, {}, {**empty(), "extra": "raw body"},
                         {**empty(), "protocol_version": True},
                         {**empty(), "counters": {"apiActive": 0}}):
            with self.assertRaisesRegex(ValueError, "EVIDENCE_INVALID"):
                drain.assess(snapshot, now=NOW)

    def test_stale_future_and_naive_clock_evidence_is_rejected(self):
        for stamp in (NOW - timedelta(seconds=31), NOW + timedelta(microseconds=1)):
            with self.assertRaisesRegex(ValueError, "EVIDENCE_STALE"):
                drain.assess(empty(stamp), now=NOW)
        for stamp in ("2026-09-28T00:00:00", "not-a-date", None):
            with self.assertRaisesRegex(ValueError, "EVIDENCE_INVALID"):
                drain.assess({**empty(), "observed_at": stamp}, now=NOW)

    def test_readback_uses_one_read_only_transaction_and_safe_output(self):
        statements = []
        snapshot = empty(datetime.now(UTC))

        def run(args, data=None):
            if args[:2] == ["docker", "inspect"]:
                return json.dumps([{"Image": "sha256:" + "a" * 64,
                    "State": {"Running": True},
                    "Config": {"Env": ["DIRECT_ARK_POLICY_VERSION=3", "SECRET=private-value"]}}])
            self.assertIn("ON_ERROR_STOP=1", args)
            statements.append(data)
            return "\n".join(json.dumps(row) for row in [{"schema": []}, {}, snapshot])

        here = Path(__file__).parent
        with patch.object(readback, "run", run):
            result = readback.readback((here / "readback.sql").read_text(),
                                      (here / "drain.sql").read_text())
        self.assertTrue(result["liveVerified"])
        self.assertTrue(result["drainAssessment"]["drained"])
        self.assertEqual(result["databaseWrites"], 0)
        self.assertEqual(len(statements), 1)
        self.assertEqual(statements[0].count("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY"), 1)
        self.assertEqual(statements[0].count("ROLLBACK;"), 1)
        self.assertLess(statements[0].index("designerPendingIntents"), statements[0].index("ROLLBACK;"))
        self.assertNotIn("private-value", json.dumps(result))

    def test_missing_or_unreadable_database_evidence_is_not_live_verified(self):
        def run(args, data=None):
            if args[:2] == ["docker", "inspect"]:
                return '[{"Image":"synthetic","State":{"Running":true},"Config":{"Env":[]}}]'
            return '{}\n{}'

        with patch.object(readback, "run", run), self.assertRaisesRegex(ValueError, "SHAPE_INVALID"):
            readback.readback("BEGIN READ ONLY; ROLLBACK;", "SELECT 1;")
        with patch.object(readback, "run") as effect, self.assertRaises(ValueError):
            readback.readback("SELECT 1;", "SELECT 2;")
        effect.assert_not_called()
