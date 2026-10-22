"""Actual sealed v4 validators/transport, synthetic host files and Docker I/O.

No server, PostgreSQL or Docker command is executed. Three fixture public file
pins are substituted solely to test file validation without reading private live
runtime. SQL and all 19 v4 source blobs remain the actual delivered bytes. The
real WorkerTransport validates its three-mode protocol; worker CPU/subprocess
execution is simulated and is not claimed as an old/new parser test here.
"""

import base64
import copy
from dataclasses import replace
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import sys
import types
import unittest


HERE = Path(__file__).resolve().parent
REPO = Path(os.environ.get("REVIEW11_TEST_REPO", str(HERE.parents[1]))).resolve()
SEALED = REPO / "deliverables/creation-review11-release-20261022-process-observation-v4/creation-review11-process-observation-v4.py"
spec = importlib.util.spec_from_file_location("maintenance_observation_under_test", HERE / "maintenance-observation-transport.py")
m = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = m
spec.loader.exec_module(m)


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()


def projection_result(q):
    tables = {**q.TABLES, q.BINDING: ("generation_id", (("agent", "text"),))}
    return {
        "format": "ido-review11-process-query-v1", "status": "complete",
        "reason": "PROCESS_SNAPSHOT_COMPLETE", "scope": "six-table-process-projections",
        "allStatusesIncluded": True, "transactionReadOnlyVerified": True,
        "writerBarrierEstablished": False, "wholeDatabaseCompatibilityVerified": False, "rolloutReady": False,
        "catalog": {"verified": True, "roleBypassesRls": True, "bindingForeignKeyVerified": True,
            "tables": [{"table": name, "kind": "r", "persistence": "p", "rlsEnabled": True,
                        "rlsForced": False, "tableMatches": True, "primaryKeyVerified": True} for name in sorted(tables)],
            "columns": [{"table": name, "column": column, "expectedType": typ, "actualType": typ,
                         "notNull": True, "matches": True}
                        for name, column, typ in sorted((name, column, typ)
                            for name, (key, fields) in tables.items() for column, typ in ((key, "uuid"), *fields))]},
        "enumeration": {name: {"totalRows": 0, "selectedRows": 0} for name in q.TABLES},
        "snapshot": {"format": "ido-review11-process-snapshot-v1",
                     "tables": {name: {"totalRows": 0, "rows": []} for name in q.TABLES}},
        "limits": {"maxRows": q.MAX_ROWS, "sentinelLimit": q.MAX_ROWS + 1,
            "maxRowBytes": q.MAX_ROW_BYTES, "maxProjectedBytes": q.MAX_TOTAL_BYTES,
            "maxOutputBytes": q.MAX_OUTPUT_BYTES, "serializedUpperBound": 4096, "storageUpperBound": 4096,
            "storageMaxRowBytes": 0, "storageOversizedRows": 0, "storageTotalExceeded": False,
            "serializedMaxRowBytes": 0, "serializedOversizedRows": 0, "serializedTotalExceeded": False},
    }


class Files:
    def __init__(self):
        self.values = {}
        self.verifications = 0
        self.fail = False

    def read(self, path):
        return self.values[path]

    def verify(self):
        self.verifications += 1
        if self.fail:
            raise RuntimeError("PRIVATE_FILE_SENTINEL")


class Owned:
    def __init__(self):
        self.checks = 0
        self.fail = False
        self.value = {"containerId": "a" * 64,
            "image": "sha256:77cd1f6423f3d87f6e237aaaef44684bca94fa95c71f000aac945cb64dec6d0b",
            "user": "postgres", "database": "ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867",
            "volume": "ido-mobile-candidate-v1-34bcd68236c945dcaa6c181b1d505867-app-db"}

    def source(self, role):
        assert role == "app-db"
        return copy.deepcopy(self.value)

    def recheck(self):
        self.checks += 1
        if self.fail:
            raise RuntimeError("PRIVATE_CONTAINMENT_SENTINEL")
        return True


class Fixture:
    def __init__(self):
        self.time = 100
        self.lease_valid = True
        self.files, self.owned = Files(), Owned()
        self.context = m.ObservationContext("1" * 32, "lease-cutover-001", "window-cutover-001",
                                            "2" * 64, "3" * 64, 0, 10**12)
        runtime = types.SimpleNamespace(execution_id=self.context.execution_id, scope_sha256=self.context.scope_sha256,
            template_sha256="bdef42c9662ff672a778abe4946ff25aa9f1a5fe4f30012e078b40da5d8be6e6",
            launcher_sha256="4" * 64)
        self.boundary = types.SimpleNamespace(runtime=runtime)
        self.owned.boundary = self.boundary
        self.owned.lifecycle = "running"
        self.collector = m.MaintenanceObservation(SEALED.read_bytes(), self.boundary, self.owned,
            self.files, self.context, self.lease_guard, clock_ns=self.clock)
        ns = self.collector.ns
        template = {"compose": {"services": {"app-db": {"image": ns["DB_IMAGE"]}}},
                    "volumes": {"app-db": {"name": ns["name"]("app-db")}}}
        template_raw = canonical(template)
        ns["TEMPLATE_SHA"] = hashlib.sha256(template_raw).hexdigest()
        runtime.template_sha256 = ns["TEMPLATE_SHA"]
        self.collector._runtime_binding = (runtime.execution_id, runtime.scope_sha256, runtime.template_sha256, runtime.launcher_sha256)
        manifest = {"files": {"runtime/linux-runtime-template.json": {"bytes": len(template_raw), "sha256": ns["TEMPLATE_SHA"]}},
                    "newTemplateSha256": ns["TEMPLATE_SHA"]}
        manifest_raw = canonical(manifest)
        ns["PARENT_SHA"] = hashlib.sha256(manifest_raw).hexdigest()
        self.state = {"format": "ido-linux-supervisor-state-v1", "executionId": ns["ID"],
            "authoritySha256": ns["AUTHORITY"], "runtimeTemplateSha256": ns["TEMPLATE_SHA"],
            "revision": 99, "status": "stopped", "pending": None,
            "resources": {"container": {}, "network": {},
                          "volume": {role: ns["name"](role) for role in ("app-db", "identity-db")}}}
        self.files.values.update({ns["MANIFEST"]: manifest_raw, ns["TEMPLATE"]: template_raw, ns["STATE"]: canonical(self.state)})
        expected = ns["EXPECTED"]
        self.outer = {"base": {
            "identity": {"database": ns["DATABASE"], "systemIdentifier": "7683155203019587622", "databaseOid": "16384",
                "currentUser": "postgres", "sessionUser": "postgres", "readOnly": "on", "isolation": "repeatable read",
                "rowSecurity": "off", "superuser": "on", "inRecovery": False},
            "ledger": copy.deepcopy(expected["ledger"]),
            "recommendation": copy.deepcopy(expected["catalogs"]["recommendation"]["expected"]),
            "viewingHistory": copy.deepcopy(expected["catalogs"]["viewingHistory"]["expected"]),
            "activity": dict.fromkeys(expected["activityKeys"], 0), "snapshotTime": "2026-10-22T12:00:00.000001Z"},
            "process": projection_result(self.collector.projection)}
        self.calls, self.workers, self.started, self.removed = [], {}, [], []
        self.after_query = None
        self.after_scan = None
        self.classification = None
        self.fail_remove = False
        self.query_count = 0
        self.collector._host_run = self.run
        self.collector.transport.bounded_start = self.bounded_start

    def clock(self):
        self.time += 1
        return self.time

    def lease_guard(self, context):
        assert context is self.context
        return self.lease_valid

    def update_state(self):
        self.files.values[self.collector.ns["STATE"]] = canonical(self.state)

    def run(self, guard, args, data=b"", timeout=20, limit=131072):
        assert guard is self.collector.guard and timeout == 20
        self.calls.append(args[:])
        if args[0] == "exec":
            self.query_count += 1
            assert args == ["exec", "-i", "--user", "postgres", self.owned.value["containerId"],
                "psql", "-X", "--no-password", "-h", "/var/run/postgresql", "-p", "5432", "-U", "postgres",
                "-d", self.collector.ns["DATABASE"], "-qAt", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=sqlstate"]
            assert data == self.collector.sql and limit == 20 * 1024 * 1024
            result = canonical(self.outer)
            if self.after_query:
                self.after_query()
            return result
        assert data == b""
        if args[0] == "create":
            assert "--pull=never" in args and "--read-only" in args
            assert args[args.index("--network") + 1] == "none"
            assert args[args.index("--log-driver") + 1] == "none"
            identifier = f"{len(self.workers) + 1:064x}"
            entry = args.index("--entrypoint")
            mode = "node" if args[entry + 1] == "node" else "extract-zones" if "if 'extract-zones'==" in args[-1] else "scan"
            self.workers[identifier] = {"mode": mode, "id": identifier, "image": args[entry + 2],
                "label": args[args.index("--label") + 1].split("=", 1)[1], "status": "created", "logDriver": "none"}
            return (identifier + "\n").encode()
        if args[0] == "inspect":
            return canonical({key: value for key, value in self.workers[args[-1]].items() if key != "mode"})
        if args[0] == "rm":
            if self.fail_remove:
                raise RuntimeError("PRIVATE_CLEANUP_STDERR")
            self.removed.append(args[-1])
            return (args[-1] + "\n").encode()
        raise AssertionError("Unexpected host operation")

    def bounded_start(self, ns, guard, identifier, packet_raw):
        guard.verify()
        self.started.append(identifier)
        packet = json.loads(packet_raw)
        for name, encoded in packet["files"].items():
            assert base64.b64decode(encoded) == self.collector.bundle[name]
        mode = self.workers[identifier]["mode"]
        if mode == "extract-zones":
            snapshot = packet["payload"]["snapshot"]
            result = {"format": "ido-review11-private-zone-inputs-v1",
                "snapshotSha256": hashlib.sha256(canonical(snapshot)).hexdigest(), "zoneInputs": [],
                "internalPipeOnly": True, "rolloutReady": False}
        elif mode == "node":
            result = {"format": "ido-review11-zone-worker-v1", "rawZoneVerdicts": [],
                "oldApiModulesVerified": True, "oldApiSourceCommit": self.collector.transport.API_SOURCE,
                "rawRowsEmitted": False, "rolloutReady": False}
        else:
            aggregate = types.ModuleType("real_sealed_aggregate")
            exec(compile(self.collector.bundle[self.collector.transport.AGGREGATOR], "fixed-v4-aggregate", "exec"), aggregate.__dict__)
            def never(*_args):
                raise AssertionError("empty fixture must not claim actual parser execution")
            if self.classification is None:
                result = aggregate.scan_process_records(packet["payload"]["snapshot"], never, never, None, None)
            else:
                def projection(*_args):
                    if self.classification == "unknown":
                        return {"status": "unknown", "reason": "synthetic-worker-classification"}
                    return {"status": "present", "reason": "synthetic-worker-classification", "compositions": [{}]}
                def classify(_value):
                    return {"compatible": 0, "incompatible": 1, "unknown": 0, "reason": "synthetic-worker-classification"}
                result = aggregate.scan_process_records(packet["payload"]["snapshot"], never, projection, None, classify)
            result.update(workerFormat="ido-review11-process-worker-v1", pythonModuleProvenanceVerified=True,
                nodeModuleProvenanceVerified=False, rawZoneVerdictsDigestBound=True, rawZoneVerdictCount=0)
            if self.after_scan:
                self.after_scan()
        guard.verify()
        return canonical(result)


class MaintenanceTests(unittest.TestCase):
    def refuse(self, f, queries=None):
        with self.assertRaises(m.ObservationRefused) as caught:
            f.collector.observe()
        self.assertEqual(str(caught.exception), "REVIEW11_MAINTENANCE_OBSERVATION_REFUSED")
        if queries is not None:
            self.assertEqual(f.query_count, queries)
        self.assertNotIn("PRIVATE", str(caught.exception))
        self.assertIsNone(f.collector._pending)

    def test_real_v4_sql_validators_and_three_mode_transport_integrate(self):
        f = Fixture()
        result = f.collector.observe()
        self.assertEqual(result["status"], "creation-review11-maintenance-process-observed")
        self.assertEqual(result["blockerCodes"], [])
        self.assertEqual(f.query_count, 1)
        self.assertEqual([f.workers[i]["mode"] for i in f.started], ["extract-zones", "node", "scan"])
        self.assertEqual(f.started, f.removed)
        self.assertGreater(f.owned.checks, 10)
        self.assertGreater(f.files.verifications, 10)
        self.assertEqual(result["requestNonce"], f.context.request_nonce)
        self.assertEqual(result["processSqlSources"]["combinedQuerySha256"],
                         "0168a21895e27b2642e4b0000f6b7065aa7e9cdc54f7754cd12e4965d26881dd")
        self.assertEqual(f.collector.sql.count(b"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;"), 1)
        self.assertTrue(f.collector.sql.endswith(b"ROLLBACK;\n"))
        for key in ("referenceIntegrityVerified", "fullDatabaseIntegrityAudited", "formalPreflightPassed", "rolloutReady"):
            self.assertIs(result[key], False)
        self.assertIs(result["writerBarrierEstablished"], False)
        self.assertIs(result["liveStopControllerIntegrated"], False)
        self.assertIn("WRITER_BARRIER", result["unverifiedGates"])
        self.assertIn("CONTROLLER_INTEGRATION", result["unverifiedGates"])

    def test_package_mutation_is_rejected_before_loading_sources(self):
        raw = SEALED.read_bytes()
        for changed in (raw[:-1], raw + b"\n", b"#" + raw[1:]):
            with self.subTest(length=len(changed)), self.assertRaises(m.ObservationRefused):
                m.load_v4(changed)

    def test_database_identity_is_still_original_fixed_identity(self):
        for key, value in {"database": "other", "systemIdentifier": "1", "databaseOid": "1",
                           "currentUser": "other", "sessionUser": "other", "readOnly": "off",
                           "isolation": "read committed", "rowSecurity": "on", "superuser": "off", "inRecovery": True}.items():
            with self.subTest(key=key):
                f = Fixture()
                f.outer["base"]["identity"][key] = value
                self.refuse(f, 1)
                self.assertEqual(f.started, [])

    def test_ledger_and_both_catalogs_are_not_bypassed(self):
        for key in ("ledger", "recommendation", "viewingHistory"):
            with self.subTest(key=key):
                f = Fixture()
                f.outer["base"][key] = []
                self.refuse(f, 1)
                self.assertFalse(f.started)

    def test_old_ready_state_or_leftover_resource_refuses_before_query(self):
        for mutate in (lambda s: s.update(status="ready"), lambda s: s.update(pending={"private": "PRIVATE_STATE"}),
                       lambda s: s["resources"]["container"].update({"api": "a" * 64}),
                       lambda s: s["resources"]["network"].update({"backend": "b" * 64}),
                       lambda s: s.update(runtimeTemplateSha256="f" * 64)):
            f = Fixture()
            mutate(f.state)
            f.update_state()
            self.refuse(f, 0)

    def test_changed_parent_file_refuses_before_query(self):
        for name in ("MANIFEST", "TEMPLATE"):
            with self.subTest(name=name):
                f = Fixture()
                f.files.values[f.collector.ns[name]] += b" "
                self.refuse(f, 0)

    def test_lost_lease_containment_and_window_before_query(self):
        for kind in ("lease", "containment", "files", "window"):
            with self.subTest(kind=kind):
                f = Fixture()
                if kind == "lease": f.lease_valid = False
                if kind == "containment": f.owned.fail = True
                if kind == "files": f.files.fail = True
                if kind == "window": f.time = f.context.deadline_ns
                self.refuse(f, 0)

    def test_changed_source_binding_after_query_prevents_workers(self):
        for key, value in {"containerId": "b" * 64, "image": "sha256:" + "b" * 64,
                           "volume": "other-volume", "database": "other-db", "user": "other-user"}.items():
            with self.subTest(key=key):
                f = Fixture()
                f.after_query = lambda: f.owned.value.update({key: value})
                self.refuse(f, 1)
                self.assertFalse(f.started)

    def test_after_query_lease_window_and_file_failures_prevent_workers(self):
        for kind in ("lease", "containment", "files", "window", "state"):
            with self.subTest(kind=kind):
                f = Fixture()
                def changed():
                    if kind == "lease": f.lease_valid = False
                    if kind == "containment": f.owned.fail = True
                    if kind == "files": f.files.fail = True
                    if kind == "window": f.time = f.context.deadline_ns
                    if kind == "state":
                        f.state["revision"] += 1
                        f.update_state()
                f.after_query = changed
                self.refuse(f, 1)
                self.assertFalse(f.started)

    def test_after_classification_recheck_is_not_skipped(self):
        f = Fixture()
        def changed():
            f.state["revision"] += 1
            f.update_state()
        f.after_scan = changed
        self.refuse(f, 1)
        self.assertEqual(len(f.started), 3)
        self.assertEqual(f.started, f.removed)

    def test_pre_stop_snapshot_cannot_be_reused_after_journal_replacement(self):
        f = Fixture()
        # The original Snapshot.verify detects changed inode/content before its
        # cached read can be reused. Simulate that descriptor failure here.
        f.files.fail = True
        self.refuse(f, 0)
        self.assertFalse(f.started)

    def test_worker_cleanup_and_post_worker_guard_failure_refuse(self):
        for kind in ("cleanup", "lease", "containment"):
            with self.subTest(kind=kind):
                f = Fixture()
                if kind == "cleanup":
                    f.fail_remove = True
                else:
                    def changed():
                        if kind == "lease": f.lease_valid = False
                        else: f.owned.fail = True
                    f.after_scan = changed
                self.refuse(f, 1)

    def test_process_incompatible_or_unknown_remains_a_release_blocker(self):
        for status, code in (("incompatible", "PROCESS_INCOMPATIBLE"), ("unknown", "PROCESS_UNKNOWN")):
            with self.subTest(status=status):
                f = Fixture()
                f.classification = status
                p = f.outer["process"]
                p["enumeration"]["ai_designer_generations"] = {"totalRows": 1, "selectedRows": 1}
                p["snapshot"]["tables"]["ai_designer_generations"] = {
                    "totalRows": 1, "rows": [{"snapshot": {"private": "PRIVATE_ROW_SENTINEL"}}]}
                result = f.collector.observe()
                self.assertIn(code, result["blockerCodes"])
                self.assertTrue(result["blockingCountsPresent"])
                self.assertFalse(result["addedProcessRollbackCompatibleOnlyAtSnapshot"])
                self.assertNotIn("PRIVATE_ROW_SENTINEL", json.dumps(result))
                self.assertFalse(result["rawDatabaseRowsEmitted"])

    def test_runtime_execution_scope_or_launcher_change_after_query_refuses(self):
        for key in ("execution_id", "scope_sha256", "launcher_sha256"):
            with self.subTest(key=key):
                f = Fixture()
                f.after_query = lambda: setattr(f.boundary.runtime, key, "f" * 64)
                self.refuse(f, 1)
                self.assertFalse(f.started)

    def test_projection_catalog_and_row_count_refuse_before_classification(self):
        for mutate in (lambda p: p["catalog"].update(verified=False),
                       lambda p: p["enumeration"]["ai_designer_generations"].update(totalRows=1),
                       lambda p: p.update(allStatusesIncluded=False)):
            f = Fixture()
            mutate(f.outer["process"])
            self.refuse(f, 1)
            self.assertFalse(f.started)

    def test_scope_flags_stay_false_and_activity_blockers_still_apply(self):
        f = Fixture()
        f.outer["base"]["activity"]["jobs"] = 1
        result = f.collector.observe()
        self.assertIn("ACTIVITY_NONZERO:jobs", result["blockerCodes"])
        self.assertTrue(result["blockingCountsPresent"])
        self.assertFalse(result["referenceIntegrityVerified"])
        self.assertFalse(result["fullDatabaseIntegrityAudited"])

    def test_one_use_object_does_not_retry_failed_or_successful_query(self):
        for fail in (False, True):
            with self.subTest(fail=fail):
                f = Fixture()
                if fail:
                    f.outer["base"]["identity"]["readOnly"] = "off"
                    self.refuse(f, 1)
                else:
                    f.collector.observe()
                before = len(f.calls)
                with self.assertRaises(m.ObservationRefused): f.collector.observe()
                self.assertEqual(len(f.calls), before)
                self.assertEqual(f.query_count, 1)

    def test_private_command_exception_or_interrupt_never_emits_rows(self):
        for error in (RuntimeError, KeyboardInterrupt, SystemExit):
            with self.subTest(error=error):
                f = Fixture()
                def fail(*_args, **_kwargs):
                    raise error("PRIVATE_DATABASE_ROW_OR_STDERR")
                f.collector._host_run = fail
                self.refuse(f, 0)


if __name__ == "__main__":
    stream = io.StringIO()
    result = unittest.TextTestRunner(stream=stream, verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(MaintenanceTests))
    report = {"format": "review11-maintenance-observation-local-validation-v1",
        "status": "passed" if result.wasSuccessful() else "failed", "testsRun": result.testsRun,
        "failures": len(result.failures), "errors": len(result.errors),
        "actualV4PackageVerified": True, "actualSqlAndValidatorsUsed": True,
        "actualWorkerTransportProtocolUsed": True, "workerSubprocessExecutionSimulated": True,
        "publicFilesystemPinsSubstitutedForFixtures": True, "hostFilesystemAndContainmentSimulated": True,
        "realDatabaseQueryExecuted": False, "serverIntegrated": False, "rolloutReady": False,
        "files": {name: {"bytes": (HERE/name).stat().st_size, "sha256": hashlib.sha256((HERE/name).read_bytes()).hexdigest()}
                  for name in ("maintenance-observation-transport.py", "test_maintenance_observation_transport.py")},
        "results": stream.getvalue()}
    (HERE/"maintenance-observation-validation.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(stream.getvalue(), end="")
    raise SystemExit(0 if result.wasSuccessful() else 1)
