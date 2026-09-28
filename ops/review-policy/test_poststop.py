"""Dual source identity, authoritative classification and lifecycle gates."""
import copy
import hashlib
import json
import tempfile
import unittest
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace as NS

import test_lifecycle as L
import test_recovery as R

M, P, T, D = (L.load(name) for name in ("database", "poststop", "queries", "drain"))
IDLE = NS(IDLE_SQL="SELECT 'global-idle-probe';", IDLE_KEYS={"payments", "refunds", "media"})


class Fixture:
    def __init__(self):
        self.allowed, self.on_query, self.calls = True, None, []
        self.before = {"schema": [], "settings": {"enabled": False}, "allowance": {"id": "scope", "image_used": 3},
                       "provision": None, "bindings": []}
        self.after = copy.deepcopy(self.before); self.after["allowance"]["policy_sha256"] = "4" * 64
        self.policy, self.audit = copy.deepcopy(self.after), "committed"
        self.global_counts = dict.fromkeys(IDLE.IDLE_KEYS, 0); self.ai_counts = dict.fromkeys(D.COUNTERS, 0)
        self.identities, self.sources, self.containers, self.databases = {}, {}, {}, {}
        for index, role in enumerate(("app-db", "identity-db"), 1):
            cid = str(index) * 64; name = "synthetic_" + str(index)
            identity = ["ido-designer-maintenance-database-v1", str(100 + index), "16384", name]
            self.identities[role] = identity
            expected = hashlib.sha256(json.dumps(identity, separators=(",", ":")).encode()).hexdigest()
            self.sources[role] = {"containerId": cid, "image": "sha256:" + "a" * 64, "user": "postgres", "database": name}
            self.containers[cid] = {"Id": cid, "Image": "sha256:" + "a" * 64, "RestartCount": 0,
                                    "State": {"Running": True, "OOMKilled": False, "StartedAt": "fixture-start"}}
            common = NS(inspect=lambda _kind, cid: copy.deepcopy(self.containers[cid]), docker=self.query)
            self.databases[role] = M.PolicyDatabase(common, lambda role=role: self.sources[role], self.guard,
                expected, "scope", transition=T, drain=D, drain_sql="SELECT 'drain-probe';")
        self.plan = {"event_key": "review-policy:synthetic", "fingerprint": "b" * 64,
            "before": copy.deepcopy(self.before), "after": copy.deepcopy(self.after), "host": {
                "database_identity": self.databases["app-db"].expected_identity,
                "identity_database_identity": self.databases["identity-db"].expected_identity}}

    def guard(self): return self.allowed

    def query(self, args, data, **_kw):
        if not data.startswith(M.PREFIX.encode()) or not data.endswith(b"ROLLBACK;"):
            raise AssertionError("NOT_FIXED_READ_ONLY_TRANSACTION")
        self.calls.append((args, data))
        role = next(role for role, source in self.sources.items() if source["containerId"] == args[4])
        output = [copy.deepcopy(self.identities[role])]
        if b"platform_admin_audit_events" in data:
            _, audit = self.databases["app-db"].audit_query(self.plan)
            if self.audit == "absent": audit = []
            if self.audit == "conflict": audit = [{"changed": True}]
            output += [copy.deepcopy(self.policy), {"protocol_version": 1, "observed_at": datetime.now(UTC).isoformat(),
                "counters": copy.deepcopy(self.ai_counts)}, audit]
            if b"global-idle-probe" in data: output.append(copy.deepcopy(self.global_counts))
        if self.on_query: self.on_query(role, data)
        return "\n".join(json.dumps(value) for value in output).encode()

    def collect(self): return P.collect(self.databases, self.guard, self.plan, IDLE, D, M.digest)


class Poststop(unittest.TestCase):
    def test_both_identities_and_one_app_snapshot_are_bound_without_recovery_authority(self):
        f = Fixture(); result = f.collect(); report = result["report"]
        self.assertEqual(len(f.calls), 4)
        self.assertEqual(sum(b"platform_admin_audit_events" in data for _, data in f.calls), 1)
        self.assertTrue(report["databaseVerified"]); self.assertEqual(report["commit"], "committed")
        self.assertEqual(report["policyMatch"], "after"); self.assertTrue(report["paused"])
        self.assertFalse(report["resumeAuthorized"]); self.assertFalse(report["containersChanged"])
        self.assertEqual(result["privatePolicySnapshot"], f.after)
        self.assertEqual(report["policySha256"], M.digest(f.after))

    def test_absent_conflicting_and_changed_policy_remain_separate_facts(self):
        for audit, commit in (("absent", "unproven"), ("conflict", "conflict"), ("committed", "committed")):
            with self.subTest(audit=audit):
                f = Fixture(); f.audit = audit; f.policy["allowance"]["image_used"] = 5
                report = f.collect()["report"]
                self.assertEqual(report["commit"], commit); self.assertEqual(report["policyMatch"], "changed")
                self.assertFalse(report["resumeAuthorized"])

    def test_ai_and_legacy_business_blockers_and_pause_are_reported(self):
        f = Fixture(); f.global_counts.update(payments=1, refunds=2, media=3)
        f.ai_counts["designerPendingIntents"] = 1; f.policy["settings"]["enabled"] = True
        report = f.collect()["report"]
        self.assertFalse(report["paused"]); self.assertFalse(report["globalIdle"]); self.assertFalse(report["aiDrained"])
        self.assertEqual(len(report["globalBlockers"]), 3); self.assertEqual(report["aiBlockers"][0]["count"], 1)

    def test_identity_mismatch_or_source_change_rejects_entire_evidence(self):
        for mutation in ("identity-before", "identity-after", "restart-other", "replace-other", "guard"):
            with self.subTest(mutation=mutation):
                f = Fixture()
                if mutation == "identity-before": f.identities["identity-db"][1] = "999"
                def drift(_role, data, f=f, mutation=mutation):
                    if b"platform_admin_audit_events" not in data: return
                    if mutation == "identity-after": f.identities["identity-db"][2] = "999"
                    if mutation == "restart-other": f.containers["2" * 64]["RestartCount"] += 1
                    if mutation == "replace-other": f.sources["identity-db"]["containerId"] = "1" * 64
                    if mutation == "guard": f.allowed = False
                f.on_query = drift
                with self.assertRaises(ValueError): f.collect()

    def test_same_container_or_same_expected_identity_and_open_guard_refuse_before_sql(self):
        for mutation in ("container", "identity", "guard"):
            f = Fixture()
            if mutation == "container": f.sources["identity-db"]["containerId"] = "1" * 64
            if mutation == "identity": f.databases["identity-db"].expected_identity = f.databases["app-db"].expected_identity
            if mutation == "guard": f.allowed = False
            with self.assertRaises(ValueError): f.collect()
            self.assertEqual(f.calls, [])

    def test_malformed_global_counts_fail_without_implicit_zero_or_retry(self):
        for counts in ({}, {"payments": True, "refunds": 0, "media": 0}, {"payments": -1, "refunds": 0, "media": 0}):
            f = Fixture(); f.global_counts = counts
            with self.assertRaisesRegex(ValueError, "GLOBAL_EVIDENCE_INVALID"): f.collect()
            self.assertEqual(sum(b"platform_admin_audit_events" in data for _, data in f.calls), 1)

    def test_query_timeout_is_not_retried(self):
        f = Fixture()
        def fail(_role, _sql): raise TimeoutError("SYNTHETIC_SQL_TIMEOUT")
        f.on_query = fail
        with self.assertRaises(TimeoutError): f.collect()
        self.assertEqual(len(f.calls), 1)


class LifecycleEvidence(unittest.TestCase):
    def fixture(self, recovery=False):
        folder = tempfile.TemporaryDirectory(); self.addCleanup(folder.cleanup)
        return R.fixture(Path(folder.name), "stopped") if recovery else L.Fixture(Path(folder.name))

    def test_both_identities_are_checked_before_backup_and_again_before_sql_claim(self):
        f = self.fixture(); L.S.switch(f.host, f.plan, L.DB.digest(f.plan))
        events = f.events
        for role in ("identity-d", "identity-e"):
            self.assertLess(events.index(role), events.index("backup"))
            self.assertEqual(events.count(role), 2)
        self.assertLess(events.index("database-identities-verified"), events.index("backup"))
        self.assertTrue((f.life.folder / "database-identities-verified.json").exists())

    def test_wrong_identity_database_stops_before_backup_or_migration(self):
        f = self.fixture(); f.failure = "identity-e"
        with self.assertRaisesRegex(ValueError, "IDENTITY-E"): L.S.switch(f.host, f.plan, L.DB.digest(f.plan))
        self.assertNotIn("backup", f.events); self.assertNotIn("sql-claim", f.events)
        self.assertFalse(f.open); self.assertTrue(f.stopped)

    def test_identity_drift_after_backup_stops_before_sql_claim(self):
        f = self.fixture(); event = f.event
        def change(name):
            result = event(name)
            if name == "backup": f.failure = "identity-e"
            return result
        f.event = change
        with self.assertRaisesRegex(ValueError, "IDENTITY-E"): L.S.switch(f.host, f.plan, L.DB.digest(f.plan))
        self.assertIn("backup", f.events); self.assertNotIn("sql-claim", f.events); self.assertNotIn("migrate", f.events)

    def test_reverse_receipt_records_dual_identity_proof_and_current_usage(self):
        f = self.fixture(recovery=True); L.S.switch(f.host, f.plan, L.DB.digest(f.plan))
        receipt = json.loads((f.life.folder / "recovery-evidence.json").read_bytes())
        report = receipt["readback"]
        self.assertEqual(set(report["databaseIdentities"]), P.ROLES)
        self.assertEqual(report["commit"], "committed"); self.assertFalse(report["resumeAuthorized"])
        self.assertEqual(report["policySha256"], L.DB.digest(f.plan["before"]))
