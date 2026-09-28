"""Simulated lifecycle failures; real PostgreSQL audit/usage checks are separate."""
import copy
import importlib.util
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace as NS


def load(name):
    spec = importlib.util.spec_from_file_location("recovery_test_" + name, Path(__file__).with_name(name + ".py"))
    result = importlib.util.module_from_spec(spec); spec.loader.exec_module(result)
    return result


F, R, D, H = load("test_lifecycle"), load("recovery"), load("delivery"), load("host_loader")


def fixture(root, entry):
    f = F.Fixture(root)
    f.plan["candidate"] = load("test_delivery").candidate()
    for side, version in (("before", 3), ("after", 4)):
        f.plan[side]["allowance"].update(policy_sha256=str(version) * 64, image_used=3)
    f.policy = copy.deepcopy(f.plan["before"])
    modules = {**f.life.modules, "switch": F.S, "delivery": D, "recovery": R}
    f.life = F.L.Lifecycle(f.runtime, f.plan, F.DB.digest(f.plan), modules, lambda _s: True, "SQL")
    f.host = F.H.DatabasePhaseHost(f.life, f.plan, F.DB.digest(f.plan), f.life.database)
    if entry == "stopped": f.failure = "systemctl-start"
    try:
        F.S.switch(f.host, f.plan, F.DB.digest(f.plan))
    except ValueError as error:
        if entry != "stopped" or str(error) != "SYNTHETIC_SYSTEMCTL-START": raise
    prior = copy.deepcopy(f.plan)
    prior_intent = f.life.folder / "intent.json"
    f.prior_folder = f.life.folder
    if entry == "healthy": f.policy["allowance"]["image_used"] += 2
    before = copy.deepcopy(f.policy); after = copy.deepcopy(before)
    after["allowance"]["policy_sha256"] = "3" * 64
    plan = {**copy.deepcopy(prior), "before_version": 4, "after_version": 3, "before": before, "after": after,
            "event_key": "review-policy:reverse-synthetic", "fingerprint": "e" * 64, "sql": "synthetic-reverse",
            "host": {**prior["host"], "operation": "review-policy-reverse"},
            "runtime": {"before": prior["runtime"]["after"], "after": prior["runtime"]["before"]},
            "recovery": {"entry": entry, "prior_plan": prior, "prior_intent_sha256": D.sha(prior_intent.read_bytes())}}
    f.failure = None; f.selected = "before"
    f.runtimes = {"before": f.runtimes["after"], "after": f.runtimes["before"]}
    f.runtime.runtimes = f.runtimes
    old_gates = f.runtime.gates
    f.runtime.gates = {side: NS(DIRECTORY=old_gates[other].DIRECTORY, RECORD=b'{}',
        verify=lambda side=side: f.open and f.selected == side) for side, other in (("before", "after"), ("after", "before"))}
    def close_gates():
        f.close_gates()
        for gate in f.runtime.gates.values():
            path = gate.DIRECTORY / "open.json"
            if path.exists(): path.unlink()
    f.runtime.close_gates = close_gates
    f.runtime.db_module = NS(IDLE_SQL="fixed idle", IDLE_KEYS={"payments"})
    f.audit_state = "committed"
    class Policy(modules["database"].PolicyDatabase):
        def transition_evidence(self, original, *, idle_module=None):
            f.event("audit-read"); self.guard(); self.source()
            if original != prior: raise ValueError("WRONG_PRIOR")
            value = {"policy": copy.deepcopy(f.policy), "drain": self.drain(), "audit_state": f.audit_state}
            if idle_module is not None:
                f.event("maintenance-global-idle")
                value["global_idle"] = dict.fromkeys(idle_module.IDLE_KEYS, 0)
            return value
        def verify_global_idle(self, _module):
            f.event("maintenance-global-idle"); return True
    modules["database"] = NS(digest=F.DB.digest, PolicyDatabase=Policy)
    def readback(_owner, _identity): f.event("maintenance-schema"); return {"state": "target"}
    f.runtime.loaded["flow"].D.DatabaseTakeover.readback = readback
    f.plan = plan
    f.life = R.lifecycle_class(F.L.Lifecycle)(f.runtime, plan, F.DB.digest(plan), modules, lambda _s: True, "SQL")
    f.host = F.H.DatabasePhaseHost(f.life, plan, F.DB.digest(plan), f.life.database)
    f.events.clear()
    return f


class Recovery(unittest.TestCase):
    def fixture(self, entry="stopped"):
        temporary = tempfile.TemporaryDirectory(); self.addCleanup(temporary.cleanup)
        return fixture(Path(temporary.name), entry)

    def run_reverse(self, f):
        return F.S.switch(f.host, f.plan, F.DB.digest(f.plan))

    def test_healthy_reverse_keeps_new_usage_and_stays_ai_paused(self):
        f = self.fixture("healthy")
        self.assertEqual(self.run_reverse(f)["status"], "switched")
        self.assertEqual(f.policy["allowance"]["image_used"], 5)
        self.assertEqual(f.policy["allowance"]["policy_sha256"], "3" * 64)
        self.assertFalse(f.policy["settings"]["enabled"])
        self.assertEqual(f.events.count("migrate"), 1)
        self.assertEqual(f.events.count("systemctl-start"), 1)
        self.assertLess(f.events.index("maintenance-global-idle"), f.events.index("sql-claim"))

    def test_failed_start_recovers_only_after_takeover_and_fresh_evidence(self):
        f = self.fixture()
        self.assertEqual(self.run_reverse(f)["status"], "switched")
        self.assertTrue(f.open); self.assertFalse(f.stopped)
        for a, b in (("takeover", "audit-read"), ("audit-read", "migrate"),
                     ("backup", "migrate"), ("databases-released", "systemctl-start")):
            self.assertLess(f.events.index(a), f.events.index(b))
        self.assertEqual(f.events.count("migrate"), 1)
        self.assertTrue((f.prior_folder / "failure-cleanup.json").exists())
        self.assertTrue((f.life.folder / "recovery-evidence.json").exists())

    def test_stopped_preflight_reports_database_unverified_and_makes_no_claim(self):
        f = self.fixture(); result = f.life.check_entry()
        self.assertFalse(result["databaseVerified"])
        self.assertNotIn("takeover", f.events); self.assertNotIn("audit-read", f.events)
        self.assertFalse(f.life.folder.exists())

    def test_absent_or_conflicting_original_audit_never_replays_forward_or_writes_reverse(self):
        for state in ("absent", "conflict"):
            with self.subTest(state=state):
                f = self.fixture(); f.audit_state = state
                with self.assertRaisesRegex(ValueError, "PRIOR_COMMIT_UNPROVEN"): self.run_reverse(f)
                self.assertNotIn("migrate", f.events); self.assertNotIn("systemctl-start", f.events)
                self.assertFalse(f.open); self.assertTrue(f.stopped)

    def test_fresh_snapshot_drift_stops_before_sql_claim(self):
        f = self.fixture(); f.policy["allowance"]["image_used"] += 1
        with self.assertRaisesRegex(ValueError, "STATE_CHANGED"): self.run_reverse(f)
        self.assertNotIn("sql-claim", f.events); self.assertNotIn("migrate", f.events)

    def test_pending_payments_or_media_block_reverse(self):
        f = self.fixture(); f.failure = "maintenance-global-idle"
        with self.assertRaises(ValueError): self.run_reverse(f)
        self.assertNotIn("sql-claim", f.events)
        self.assertTrue(f.stopped); self.assertFalse(f.open)

    def test_missing_or_changed_prior_receipt_refuses_before_claim(self):
        for name in ("intent", "databases-released", "failure-cleanup"):
            with self.subTest(name=name):
                f = self.fixture(); (f.prior_folder / (name + ".json")).write_bytes(b"{}")
                with self.assertRaises(ValueError): self.run_reverse(f)
                self.assertFalse(f.life.folder.exists()); self.assertNotIn("takeover", f.events)

    def test_leftover_or_foreign_helper_is_never_adopted(self):
        f = self.fixture(); f.helpers["prior-or-foreign"] = "exited"
        with self.assertRaisesRegex(ValueError, "VOLUME_OCCUPIED"): self.run_reverse(f)
        self.assertFalse(f.life.folder.exists()); self.assertNotIn("takeover", f.events)
        self.assertNotIn("docker-rm", f.events)

    def test_reused_operation_event_or_unsafe_path_refused(self):
        f = self.fixture()
        for target, key, value in (("host", "operation", f.plan["recovery"]["prior_plan"]["host"]["operation"]),
                                   (None, "event_key", f.plan["recovery"]["prior_plan"]["event_key"])):
            plan = copy.deepcopy(f.plan); (plan[target] if target else plan)[key] = value
            with self.assertRaises(ValueError): R.validate(plan, F.S.authorization_digest)
        f.plan["recovery"]["prior_plan"]["host"]["operation"] = ".."
        with self.assertRaises(ValueError): R.validate(f.plan, F.S.authorization_digest)

    def test_reverse_failure_stays_closed_and_cannot_retry_the_same_plan(self):
        f = self.fixture(); f.failure = "systemctl-start"
        with self.assertRaises(ValueError): self.run_reverse(f)
        self.assertFalse(f.open); self.assertTrue(f.stopped)
        self.assertEqual(f.policy, f.plan["after"])
        f.failure = None
        with self.assertRaises(ValueError): self.run_reverse(f)
        self.assertEqual(f.events.count("systemctl-start"), 1)
        self.assertEqual(f.events.count("migrate"), 1)

    def test_reverse_delivery_uses_exact_old_bytes_and_validates_v4_source(self):
        parent = Path(__file__).resolve().parents[2] / ".tmp/native-admission-rollout-83e1f877adaf/host-runtime"
        f = self.fixture("healthy")
        forward = D.Derivation(f.plan["candidate"], "review-policy-forward")
        files = forward.derive(lambda name: (parent / name).read_bytes())
        spec = forward.runtime(files)
        f.plan["recovery"]["prior_plan"]["runtime"] = spec
        f.plan["runtime"] = {"before": spec["after"], "after": spec["before"]}
        bound, target = H.candidate({"delivery": D, "recovery": R, "switch": F.S}, f.plan,
                                    lambda name: (parent / name).read_bytes())
        self.assertEqual(bound.BEFORE, forward.AFTER); self.assertEqual(bound.AFTER, D.BEFORE)
        self.assertEqual(bound.source_files, files)
        for name, raw in target.items(): self.assertEqual((parent / name).read_bytes(), raw)
        self.assertEqual(bound.IMAGES, D.OLD_IMAGES)


if __name__ == "__main__":
    unittest.main()
