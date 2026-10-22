"""In-memory fixture for the local R11 backup-stage contract; never a host adapter.

All receipts are deliberately synthetic. Nothing is stopped, backed up, restored
or written to a database. Passing the same state dict models persistence/replay
across controller instances; it is NOT durable storage or crash-safety evidence.
"""

import copy
import importlib.util
from pathlib import Path
import sys


MODULE_NAME = "review11_cutover_backup_stage"
if MODULE_NAME in sys.modules:
    stage = sys.modules[MODULE_NAME]
else:
    spec = importlib.util.spec_from_file_location(MODULE_NAME, Path(__file__).with_name("cutover-backup-stage.py"))
    stage = importlib.util.module_from_spec(spec)
    sys.modules[MODULE_NAME] = stage
    spec.loader.exec_module(stage)


def sample_plan():
    return stage.StagePlan(
        execution_id="synthetic-execution-001", lease_id="synthetic-lease-001",
        window_id="synthetic-window-001", stop_claim_id="synthetic-stop-claim-001",
        database_identity_sha256="1" * 64, database_volume_sha256="2" * 64,
        provenance_manifest_sha256="3" * 64, collector_sha256="4" * 64,
        backup_profile_sha256="5" * 64, fingerprint_tables=("synthetic_records",),
    )


class SyntheticAdapter:
    kind = "synthetic"

    def __init__(self, plan=None, state=None):
        self.plan = plan or sample_plan()
        self.state = state if state is not None else {"consumed_claims": set(), "intents": {}}
        self.state.setdefault("lease_owners", {})
        self.requests = []
        self.tick = 1000
        self.container_id = "6" * 64
        self.fingerprints = {name: "7" * 64 for name in self.plan.fingerprint_tables}

    def clock_ns(self):
        self.tick += 1
        return self.tick

    def scan_facts(self):
        tables = {table: {"totalRows": 0, "classifiedRows": 0, "compatible": 0,
                          "absent": 0, "unknown": 0, "incompatible": 0}
                  for table in stage.TABLES}
        tables["ai_designer_generations"] = {
            "totalRows": 34, "classifiedRows": 34, "compatible": 13,
            "absent": 21, "unknown": 0, "incompatible": 0,
        }
        activity = {key: 0 for key in stage.ACTIVITY_KEYS}
        activity["pendingPayments"] = 2
        return {
            "scope": stage.SCOPE, "collectorComplete": True, "allRetainedRowsEnumerated": True,
            "processNecessaryCatalogVerified": True, "moduleSourcesVerified": True,
            "databaseIdentityLedgerCatalogVerified": True, "bindingsRechecked": True,
            "barrierContinuouslyVerified": True, "readOnlyTransaction": True,
            "rawRowsEmitted": False, "databaseWrites": 0, "incompatibleRows": 0, "unknownRows": 0,
            "maintenanceContainerId": self.container_id,
            "provenanceManifestSha256": self.plan.provenance_manifest_sha256,
            "collectorSha256": self.plan.collector_sha256,
            "snapshotSha256": "8" * 64, "tables": tables, "rowsClassified": 34,
            "activityCounts": activity,
            "paymentCounts": {"pending": 2, "matchesPriorExpiryFilter": 2},
            "transactionCounts": {key: 0 for key in stage.TRANSACTION_KEYS},
            "fullDatabaseIntegrityAudited": False, "referenceIntegrityVerified": False,
            "sharedDtoCompatibilityVerified": False, "formalPreflightPassed": False,
        }

    def facts_for(self, request):
        a = stage.Action
        facts = {"leaseHeld": True, "sameWindow": True}
        extra = {
            a.ACQUIRE_LEASE: {"exclusive": True, "replayedExecution": False},
            a.VERIFY_READINESS: {
                "hostAndRuntimeVerified": True, "provenanceVerified": True, "entryAndTlsVerified": True,
                "databaseBindingVerified": True, "maintenanceBytesAndUnitsVerified": True, "noBypassWriterRoute": True},
            a.PERSIST_STOP_INTENT: {"intentDurable": True, "planSha256": request.plan_sha256},
            a.CLAIM_STOP_ONCE: {"claimConsumedDurably": True, "firstUse": True, "intentDurable": True},
            a.CLOSE_ENTRY: {"entryClosed": True, "allBusinessIngressDenied": True},
            a.STOP_MAINTENANCE: {"entryClosed": True, "timerStoppedAndDisabled": True, "maintenanceProcesses": 0},
            a.STOP_OLD_RUNTIME: {"entryClosed": True, "timerStoppedAndDisabled": True,
                                 "oldRuntimeStopped": True, "oldDatabaseContainerAbsent": True},
            a.VERIFY_WRITERS_STOPPED: {"entryClosed": True, "timerStoppedAndDisabled": True,
                "maintenanceProcesses": 0, "runtimeWriterProcesses": 0, "unknownVolumeUsers": 0,
                "unknownNetworkPeers": 0, "inFlightWriters": 0, "allKnownWritersStopped": True,
                "volumeAndNetworkOwnershipVerified": True},
            a.TAKE_OVER_DATABASE: {"exclusiveVolumeOwnership": True, "databaseIdentityVerified": True,
                "isolatedNamespace": True, "businessWritersAbsent": True, "barrierContinuouslyVerified": True,
                "sourceDatabaseRestored": False, "schemaChanged": False, "maintenanceContainerId": self.container_id},
            a.OBSERVE_FRESH_V4: self.scan_facts(),
            a.CREATE_ENCRYPTED_BACKUP: {"encrypted": True, "durable": True, "upgrade": False,
                "allTablesEnumerated": True, "barrierContinuouslyVerified": True,
                "maintenanceContainerId": self.container_id, "backupProfileSha256": self.plan.backup_profile_sha256,
                "ciphertextSha256": "9" * 64, "ciphertextBytes": 1024, "fingerprints": self.fingerprints},
            a.REHEARSE_ISOLATED_RESTORE: {"networkIsolated": True, "separateTemporaryVolume": True,
                "sourceVolumeMounted": False, "sourceDatabaseRestored": False, "allTablesEnumerated": True,
                "schemaChanged": False, "upgrade": False, "barrierContinuouslyVerified": True,
                "ciphertextSha256": "9" * 64, "fingerprints": self.fingerprints},
            a.CLEANUP_RESTORE: {"restoreContainersAbsent": True, "restoreNamespacesAbsent": True,
                "temporaryVolumesAbsent": True, "temporaryPlaintextAbsent": True, "backupPreserved": True,
                "barrierContinuouslyVerified": True, "sourceBindingRechecked": True,
                "maintenanceContainerId": self.container_id, "sourceFingerprints": self.fingerprints},
            a.RETURN_DATABASE_VOLUME: {"maintenanceDatabaseStopped": True, "maintenanceContainerAbsent": True,
                "sourceVolumeReleased": True, "noVolumeUsers": True, "entryClosed": True,
                "timerStoppedAndDisabled": True, "allWritersStopped": True, "backupPreserved": True},
            a.PERSIST_STAGE_RESULT: {"resultDurable": True, "stage": "backup-ready-writers-stopped",
                "entryClosed": True, "timerStoppedAndDisabled": True, "allWritersStopped": True,
                "sourceVolumeReleased": True, "backupPreserved": True, "leaseRetained": True},
        }[request.action]
        facts.update(copy.deepcopy(extra))
        return facts

    def perform(self, request):
        self.requests.append(request)
        if request.action is stage.Action.ACQUIRE_LEASE:
            if request.stop_claim_id in self.state["consumed_claims"]:
                raise RuntimeError("synthetic consumed claim is not replayable")
            if request.lease_id in self.state["lease_owners"]:
                raise RuntimeError("synthetic lease is already held; no implicit resume")
            self.state["lease_owners"][request.lease_id] = (request.execution_id, request.window_id)
        if request.action is stage.Action.PERSIST_STOP_INTENT:
            if request.stop_claim_id in self.state["intents"]:
                raise RuntimeError("synthetic durable intent cannot be overwritten")
            self.state["intents"][request.stop_claim_id] = request.plan_sha256
        if request.action is stage.Action.CLAIM_STOP_ONCE:
            if request.stop_claim_id in self.state["consumed_claims"]:
                raise RuntimeError("synthetic consumed claim is not replayable")
            if self.state["intents"].get(request.stop_claim_id) != request.plan_sha256:
                raise RuntimeError("synthetic durable intent missing")
            self.state["consumed_claims"].add(request.stop_claim_id)
        return stage.Proof(request, self.clock_ns(), self.facts_for(request))
