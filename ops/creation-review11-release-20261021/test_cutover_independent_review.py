"""Independent adversarial review of error privacy and source postchecks.

Uses only the in-memory synthetic adapter; no host, container, DB or filesystem
side effects are exercised by the controller. The optional report is local.
"""
from pathlib import Path
import hashlib
import json
import sys
import unittest

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from synthetic_cutover_adapter import SyntheticAdapter, sample_plan, stage


class ChangedCleanup(SyntheticAdapter):
    def __init__(self, change):
        super().__init__()
        self.change = change

    def facts_for(self, request):
        facts = super().facts_for(request)
        if request.action is stage.Action.CLEANUP_RESTORE:
            self.change(facts)
        return facts


class IndependentReview(unittest.TestCase):
    def assert_cleanup_refused(self, change, expected_code):
        adapter = ChangedCleanup(change)
        result = stage.run_backup_stage(adapter.plan, adapter)
        self.assertEqual(result["status"], "recovery-required")
        self.assertEqual(result["phase"], "cleanup_restore")
        self.assertEqual(result["code"], expected_code)
        self.assertIsNone(result["simulatedCurrentWritersStopped"])
        self.assertTrue(result["simulatedWriterBarrierPreviouslyVerified"])
        self.assertFalse(result["simulatedSourceVolumeReturnPreviouslyVerified"])
        self.assertEqual(adapter.requests[-1].action, stage.Action.CLEANUP_RESTORE)
        self.assertNotIn("cleanup_restore", result["completedActions"])
        self.assertFalse(result["rolloutReady"])
        return result

    def test_private_refused_payload_before_claim_is_not_emitted(self):
        marker = "SYNTHETIC_PRIVATE_MARKER_NOT_FOR_OUTPUT"
        for payload in (marker, {"private": marker}, [marker], 42):
            with self.subTest(payload_type=type(payload).__name__):
                class Failing(SyntheticAdapter):
                    def facts_for(self, request):
                        if request.action is stage.Action.VERIFY_READINESS:
                            raise stage.Refused(payload)
                        return super().facts_for(request)
                adapter = Failing()
                result = stage.run_backup_stage(adapter.plan, adapter)
                self.assertEqual(result["status"], "preparation-refused")
                self.assertEqual(result["code"], "ADAPTER_OR_VALIDATION_FAILED")
                self.assertNotIn(marker, json.dumps(result))
                self.assertFalse(result["stopClaimAttempted"])

    def test_private_refused_payload_after_claim_is_not_emitted_or_retried(self):
        marker = "SYNTHETIC_PRIVATE_MARKER_NOT_FOR_OUTPUT"
        for phase in (stage.Action.CLAIM_STOP_ONCE, stage.Action.CLEANUP_RESTORE,
                      stage.Action.PERSIST_STAGE_RESULT):
            with self.subTest(phase=phase.value):
                class Failing(SyntheticAdapter):
                    def facts_for(self, request):
                        if request.action is phase:
                            raise stage.Refused(marker)
                        return super().facts_for(request)
                adapter = Failing()
                result = stage.run_backup_stage(adapter.plan, adapter)
                self.assertEqual(result["status"], "recovery-required")
                self.assertEqual(result["code"], "ADAPTER_OR_VALIDATION_FAILED")
                self.assertNotIn(marker, json.dumps(result))
                self.assertEqual(adapter.requests[-1].action, phase)
                self.assertTrue(result["stopClaimAttempted"])
                self.assertIsNone(result["simulatedCurrentWritersStopped"])
                self.assertFalse(result["automaticRecoveryAttempted"])

    def test_source_fingerprint_changed_after_valid_restore_refuses(self):
        self.assert_cleanup_refused(
            lambda facts: facts["sourceFingerprints"].update(synthetic_records="a" * 64),
            "SOURCE_FINGERPRINT_CHANGED",
        )

    def test_source_fingerprint_missing_after_valid_restore_refuses(self):
        self.assert_cleanup_refused(lambda facts: facts.pop("sourceFingerprints"), "FINGERPRINT_SCOPE")

    def test_source_fingerprint_scope_cannot_drop_or_add_table(self):
        for changed in ({}, {"synthetic_records": "7" * 64, "unplanned_table": "7" * 64}):
            with self.subTest(table_count=len(changed)):
                self.assert_cleanup_refused(
                    lambda facts: facts.update(sourceFingerprints=changed), "FINGERPRINT_SCOPE")

    def test_source_binding_must_be_rechecked_after_restore(self):
        for changed in (False, None, 1):
            with self.subTest(binding_type=type(changed).__name__):
                self.assert_cleanup_refused(
                    lambda facts: facts.update(sourceBindingRechecked=changed), "EVIDENCE_REFUSED")

    def test_cleanup_cannot_substitute_maintenance_container(self):
        self.assert_cleanup_refused(
            lambda facts: facts.update(maintenanceContainerId="b" * 64), "EVIDENCE_REFUSED")

    def test_success_uses_postcheck_before_return_and_remains_synthetic(self):
        adapter = SyntheticAdapter(sample_plan())
        result = stage.run_backup_stage(adapter.plan, adapter)
        self.assertEqual(result["status"], "synthetic-stage-complete")
        actions = [request.action for request in adapter.requests]
        self.assertLess(actions.index(stage.Action.CLEANUP_RESTORE),
                        actions.index(stage.Action.RETURN_DATABASE_VOLUME))
        self.assertTrue(result["simulatedWriterBarrierPreviouslyVerified"])
        self.assertTrue(result["simulatedSourceVolumeReturnPreviouslyVerified"])
        for key in ("productionAdapterAvailable", "liveWriterBarrierEstablished", "liveBackupVerified",
                    "formalPreflightPassed", "rolloutReady", "oldRuntimeReopened"):
            self.assertFalse(result[key])


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(IndependentReview)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    sources = ("cutover-backup-stage.py", "synthetic_cutover_adapter.py", Path(__file__).name)
    report = {
        "status": "passed" if result.wasSuccessful() else "failed",
        "scope": "independent-synthetic-error-privacy-and-source-postcheck",
        "testsRun": result.testsRun, "failures": len(result.failures), "errors": len(result.errors),
        "liveHostActions": 0, "databaseWrites": 0, "rolloutReady": False,
        "sourcePins": {name: {"bytes": (HERE / name).stat().st_size,
                              "sha256": hashlib.sha256((HERE / name).read_bytes()).hexdigest()}
                       for name in sources},
        "limitations": ["In-memory assertions only; no durable atomic claim implementation or host integration tested"],
    }
    (HERE / "local-cutover-independent-review-validation.json").write_text(
        json.dumps(report, indent=2) + "\n", encoding="utf-8")
    raise SystemExit(0 if result.wasSuccessful() else 1)
