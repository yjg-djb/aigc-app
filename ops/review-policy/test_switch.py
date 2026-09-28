import builtins
import importlib.util
import unittest
from datetime import UTC, datetime
from pathlib import Path

spec = importlib.util.spec_from_file_location(
    "controlled_switch", Path(__file__).with_name("switch.py")
)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

PLAN = {
    "fingerprint": "approved-plan",
    "before_version": 3,
    "after_version": 4,
    "runtime": {
        side: {
            "agent_image": "sha256:" + str(version) * 64,
            "manifest_sha256": str(version) * 64,
            "policy_version": str(version),
        }
        for side, version in (("before", 3), ("after", 4))
    },
    "before": {"policy": 3},
    "after": {"policy": 4},
    "sql": "transaction",
    "event_key": "review-policy:test",
}


class Host:
    def __init__(self, failure=None, committed=False):
        self.events = []
        self.failure = failure
        self.audit_matches = committed
        self.claimed = False
        self.open = True

    def __getattr__(self, name):
        def call(*args):
            self.events.append(name)
            if name == "claim":
                if self.claimed:
                    raise RuntimeError("ALREADY_CLAIMED")
                self.claimed = True
            if name == "close_admission":
                self.open = False
            if name == "reopen_admission":
                self.open = True
            if self.failure == name:
                raise RuntimeError("SYNTHETIC_FAILURE")
            if name == "drain":
                return {"protocol_version": 1, "observed_at": datetime.now(UTC).isoformat(),
                        "counters": dict.fromkeys(module._drain_validator().COUNTERS, 0)}
            if name == "committed":
                return self.audit_matches

        return call


class Switch(unittest.TestCase):
    def test_authorization_required_before_any_effect(self):
        host = Host()
        with self.assertRaises(ValueError):
            module.switch(host, PLAN, "old-approval")
        self.assertEqual(host.events, [])

    def test_order_and_no_duplicate_start(self):
        host = Host()
        self.assertEqual(
            module.switch(host, PLAN, module.authorization_digest(PLAN))["paidCalls"], 0
        )
        self.assertTrue(host.open)
        self.assertLess(host.events.index("verify_stopped"), host.events.index("prepare_database"))
        self.assertLess(host.events.index("prepare_database"), host.events.index("migrate"))
        self.assertLess(host.events.index("migrate"), host.events.index("release_database"))
        self.assertLess(host.events.index("release_database"), host.events.index("select_verified_runtime"))
        self.assertLess(
            host.events.index("verify_stopped"), host.events.index("migrate")
        )
        self.assertLess(
            host.events.index("verify_health_and_policy"),
            host.events.index("reopen_admission"),
        )
        with self.assertRaises(RuntimeError):
            module.switch(host, PLAN, module.authorization_digest(PLAN))
        self.assertEqual(host.events.count("migrate"), 1)

    def test_ambiguous_sql_uses_audit_without_redispatch(self):
        host = Host("migrate", committed=True)
        module.switch(host, PLAN, module.authorization_digest(PLAN))
        self.assertEqual(host.events.count("migrate"), 1)
        self.assertTrue(host.open)

    def test_unknown_sql_outcome_remains_closed(self):
        host = Host("migrate")
        with self.assertRaises(RuntimeError):
            module.switch(host, PLAN, module.authorization_digest(PLAN))
        self.assertFalse(host.open)
        self.assertNotIn("start_workers", host.events)

    def test_failures_keep_admission_closed(self):
        for step in (
            "drain",
            "stop_workers",
            "verify_stopped",
            "prepare_database",
            "release_database",
            "verify_paused_snapshot",
            "select_verified_runtime",
            "start_workers",
            "verify_health_and_policy",
            "reopen_admission",
        ):
            with self.subTest(step=step):
                host = Host(step)
                with self.assertRaises(RuntimeError):
                    module.switch(host, PLAN, module.authorization_digest(PLAN))
                self.assertFalse(host.open)

    def test_changed_delivery_requires_new_approval(self):
        import copy

        changed = copy.deepcopy(PLAN)
        changed["runtime"]["after"]["agent_image"] = "sha256:" + "a" * 64
        host = Host()
        with self.assertRaises(ValueError):
            module.switch(host, changed, module.authorization_digest(PLAN))
        self.assertEqual(host.events, [])


    def test_nonzero_or_invalid_drain_stops_before_migration(self):
        for value in (None, True, {"drained": True}):
            host = Host()
            host.drain = lambda value=value: value
            with self.assertRaises(ValueError):
                module.switch(host, PLAN, module.authorization_digest(PLAN))
            self.assertFalse(host.open)
            self.assertNotIn("migrate", host.events)

    def test_work_appearing_between_drain_and_stop_keeps_admission_closed(self):
        host = Host()
        read = host.drain
        snapshots = 0

        def raced_read():
            nonlocal snapshots
            snapshots += 1
            value = read()
            if snapshots == 2:
                value["counters"]["designerPendingIntents"] = 1
            return value

        host.drain = raced_read
        with self.assertRaisesRegex(ValueError, "REVIEW_SWITCH_NOT_DRAINED"):
            module.switch(host, PLAN, module.authorization_digest(PLAN))
        self.assertEqual(snapshots, 2)
        self.assertIn("verify_stopped", host.events)
        self.assertNotIn("migrate", host.events)
        self.assertFalse(host.open)


    def test_cleanup_failure_keeps_the_original_failure_visible(self):
        host = Host("migrate")
        def cleanup():
            raise RuntimeError("SYNTHETIC_CLEANUP_FAILED")
        host.stop_failed_execution = cleanup
        with self.assertRaises(builtins.ExceptionGroup) as caught:
            module.switch(host, PLAN, module.authorization_digest(PLAN))
        self.assertEqual([str(error) for error in caught.exception.exceptions],
                         ["SYNTHETIC_FAILURE", "SYNTHETIC_CLEANUP_FAILED"])
        self.assertFalse(host.open)
        self.assertNotIn("start_workers", host.events)
