"""Opt-in cached PostgreSQL 16 tests; synthetic rows only, no host mounts or network."""

import argparse
import copy
import hashlib
import importlib.util
import io
import json
import re
import subprocess
import time
import unittest
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
SESSION = None
QUERY = None
HELPER_SHA = "8e69405a0dec5eb9bcf163db3a82fee86d2b88adce0943cd4216c80be4e1bf3c"
SOURCE = "631f201c90eafcd9560931a756e0b5f4a7f4556c"
SOURCE_PINS = []
EMPTY_WRAPPER = None
SCHEMA = """
CREATE TABLE public.product_templates (
 id uuid PRIMARY KEY, manufacturing_rules jsonb NOT NULL, status text NOT NULL DEFAULT 'draft');
CREATE TABLE public.ai_designer_turns (
 id uuid PRIMARY KEY, input jsonb NOT NULL, state text NOT NULL DEFAULT 'queued');
CREATE TABLE public.ai_generation_jobs (
 id uuid PRIMARY KEY, kind text NOT NULL, input jsonb NOT NULL, prompt text NOT NULL,
 status text NOT NULL DEFAULT 'queued');
CREATE TABLE public.ai_designer_generations (
 id uuid PRIMARY KEY REFERENCES public.ai_generation_jobs(id) ON DELETE RESTRICT,
 snapshot jsonb NOT NULL);
CREATE TABLE public.ai_agent_submissions (
 generation_id uuid PRIMARY KEY REFERENCES public.ai_generation_jobs(id) ON DELETE RESTRICT,
 request_body text NOT NULL, state text NOT NULL DEFAULT 'prepared');
CREATE TABLE public.agent_runtime_tasks (
 id uuid PRIMARY KEY, snapshot jsonb NOT NULL, status varchar(16) NOT NULL DEFAULT 'queued');
CREATE TABLE public.ai_agent_app_tasks (
 generation_id uuid PRIMARY KEY REFERENCES public.ai_generation_jobs(id) ON DELETE RESTRICT,
 agent text NOT NULL);
ALTER TABLE public.product_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_designer_turns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_designer_generations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_generation_jobs ENABLE ROW LEVEL SECURITY;
"""
ID = "00000000-0000-4000-8000-000000000001"


def module(name):
    path = HERE / name
    spec = importlib.util.spec_from_file_location(name.replace("-", "_").replace(".", "_"), path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


def literal(value):
    return "'" + value.replace("'", "''") + "'"


def json_literal(value):
    return literal(json.dumps(value, ensure_ascii=False))


def source_evidence():
    paths = [
        (
            "server/storage/postgres/schema-migrations.ts",
            "959faf47223f8978c6c2bbdbae2969616690d89cf8163a75279bf08baa9e5219",
        ),
        (
            "server/storage/postgres/agent-app-task-candidate.ts",
            "38504ccd634bee1b291cb1be935354df57a766102d81f11e5d31f891fd3f9dc9",
        ),
        (
            "server/storage/postgres/creative-agent-submission-candidate.ts",
            "9ccfc5cce6765f85878f3ecc84adcd2c221934282ca393da3be82e4746e5e061",
        ),
        (
            "server/storage/postgres/designer-session-candidate.ts",
            "b42348f9e20c2d27ed2a1ec7597749f896576654ca3448d85715f280dd1a2aa3",
        ),
        (
            "ido-ai-engine/backend/app/tasks/postgres_store.py",
            "3a423e06496d74a6ecb6b29c9268aea19f2dc592b2cb1c2ecd5dee9eca719f14",
        ),
    ]
    pins = []
    for path, digest in paths:
        raw = subprocess.check_output(["git", "show", SOURCE + ":" + path], cwd=HERE.parents[1])
        if hashlib.sha256(raw).hexdigest() != digest:
            raise RuntimeError("PROCESS_TEST_SOURCE_PIN")
        pins.append({"path": path, "bytes": len(raw), "sha256": digest})
    path = "ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql"
    raw = subprocess.check_output(["git", "show", SOURCE + ":" + path], cwd=HERE.parents[1])
    if (
        hashlib.sha256(raw).hexdigest()
        != "9c9a81902073f9d6f3d83411c5e662f15e877f1273f22ce47d801067762fe436"
    ):
        raise RuntimeError("PROCESS_TEST_ENGINE_DDL")
    pins.append({"path": path, "bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()})
    return pins


class ProjectionPostgresTests(unittest.TestCase):
    def setUp(self):
        if SESSION is None:
            raise RuntimeError("PROCESS_TEST_OPT_IN_REQUIRED")
        self.db = SESSION
        self.q = QUERY
        self.db.execute("DROP SCHEMA public CASCADE; CREATE SCHEMA public;" + SCHEMA)

    def observed(self):
        raw = self.db.execute(self.q.build_transaction_sql())
        self.assertLessEqual(len(raw.encode()), self.q.MAX_OUTPUT_BYTES)
        return json.loads(raw)

    def accepted(self):
        value = self.observed()
        self.assertEqual(value["status"], "complete")
        snap = self.q.validate_projection_result(value)
        self.assertIs(snap, value["snapshot"])
        return value, snap

    def rejected(self, code):
        value = self.observed()
        self.assertEqual(value["status"], "refused")
        self.assertEqual(value["reason"], code)
        self.assertIsNone(value["snapshot"])
        with self.assertRaisesRegex(ValueError, "^REVIEW11_PROCESS_QUERY_" + code + "$"):
            self.q.validate_projection_result(value)
        return value

    def job(self, agent=None, ordinary=False):
        source = (
            {"title": "fixture", "productType": "fixture", "prompt": "fixture"}
            if ordinary
            else {
                "creative_agent": {
                    "project_id": "fixture",
                    "idempotency_key": "fixture",
                    "creative": {"product_type": "fixture"},
                    "image": {"composition": {"process": "UV 打印"}},
                }
            }
        )
        prompt = "ordinary natural language" if ordinary else json.dumps(source, ensure_ascii=False)
        self.db.execute(
            "INSERT INTO public.ai_generation_jobs(id,kind,input,prompt,status) VALUES ("
            + literal(ID)
            + ",'product',"
            + json_literal(source)
            + "::jsonb,"
            + literal(prompt)
            + ",'completed');"
        )
        if agent is not None:
            self.db.execute(
                "INSERT INTO public.ai_agent_app_tasks VALUES ("
                + literal(ID)
                + ","
                + literal(agent)
                + ");"
            )
        return source, prompt

    def test_empty_exact_scanner_envelope_and_catalog(self):
        value, snap = self.accepted()
        global EMPTY_WRAPPER
        EMPTY_WRAPPER = copy.deepcopy(value)
        self.assertEqual(set(snap), {"format", "tables"})
        self.assertEqual(
            snap["tables"], {name: {"totalRows": 0, "rows": []} for name in self.q.TABLES}
        )
        self.assertEqual(len(value["catalog"]["tables"]), 7)
        self.assertEqual(len(value["catalog"]["columns"]), 16)
        self.assertTrue(value["catalog"]["bindingForeignKeyVerified"])
        self.assertTrue(value["catalog"]["roleBypassesRls"])
        self.assertFalse(value["rolloutReady"])
        self.assertTrue(value["transactionReadOnlyVerified"])

    def test_all_six_tables_all_states_including_completed_are_enumerated(self):
        self.job("creative")
        sql = f"""
INSERT INTO product_templates VALUES ('{ID}','{{"design_zones":[]}}','archived');
INSERT INTO ai_designer_turns VALUES ('{ID}','{{"private":"sentinel"}}','completed');
INSERT INTO ai_designer_generations VALUES ('{ID}','{{"private":"sentinel"}}');
INSERT INTO ai_agent_submissions VALUES ('{ID}','not valid JSON','bound');
INSERT INTO agent_runtime_tasks VALUES ('{ID}','{{"private":"sentinel"}}','completed');
"""
        self.db.execute(sql)
        _, snap = self.accepted()
        self.assertTrue(all(table["totalRows"] == 1 for table in snap["tables"].values()))
        self.assertEqual(
            snap["tables"]["ai_agent_submissions"]["rows"], [{"request_body": "not valid JSON"}]
        )
        for name, (_, fields) in self.q.TABLES.items():
            expected = {k for k, _ in fields} | (
                {"agent_binding"} if name == "ai_generation_jobs" else set()
            )
            self.assertEqual(set(snap["tables"][name]["rows"][0]), expected)

    def test_agent_binding_uses_real_generation_id_and_preserves_prompt_bytes(self):
        source, prompt = self.job("creative")
        _, snap = self.accepted()
        row = snap["tables"]["ai_generation_jobs"]["rows"][0]
        self.assertEqual(
            row,
            {
                "kind": "product",
                "input": source,
                "prompt": prompt,
                "agent_binding": {"count": 1, "agent": "creative"},
            },
        )
        projected = module("compatibility-composition-paths.py").project_compositions(
            "ai_generation_jobs", row
        )
        self.assertEqual(projected["status"], "present")
        self.assertEqual(projected["compositions"], [{"process": "UV 打印"}])

    def test_missing_creative_binding_stays_unknown_not_absent(self):
        self.job()
        _, snap = self.accepted()
        row = snap["tables"]["ai_generation_jobs"]["rows"][0]
        self.assertEqual(row["agent_binding"], {"count": 0})
        projected = module("compatibility-composition-paths.py").project_compositions(
            "ai_generation_jobs", row
        )
        self.assertEqual(projected["status"], "unknown")
        self.assertEqual(projected["reason"], "UNBOUND_AGENT_INPUT")

    def test_unbound_ordinary_job_is_known_noncomposition(self):
        self.job(ordinary=True)
        _, snap = self.accepted()
        row = snap["tables"]["ai_generation_jobs"]["rows"][0]
        projected = module("compatibility-composition-paths.py").project_compositions(
            "ai_generation_jobs", row
        )
        self.assertEqual(projected["status"], "absent")

    def test_multiple_bindings_rejected_as_broken_primary_key_catalog(self):
        self.job("creative")
        self.db.execute(
            "ALTER TABLE ai_agent_app_tasks DROP CONSTRAINT ai_agent_app_tasks_pkey;"
            + "INSERT INTO ai_agent_app_tasks VALUES ('"
            + ID
            + "','display');"
        )
        value = self.rejected("PROCESS_CATALOG")
        table = next(r for r in value["catalog"]["tables"] if r["table"] == "ai_agent_app_tasks")
        self.assertFalse(table["primaryKeyVerified"])
        self.assertIsNone(value["enumeration"])
        for key in ("storageUpperBound", "storageMaxRowBytes", "storageOversizedRows",
                    "storageTotalExceeded", "serializedUpperBound", "serializedMaxRowBytes",
                    "serializedOversizedRows", "serializedTotalExceeded"):
            self.assertIsNone(value["limits"][key])

    def test_missing_or_wrong_binding_fk_is_catalog_failure(self):
        self.db.execute(
            "ALTER TABLE ai_agent_app_tasks DROP CONSTRAINT ai_agent_app_tasks_generation_id_fkey;"
        )
        self.assertFalse(self.rejected("PROCESS_CATALOG")["catalog"]["bindingForeignKeyVerified"])
        self.db.execute(
            "ALTER TABLE ai_agent_app_tasks ADD FOREIGN "
            "KEY(generation_id) REFERENCES ai_generation_jobs(id) ON DELETE CASCADE;"
        )
        self.assertFalse(self.rejected("PROCESS_CATALOG")["catalog"]["bindingForeignKeyVerified"])

    def test_unvalidated_binding_fk_is_rejected(self):
        self.db.execute(
            "ALTER TABLE ai_agent_app_tasks DROP CONSTRAINT ai_agent_app_tasks_generation_id_fkey;"
            "ALTER TABLE ai_agent_app_tasks ADD FOREIGN "
            "KEY(generation_id) REFERENCES ai_generation_jobs(id) ON DELETE RESTRICT NOT VALID;"
        )
        self.rejected("PROCESS_CATALOG")

    def test_count_and_5001_sentinel_detect_per_table_overflow(self):
        self.db.execute(
            "INSERT INTO product_templates(id,manufacturing_rules) "
            "SELECT md5(g::text)::uuid,'{}'::jsonb FROM generate_series(1,5001) g;"
        )
        value = self.rejected("PROCESS_ROW_LIMIT")
        self.assertEqual(
            value["enumeration"]["product_templates"], {"totalRows": 5001, "selectedRows": 5001}
        )
        self.db.execute(
            "INSERT INTO product_templates(id,manufacturing_rules) "
            "VALUES (md5('extra')::uuid,'{}');"
        )
        value = self.rejected("PROCESS_ROW_LIMIT")
        self.assertEqual(
            value["enumeration"]["product_templates"], {"totalRows": 5002, "selectedRows": 5001}
        )

    def test_sum_of_six_tables_over_limit_is_not_per_table_only(self):
        for table, column in [
            ("product_templates", "manufacturing_rules"),
            ("ai_designer_turns", "input"),
        ]:
            self.db.execute(
                f"INSERT INTO {table}(id,{column}) SELECT "
                f"md5(g::text)::uuid,'{{}}'::jsonb FROM generate_series(1,3000) g;"
            )
        self.rejected("PROCESS_ROW_LIMIT")

    def test_exact_5000_rows_are_complete_not_truncated(self):
        self.db.execute(
            "INSERT INTO product_templates(id,manufacturing_rules) "
            "SELECT md5(g::text)::uuid,'{}'::jsonb FROM generate_series(1,5000) g;"
        )
        _, snap = self.accepted()
        self.assertEqual(snap["tables"]["product_templates"]["totalRows"], 5000)
        self.assertEqual(len(snap["tables"]["product_templates"]["rows"]), 5000)

    def test_huge_compressed_jsonb_refused_after_individual_measurement(self):
        self.db.execute(
            f"INSERT INTO agent_runtime_tasks VALUES "
            f"('{ID}',jsonb_build_object('private',repeat('x',1100000)),'completed');"
        )
        size = int(
            self.db.execute("SELECT pg_column_size(snapshot) FROM agent_runtime_tasks;").strip()
        )
        self.assertLess(size, self.q.MAX_ROW_BYTES)
        value = self.rejected("PROCESS_SERIALIZED_LIMIT")
        self.assertEqual(value["limits"]["serializedOversizedRows"], 1)
        self.assertGreater(value["limits"]["serializedMaxRowBytes"], self.q.MAX_ROW_BYTES)
        self.assertFalse(value["limits"]["serializedTotalExceeded"])

    def test_total_expanded_bytes_refused_before_json_aggregation(self):
        self.db.execute(
            "INSERT INTO agent_runtime_tasks(id,snapshot) SELECT "
            "md5(g::text)::uuid,jsonb_build_object('private',repeat('x',500000)) "
            "FROM generate_series(1,36) g;"
        )
        value = self.rejected("PROCESS_SERIALIZED_LIMIT")
        self.assertGreater(value["limits"]["serializedUpperBound"], self.q.MAX_TOTAL_BYTES)
        self.assertEqual(value["limits"]["serializedOversizedRows"], 0)
        self.assertTrue(value["limits"]["serializedTotalExceeded"])

    def test_previous_7mib_total_refusal_now_returns_all_rows_unchanged(self):
        self.db.execute(
            "INSERT INTO agent_runtime_tasks(id,snapshot) SELECT "
            "md5(g::text)::uuid,jsonb_build_object('private',repeat('x',500000)) "
            "FROM generate_series(1,20) g;"
        )
        value, snap = self.accepted()
        self.assertGreater(value["limits"]["serializedUpperBound"], 9 * 1024 * 1024)
        self.assertEqual(snap["tables"]["agent_runtime_tasks"]["totalRows"], 20)
        rows = snap["tables"]["agent_runtime_tasks"]["rows"]
        self.assertTrue(all(row["snapshot"]["private"] == "x" * 500000 for row in rows))

    def test_near_16mib_unicode_and_escaping_all_rows_preserved(self):
        self.db.execute(
            "INSERT INTO agent_runtime_tasks(id,snapshot) SELECT "
            "md5(g::text)::uuid,jsonb_build_object('private',repeat(chr(20013)||chr(92),100000)) "
            "FROM generate_series(1,33) g;"
        )
        value, snap = self.accepted()
        self.assertGreater(value["limits"]["serializedUpperBound"], 15 * 1024 * 1024)
        self.assertLess(value["limits"]["serializedUpperBound"], self.q.MAX_TOTAL_BYTES)
        self.assertEqual(snap["tables"]["agent_runtime_tasks"]["totalRows"], 33)
        rows = snap["tables"]["agent_runtime_tasks"]["rows"]
        self.assertTrue(all(row["snapshot"]["private"] == "中\\" * 100000 for row in rows))

    def test_large_text_and_json_string_escaping_have_separate_gates(self):
        self.job("creative")
        self.db.execute("UPDATE ai_generation_jobs SET prompt=repeat('x',1100000);")
        self.rejected("PROCESS_STORAGE_LIMIT")
        self.db.execute("UPDATE ai_generation_jobs SET prompt=repeat(chr(92),600000);")
        self.rejected("PROCESS_SERIALIZED_LIMIT")

    def test_malformed_jsonb_values_and_text_are_not_coalesced_to_empty(self):
        self.db.execute(
            f"INSERT INTO product_templates VALUES ('{ID}','null','draft');"
            f"INSERT INTO ai_designer_turns VALUES ('{ID}','[]','failed');"
        )
        _, snap = self.accepted()
        self.assertEqual(
            snap["tables"]["product_templates"]["rows"], [{"manufacturing_rules": None}]
        )
        self.assertEqual(snap["tables"]["ai_designer_turns"]["rows"], [{"input": []}])
        projector = module("compatibility-zone-paths.py")
        for table in ("product_templates", "ai_designer_turns"):
            self.assertEqual(
                projector.project_zones(table, snap["tables"][table]["rows"][0])["status"],
                "unknown",
            )

    def test_catalog_type_and_nullability_drift_fail_closed(self):
        self.db.execute(
            "ALTER TABLE ai_designer_turns ALTER COLUMN input TYPE json USING input::json;"
        )
        value = self.rejected("PROCESS_CATALOG")
        row = next(
            r
            for r in value["catalog"]["columns"]
            if r["table"] == "ai_designer_turns" and r["column"] == "input"
        )
        self.assertEqual(row["actualType"], "json")
        self.db.execute(
            "ALTER TABLE ai_designer_turns ALTER COLUMN input TYPE jsonb USING input::jsonb;"
            "ALTER TABLE ai_designer_turns ALTER COLUMN input DROP NOT NULL;"
        )
        self.rejected("PROCESS_CATALOG")

    def test_view_inheritance_and_unlogged_table_are_not_original_tables(self):
        self.db.execute(
            "ALTER TABLE product_templates RENAME TO held_template;"
            "CREATE VIEW product_templates AS SELECT * FROM held_template;"
        )
        self.rejected("PROCESS_CATALOG")
        self.db.execute(
            "DROP VIEW product_templates; ALTER TABLE held_template RENAME TO product_templates;"
            "CREATE TABLE template_child() INHERITS(product_templates);"
        )
        self.rejected("PROCESS_CATALOG")
        self.db.execute("DROP TABLE template_child; ALTER TABLE product_templates SET UNLOGGED;")
        self.rejected("PROCESS_CATALOG")

    def test_missing_required_column_is_sql_failure_not_empty_result(self):
        self.db.execute("ALTER TABLE ai_designer_turns DROP COLUMN input;")
        process = self.db.query(self.q.build_transaction_sql())
        self.assertNotEqual(process.returncode, 0)
        self.assertIn(b"42703", process.stderr)
        self.assertEqual(process.stdout.strip(), b"")

    def test_rr_readonly_and_bypass_guards(self):
        raw = self.db.execute(self.q.build_projection_sql())
        self.assertEqual(json.loads(raw)["reason"], "PROCESS_TRANSACTION")
        self.db.execute(
            "CREATE ROLE process_no_bypass NOSUPERUSER NOBYPASSRLS;"
            "GRANT USAGE ON SCHEMA public TO process_no_bypass;"
            "GRANT SELECT ON ALL TABLES IN SCHEMA public TO process_no_bypass;"
        )
        try:
            # PostgreSQL's RLS planning guard can reject before the SQL CASE guard.
            process = self.db.query("SET ROLE process_no_bypass;" + self.q.build_transaction_sql())
            self.assertNotEqual(process.returncode, 0)
            self.assertIn(b"42501", process.stderr)
            self.assertEqual(process.stdout.strip(), b"")
        finally:
            self.db.execute("DROP OWNED BY process_no_bypass;DROP ROLE process_no_bypass;")
        result = self.db.query(
            self.q.PREFIX
            + f"INSERT INTO product_templates VALUES ('{ID}','{{}}','draft');ROLLBACK;"
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(b"25006", result.stderr)

    def test_repeatable_read_keeps_counts_and_rows_in_same_snapshot(self):
        args = [
            "docker",
            "exec",
            "-i",
            "--user",
            "postgres",
            self.db.container,
            "psql",
            "-X",
            "--no-password",
            "-h",
            "/var/run/postgresql",
            "-U",
            "postgres",
            "-d",
            "activity_fixture",
            "-qAt",
            "-v",
            "ON_ERROR_STOP=1",
            "-v",
            "VERBOSITY=sqlstate",
        ]
        child = subprocess.Popen(
            args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE
        )
        try:
            child.stdin.write((self.q.PREFIX + self.q.build_projection_sql()).encode())
            child.stdin.flush()
            first = json.loads(child.stdout.readline())
            self.db.execute(f"INSERT INTO product_templates VALUES ('{ID}','{{}}','draft');")
            child.stdin.write((self.q.build_projection_sql() + "ROLLBACK;\n").encode())
            child.stdin.close()
            second = json.loads(child.stdout.readline())
            child.wait(timeout=15)
            self.assertEqual(child.returncode, 0)
            for value in (first, second):
                snap = self.q.validate_projection_result(value)
                self.assertEqual(snap["tables"]["product_templates"]["totalRows"], 0)
            _, snap = self.accepted()
            self.assertEqual(snap["tables"]["product_templates"]["totalRows"], 1)
        finally:
            if child.poll() is None:
                child.kill()
                child.wait(timeout=5)
            child.stdout.close()
            child.stderr.close()

    def test_validator_rejects_forged_metadata_counts_and_extra_row_columns(self):
        self.job("creative")
        valid = self.observed()

        def extra_row(value):
            value["snapshot"]["tables"]["ai_generation_jobs"]["rows"][0]["id"] = "not-authorized"

        changes = [
            lambda v: v.update(rolloutReady=True),
            lambda v: v["catalog"].update(roleBypassesRls=1),
            lambda v: v["catalog"]["columns"][0].update(matches=False),
            lambda v: v["catalog"]["tables"][0].update(primaryKeyVerified=False),
            lambda v: v["enumeration"]["ai_generation_jobs"].update(selectedRows=0),
            lambda v: v["snapshot"]["tables"]["ai_generation_jobs"].update(totalRows=True),
            lambda v: v["limits"].update(serializedUpperBound=self.q.MAX_TOTAL_BYTES + 1),
            lambda v: v["limits"].update(serializedMaxRowBytes=self.q.MAX_ROW_BYTES + 1),
            lambda v: v["limits"].update(storageOversizedRows=True),
            lambda v: v["limits"].update(serializedTotalExceeded=True),
            extra_row,
        ]
        for mutate in changes:
            value = copy.deepcopy(valid)
            mutate(value)
            with self.assertRaisesRegex(ValueError, "^REVIEW11_PROCESS_QUERY_RESULT$"):
                self.q.validate_projection_result(value)

    def test_sql_is_fixed_embeddable_and_bounded(self):
        sql = self.q.build_projection_sql()
        self.assertEqual(sql, self.q.build_projection_sql())
        self.assertLessEqual(len(sql.encode()), 32768)
        self.assertEqual(sql.count(";"), 1)
        self.assertTrue(sql.rstrip().endswith(";"))
        embedded = (
            "WITH extra(value) AS ("
            + sql.rstrip()[:-1]
            + ") SELECT jsonb_build_object('process',value) FROM extra;"
        )
        raw = self.db.execute(self.q.PREFIX + embedded + "ROLLBACK;")
        self.q.validate_projection_result(json.loads(raw)["process"])
        self.assertEqual(sql.count("LIMIT 5001"), 6)
        self.assertIn("LEFT JOIN LATERAL", sql)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run-local-postgres", action="store_true", required=True)
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    helper_path = HERE / "test_database_activity_postgres.py"
    if hashlib.sha256(helper_path.read_bytes()).hexdigest() != HELPER_SHA:
        raise RuntimeError("PROCESS_TEST_HELPER_CHANGED")
    helper = module(helper_path.name)
    helper.SCHEMA = SCHEMA
    helper.TABLES = re.findall(r"CREATE TABLE ([a-z_.]+)", SCHEMA)
    global SESSION, QUERY, SOURCE_PINS
    QUERY = module("process-snapshot-query.py")
    SOURCE_PINS = source_evidence()
    SESSION = helper.LocalPostgres("")
    session = SESSION
    result, failure = None, None
    started = time.monotonic()
    try:
        session.start()
        if not session.version.startswith("16.15 "):
            raise RuntimeError("PROCESS_TEST_POSTGRES_VERSION")
        suite = unittest.defaultTestLoader.loadTestsFromTestCase(ProjectionPostgresTests)
        result = unittest.TextTestRunner(stream=io.StringIO(), verbosity=2).run(suite)
    except (RuntimeError, OSError, ValueError, subprocess.SubprocessError) as error:
        failure = str(error) if re.fullmatch("[A-Z_]+", str(error)) else "PROCESS_TEST_REFUSED"
    finally:
        try:
            session.close()
        except (RuntimeError, OSError, ValueError, subprocess.SubprocessError):
            failure = "PROCESS_TEST_CLEANUP_UNCONFIRMED"
        SESSION = None
    passed = (
        result is not None and result.wasSuccessful() and session.cleanup_confirmed and not failure
    )
    sql = QUERY.build_projection_sql().encode()
    report = {
        "format": "ido-review11-local-process-snapshot-query-validation-v1",
        "status": "passed" if passed else "failed",
        "sourceCommit": SOURCE,
        "checkedAtUtc": datetime.now(timezone.utc).isoformat(),
        "sourcePins": SOURCE_PINS,
        "postgresImage": helper.IMAGE,
        "postgresVersion": session.version,
        "sqlBytes": len(sql),
        "sqlSha256": hashlib.sha256(sql).hexdigest(),
        "testsRun": 0 if result is None else result.testsRun,
        "failures": 0 if result is None else len(result.failures),
        "errors": 0 if result is None else len(result.errors),
        "skipped": 0 if result is None else len(result.skipped),
        "failureCode": failure,
        "failedTests": []
        if result is None
        else sorted(t.id().split(".")[-1] for t, _ in result.failures + result.errors),
        "elapsedSeconds": round(time.monotonic() - started, 3),
        "files": {
            name: {
                "bytes": (HERE / name).stat().st_size,
                "sha256": hashlib.sha256((HERE / name).read_bytes()).hexdigest(),
            }
            for name in ("process-snapshot-query.py", "test_process_snapshot_query.py")
        },
        "reusedFixtureLifecycleHelperSha256": HELPER_SHA,
        "syntheticRequiredColumnSchemaOnly": True,
        "completeProductionCatalogVerified": False,
        "syntheticEmptyQueryResult": EMPTY_WRAPPER,
        "allStatusesIncluded": True,
        "singleReadOnlyRepeatableReadQueryTested": True,
        "jsonbMeasurementMayDetoastOneColumn": True,
        "aggregationRefusedBeforeOversizedRowOrTotalConstruction": True,
        "perColumnPreallocationMemoryBoundProved": False,
        "statementTimeoutSeconds": 8,
        "network": "none",
        "hostPorts": 0,
        "hostMounts": 0,
        "imagePulls": 0,
        "postgresDataStorage": "disposable-tmpfs",
        "containerCreated": session.created,
        "containerCleanupConfirmed": session.cleanup_confirmed,
        "onlineDatabaseAccessed": False,
        "rawUserDataPrinted": False,
        "businessServicesChanged": False,
        "writerBarrierEstablished": False,
        "wholeDatabaseCompatibilityVerified": False,
        "rolloutReady": False,
    }
    raw = (json.dumps(report, sort_keys=True, indent=2) + "\n").encode()
    if args.report:
        with args.report.open("xb") as output:
            output.write(raw)
    print(raw.decode(), end="")
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
