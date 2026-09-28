"""Recovery decisions from paired readback; no host effects or execution authority."""
import copy
import json
import tempfile
import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import patch

import test_poststop as P
import test_reacquire as A

R, DB = P.L.load("resolution"), P.M
UNITS = R.UNITS


class Fixture(P.Fixture):
    def __init__(self):
        super().__init__()
        before = {"schema": [{"version": 1, "checksum": "a" * 64}], "settings": {"enabled": False, "version": 2},
            "allowance": {"id": "scope", "policy_sha256": "3" * 64, "image_limit": 10, "vision_limit": 20,
                "image_used": 3, "vision_used": 4, "expires_at": "2099-01-01T00:00:00Z", "revoked": False},
            "provision": None,
            "bindings": [{"capability": key, "scope": "scope" if key in ("image", "vision") else key,
                          "policy_sha256": "3" * 64 if key in ("image", "vision") else "a" * 64}
                         for key in ("dialogue", "image", "review", "vision")]}
        after = copy.deepcopy(before); after["allowance"]["policy_sha256"] = "4" * 64
        for row in after["bindings"]:
            if row["capability"] in ("image", "vision"): row["policy_sha256"] = "4" * 64
        self.plan.update(before=before, after=after, before_version=3, after_version=4,
            runtime={s: {"template_sha256": ("b" if s == "before" else "c") * 64} for s in ("before", "after")})
        self.policy = copy.deepcopy(after)
        self.state = {"runtimeTemplateSha256": "b" * 64, "revision": 8}
        self.selection = {"runtime": "before", "alignment": "aligned",
            "units": {u: {"disk": "before", "start": "before", "stop": "before" if u == UNITS[0] else None,
                          "reloadPending": False} for u in UNITS}}

    def selected(self, side, aligned=True):
        self.state["runtimeTemplateSha256"] = self.plan["runtime"][side]["template_sha256"]
        self.selection = {"runtime": side, "alignment": "aligned" if aligned else "incomplete",
            "units": {u: {"disk": side, "start": side, "stop": side if u == UNITS[0] else None,
                          "reloadPending": not aligned} for u in UNITS}}

    def assess(self, evidence=None):
        return R.assess(self.plan, evidence or self.collect(), self.selection, self.state, DB.digest, P.D, P.IDLE.IDLE_KEYS)


class Resolution(unittest.TestCase):
    def test_committed_compatible_policy_identifies_runtime_transition_without_permission(self):
        f = Fixture(); decision = f.assess()
        self.assertEqual(decision["commit"], "committed")
        self.assertEqual(decision["proposedRuntime"], "after")
        self.assertEqual(decision["disposition"], "prepare-stopped-runtime-transition")
        self.assertEqual(decision["blockers"], [])
        for key in ("policySqlReplayAuthorized", "runtimeTransitionAuthorized", "resumeAuthorized",
                    "aiReopenAuthorized", "deploymentAuthorized", "automaticRetry"): self.assertFalse(decision[key])

    def test_runtime_aligned_or_unit_mixed_has_distinct_next_step(self):
        for aligned, action in ((False, "prepare-unit-alignment"), (True, "prepare-paused-resume")):
            f = Fixture(); f.selected("after", aligned)
            self.assertEqual(f.assess()["disposition"], action)

    def test_later_usage_is_preserved_without_erasing_other_differences(self):
        f = Fixture(); f.policy["allowance"]["image_used"] += 2
        before = copy.deepcopy(f.policy); decision = f.assess()
        self.assertEqual(decision["policyChange"], "usage-only")
        self.assertEqual(decision["policyCompatibleRuntime"], "after")
        self.assertEqual(before, f.policy); self.assertEqual(f.plan["after"]["allowance"]["image_used"], 3)
        self.assertEqual(decision["policySha256"], DB.digest(before))
        f.policy["settings"]["version"] += 1
        self.assertIsNone(f.assess()["proposedRuntime"])

    def test_usage_regression_bool_negative_and_over_limit_never_propose_runtime(self):
        for used in (2, True, -1, 11, 3.0):
            f = Fixture(); f.policy["allowance"]["image_used"] = used
            decision = f.assess(); self.assertIsNone(decision["proposedRuntime"])
            self.assertTrue(decision["blockers"])

    def test_missing_or_conflicting_audit_never_implies_failed_migration_or_replay(self):
        for audit in ("absent", "conflict"):
            for side in ("before", "after"):
                f = Fixture(); f.audit = audit; f.policy = copy.deepcopy(f.plan[side])
                decision = f.assess()
                self.assertIsNone(decision["proposedRuntime"])
                self.assertEqual(decision["disposition"], "hold-for-evidence-resolution")
                self.assertFalse(decision["policySqlReplayAuthorized"])
                self.assertIn("original-commit-" + ("unproven" if audit == "absent" else "conflict"), decision["blockers"])

    def test_old_current_policy_after_committed_audit_requires_new_resolution(self):
        f = Fixture(); f.policy = copy.deepcopy(f.plan["before"])
        decision = f.assess()
        self.assertEqual(decision["policyCompatibleRuntime"], "before")
        self.assertIn("committed-policy-now-before", decision["blockers"])
        self.assertIsNone(decision["proposedRuntime"])

    def test_settings_quota_bindings_schema_and_unknown_fields_are_not_usage(self):
        for kind in ("settings", "limit", "expiry", "revoked", "scope", "dialogue", "schema", "unknown"):
            f = Fixture()
            if kind == "settings": f.policy["settings"]["version"] += 1
            if kind == "limit": f.policy["allowance"]["image_limit"] += 1
            if kind == "expiry": f.policy["allowance"]["expires_at"] = "2098-01-01T00:00:00Z"
            if kind == "revoked": f.policy["allowance"]["revoked"] = True
            if kind == "scope": f.policy["bindings"][1]["scope"] = "another"
            if kind == "dialogue": f.policy["bindings"][0]["policy_sha256"] = "f" * 64
            if kind == "schema": f.policy["schema"][0]["checksum"] = "f" * 64
            if kind == "unknown": f.policy["settings"]["future_setting"] = True
            decision = f.assess()
            self.assertIsNone(decision["proposedRuntime"]); self.assertNotEqual(decision["policyChange"], "usage-only")

    def test_provision_binding_is_preserved_and_changes_block(self):
        f = Fixture()
        for side, version in (("before", 3), ("after", 4)):
            f.plan[side]["provision"] = {"allowance_id": "scope", "plan_sha256": str(version) * 64,
                "manifest": {"allowance_id": "scope", "version": version}, "created_at": "fixture",
                "revoked_at": None, "revocation_ref": None}
        f.policy = copy.deepcopy(f.plan["after"]); f.policy["allowance"]["vision_used"] += 1
        self.assertEqual(f.assess()["policyCompatibleRuntime"], "after")
        f.policy["provision"]["revoked_at"] = "2026-09-29T00:00:00Z"; f.policy["provision"]["revocation_ref"] = "new"
        decision = f.assess(); self.assertIsNone(decision["proposedRuntime"])
        self.assertIn("provision-revoked", decision["aiReopenBlockers"])

    def test_pause_ai_and_payment_refund_media_blockers_are_independent(self):
        for kind in ("pause", "ai", "payments", "refunds", "media"):
            f = Fixture()
            if kind == "pause": f.policy["settings"]["enabled"] = True
            elif kind == "ai": f.ai_counts["designerPendingIntents"] = 1
            else: f.global_counts[kind] = 1
            self.assertIsNone(f.assess()["proposedRuntime"])

    def test_expired_exhausted_allowance_never_authorizes_ai_reopening(self):
        f = Fixture()
        for side in ("before", "after"): f.plan[side]["allowance"]["expires_at"] = "2020-01-01T00:00:00Z"
        f.policy = copy.deepcopy(f.plan["after"]); f.policy["allowance"]["image_used"] = 10
        decision = f.assess()
        self.assertEqual(decision["policyCompatibleRuntime"], "after")
        self.assertEqual(decision["aiReopenBlockers"], ["allowance-expired", "image-allowance-exhausted"])
        self.assertFalse(decision["aiReopenAuthorized"]); self.assertFalse(decision["resumeAuthorized"])

    def test_report_tampering_cannot_replace_private_snapshot_or_authoritative_flags(self):
        for field, value in (("priorOperation", "0" * 64), ("policySha256", "0" * 64), ("sourceSha256", "bad"),
                             ("policyMatch", "before"), ("paused", False), ("aiDrained", False),
                             ("aiBlockers", [{"kind": "modelUnresolved", "count": 1}]),
                             ("globalIdle", False), ("databaseWrites", True), ("resumeAuthorized", True)):
            f = Fixture(); evidence = f.collect(); evidence["report"][field] = value
            with self.assertRaises(ValueError): f.assess(evidence)
        f = Fixture(); evidence = f.collect()
        evidence["privatePolicySnapshot"]["allowance"]["image_used"] += 1
        with self.assertRaises(ValueError): f.assess(evidence)

    def test_wrong_database_identity_or_malformed_global_blocker_refused(self):
        f = Fixture(); evidence = f.collect()
        evidence["report"]["databaseIdentities"]["identity-db"] = "0" * 64
        with self.assertRaises(ValueError): f.assess(evidence)
        for value in ([{"kind": "payments", "count": True}], [{"kind": "unknown", "count": 1}],
                      [{"kind": "payments", "count": 1}, {"kind": "payments", "count": 1}]):
            f = Fixture(); evidence = f.collect()
            evidence["report"].update(globalBlockers=value, globalIdle=False)
            with self.assertRaises(ValueError): f.assess(evidence)

    def test_stale_or_future_readback_refuses_assessment(self):
        for seconds in (-31, 60):
            f = Fixture(); evidence = f.collect()
            evidence["report"]["drain"]["observed_at"] = (datetime.now(UTC) + timedelta(seconds=seconds)).isoformat()
            with self.assertRaisesRegex(ValueError, "STALE"): f.assess(evidence)

    def test_state_template_and_selection_cannot_be_substituted(self):
        for kind in ("template", "alignment", "stop", "unknown"):
            f = Fixture()
            if kind == "template": f.state["runtimeTemplateSha256"] = "f" * 64
            if kind == "alignment": f.selection["alignment"] = "incomplete"
            if kind == "stop": f.selection["units"][UNITS[1]]["stop"] = "before"
            if kind == "unknown": f.selection["units"][UNITS[0]]["disk"] = "unknown"
            with self.assertRaises(ValueError): f.assess()

    def test_decision_binds_full_evidence_and_state_without_public_private_policy(self):
        f = Fixture(); evidence = f.collect(); decision = f.assess(evidence)
        self.assertEqual(decision["evidenceSha256"], DB.digest(evidence["report"]))
        self.assertEqual(decision["runtimeStateSha256"], DB.digest(f.state))
        self.assertEqual(decision["selectionSha256"], DB.digest(f.selection))
        self.assertNotIn('"allowance":', json.dumps(decision))
        self.assertNotIn('"privatePolicySnapshot":', json.dumps(decision))
        self.assertTrue(decision["requiresFreshEvidenceBeforeAction"])
        self.assertTrue(decision["snapshotOnly"])


class ResolutionLifecycle(unittest.TestCase):
    def fixture(self):
        temp = tempfile.TemporaryDirectory(); self.addCleanup(temp.cleanup)
        return A.Fixture(Path(temp.name))

    def test_persisted_decision_matches_completed_result_and_is_independently_observable(self):
        f = self.fixture(); result = f.execute_readback(); decision = result["report"]["resolution"]
        stored = json.loads((f.reacquisition.folder / "resolution.json").read_bytes())
        self.assertEqual(stored, decision)
        self.assertEqual(decision["disposition"], "hold-for-evidence-resolution")
        self.assertFalse(decision["resumeAuthorized"])
        self.assertIn("resolution.json", f.observe_new()["report"]["journalSha256"])
        self.assertEqual(f.queries, 1); self.assertFalse(f.containers)

    def test_assessment_failure_releases_once_without_false_complete(self):
        f = self.fixture()
        with patch.object(f.own["resolution"], "assess", side_effect=ValueError("INVALID_EVIDENCE")), self.assertRaisesRegex(ValueError, "INVALID_EVIDENCE"):
            f.execute_readback()
        self.assertEqual(f.queries, 1); self.assertFalse(f.containers)
        self.assertFalse((f.reacquisition.folder / "complete.json").exists())
        self.assertTrue((f.reacquisition.folder / "failed-released.json").exists())

    def test_resolution_record_failure_preserves_database_evidence_and_stays_stopped(self):
        f = self.fixture(); original = f.C.write_new
        def fail(path, raw, mode):
            if path.name == "resolution.json": raise OSError("RESOLUTION_WRITE_FAILED")
            original(path, raw, mode)
        f.C.write_new = fail
        with self.assertRaisesRegex(OSError, "RESOLUTION_WRITE_FAILED"): f.execute_readback()
        self.assertTrue((f.reacquisition.folder / "database-evidence.json").exists())
        self.assertFalse((f.reacquisition.folder / "complete.json").exists())
        self.assertEqual(f.queries, 1); self.assertFalse(f.containers)
        self.assertFalse(f.base.open); self.assertTrue(f.base.stopped)
