"""Review 11 stopped-writer/backup stage, for synthetic adapters ONLY.

This is a locally testable ordering contract, not a server controller. There is
no production adapter, CLI, subprocess, database connection or recovery action.
The live v4 collector cannot run unchanged after supervisor.stop removes its DB
container; an authenticated maintenance-DB transport is still unimplemented.

Proofs are adapter assertions, not cryptographic attestations. The digest chain
detects accidental receipt substitution; it does not authenticate a dishonest
adapter. A future production adapter and its takeover transport require separate
implementation and review. Success here proves no live writer barrier.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from enum import Enum
import hashlib
import json
import re
import secrets
from typing import Mapping, Protocol


SCOPE = "review11-added-process-execution-contract-v1"
TABLES = frozenset(("product_templates", "ai_designer_turns", "ai_designer_generations",
                    "ai_generation_jobs", "ai_agent_submissions", "agent_runtime_tasks"))
ACTIVITY_KEYS = frozenset((
    "agent", "creativeCompletedWithoutConfirmedSource", "creativeDeliveryEligibleAnyScope",
    "creativeSubmissionsDispatching", "creativeSubmissionsOutcomeUnknown", "creativeSubmissionsPrepared",
    "creativeSubmissionsUnknownState", "designerGenerationIntentsPending", "designerGenerationIntentsUnknownState",
    "designerOutcomeUnknown", "designerTurnsUnknownState", "displaySubmissionsDispatching",
    "displaySubmissionsOutcomeUnknown", "displaySubmissionsPrepared", "displaySubmissionsUnknownState",
    "engineTasksUnknownState", "generationJobsUnknownState", "jobs", "pendingPayments", "personal",
    "purchaseIntentsPrepared", "purchaseIntentsUnknownState", "queries", "refundCommands", "refunds", "text",
))
TRANSACTION_KEYS = frozenset(("activeClients", "idleInTransaction", "idleInTransactionAborted", "preparedTransactions"))
HEX64 = re.compile(r"[0-9a-f]{64}\Z")
TOKEN = re.compile(r"[a-z0-9][a-z0-9-]{7,95}\Z")
ALLOWED_CODES = frozenset((
    "EVIDENCE_REFUSED", "COUNTS_SHAPE", "COUNTS_VALUE", "PLAN_SHAPE", "PLAN_BINDING",
    "PLAN_PIN", "PLAN_TABLES", "PLAN_WINDOW", "FINGERPRINT_SCOPE", "FINGERPRINT_VALUE",
    "SCAN_SNAPSHOT", "SCAN_TABLES", "SCAN_INCOMPLETE_OR_BLOCKED", "SCAN_COUNTS",
    "DATABASE_NOT_IDLE", "PAYMENT_RECONCILIATION_REQUIRED", "PRODUCTION_ADAPTER_UNAVAILABLE",
    "CLOCK", "WINDOW_EXPIRED", "NONCE_REUSE", "PROOF_BINDING", "PROOF_NOT_FRESH", "PROOF_SHAPE",
    "BARRIER_REQUIRED", "TAKEOVER_CONTAINER", "TAKEOVER_REQUIRED", "BACKUP_ARTIFACT",
    "RESTORE_FINGERPRINT_MISMATCH", "SOURCE_FINGERPRINT_CHANGED",
))


class Refused(Exception):
    """Closed reason code only; host errors must never reach output."""


class Action(str, Enum):
    ACQUIRE_LEASE = "acquire_lease"
    VERIFY_READINESS = "verify_readiness"
    PERSIST_STOP_INTENT = "persist_stop_intent"
    CLAIM_STOP_ONCE = "claim_stop_once"
    CLOSE_ENTRY = "close_entry"
    STOP_MAINTENANCE = "stop_maintenance"
    STOP_OLD_RUNTIME = "stop_old_runtime"
    VERIFY_WRITERS_STOPPED = "verify_writers_stopped"
    TAKE_OVER_DATABASE = "take_over_database"
    OBSERVE_FRESH_V4 = "observe_fresh_v4"
    CREATE_ENCRYPTED_BACKUP = "create_encrypted_backup"
    REHEARSE_ISOLATED_RESTORE = "rehearse_isolated_restore"
    CLEANUP_RESTORE = "cleanup_restore"
    RETURN_DATABASE_VOLUME = "return_database_volume"
    PERSIST_STAGE_RESULT = "persist_stage_result"


@dataclass(frozen=True)
class StagePlan:
    execution_id: str
    lease_id: str
    window_id: str
    stop_claim_id: str
    database_identity_sha256: str
    database_volume_sha256: str
    provenance_manifest_sha256: str
    collector_sha256: str
    backup_profile_sha256: str
    fingerprint_tables: tuple[str, ...]
    max_window_ns: int = 900_000_000_000


@dataclass(frozen=True)
class Request:
    action: Action
    execution_id: str
    lease_id: str
    window_id: str
    stop_claim_id: str
    plan_sha256: str
    database_identity_sha256: str
    database_volume_sha256: str
    provenance_manifest_sha256: str
    collector_sha256: str
    nonce: str
    issued_ns: int
    deadline_ns: int
    previous_proof_sha256: str
    barrier_proof_sha256: str | None
    takeover_proof_sha256: str | None


@dataclass(frozen=True)
class Proof:
    request: Request
    completed_ns: int
    facts: Mapping[str, object]


class HostAdapter(Protocol):
    # Only the synthetic development mode is accepted by this module. No actual
    # host implementation is included, and changing this string is not admission.
    kind: str

    def clock_ns(self) -> int: ...

    def perform(self, request: Request) -> Proof:
        """Perform exactly the named action and return its independently checked evidence.

        ACQUIRE_LEASE must reject another owner. PERSIST_STOP_INTENT is durable
        before CLAIM_STOP_ONCE atomically consumes it, with crash-safe replay
        rejection. The lease remains owned across all later actions and after
        successful completion. No action may reopen admission/start a writer,
        migrate, prune, change payment rows or restore over the source DB.

        STOP_MAINTENANCE stops/disables the timer and waits for its active process.
        STOP_OLD_RUNTIME must account for supervisor removal of the original DB.
        TAKE_OVER_DATABASE checks source volume exclusivity and fixed DB identity.
        OBSERVE_FRESH_V4 must query that controlled DB, not reuse an earlier receipt.
        CLEANUP_RESTORE must verify container/namespace/temporary plaintext removal.
        RETURN_DATABASE_VOLUME releases maintenance ownership without starting
        runtime, timer or any writer. A failing action must not attempt recovery.
        """
        ...


def require(condition: bool, code: str) -> None:
    if not condition:
        raise Refused(code)


def digest(value: object) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":"),
                                     allow_nan=False).encode("utf-8")).hexdigest()


def integer(value: object, minimum: int = 0) -> bool:
    return type(value) is int and value >= minimum


def sha(value: object) -> bool:
    return type(value) is str and HEX64.fullmatch(value) is not None


def exact(facts: Mapping[str, object], expected: Mapping[str, object]) -> None:
    for key, value in expected.items():
        require(key in facts and type(facts[key]) is type(value) and facts[key] == value,
                "EVIDENCE_REFUSED")


def counts(value: object, keys: frozenset[str]) -> dict[str, int]:
    require(type(value) is dict and set(value) == keys, "COUNTS_SHAPE")
    require(all(integer(item) for item in value.values()), "COUNTS_VALUE")
    return value


def validate_plan(plan: StagePlan) -> None:
    require(type(plan) is StagePlan, "PLAN_SHAPE")
    for key in ("execution_id", "lease_id", "window_id", "stop_claim_id"):
        value = getattr(plan, key)
        require(type(value) is str and TOKEN.fullmatch(value) is not None, "PLAN_BINDING")
    for key in ("database_identity_sha256", "database_volume_sha256", "provenance_manifest_sha256",
                "collector_sha256", "backup_profile_sha256"):
        require(sha(getattr(plan, key)), "PLAN_PIN")
    require(type(plan.fingerprint_tables) is tuple and 0 < len(plan.fingerprint_tables) <= 2048,
            "PLAN_TABLES")
    require(all(type(name) is str and re.fullmatch(r"[a-z_][a-z0-9_]{0,127}", name)
                for name in plan.fingerprint_tables), "PLAN_TABLES")
    require(len(set(plan.fingerprint_tables)) == len(plan.fingerprint_tables), "PLAN_TABLES")
    require(integer(plan.max_window_ns, 1) and plan.max_window_ns <= 1_800_000_000_000,
            "PLAN_WINDOW")


def fingerprints(value: object, plan: StagePlan) -> dict[str, str]:
    require(type(value) is dict and set(value) == set(plan.fingerprint_tables), "FINGERPRINT_SCOPE")
    require(all(sha(item) for item in value.values()), "FINGERPRINT_VALUE")
    return value


def validate_scan(facts: Mapping[str, object], plan: StagePlan, container_id: str) -> None:
    # Only the added-process execution scope is gated. Shared DTO / reference /
    # whole-database integrity assertions are deliberately not required here.
    exact(facts, {
        "scope": SCOPE, "collectorComplete": True, "allRetainedRowsEnumerated": True,
        "processNecessaryCatalogVerified": True, "moduleSourcesVerified": True,
        "databaseIdentityLedgerCatalogVerified": True, "bindingsRechecked": True,
        "barrierContinuouslyVerified": True, "readOnlyTransaction": True,
        "rawRowsEmitted": False, "databaseWrites": 0, "incompatibleRows": 0, "unknownRows": 0,
        "maintenanceContainerId": container_id,
        "provenanceManifestSha256": plan.provenance_manifest_sha256,
        "collectorSha256": plan.collector_sha256,
    })
    require(sha(facts.get("snapshotSha256")), "SCAN_SNAPSHOT")
    tables = facts.get("tables")
    require(type(tables) is dict and set(tables) == TABLES, "SCAN_TABLES")
    total = 0
    for table in TABLES:
        item = counts(tables[table], frozenset(("totalRows", "classifiedRows", "compatible", "absent", "unknown", "incompatible")))
        require(item["totalRows"] == item["classifiedRows"] == item["compatible"] + item["absent"]
                and item["unknown"] == item["incompatible"] == 0, "SCAN_INCOMPLETE_OR_BLOCKED")
        total += item["totalRows"]
    require(integer(facts.get("rowsClassified")) and facts["rowsClassified"] == total, "SCAN_COUNTS")
    activity = counts(facts.get("activityCounts"), ACTIVITY_KEYS)
    payment = counts(facts.get("paymentCounts"), frozenset(("pending", "matchesPriorExpiryFilter")))
    transactions = counts(facts.get("transactionCounts"), TRANSACTION_KEYS)
    require(all(value == 0 for key, value in activity.items() if key != "pendingPayments")
            and all(value == 0 for value in transactions.values()), "DATABASE_NOT_IDLE")
    require(activity["pendingPayments"] == payment["pending"] == payment["matchesPriorExpiryFilter"],
            "PAYMENT_RECONCILIATION_REQUIRED")


def run_backup_stage(plan: StagePlan, adapter: HostAdapter) -> dict[str, object]:
    """Exercise the entire stage with an injected synthetic adapter.

    No start/reopen/restore-source operation exists. From the first claim attempt,
    every exception or uncertain outcome is recovery-required. This function does
    not automatically retry, release the lease or clean up after failure: those
    actions require a separate, evidence-based recovery controller.
    """
    phase = "validate_plan"
    claim_attempted = False
    completed: list[str] = []
    last_digest = "0" * 64
    barrier_digest = None
    takeover_digest = None
    simulated_barrier = False
    source_volume_returned = False
    try:
        validate_plan(plan)
        require(adapter.kind == "synthetic", "PRODUCTION_ADAPTER_UNAVAILABLE")
        initial_ns = adapter.clock_ns()
        require(integer(initial_ns), "CLOCK")
        deadline_ns = initial_ns + plan.max_window_ns
        plan_sha = digest(asdict(plan))
        container_id = None
        backup = None
        last_completed_ns = initial_ns
        seen_nonces: set[str] = set()
        for action in Action:
            phase = action.value
            issued_ns = adapter.clock_ns()
            require(integer(issued_ns) and last_completed_ns <= issued_ns < deadline_ns, "WINDOW_EXPIRED")
            nonce = secrets.token_hex(32)
            require(nonce not in seen_nonces, "NONCE_REUSE")
            seen_nonces.add(nonce)
            request = Request(action, plan.execution_id, plan.lease_id, plan.window_id, plan.stop_claim_id,
                              plan_sha, plan.database_identity_sha256, plan.database_volume_sha256,
                              plan.provenance_manifest_sha256, plan.collector_sha256, nonce, issued_ns,
                              deadline_ns, last_digest, barrier_digest, takeover_digest)
            if action is Action.CLAIM_STOP_ONCE:
                # Set before invoking the adapter: it may consume the claim and
                # crash before returning. That claim is never replayed here.
                claim_attempted = True
            proof = adapter.perform(request)
            now_ns = adapter.clock_ns()
            require(type(proof) is Proof and proof.request == request, "PROOF_BINDING")
            require(integer(proof.completed_ns) and integer(now_ns)
                    and issued_ns <= proof.completed_ns <= now_ns < deadline_ns, "PROOF_NOT_FRESH")
            require(type(proof.facts) is dict, "PROOF_SHAPE")
            facts = proof.facts
            exact(facts, {"leaseHeld": True, "sameWindow": True})
            if action is Action.ACQUIRE_LEASE:
                exact(facts, {"exclusive": True, "replayedExecution": False})
            elif action is Action.VERIFY_READINESS:
                exact(facts, {"hostAndRuntimeVerified": True, "provenanceVerified": True,
                              "entryAndTlsVerified": True, "databaseBindingVerified": True,
                              "maintenanceBytesAndUnitsVerified": True, "noBypassWriterRoute": True})
            elif action is Action.PERSIST_STOP_INTENT:
                exact(facts, {"intentDurable": True, "planSha256": plan_sha})
            elif action is Action.CLAIM_STOP_ONCE:
                exact(facts, {"claimConsumedDurably": True, "firstUse": True, "intentDurable": True})
            elif action is Action.CLOSE_ENTRY:
                exact(facts, {"entryClosed": True, "allBusinessIngressDenied": True})
            elif action is Action.STOP_MAINTENANCE:
                exact(facts, {"entryClosed": True, "timerStoppedAndDisabled": True,
                              "maintenanceProcesses": 0})
            elif action is Action.STOP_OLD_RUNTIME:
                exact(facts, {"entryClosed": True, "timerStoppedAndDisabled": True,
                              "oldRuntimeStopped": True, "oldDatabaseContainerAbsent": True})
            elif action is Action.VERIFY_WRITERS_STOPPED:
                exact(facts, {"entryClosed": True, "timerStoppedAndDisabled": True,
                              "maintenanceProcesses": 0, "runtimeWriterProcesses": 0,
                              "unknownVolumeUsers": 0, "unknownNetworkPeers": 0,
                              "inFlightWriters": 0, "allKnownWritersStopped": True,
                              "volumeAndNetworkOwnershipVerified": True})
            elif action is Action.TAKE_OVER_DATABASE:
                require(barrier_digest is not None, "BARRIER_REQUIRED")
                exact(facts, {"exclusiveVolumeOwnership": True, "databaseIdentityVerified": True,
                              "isolatedNamespace": True, "businessWritersAbsent": True,
                              "barrierContinuouslyVerified": True, "sourceDatabaseRestored": False,
                              "schemaChanged": False})
                container_id = facts.get("maintenanceContainerId")
                require(sha(container_id), "TAKEOVER_CONTAINER")
            elif action is Action.OBSERVE_FRESH_V4:
                require(barrier_digest is not None and takeover_digest is not None, "TAKEOVER_REQUIRED")
                validate_scan(facts, plan, container_id)
            elif action is Action.CREATE_ENCRYPTED_BACKUP:
                exact(facts, {"encrypted": True, "durable": True, "upgrade": False,
                              "allTablesEnumerated": True, "barrierContinuouslyVerified": True,
                              "maintenanceContainerId": container_id,
                              "backupProfileSha256": plan.backup_profile_sha256})
                require(sha(facts.get("ciphertextSha256")) and integer(facts.get("ciphertextBytes"), 1),
                        "BACKUP_ARTIFACT")
                backup = {"ciphertextSha256": facts["ciphertextSha256"],
                          "fingerprints": dict(fingerprints(facts.get("fingerprints"), plan))}
            elif action is Action.REHEARSE_ISOLATED_RESTORE:
                exact(facts, {"networkIsolated": True, "separateTemporaryVolume": True,
                              "sourceVolumeMounted": False, "sourceDatabaseRestored": False,
                              "allTablesEnumerated": True, "schemaChanged": False, "upgrade": False,
                              "barrierContinuouslyVerified": True,
                              "ciphertextSha256": backup["ciphertextSha256"]})
                require(fingerprints(facts.get("fingerprints"), plan) == backup["fingerprints"],
                        "RESTORE_FINGERPRINT_MISMATCH")
            elif action is Action.CLEANUP_RESTORE:
                exact(facts, {"restoreContainersAbsent": True, "restoreNamespacesAbsent": True,
                              "temporaryVolumesAbsent": True, "temporaryPlaintextAbsent": True,
                              "backupPreserved": True, "barrierContinuouslyVerified": True,
                              "sourceBindingRechecked": True, "maintenanceContainerId": container_id})
                require(fingerprints(facts.get("sourceFingerprints"), plan) == backup["fingerprints"],
                        "SOURCE_FINGERPRINT_CHANGED")
            elif action is Action.RETURN_DATABASE_VOLUME:
                exact(facts, {"maintenanceDatabaseStopped": True, "maintenanceContainerAbsent": True,
                              "sourceVolumeReleased": True, "noVolumeUsers": True,
                              "entryClosed": True, "timerStoppedAndDisabled": True,
                              "allWritersStopped": True, "backupPreserved": True})
            elif action is Action.PERSIST_STAGE_RESULT:
                exact(facts, {"resultDurable": True, "stage": "backup-ready-writers-stopped",
                              "entryClosed": True, "timerStoppedAndDisabled": True,
                              "allWritersStopped": True, "sourceVolumeReleased": True,
                              "backupPreserved": True, "leaseRetained": True})
            last_completed_ns = proof.completed_ns
            last_digest = digest(asdict(proof))
            completed.append(action.value)
            if action is Action.VERIFY_WRITERS_STOPPED:
                barrier_digest = last_digest
                simulated_barrier = True
            if action is Action.TAKE_OVER_DATABASE:
                takeover_digest = last_digest
            if action is Action.RETURN_DATABASE_VOLUME:
                source_volume_returned = True
        status, code = "synthetic-stage-complete", None
    except BaseException as error:
        # Interrupts may arrive after an action took effect but before its
        # receipt returned. Return the same closed failure state, never retry.
        status = "recovery-required" if claim_attempted else "preparation-refused"
        candidate = error.args[0] if type(error) is Refused and len(error.args) == 1 else None
        code = candidate if type(candidate) is str and candidate in ALLOWED_CODES else "ADAPTER_OR_VALIDATION_FAILED"
    return {
        "format": "ido-review11-cutover-backup-stage-local-v1", "status": status,
        "code": code, "phase": phase, "completedActions": completed,
        "stopClaimAttempted": claim_attempted, "simulatedWriterBarrierPreviouslyVerified": simulated_barrier,
        "simulatedSourceVolumeReturnPreviouslyVerified": source_volume_returned,
        "simulatedCurrentWritersStopped": True if status == "synthetic-stage-complete" else None,
        "lastProofSha256": last_digest, "automaticRetry": False,
        "automaticRecoveryAttempted": False, "oldRuntimeReopened": False,
        "productionAdapterAvailable": False, "liveWriterBarrierEstablished": False,
        "liveBackupVerified": False, "formalPreflightPassed": False,
        "rolloutReady": False,
    }


if __name__ == "__main__":
    raise SystemExit("REVIEW11_LOCAL_MODULE_ONLY_PRODUCTION_ADAPTER_UNAVAILABLE")
