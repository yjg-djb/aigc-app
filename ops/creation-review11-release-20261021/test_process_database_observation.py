"""Fixed delivered collector, real projection validator, synthetic I/O; no host or DB access."""

import contextlib
import copy
import io
import json
import types
import unittest
from pathlib import Path
from unittest.mock import patch

import test_database_observation as helpers

HERE = Path(__file__).resolve().parent
BASE = (
    HERE.parents[1]
    / "deliverables/creation-review11-release-20261021-database-observation-v2"
    / "creation-review11-database-observation-v2.py"
)


def module(name):
    result = types.ModuleType(name)
    exec(compile((HERE / name).read_bytes(), name, "exec"), result.__dict__)
    return result


def empty_projection(q):
    tables = {**q.TABLES, q.BINDING: ("generation_id", (("agent", "text"),))}
    return {
        "format": "ido-review11-process-query-v1",
        "status": "complete",
        "reason": "PROCESS_SNAPSHOT_COMPLETE",
        "scope": "six-table-process-projections",
        "allStatusesIncluded": True,
        "transactionReadOnlyVerified": True,
        "writerBarrierEstablished": False,
        "wholeDatabaseCompatibilityVerified": False,
        "rolloutReady": False,
        "catalog": {
            "verified": True,
            "roleBypassesRls": True,
            "bindingForeignKeyVerified": True,
            "tables": [
                {
                    "table": name,
                    "kind": "r",
                    "persistence": "p",
                    "rlsEnabled": True,
                    "rlsForced": False,
                    "tableMatches": True,
                    "primaryKeyVerified": True,
                }
                for name in sorted(tables)
            ],
            "columns": [
                {
                    "table": name,
                    "column": column,
                    "expectedType": typ,
                    "actualType": typ,
                    "notNull": True,
                    "matches": True,
                }
                for name, column, typ in sorted(
                    (name, column, typ)
                    for name, (key, fields) in tables.items()
                    for column, typ in ((key, "uuid"), *fields)
                )
            ],
        },
        "enumeration": {name: {"totalRows": 0, "selectedRows": 0} for name in q.TABLES},
        "snapshot": {
            "format": "ido-review11-process-snapshot-v1",
            "tables": {name: {"totalRows": 0, "rows": []} for name in q.TABLES},
        },
        "limits": {
            "maxRows": q.MAX_ROWS,
            "sentinelLimit": q.MAX_ROWS + 1,
            "maxRowBytes": q.MAX_ROW_BYTES,
            "maxProjectedBytes": q.MAX_TOTAL_BYTES,
            "maxOutputBytes": q.MAX_OUTPUT_BYTES,
            "serializedUpperBound": 4096,
            "storageUpperBound": 4096,
            "storageMaxRowBytes": 0,
            "storageOversizedRows": 0,
            "storageTotalExceeded": False,
            "serializedMaxRowBytes": 0,
            "serializedOversizedRows": 0,
            "serializedTotalExceeded": False,
        },
    }


def worker_report(value, _guard):
    scanner = module("compatibility-process-scan.py")
    result = scanner.scan_process_records(
        value,
        lambda *_: {"status": "absent", "reason": "fixture"},
        lambda *_: {"status": "absent", "reason": "fixture"},
        None,
        None,
    )
    result.update(
        workerFormat="ido-review11-process-worker-v1",
        pythonModuleProvenanceVerified=True,
        nodeModuleProvenanceVerified=False,
        rawZoneVerdictsDigestBound=True,
        rawZoneVerdictCount=0,
    )
    return result


def fixture(callback=worker_report, proof=True, configure=True):
    gates, collector = (
        module("release-database-gates.py"),
        module("process-database-observation.py"),
    )

    class Namespace:
        pass

    m = Namespace()
    m.__dict__ = gates.load_base(BASE.read_bytes())
    q = module("process-snapshot-query.py")
    _, _, _, snapshot, docker = helpers.fixture(m)
    response = helpers.result(m, m.EXPECTED)
    response["activity"] = dict.fromkeys(m.EXPECTED["activityKeys"], 0)
    outer = {"base": response, "process": empty_projection(q)}
    docker.response = m.canonical(outer)
    if configure:
        collector.configure(
            m.__dict__, q, callback, source_proof=dict.fromkeys(collector.PROOF_KEYS, proof)
        )
    return m, collector, q, snapshot, docker, outer


class ProcessDatabaseTests(unittest.TestCase):
    def test_one_query_preserves_actual_base_and_validates_real_projection(self):
        received = []

        def classify(value, guard):
            received.append(guard)
            return worker_report(value, guard)

        m, c, q, snapshot, docker, outer = fixture(classify)
        outer["base"]["activity"].update(pendingPayments=2, pending=2, matchesPriorExpiryFilter=2)
        docker.response = json.dumps(outer, indent=2).encode()
        result = m.collect(snapshot, docker, m.EXPECTED)
        self.assertEqual(received, [snapshot])
        self.assertEqual(len(docker.queries), 1)
        self.assertEqual(len(docker.reads), 9)
        sql = docker.queries[0][1]
        self.assertEqual(sql.count(b"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;"), 1)
        self.assertEqual(sql.count(b"ROLLBACK;"), 1)
        self.assertIn(b"SELECT json_build_object('base',(WITH", sql)
        self.assertIn(q.build_projection_sql().strip()[:-1].encode(), sql)
        self.assertIn(b"SET LOCAL work_mem='8MB';", sql)
        self.assertEqual(result["ledger"]["entries"], 127)
        self.assertEqual(len(result["activityCounts"]), 26)
        self.assertEqual(result["remainingPending"], 0)
        self.assertEqual(result["blockerCodes"], [])
        self.assertTrue(result["addedProcessRollbackCompatibleOnlyAtSnapshot"])
        self.assertTrue(result["databaseSnapshotCoversProcessInputs"])
        for name in (
            "writerBarrierEstablished",
            "fullDatabaseIntegrityAudited",
            "formalPreflightPassed",
            "rolloutReady",
            "rollbackCompatibilityVerified",
            "writerStabilityVerified",
        ):
            self.assertIs(result[name], False)
        self.assertNotIn("synthetic-private-config", json.dumps(result))
        self.assertNotIn("manufacturing_rules", json.dumps(result))
        self.assertEqual(result["processSqlSources"]["combinedQuerySha256"], c.sha(sql))

    def test_configuration_preserves_expected_guards_and_delegates_original_main(self):
        m, c, q, _, _, _ = fixture(configure=False)
        saved = copy.deepcopy(m.EXPECTED)
        keep = {
            name: m.__dict__[name] for name in ("inputs", "Snapshot", "Docker", "binding")
        }
        called = []
        m.__dict__["main"] = lambda: called.append("original-main") or 23
        c.configure(m.__dict__, q, worker_report)
        self.assertEqual(m.main(), 23)
        self.assertEqual(called, ["original-main"])
        self.assertEqual(saved, m.EXPECTED)
        for name, value in keep.items():
            self.assertIs(m.__dict__[name], value)
        original = m.collect
        with self.assertRaisesRegex(ValueError, "PROCESS_BASE_QUERY"):
            c.configure(m.__dict__, q, worker_report)
        self.assertIs(m.collect, original)

    def test_default_and_each_missing_source_proof_never_claim_compatible(self):
        for key in (None, *module("process-database-observation.py").PROOF_KEYS):
            m, c, q, snapshot, docker, _ = fixture(configure=False)
            proof = dict.fromkeys(c.PROOF_KEYS, True) if key else None
            if key:
                proof[key] = False
            c.configure(m.__dict__, q, worker_report, source_proof=proof)
            result = m.collect(snapshot, docker, m.EXPECTED)
            self.assertFalse(result["addedProcessRollbackCompatibleOnlyAtSnapshot"])
            self.assertFalse(result["addedProcessScopeCompleteAtSnapshot"])
            self.assertIn("PROCESS_MODULE_SOURCES_UNVERIFIED", result["blockerCodes"])

    def test_source_shape_query_pin_and_expected_changes_are_refused(self):
        for proof in (
            {},
            {"extra": True},
            dict.fromkeys(module("process-database-observation.py").PROOF_KEYS, 1),
        ):
            m, c, q, _, _, _ = fixture(configure=False)
            with self.assertRaisesRegex(ValueError, "PROCESS_SOURCE_PROOF"):
                c.configure(m.__dict__, q, worker_report, source_proof=proof)
        m, c, q, _, _, _ = fixture(configure=False)
        with patch.object(q, "build_projection_sql", return_value="SELECT 1; SELECT 2;"):
            with self.assertRaisesRegex(ValueError, "PROCESS_QUERY"):
                c.configure(m.__dict__, q, worker_report)
        with self.assertRaisesRegex(ValueError, "PROCESS_BASE_QUERY"):
            c.combined_sql(m.sql_for(m.EXPECTED) + b" ", q.build_projection_sql())
        c.configure(m.__dict__, q, worker_report)
        changed = copy.deepcopy(m.EXPECTED)
        changed["sourcePins"][next(iter(changed["sourcePins"]))]["sha256"] = "a" * 64
        with self.assertRaisesRegex(ValueError, "PROCESS_INPUT_CHANGED"):
            m.sql_for(changed)

    def test_database_query_stdout_limit_only_and_original_guard_remains(self):
        m, c, q, snapshot, _, _ = fixture(configure=False)
        calls = []
        m.run = lambda *args, **kwargs: calls.append((args, kwargs)) or b"{}"
        old = m.sql_for(m.EXPECTED)
        c.configure(m.__dict__, q, worker_report)
        client = m.Docker(snapshot)
        client.query("a" * 64, m.sql_for(m.EXPECTED))
        self.assertEqual(calls[-1][1]["limit"], c.MAX_OUTPUT)
        client.inspect("container", "a" * 64)
        self.assertEqual(calls[-1][1]["limit"], 131072)
        for sql in (old, b"SELECT 1;", m.sql_for(m.EXPECTED) + b"SELECT 1;"):
            with self.assertRaisesRegex(ValueError, "COMMAND_SCOPE"):
                client.query("a" * 64, sql)
        self.assertEqual(len(calls), 2)
        with self.assertRaisesRegex(ValueError, "PROCESS_TRANSPORT_LIMIT"):
            m.run(snapshot, ["inspect"], limit=c.MAX_OUTPUT)

    def test_worker_create_inspect_cleanup_keep_their_smaller_limits(self):
        m, c, q, snapshot, _, _ = fixture(configure=False)
        calls = []
        m.run = lambda *args, **kwargs: calls.append((args, kwargs)) or b""
        c.configure(m.__dict__, q, worker_report)
        for argv, limit in (
            (["create", "--network", "none", "fixed-image"], 128),
            (["inspect", "--type", "container", "a" * 64], 2048),
            (["rm", "--force", "a" * 64], 128),
        ):
            m.run(snapshot, argv, timeout=12, limit=limit)
            self.assertEqual(calls[-1], ((snapshot, argv, b""), {"timeout": 12, "limit": limit}))
        for limit in (True, 0, -1, 131073):
            with self.assertRaisesRegex(ValueError, "PROCESS_TRANSPORT_LIMIT"):
                m.run(snapshot, ["inspect"], limit=limit)
        self.assertEqual(len(calls), 3)

    def test_invalid_catalog_ledger_identity_and_count_still_abort_before_classifier(self):
        for field in ("identity", "ledger", "recommendation", "viewingHistory", "activity"):
            called = []
            m, _, _, snapshot, docker, outer = fixture(
                lambda *args, called=called: called.append(args)
            )
            outer["base"][field] = {}
            docker.response = m.canonical(outer)
            with self.assertRaises(ValueError):
                m.collect(snapshot, docker, m.EXPECTED)
            self.assertEqual(called, [])

    def test_unknown_and_incompatible_rows_block_no_silent_success(self):
        for category in ("unknown", "incompatible"):

            def classify(value, guard, category=category):
                result = worker_report(value, guard)
                result["tables"]["product_templates"].update(absent=0, **{category: 1})
                result["tables"]["product_templates"]["valuesClassified"] = 1
                result["valuesClassified"] = result["rawZoneVerdictCount"] = 1
                result[category + "Rows"] = 1
                result["processBlockersPresent"] = True
                return result

            m, _, _, snapshot, docker, outer = fixture(classify)
            item = outer["process"]
            item["snapshot"]["tables"]["product_templates"] = {
                "totalRows": 1,
                "rows": [{"manufacturing_rules": {"private": "never emit"}}],
            }
            item["enumeration"]["product_templates"] = {"totalRows": 1, "selectedRows": 1}
            docker.response = m.canonical(outer)
            report = m.collect(snapshot, docker, m.EXPECTED)
            self.assertFalse(report["addedProcessRollbackCompatibleOnlyAtSnapshot"])
            self.assertIn("PROCESS_" + category.upper(), report["blockerCodes"])
            self.assertNotIn("never emit", json.dumps(report))

    def test_projection_refused_missing_enum_catalog_or_bool_rejected(self):
        for kind in ("refused", "enumeration", "catalog", "bool", "limit"):
            m, _, _, snapshot, docker, outer = fixture()
            value = outer["process"]
            if kind == "refused":
                value.update(status="refused", reason="PROCESS_ROW_LIMIT", snapshot=None)
            elif kind == "enumeration":
                value["enumeration"].pop("product_templates")
            elif kind == "catalog":
                value["catalog"]["bindingForeignKeyVerified"] = False
            elif kind == "bool":
                value["snapshot"]["tables"]["product_templates"]["totalRows"] = False
            else:
                value["limits"]["serializedUpperBound"] = 16 * 1024 * 1024 + 1
            docker.response = m.canonical(outer)
            with self.assertRaisesRegex(ValueError, "PROCESS_PROJECTION_REFUSED"):
                m.collect(snapshot, docker, m.EXPECTED)

    def test_report_extra_digest_count_flag_and_callback_error_sanitized(self):
        for kind in ("raw", "digest", "count", "flag", "error"):

            def classify(value, guard, kind=kind):
                result = worker_report(value, guard)
                if kind == "error":
                    raise RuntimeError("private query content")
                if kind == "raw":
                    result["raw"] = value
                elif kind == "digest":
                    result["snapshotSha256"] = "a" * 64
                elif kind == "count":
                    result["rowsClassified"] = 1
                else:
                    result["rolloutReady"] = True
                return result

            m, _, _, snapshot, docker, _ = fixture(classify)
            with self.assertRaisesRegex(ValueError, "PROCESS_CLASSIF") as caught:
                m.collect(snapshot, docker, m.EXPECTED)
            self.assertNotIn("private query", str(caught.exception))

    def test_classification_mutation_and_late_binding_drift_abort(self):
        for kind in ("snapshot", "state", "template", "container", "file"):
            m, c, q, snapshot, docker, _ = fixture(configure=False)

            def classify(value, guard, kind=kind, m=m, docker=docker):
                result = worker_report(value, guard)
                if kind == "snapshot":
                    value["extra"] = "private"
                elif kind in ("state", "template"):
                    guard.data[m.STATE if kind == "state" else m.TEMPLATE] += b" "
                elif kind == "container":
                    docker.values["container"]["restartCount"] += 1
                else:
                    guard.verify = lambda: (_ for _ in ()).throw(
                        ValueError("REVIEW11_DATABASE_FILE")
                    )
                return result

            c.configure(m.__dict__, q, classify)
            with self.assertRaisesRegex(
                ValueError, "SNAPSHOT_CHANGED|BINDING_CHANGED|DATABASE_FILE"
            ):
                m.collect(snapshot, docker, m.EXPECTED)

    def test_output_limit_duplicate_json_and_stale_result_never_accepted(self):
        m, c, _, snapshot, docker, _ = fixture()
        good = docker.response
        for bad in (
            b" " * (c.MAX_OUTPUT + 1),
            b'{"base":{},"base":{},"process":{}}',
            b'{"base":NaN,"process":{}}',
            b'{"base":{}}',
        ):
            docker.response = bad
            with self.assertRaises(ValueError):
                m.collect(snapshot, docker, m.EXPECTED)
        docker.response = good
        self.assertTrue(
            m.collect(snapshot, docker, m.EXPECTED)["addedProcessRollbackCompatibleOnlyAtSnapshot"]
        )

    def test_actual_base_main_failure_stays_nonzero_and_emits_no_raw(self):
        m, _, _, _, _, _ = fixture()
        m.collect = lambda *_: (_ for _ in ()).throw(RuntimeError("private-query-row"))
        with contextlib.ExitStack() as stack:
            stack.enter_context(patch.object(m.sys, "platform", "linux"))
            stack.enter_context(patch.object(m.os, "geteuid", return_value=0))
            stack.enter_context(
                patch.object(m.socket, "gethostname", return_value="ido-staging-app-01")
            )
            stack.enter_context(patch.object(m.sys, "argv", ["sealed.py"]))
            stack.enter_context(
                patch.object(m, "Snapshot", return_value=contextlib.nullcontext(object()))
            )
            output = stack.enter_context(contextlib.redirect_stdout(io.StringIO()))
            self.assertEqual(m.main(), 1)
        value = json.loads(output.getvalue())
        self.assertFalse(value["rolloutReady"])
        self.assertFalse(value["rawDatabaseRowsEmitted"])
        self.assertNotIn("private-query-row", output.getvalue())

    def test_recorded_postgres_empty_projection_passes_real_validator_in_combined_response(self):
        m, _, q, snapshot, docker, outer = fixture()
        recorded = json.loads((HERE / "local-process-capacity-query-validation.json").read_bytes())
        outer["process"] = recorded["syntheticEmptyQueryResult"]
        self.assertIs(q.validate_projection_result(outer["process"]), outer["process"]["snapshot"])
        docker.response = m.canonical(outer)
        result = m.collect(snapshot, docker, m.EXPECTED)
        self.assertEqual(result["processScan"]["rowsClassified"], 0)
        self.assertTrue(result["addedProcessRollbackCompatibleOnlyAtSnapshot"])

    def test_original_activity_bad_numbers_and_nonzero_blockers_preserved(self):
        for invalid in (-1, True, 2**63):
            m, _, _, snapshot, docker, outer = fixture()
            outer["base"]["activity"]["jobs"] = invalid
            docker.response = m.canonical(outer)
            with self.assertRaisesRegex(ValueError, "ACTIVITY_COUNTS"):
                m.collect(snapshot, docker, m.EXPECTED)
        m, _, _, snapshot, docker, outer = fixture()
        outer["base"]["activity"].update(jobs=1, activeClients=1, pendingPayments=1, pending=1)
        docker.response = m.canonical(outer)
        result = m.collect(snapshot, docker, m.EXPECTED)
        self.assertEqual(
            result["blockerCodes"],
            [
                "ACTIVITY_NONZERO:jobs",
                "PAYMENT_RECONCILIATION_REQUIRED",
                "TRANSACTION_NONZERO:activeClients",
            ],
        )
        self.assertTrue(result["addedProcessRollbackCompatibleOnlyAtSnapshot"])
        self.assertFalse(result["rolloutReady"])


if __name__ == "__main__":
    unittest.main()
