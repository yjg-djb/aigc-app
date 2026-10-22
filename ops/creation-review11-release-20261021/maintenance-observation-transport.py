"""Fixed R11 v4 observation against an already contained maintenance database.

This is a query/validation integration module, not a stop/takeover controller or
server CLI. The caller must supply the reviewed DatabaseBoundary/VerifiedOwned,
the original descriptor-holding Snapshot, and a real lease/window guard. It
never pretends that the removed old DB container still has its old binding.

The original v4 SQL, DB identity/catalog/ledger validation, projection validation
and isolated old/new workers are reused without weakening their checks. Private
rows travel only through bounded memory pipes; only aggregate results return.
"""

from __future__ import annotations

import ast
import base64
import copy
from dataclasses import dataclass
import hashlib
import re
import sys
import time
import types


V4_BYTES = 378913
V4_SHA256 = "043c289bb4695be198dff7bf26d0dfb99208cb51803cab84af8f6666b21ff1ba"
SCOPE = "review11-added-process-execution-contract-v1"
HEX = re.compile(r"[0-9a-f]{64}\Z")
TOKEN = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{7,127}\Z")
OLD_STOPPED_TEMPLATE = "bdef42c9662ff672a778abe4946ff25aa9f1a5fe4f30012e078b40da5d8be6e6"
NEW_STOPPED_TEMPLATE = "dee81e8dcc22b6c51176e694ef005d33f9507d861aae9d2b7903ff2fa445e64e"


class ObservationRefused(ValueError):
    pass


def require(condition, code):
    if condition is not True:
        raise ObservationRefused("REVIEW11_MAINTENANCE_OBSERVATION_" + code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


@dataclass(frozen=True)
class ObservationContext:
    execution_id: str
    lease_id: str
    window_id: str
    scope_sha256: str
    request_nonce: str
    issued_ns: int
    deadline_ns: int

    def validate(self):
        for key in ("execution_id", "lease_id", "window_id"):
            require(type(getattr(self, key)) is str and TOKEN.fullmatch(getattr(self, key)) is not None, "CONTEXT")
        require(all(type(value) is str and HEX.fullmatch(value) is not None
                    for value in (self.scope_sha256, self.request_nonce)), "CONTEXT")
        require(type(self.issued_ns) is int and type(self.deadline_ns) is int
                and 0 <= self.issued_ns < self.deadline_ns
                and self.deadline_ns - self.issued_ns <= 1_800_000_000_000, "CONTEXT_WINDOW")


def _module(raw, name):
    value = types.ModuleType(name)
    sys.modules[name] = value
    exec(compile(raw, "sealed-maintenance-observation-component", "exec"), value.__dict__)
    return value


def load_v4(sealed_raw):
    """Authenticate the complete delivered v4 before evaluating literal PACK."""
    require(type(sealed_raw) is bytes and len(sealed_raw) == V4_BYTES and sha(sealed_raw) == V4_SHA256,
            "V4_PACKAGE_CHANGED")
    candidates = [node.value for node in ast.parse(sealed_raw).body
                  if isinstance(node, ast.Assign)
                  and any(isinstance(target, ast.Name) and target.id == "PACK" for target in node.targets)]
    require(len(candidates) == 1, "V4_PACKAGE_SHAPE")
    pack = ast.literal_eval(candidates[0])
    require(type(pack) is dict and set(pack) == {"format", "toolCommit", "files", "workerPaths"}
            and pack["format"] == "ido-review11-process-package-v2"
            and type(pack["files"]) is dict and len(pack["files"]) == 19, "V4_PACKAGE_SHAPE")
    sources = {}
    for name, item in pack["files"].items():
        require(type(item) is dict and set(item) == {"bytes", "sha256", "data", "source"}, "V4_SOURCE")
        raw = base64.b64decode(item["data"], validate=True)
        require(len(raw) == item["bytes"] and sha(raw) == item["sha256"], "V4_SOURCE")
        sources[name] = raw
    require(type(pack["workerPaths"]) is dict and len(pack["workerPaths"]) == 13, "V4_WORKER_PATHS")
    return sources, pack["workerPaths"], pack["toolCommit"]


class _Guard:
    def __init__(self, owner):
        self.owner = owner

    def verify(self):
        self.owner._guard()

    def __getattr__(self, name):
        # The original no_config()/Snapshot directory checks remain in use.
        return getattr(self.owner.file_snapshot, name)


class MaintenanceObservation:
    """One-use synchronous v4 observation with the stopped-runtime binding.

    file_snapshot must be a NEW original v4 Snapshot opened after supervisor stop
    completed and its stopped-state journal was committed. Recovery after the
    candidate stopped explicitly selects NEW_STOPPED_TEMPLATE and opens a new
    Snapshot. Only the owner-state template selector changes; the authenticated
    old parent files, maintenance database template, SQL and worker pins remain
    the same. A pre-stop Snapshot
    has old inode/content pins and must fail when the journal is replaced; never
    reset or relax those pins to make a stale Snapshot usable.
    """

    def __init__(self, sealed_v4, boundary, owned, file_snapshot, context,
                 lease_window_guard, *, clock_ns=time.monotonic_ns,
                 stopped_template_sha256=OLD_STOPPED_TEMPLATE):
        try:
            self._initialize(sealed_v4, boundary, owned, file_snapshot, context,
                             lease_window_guard, clock_ns=clock_ns,
                             stopped_template_sha256=stopped_template_sha256)
        except BaseException:
            raise ObservationRefused("REVIEW11_MAINTENANCE_OBSERVATION_INITIALIZATION_REFUSED") from None

    def _initialize(self, sealed_v4, boundary, owned, file_snapshot, context,
                    lease_window_guard, *, clock_ns, stopped_template_sha256):
        require(type(context) is ObservationContext, "CONTEXT")
        context.validate()
        require(callable(lease_window_guard) and callable(clock_ns), "GUARD")
        self.context, self.boundary, self.owned = context, boundary, owned
        self.file_snapshot, self.lease_window_guard, self.clock_ns = file_snapshot, lease_window_guard, clock_ns
        self.guard = _Guard(self)
        self._used = False
        self._pending = None
        self._last_clock = context.issued_ns
        require(type(stopped_template_sha256) is str and stopped_template_sha256 in
                (OLD_STOPPED_TEMPLATE, NEW_STOPPED_TEMPLATE), "STOPPED_TEMPLATE")
        self._stopped_template_sha256 = stopped_template_sha256
        self._stopped_template_pin = stopped_template_sha256
        sources, paths, self.tool_commit = load_v4(sealed_v4)
        suffix = str(id(self))
        self.gates = _module(sources["release-database-gates.py"], "maintenance_gates_" + suffix)
        require(len(sources["base-v2.py"]) == self.gates.BASE_BYTES
                and sha(sources["base-v2.py"]) == self.gates.BASE_SHA, "BASE_SOURCE")
        self.ns = _module(sources["base-v2.py"], "maintenance_base_" + suffix).__dict__
        require(self.ns["TEMPLATE_SHA"] == OLD_STOPPED_TEMPLATE, "PARENT_TEMPLATE_SOURCE")
        self.projection = _module(sources["process-snapshot-query.py"], "maintenance_projection_" + suffix)
        self.collector = _module(sources["process-database-observation.py"], "maintenance_collector_" + suffix)
        self.transport = _module(sources["process-worker-transport.py"], "maintenance_worker_" + suffix)
        self.bundle = {path: sources[key] for path, key in paths.items()}
        self.transport.SOURCE_PINS = {path: {"bytes": len(raw), "sha256": sha(raw)}
                                      for path, raw in self.bundle.items()}
        self._base_validate = self.ns["validate_result"]
        self._host_run = self.ns["run"]
        self.ns["run"] = self._guarded_run
        # gates.configure still owns the exact activity/payment/transaction SQL
        # merge and blocker derivation. Only its lower-level host binding changes.
        self.ns["collect"] = self._collect_maintenance_base
        self.gates.configure(self.ns)
        self.expected_sha256 = sha(self.ns["canonical"](self.ns["EXPECTED"]))
        self.projection_sql = self.projection.build_projection_sql()
        self.sql = self.collector.combined_sql(self.ns["sql_for"](self.ns["EXPECTED"]), self.projection_sql)
        self._query_sha256 = sha(self.sql)
        require(owned.boundary is boundary and owned.lifecycle == "running", "OWNERSHIP_HANDLE")
        now = self.clock_ns()
        require(type(now) is int and self._last_clock <= now < self.context.deadline_ns, "WINDOW_EXPIRED")
        self._last_clock = now
        require(self.lease_window_guard(self.context) is True, "LEASE_WINDOW")
        self._source = copy.deepcopy(owned.source("app-db"))
        require(type(self._source) is dict
                and set(self._source) == {"containerId", "image", "user", "database", "volume"}, "MAINTENANCE_SOURCE")
        require(type(self._source["containerId"]) is str and HEX.fullmatch(self._source["containerId"]) is not None
                and self._source["image"] == self.ns["DB_IMAGE"]
                and self._source["user"] == "postgres"
                and self._source["database"] == self.ns["DATABASE"]
                and self._source["volume"] == self.ns["name"]("app-db"), "MAINTENANCE_SOURCE")
        self._source_sha256 = sha(self.ns["canonical"](self._source))
        self._query_args = ("exec", "-i", "--user", "postgres", self._source["containerId"], "psql", "-X",
                "--no-password", "-h", "/var/run/postgresql", "-p", "5432", "-U", "postgres",
                "-d", self.ns["DATABASE"], "-qAt", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=sqlstate")
        runtime = boundary.runtime
        require(runtime.execution_id == context.execution_id and runtime.scope_sha256 == context.scope_sha256
                and runtime.template_sha256 == self.ns["TEMPLATE_SHA"], "RUNTIME_BINDING")
        self._runtime_binding = (runtime.execution_id, runtime.scope_sha256, runtime.template_sha256, runtime.launcher_sha256)
        self._binding_sha = sha(self.ns["canonical"]({
            "source": self._source, "executionId": context.execution_id, "scopeSha256": context.scope_sha256,
            "leaseId": context.lease_id, "windowId": context.window_id,
            "templateSha256": runtime.template_sha256, "launcherSha256": runtime.launcher_sha256,
            "stoppedTemplateSha256": self._stopped_template_sha256,
        }))

    def _guard(self):
        require(self._stopped_template_sha256 == self._stopped_template_pin
                and self._stopped_template_pin in (OLD_STOPPED_TEMPLATE, NEW_STOPPED_TEMPLATE), "STOPPED_TEMPLATE_CHANGED")
        require(self.owned.boundary is self.boundary and self.owned.lifecycle == "running", "OWNERSHIP_HANDLE")
        now = self.clock_ns()
        require(type(now) is int and self._last_clock <= now < self.context.deadline_ns, "WINDOW_EXPIRED")
        self._last_clock = now
        require(self.lease_window_guard(self.context) is True, "LEASE_WINDOW")
        require(self.owned.boundary is self.boundary and self.owned.lifecycle == "running", "OWNERSHIP_HANDLE")
        self.file_snapshot.verify()
        require(self.owned.recheck() is True, "CONTAINMENT")
        require(sha(self.ns["canonical"](self._source)) == self._source_sha256
                and self.owned.source("app-db") == self._source, "SOURCE_CHANGED")
        runtime = self.boundary.runtime
        require(runtime.execution_id == self.context.execution_id and runtime.scope_sha256 == self.context.scope_sha256
                and runtime.template_sha256 == self.ns["TEMPLATE_SHA"]
                and (runtime.execution_id, runtime.scope_sha256, runtime.template_sha256, runtime.launcher_sha256)
                == self._runtime_binding, "RUNTIME_BINDING")
        require(self.lease_window_guard(self.context) is True, "LEASE_WINDOW")
        after = self.clock_ns()
        require(type(after) is int and now <= after < self.context.deadline_ns, "WINDOW_EXPIRED")
        require(self.owned.boundary is self.boundary and self.owned.lifecycle == "running"
                and (self.boundary.runtime.execution_id, self.boundary.runtime.scope_sha256,
                     self.boundary.runtime.template_sha256, self.boundary.runtime.launcher_sha256)
                == self._runtime_binding, "OWNERSHIP_HANDLE")
        self._last_clock = after

    def _guarded_run(self, guard, args, data=b"", timeout=20, limit=131072):
        require(guard is self.guard, "GUARD_IDENTITY")
        require(type(args) is list and bool(args) and all(type(arg) is str for arg in args), "COMMAND_SCOPE")
        held_args = tuple(args)
        if held_args[0] == "exec":
            require(held_args == self._query_args and type(data) is bytes and len(data) <= 131072
                    and sha(data) == self._query_sha256 and timeout == 20
                    and limit == self.collector.MAX_OUTPUT, "QUERY_CHANGED")
        else:
            require(data == b"", "COMMAND_INPUT")
        self._guard()
        require(tuple(args) == held_args, "COMMAND_CHANGED")
        try:
            result = self._host_run(guard, args, data, timeout=timeout, limit=limit)
        except BaseException:
            raise ObservationRefused("REVIEW11_MAINTENANCE_OBSERVATION_COMMAND_FAILED") from None
        self._guard()
        return result

    def _parent_and_stopped_state(self):
        ns = self.ns
        manifest_raw, template_raw, state_raw = (self.file_snapshot.read(ns[key]) for key in ("MANIFEST", "TEMPLATE", "STATE"))
        require(sha(manifest_raw) == ns["PARENT_SHA"] and sha(template_raw) == ns["TEMPLATE_SHA"], "PARENT_FILES")
        manifest, template, state = (ns["decode"](raw) for raw in (manifest_raw, template_raw, state_raw))
        require(manifest["files"]["runtime/linux-runtime-template.json"]
                == {"bytes": len(template_raw), "sha256": ns["TEMPLATE_SHA"]}
                and manifest["newTemplateSha256"] == ns["TEMPLATE_SHA"], "PARENT_TEMPLATE")
        require(set(state) == {"format", "executionId", "authoritySha256", "runtimeTemplateSha256",
                               "revision", "status", "resources", "pending"}, "STOPPED_STATE")
        require(state["format"] == "ido-linux-supervisor-state-v1" and state["executionId"] == ns["ID"]
                and state["authoritySha256"] == ns["AUTHORITY"]
                and state["runtimeTemplateSha256"] == self._stopped_template_sha256
                and type(state["revision"]) is int and state["revision"] >= 0
                and state["status"] == "stopped" and state["pending"] is None
                and state["resources"] == {"container": {}, "network": {},
                    "volume": {role: ns["name"](role) for role in ("app-db", "identity-db")}}, "STOPPED_STATE")
        require(template["compose"]["services"]["app-db"]["image"] == self._source["image"]
                and template["volumes"]["app-db"]["name"] == self._source["volume"], "TEMPLATE_SOURCE")
        return state_raw, state

    def _collect_maintenance_base(self, snapshot, docker_unused, expected):
        require(snapshot is self.guard and docker_unused is None and self._pending is None, "ENTRY_SCOPE")
        require(sha(self.ns["canonical"](expected)) == self.expected_sha256, "EXPECTED_CHANGED")
        state_raw, state = self._parent_and_stopped_state()
        self._guard()
        args = list(self._query_args)
        raw = self._guarded_run(self.guard, args, self.sql, timeout=20, limit=self.collector.MAX_OUTPUT)
        require(type(raw) is bytes and len(raw) <= self.collector.MAX_OUTPUT, "QUERY_OUTPUT")
        outer = self.ns["decode"](raw)
        require(type(outer) is dict and set(outer) == {"base", "process"}, "QUERY_SHAPE")
        base_raw = self.ns["canonical"](outer["base"])
        require(len(base_raw) <= 131072, "BASE_OUTPUT")
        # Unchanged v2 validator checks the original DB system_identifier/OID,
        # database name, postgres role, readonly RR txn, full pinned ledger/catalogs.
        activity, timestamp = self._base_validate(base_raw, expected)
        require(len(self.ns["canonical"](outer["process"])) <= self.collector.MAX_PROCESS, "PROJECTION_OUTPUT")
        selected = self.projection.validate_projection_result(outer["process"])
        self._pending = (selected, sha(self.ns["canonical"](selected)))
        self._guard()
        after_raw, _ = self._parent_and_stopped_state()
        require(after_raw == state_raw, "STOPPED_STATE_CHANGED")
        return {
            "format": "ido-review11-maintenance-database-base-v1", "status": "maintenance-database-observed",
            "sourceCommit": self.ns["SOURCE"], "observedSnapshotTimeUtc": timestamp,
            "parentManifestSha256": self.ns["PARENT_SHA"], "parentTemplateSha256": self.ns["TEMPLATE_SHA"],
            "ownerStateSha256": sha(state_raw), "ownerStateRevision": state["revision"],
            "databaseBindingSha256": self._binding_sha, "databaseImage": self.ns["DB_IMAGE"],
            "expectedInputsSha256": self.expected_sha256,
            "sourcePinsSha256": sha(self.ns["canonical"](expected["sourcePins"])),
            "ledger": {"matched": True, "entries": len(expected["ledger"]), "head": self.ns["SCHEMA"], "sha256": expected["ledgerSha256"]},
            "catalogs": {name: {"matched": True, "tables": len(item["expected"]["tables"]), "sha256": item["catalogSha256"]}
                         for name, item in expected["catalogs"].items()},
            "activityCounts": activity, "activitySqlSha256": expected["activitySqlSha256"],
            "singleReadOnlyTransaction": True, "fileAndDatabaseBindingsStableDuringObservation": True,
            "additionalBusinessCatalogsVerified": False, "rollbackCompatibilityVerified": False,
            "credentialsDecrypted": False, "rawRuntimeConfigurationEmitted": False,
            "rawDatabaseRowsEmitted": False, "filesWritten": 0, "databaseWrites": 0,
            "servicesChanged": False, "imagesBuilt": 0, "paidCalls": 0, "rolloutReady": False,
        }

    def observe(self):
        require(not self._used, "ALREADY_ATTEMPTED")
        self._used = True  # A failed/ambiguous query is never repeated by this object.
        try:
            self._guard()
            result = self.ns["collect"](self.guard, None, self.ns["EXPECTED"])
            require(self._pending is not None, "QUERY_MISSING")
            selected, snapshot_sha = self._pending
            worker = self.transport.WorkerTransport(self.ns, self.guard, self.bundle)
            answer = worker.classify(selected)
            require(sha(self.ns["canonical"](selected)) == snapshot_sha, "SNAPSHOT_CHANGED")
            scan = self.collector.checked_report(answer, selected, snapshot_sha)
            self._guard()
            state_raw, _ = self._parent_and_stopped_state()
            require(sha(state_raw) == result["ownerStateSha256"], "STOPPED_STATE_CHANGED")
            for key, code in (("incompatibleRows", "PROCESS_INCOMPATIBLE"), ("unknownRows", "PROCESS_UNKNOWN")):
                if scan[key]:
                    result["blockerCodes"].append(code)
            result.update(
                format="ido-review11-maintenance-process-observation-v1",
                status="creation-review11-maintenance-process-observed", partialScope=SCOPE,
                processScan=scan, blockingCountsPresent=bool(result["blockerCodes"]),
                processDatabaseEnumerationVerified=True, processNecessaryCatalogVerified=True,
                processModuleSourcesVerified=True, processSourceProof={key: True for key in self.collector.PROOF_KEYS},
                addedProcessScope=SCOPE, addedProcessScopeCompleteAtSnapshot=True,
                addedProcessRollbackCompatibleOnlyAtSnapshot=not scan["processBlockersPresent"],
                allProcessStatusesIncluded=True, databaseSnapshotCoversProcessInputs=True,
                fileAndDatabaseBindingsRecheckedAfterClassification=True,
                maintenanceBindingVerifiedBeforeAndAfter=True,
                executionId=self.context.execution_id, leaseId=self.context.lease_id, windowId=self.context.window_id,
                requestNonce=self.context.request_nonce, scopeSha256=self.context.scope_sha256,
                stoppedTemplateSha256=self._stopped_template_sha256,
                maintenanceContainerId=self._source["containerId"], collectorSha256=V4_SHA256,
                processSqlSources={"baseQuerySha256": self.collector.BASE_QUERY_SHA,
                    "projectionQuerySha256": sha(self.projection_sql.encode()), "combinedQuerySha256": sha(self.sql)},
                referenceIntegrityVerified=False, fullDatabaseIntegrityAudited=False,
                formalPreflightPassed=False, rolloutReady=False,
                writerBarrierEstablished=False, liveStopControllerIntegrated=False,
                unverifiedGates=["WRITER_BARRIER", "CONTROLLER_INTEGRATION", "ENCRYPTED_BACKUP_AND_RESTORE", "FORMAL_PREFLIGHT"],
            )
            # This module validates containment callbacks and DB observations;
            # it never upgrades them to a release authorization or full audit.
            self._guard()
            return result
        except BaseException:
            raise ObservationRefused("REVIEW11_MAINTENANCE_OBSERVATION_REFUSED") from None
        finally:
            self._pending = None


if __name__ == "__main__":
    raise SystemExit("REVIEW11_MAINTENANCE_OBSERVATION_MODULE_ONLY_NO_SERVER_CLI")
