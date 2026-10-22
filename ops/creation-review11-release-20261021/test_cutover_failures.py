"""Independent fault tests for the local synthetic cutover/backup contract.

These tests do not connect to a server, stop writers, take a backup, restore a
database or establish a production barrier. They exercise receipt validation
and action ordering with an in-memory fixture only.
"""

from __future__ import annotations

import copy
from dataclasses import replace
import hashlib
import io
import json
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
from synthetic_cutover_adapter import stage, sample_plan, SyntheticAdapter


HERE = Path(__file__).resolve().parent
ACTIONS = list(stage.Action)
CLAIM_INDEX = ACTIONS.index(stage.Action.CLAIM_STOP_ONCE)
SCENARIOS: set[str] = set()


class InjectedAdapter(SyntheticAdapter):
    """Inject an error after a synthetic action may already have taken effect."""

    def __init__(self, target=None, mutation=None, failure=None, *, plan=None, state=None):
        super().__init__(plan=plan, state=state)
        self.target = target
        self.mutation = mutation
        self.failure = failure

    def perform(self, request):
        proof = super().perform(request)
        if request.action == self.target:
            if self.failure is not None:
                raise self.failure
            if self.mutation is not None:
                return self.mutation(proof)
        return proof


def changed_facts(**changes):
    def mutate(proof):
        facts = copy.deepcopy(proof.facts)
        facts.update(changes)
        return replace(proof, facts=facts)
    return mutate


class CutoverFailureTests(unittest.TestCase):
    def record(self, *parts):
        SCENARIOS.add(":".join(str(part) for part in parts))

    def run_injected(self, action, *, mutation=None, failure=None):
        adapter = InjectedAdapter(action, mutation, failure)
        receipt = stage.run_backup_stage(adapter.plan, adapter)
        return adapter, receipt

    def assert_closed(self, adapter, receipt, action, *, invoked=True):
        index = ACTIONS.index(action)
        self.assertNotEqual(receipt["status"], "synthetic-stage-complete")
        self.assertEqual(receipt["phase"], action.value)
        self.assertEqual([request.action for request in adapter.requests],
                         ACTIONS[:index + int(invoked)])
        self.assertEqual(receipt["completedActions"], [item.value for item in ACTIONS[:index]])
        self.assertEqual(receipt["status"],
                         "recovery-required" if index > CLAIM_INDEX or (index == CLAIM_INDEX and invoked)
                         else "preparation-refused")
        self.assertFalse(receipt["automaticRetry"])
        self.assertFalse(receipt["automaticRecoveryAttempted"])
        self.assertFalse(receipt["oldRuntimeReopened"])
        self.assertIsNone(receipt["simulatedCurrentWritersStopped"])
        for flag in ("productionAdapterAvailable", "liveWriterBarrierEstablished",
                     "liveBackupVerified", "formalPreflightPassed", "rolloutReady"):
            self.assertIs(receipt[flag], False)

    def test_ambiguous_outcome_at_every_action_has_no_followup_or_retry(self):
        for action in ACTIONS:
            with self.subTest(action=action):
                self.record("ambiguous", action)
                adapter, receipt = self.run_injected(action, failure=TimeoutError("synthetic-result-unknown"))
                self.assert_closed(adapter, receipt, action)
                self.assertEqual(receipt["code"], "ADAPTER_OR_VALIDATION_FAILED")
                self.assertNotIn("synthetic-result-unknown", json.dumps(receipt))

    def test_interrupt_after_claim_or_stop_is_recovery_required(self):
        for action in (stage.Action.CLAIM_STOP_ONCE, stage.Action.CLOSE_ENTRY,
                       stage.Action.STOP_MAINTENANCE, stage.Action.STOP_OLD_RUNTIME,
                       stage.Action.TAKE_OVER_DATABASE, stage.Action.RETURN_DATABASE_VOLUME):
            for error in (KeyboardInterrupt, SystemExit):
                with self.subTest(action=action, error=error.__name__):
                    self.record("interrupt", action, error.__name__)
                    adapter, receipt = self.run_injected(action, failure=error("synthetic-interrupt"))
                    self.assert_closed(adapter, receipt, action)
                    self.assertTrue(receipt["stopClaimAttempted"])
                    self.assertIn(adapter.plan.stop_claim_id, adapter.state["consumed_claims"])

    def test_consumed_claim_cannot_be_replayed_by_another_synthetic_instance(self):
        for error in (TimeoutError, KeyboardInterrupt, SystemExit):
            with self.subTest(error=error.__name__):
                self.record("in-memory-replay", error.__name__)
                first = InjectedAdapter(stage.Action.CLAIM_STOP_ONCE, failure=error("synthetic-unknown"))
                receipt = stage.run_backup_stage(first.plan, first)
                self.assert_closed(first, receipt, stage.Action.CLAIM_STOP_ONCE)
                second = SyntheticAdapter(state=first.state)
                replay = stage.run_backup_stage(second.plan, second)
                self.assert_closed(second, replay, stage.Action.ACQUIRE_LEASE)
                self.assertEqual(len(second.state["consumed_claims"]), 1)

    def test_lost_lease_or_window_at_every_action_stops_immediately(self):
        for action in ACTIONS:
            for key in ("leaseHeld", "sameWindow"):
                with self.subTest(action=action, key=key):
                    self.record("lease-or-window", action, key)
                    adapter, receipt = self.run_injected(action, mutation=changed_facts(**{key: False}))
                    self.assert_closed(adapter, receipt, action)

    def test_window_expiration_before_and_after_each_dispatch(self):
        for index, action in enumerate(ACTIONS):
            for side in ("before", "after"):
                with self.subTest(action=action, side=side):
                    self.record("deadline", action, side)

                    class ExpiringAdapter(SyntheticAdapter):
                        def __init__(self):
                            super().__init__()
                            self.clock_calls = 0
                            self.initial_time = None

                        def clock_ns(self):
                            self.clock_calls += 1
                            now = super().clock_ns()
                            if self.initial_time is None:
                                self.initial_time = now
                            # One initial clock, then pre-dispatch / proof clock /
                            # post-dispatch for each synthetic fixture action.
                            trigger = 2 + 3 * index + (2 if side == "after" else 0)
                            if self.clock_calls == trigger:
                                return self.initial_time + self.plan.max_window_ns
                            return now

                    adapter = ExpiringAdapter()
                    receipt = stage.run_backup_stage(adapter.plan, adapter)
                    self.assert_closed(adapter, receipt, action, invoked=side == "after")
                    self.assertEqual(receipt["code"], "WINDOW_EXPIRED" if side == "before" else "PROOF_NOT_FRESH")

    def test_scan_proof_cannot_change_execution_database_or_chain_bindings(self):
        fields = {
            "execution_id": "synthetic-wrong-execution", "lease_id": "synthetic-wrong-lease",
            "window_id": "synthetic-wrong-window", "stop_claim_id": "synthetic-wrong-claim",
            "plan_sha256": "a" * 64, "database_identity_sha256": "a" * 64,
            "database_volume_sha256": "a" * 64, "provenance_manifest_sha256": "a" * 64,
            "collector_sha256": "a" * 64, "nonce": "a" * 64,
            "previous_proof_sha256": "a" * 64, "barrier_proof_sha256": "a" * 64,
            "takeover_proof_sha256": "a" * 64, "issued_ns": 0, "deadline_ns": 1,
        }
        for key, value in fields.items():
            with self.subTest(key=key):
                self.record("scan-request-binding", key)
                def mutate(proof):
                    return replace(proof, request=replace(proof.request, **{key: value}))
                adapter, receipt = self.run_injected(stage.Action.OBSERVE_FRESH_V4, mutation=mutate)
                self.assert_closed(adapter, receipt, stage.Action.OBSERVE_FRESH_V4)
                self.assertEqual(receipt["code"], "PROOF_BINDING")

    def test_scan_receipt_from_prior_execution_is_not_a_fresh_observation(self):
        captured = []
        first = InjectedAdapter(stage.Action.OBSERVE_FRESH_V4, mutation=lambda proof: (captured.append(proof) or proof))
        self.assertEqual(stage.run_backup_stage(first.plan, first)["status"], "synthetic-stage-complete")
        self.record("scan-replay", "prior-complete-proof")
        adapter, receipt = self.run_injected(stage.Action.OBSERVE_FRESH_V4, mutation=lambda proof: captured[0])
        self.assert_closed(adapter, receipt, stage.Action.OBSERVE_FRESH_V4)
        self.assertEqual(receipt["code"], "PROOF_BINDING")

    def test_scan_completion_timestamp_cannot_precede_scan_request(self):
        self.record("scan-stale", "completion-before-request")
        adapter, receipt = self.run_injected(stage.Action.OBSERVE_FRESH_V4,
            mutation=lambda proof: replace(proof, completed_ns=proof.request.issued_ns - 1))
        self.assert_closed(adapter, receipt, stage.Action.OBSERVE_FRESH_V4)
        self.assertEqual(receipt["code"], "PROOF_NOT_FRESH")

    def test_scan_cannot_use_other_container_sources_or_unchecked_bindings(self):
        changes = {
            "maintenanceContainerId": "a" * 64, "provenanceManifestSha256": "a" * 64,
            "collectorSha256": "a" * 64, "bindingsRechecked": False,
            "barrierContinuouslyVerified": False, "allRetainedRowsEnumerated": False,
            "collectorComplete": False, "readOnlyTransaction": False,
        }
        for key, value in changes.items():
            with self.subTest(key=key):
                self.record("scan-facts", key)
                adapter, receipt = self.run_injected(stage.Action.OBSERVE_FRESH_V4,
                                                     mutation=changed_facts(**{key: value}))
                self.assert_closed(adapter, receipt, stage.Action.OBSERVE_FRESH_V4)

    def test_restore_must_match_backup_fingerprint_and_ciphertext(self):
        for change in ({"fingerprints": {"synthetic_records": "a" * 64}},
                       {"fingerprints": {}}, {"ciphertextSha256": "a" * 64}):
            with self.subTest(change=change):
                self.record("restore-mismatch", json.dumps(change, sort_keys=True))
                adapter, receipt = self.run_injected(stage.Action.REHEARSE_ISOLATED_RESTORE,
                                                     mutation=changed_facts(**change))
                self.assert_closed(adapter, receipt, stage.Action.REHEARSE_ISOLATED_RESTORE)

    def test_restore_may_never_use_source_volume_or_production_network(self):
        for key, value in {"networkIsolated": False, "separateTemporaryVolume": False,
                           "sourceVolumeMounted": True, "sourceDatabaseRestored": True,
                           "schemaChanged": True, "upgrade": True}.items():
            with self.subTest(key=key):
                self.record("restore-isolation", key)
                adapter, receipt = self.run_injected(stage.Action.REHEARSE_ISOLATED_RESTORE,
                                                     mutation=changed_facts(**{key: value}))
                self.assert_closed(adapter, receipt, stage.Action.REHEARSE_ISOLATED_RESTORE)

    def test_incomplete_restore_cleanup_cannot_return_source_volume(self):
        for key in ("restoreContainersAbsent", "restoreNamespacesAbsent", "temporaryVolumesAbsent",
                    "temporaryPlaintextAbsent", "backupPreserved", "barrierContinuouslyVerified"):
            with self.subTest(key=key):
                self.record("cleanup", key)
                adapter, receipt = self.run_injected(stage.Action.CLEANUP_RESTORE,
                                                     mutation=changed_facts(**{key: False}))
                self.assert_closed(adapter, receipt, stage.Action.CLEANUP_RESTORE)
                self.assertFalse(receipt["simulatedSourceVolumeReturnPreviouslyVerified"])

    def test_incomplete_database_return_cannot_complete_stage(self):
        for key in ("maintenanceDatabaseStopped", "maintenanceContainerAbsent", "sourceVolumeReleased",
                    "noVolumeUsers", "entryClosed", "timerStoppedAndDisabled", "allWritersStopped", "backupPreserved"):
            with self.subTest(key=key):
                self.record("database-return", key)
                adapter, receipt = self.run_injected(stage.Action.RETURN_DATABASE_VOLUME,
                                                     mutation=changed_facts(**{key: False}))
                self.assert_closed(adapter, receipt, stage.Action.RETURN_DATABASE_VOLUME)
                self.assertFalse(receipt["simulatedSourceVolumeReturnPreviouslyVerified"])

    def test_final_receipt_failure_does_not_reopen_or_claim_current_barrier(self):
        adapter, receipt = self.run_injected(stage.Action.PERSIST_STAGE_RESULT,
                                             mutation=changed_facts(resultDurable=False))
        self.record("final-result", "not-durable")
        self.assert_closed(adapter, receipt, stage.Action.PERSIST_STAGE_RESULT)
        self.assertTrue(receipt["simulatedWriterBarrierPreviouslyVerified"])
        self.assertTrue(receipt["simulatedSourceVolumeReturnPreviouslyVerified"])
        self.assertNotIn("simulatedWriterBarrierVerified", receipt)
        self.assertNotIn("simulatedSourceVolumeReturned", receipt)

    def test_reference_and_full_database_flags_do_not_expand_process_scope(self):
        flags = {"referenceIntegrityVerified": False, "fullDatabaseIntegrityAudited": False,
                 "sharedDtoCompatibilityVerified": False, "compatibilityScopeComplete": False,
                 "formalPreflightPassed": False}
        self.record("scope", "unrelated-flags-false")
        adapter, receipt = self.run_injected(stage.Action.OBSERVE_FRESH_V4, mutation=changed_facts(**flags))
        self.assertEqual(receipt["status"], "synthetic-stage-complete")
        self.assertEqual([request.action for request in adapter.requests], ACTIONS)
        for key in ("liveWriterBarrierEstablished", "liveBackupVerified", "formalPreflightPassed", "rolloutReady"):
            self.assertIs(receipt[key], False)
        for key in ("referenceIntegrityVerified", "fullDatabaseIntegrityAudited", "sharedDtoCompatibilityVerified"):
            self.assertIsNot(receipt.get(key), True)

    def test_scope_cannot_ignore_actual_unknown_or_incompatible_process_rows(self):
        for key in ("unknown", "incompatible"):
            with self.subTest(key=key):
                self.record("process-blocker", key)
                def mutate(proof):
                    facts = copy.deepcopy(proof.facts)
                    row = facts["tables"]["ai_designer_generations"]
                    row["absent"] -= 1
                    row[key] = 1
                    # Global zero deliberately remains: per-table counters must
                    # independently refuse this contradictory claimed summary.
                    return replace(proof, facts=facts)
                adapter, receipt = self.run_injected(stage.Action.OBSERVE_FRESH_V4, mutation=mutate)
                self.assert_closed(adapter, receipt, stage.Action.OBSERVE_FRESH_V4)


if __name__ == "__main__":
    stream = io.StringIO()
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(CutoverFailureTests)
    result = unittest.TextTestRunner(stream=stream, verbosity=2).run(suite)
    report = {
        "format": "review11-cutover-independent-failure-tests-local-v1",
        "status": "passed" if result.wasSuccessful() else "failed",
        "testMethodsRun": result.testsRun, "faultScenarios": len(SCENARIOS),
        "failures": len(result.failures), "errors": len(result.errors),
        "scope": "synthetic-adapter-receipt-validation-and-action-ordering-only",
        "productionAdapterAvailable": False, "realServicesStopped": False,
        "realBackupsCreated": False, "realDatabasesRestored": False,
        "durableStorageCrashSafetyVerified": False, "rolloutReady": False,
        "files": {name: {"sha256": hashlib.sha256((HERE / name).read_bytes()).hexdigest(),
                         "bytes": (HERE / name).stat().st_size}
                  for name in ("cutover-backup-stage.py", "synthetic_cutover_adapter.py", "test_cutover_failures.py")},
        "results": stream.getvalue(),
    }
    (HERE / "cutover-failure-validation.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(stream.getvalue(), end="")
    print(json.dumps({key: report[key] for key in ("status", "testMethodsRun", "faultScenarios", "failures", "errors")}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
