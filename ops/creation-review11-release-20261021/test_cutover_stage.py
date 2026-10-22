"""Positive ordering and replay contracts; no live host or DB is used."""

import unittest

from synthetic_cutover_adapter import SyntheticAdapter, sample_plan, stage


class CutoverStageTests(unittest.TestCase):
    def test_complete_stage_chains_new_stop_and_takeover_evidence(self):
        adapter = SyntheticAdapter()
        result = stage.run_backup_stage(sample_plan(), adapter)
        self.assertEqual(result["status"], "synthetic-stage-complete")
        self.assertEqual([request.action for request in adapter.requests], list(stage.Action))
        self.assertEqual(len({request.nonce for request in adapter.requests}), len(stage.Action))
        by_action = {request.action: request for request in adapter.requests}
        scan = by_action[stage.Action.OBSERVE_FRESH_V4]
        self.assertIsNotNone(scan.barrier_proof_sha256)
        self.assertIsNotNone(scan.takeover_proof_sha256)
        self.assertGreater(scan.issued_ns, by_action[stage.Action.VERIFY_WRITERS_STOPPED].issued_ns)
        self.assertGreater(scan.issued_ns, by_action[stage.Action.TAKE_OVER_DATABASE].issued_ns)
        self.assertEqual(scan.previous_proof_sha256, scan.takeover_proof_sha256)
        for before, after in zip(adapter.requests, adapter.requests[1:]):
            self.assertGreater(after.issued_ns, before.issued_ns)
            self.assertNotEqual(after.previous_proof_sha256, before.previous_proof_sha256)
        self.assertTrue(result["simulatedCurrentWritersStopped"])
        for key in ("productionAdapterAvailable", "liveWriterBarrierEstablished", "liveBackupVerified",
                    "formalPreflightPassed", "rolloutReady", "automaticRecoveryAttempted", "oldRuntimeReopened"):
            self.assertIs(result[key], False)

    def test_completed_claim_cannot_start_another_stop_sequence(self):
        state = {"consumed_claims": set(), "intents": {}}
        first = SyntheticAdapter(state=state)
        self.assertEqual(stage.run_backup_stage(sample_plan(), first)["status"], "synthetic-stage-complete")
        second = SyntheticAdapter(state=state)
        result = stage.run_backup_stage(sample_plan(), second)
        self.assertEqual(result["status"], "preparation-refused")
        self.assertEqual([item.action for item in second.requests], [stage.Action.ACQUIRE_LEASE])
        self.assertIsNone(result["simulatedCurrentWritersStopped"])

    def test_added_process_scope_does_not_require_unrelated_integrity_flags(self):
        adapter = SyntheticAdapter()
        facts = adapter.scan_facts()
        self.assertFalse(facts["referenceIntegrityVerified"])
        self.assertFalse(facts["fullDatabaseIntegrityAudited"])
        self.assertFalse(facts["sharedDtoCompatibilityVerified"])
        self.assertFalse(facts["formalPreflightPassed"])
        self.assertEqual(stage.run_backup_stage(sample_plan(), adapter)["status"], "synthetic-stage-complete")

    def test_empty_but_fully_enumerated_six_table_snapshot_remains_partial(self):
        class EmptyAdapter(SyntheticAdapter):
            def scan_facts(self):
                facts = super().scan_facts()
                for row in facts["tables"].values():
                    for key in row:
                        row[key] = 0
                facts["rowsClassified"] = 0
                return facts
        result = stage.run_backup_stage(sample_plan(), EmptyAdapter())
        self.assertEqual(result["status"], "synthetic-stage-complete")
        self.assertFalse(result["rolloutReady"])
        self.assertFalse(result["liveWriterBarrierEstablished"])


if __name__ == "__main__":
    unittest.main()
