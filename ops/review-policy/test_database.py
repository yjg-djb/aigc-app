"""Bridge validation uses controlled transport; real PostgreSQL tests are separate."""
import copy
import hashlib
import importlib.util
import json
import unittest
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace


def load(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name + ".py"))
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


M, T, D = load("database"), load("transition"), load("drain")
IDENTITY = ["ido-designer-maintenance-database-v1", "123456789", "12345", "review_policy_test"]
EXPECTED = hashlib.sha256(json.dumps(IDENTITY, separators=(",", ":")).encode()).hexdigest()
SOURCE = {"containerId": "a" * 64, "image": "sha256:" + "b" * 64, "user": "postgres", "database": "review_policy_test"}
BEFORE = {"schema": [], "settings": {"enabled": False}, "allowance": {"id": "test-scope"}, "provision": None, "bindings": []}
PLAN = {"before": BEFORE, "after": {**BEFORE, "bindings": [{"capability": "image"}]}, "sql": "BEGIN;\nCOMMIT;\n",
        "fingerprint": "c" * 64, "event_key": "review-policy:test"}
DRAIN_SQL = Path(__file__).with_name("drain.sql").read_text()


class Fixture:
    def __init__(self):
        self.source = copy.deepcopy(SOURCE)
        self.observed = {"Id": SOURCE["containerId"], "Image": SOURCE["image"], "RestartCount": 0,
                         "State": {"Running": True, "OOMKilled": False, "StartedAt": "synthetic-start"}}
        self.identity, self.policy, self.audit = copy.deepcopy(IDENTITY), copy.deepcopy(BEFORE), []
        self.counts = dict.fromkeys(D.COUNTERS, 0)
        self.calls, self.claims = [], []
        self.change_after = False
        self.error = None
        self.allowed = True
        self.common = SimpleNamespace(inspect=lambda *_args: copy.deepcopy(self.observed), docker=self.execute)
        self.db = M.PolicyDatabase(self.common, lambda: self.source, lambda: self.allowed, EXPECTED, "test-scope",
                                   transition=T, drain=D, drain_sql=DRAIN_SQL)

    def execute(self, args, data, **options):
        self.calls.append((args, data, options))
        if self.error:
            raise self.error
        if self.change_after:
            self.observed["RestartCount"] += 1
        third = self.audit if b"platform_admin_audit_events" in data else {
            "protocol_version": 1, "observed_at": datetime.now(UTC).isoformat(), "counters": self.counts}
        return ("\n".join(json.dumps(row, indent=2) for row in [self.identity, self.policy, third]).encode()
                if data.startswith(b"BEGIN ISOLATION") else b"")

    def claim(self, value):
        if value in self.claims:
            return False
        self.claims.append(value)
        return True

    def migrate(self, plan=PLAN, stopped=lambda: True):
        return self.db.migrate(plan, M.digest(plan), stopped=stopped, claim=self.claim)


class Database(unittest.TestCase):
    def test_read_only_bound_snapshot_accepts_multiline_json(self):
        f = Fixture()
        self.assertEqual(f.db.snapshot()["policy"], BEFORE)
        args, data, options = f.calls[0]
        self.assertIn(SOURCE["containerId"], args)
        self.assertIn("--no-password", args)
        self.assertIn(b"REPEATABLE READ READ ONLY", data)
        self.assertTrue(data.endswith(b"ROLLBACK;"))
        self.assertEqual(options, {"timeout": 25, "limit": 262144})
        self.assertEqual(f.claims, [])

    def test_source_identity_or_restart_drift_invalidates_evidence(self):
        for change in ("identity", "restart", "image", "guard"):
            with self.subTest(change=change):
                f = Fixture()
                if change == "identity": f.identity[1] = "987654321"
                if change == "restart": f.change_after = True
                if change == "image": f.observed["Image"] = "sha256:" + "e" * 64
                if change == "guard": f.allowed = False
                with self.assertRaises(ValueError): f.db.snapshot()
                self.assertEqual(f.claims, [])

    def test_scope_and_exact_output_required(self):
        f = Fixture(); f.policy["allowance"]["id"] = "historic-other-scope"
        with self.assertRaises(ValueError): f.db.snapshot()
        for raw in (b'{"a":1,"a":0}', b'{"a":NaN}', b'{}\n{}', b'[] extra', b'x' * 262145):
            with self.subTest(raw=raw[:30]), self.assertRaises(ValueError): M.rows(raw, 1)

    def test_stopped_and_authorized_before_write_claim(self):
        f = Fixture()
        with self.assertRaisesRegex(ValueError, "AUTHORIZATION_REQUIRED"):
            f.db.migrate(PLAN, "stale", stopped=lambda: True, claim=f.claim)
        self.assertEqual(f.calls, [])
        with self.assertRaisesRegex(ValueError, "WRITERS_NOT_STOPPED"):
            f.migrate(stopped=lambda: False)
        self.assertEqual(f.calls, [])
        self.assertEqual(f.claims, [])

    def test_busy_or_changed_snapshot_prevents_claim_and_sql(self):
        for change in ("busy", "policy", "enabled"):
            f = Fixture()
            if change == "busy": f.counts["designerPendingIntents"] = 1
            if change == "policy": f.policy["schema"] = [{"version": 2}]
            plan = copy.deepcopy(PLAN)
            if change == "enabled": plan["before"]["settings"]["enabled"] = True
            with self.assertRaises(ValueError): f.migrate(plan)
            self.assertEqual(f.claims, [])
            self.assertTrue(all(data.startswith(b"BEGIN ISOLATION") for _, data, _ in f.calls))

    def test_write_claim_is_exclusive_and_identity_checked_inside_transaction(self):
        f = Fixture(); self.assertTrue(f.migrate())
        sql = f.calls[-1][1]
        self.assertTrue(sql.startswith(b"BEGIN;\nDO $database_identity$"))
        self.assertIn(b"REVIEW_DATABASE_IDENTITY_MISMATCH", sql)
        with self.assertRaisesRegex(ValueError, "ALREADY_CLAIMED"): f.migrate()
        self.assertEqual(sum(data.startswith(b"BEGIN;\n") for _, data, _ in f.calls), 1)

    def test_transport_errors_are_not_retried(self):
        f = Fixture(); f.error = TimeoutError("synthetic unavailable")
        with self.assertRaises(TimeoutError): f.db.snapshot()
        self.assertEqual(len(f.calls), 1)

    def test_audit_reconciliation_requires_exact_event_state_and_fingerprint(self):
        f = Fixture(); self.assertFalse(f.db.committed(PLAN))
        f.policy = copy.deepcopy(PLAN["after"])
        record = {"fingerprint": PLAN["fingerprint"], "before": BEFORE, "after": PLAN["after"],
                  "action": "ai.policy.transition", "permission": "platform.ai.manage", "resource": "test-scope"}
        f.audit = [record]; self.assertTrue(f.db.committed(PLAN))
        for key in record:
            f.audit = [{**record, key: "changed"}]
            self.assertFalse(f.db.committed(PLAN))
        f.audit = [record, record]; self.assertFalse(f.db.committed(PLAN))


class HostBinding(unittest.TestCase):
    def test_database_methods_use_current_owner_and_frozen_approved_plan(self):
        f = Fixture(); owner = {"current": f.db}; seen = []
        lifecycle = SimpleNamespace(stopped_writers=lambda: True, claim_migration=f.claim,
                                    verify_delivery=lambda plan: seen.append(plan) or True)
        plan = copy.deepcopy(PLAN)
        host = load("host_database").DatabasePhaseHost(lifecycle, plan, M.digest(plan), lambda: owner["current"])
        plan["sql"] = "changed after capture"
        self.assertTrue(host.verify_delivery(PLAN))
        self.assertTrue(host.migrate(PLAN["sql"]))
        self.assertEqual(seen, [PLAN])
        replacement = Fixture(); replacement.counts["apiActive"] = 1
        owner["current"] = replacement.db
        self.assertEqual(host.drain()["counters"]["apiActive"], 1)

    def test_changed_sql_audit_or_delivery_is_rejected_before_database_access(self):
        calls = []
        host = load("host_database").DatabasePhaseHost(SimpleNamespace(), PLAN, M.digest(PLAN), lambda: calls.append(True))
        for action in (lambda: host.migrate("arbitrary SQL"),
                       lambda: host.committed("review-policy:other", PLAN["fingerprint"], PLAN["after"]),
                       lambda: host.verify_delivery({**PLAN, "sql": "changed"}),
                       lambda: host.verify_paused_snapshot({"settings": {"enabled": True}})):
            with self.assertRaisesRegex(ValueError, "BINDING_MISMATCH"): action()
        self.assertEqual(calls, [])
