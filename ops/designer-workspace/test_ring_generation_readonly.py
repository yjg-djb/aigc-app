"""Account boundaries for the generation comparison; no live calls."""

import contextlib
import importlib.util
import io
import unittest
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location(
    "generation_diagnostic", Path(__file__).with_name("ring-generation-readonly.py")
)
diag = importlib.util.module_from_spec(spec)
spec.loader.exec_module(diag)
PHONE = "13800000001"
OWNER = "10000000-0000-4000-8000-000000000001"
PROFILE = "20000000-0000-4000-8000-000000000001"
CONTAINERS = {"identity-db": "identity", "app-db": "db", "api": "api", "agent": "agent"}


class Boundaries(unittest.TestCase):
    def execute(self, responses, after=None, compact=False):
        output = io.StringIO()
        with (
            patch.object(diag.os, "geteuid", create=True, return_value=0),
            patch.object(diag.socket, "gethostname", return_value="ido-staging-app-01"),
            patch.object(diag.sys, "argv", ["diagnostic", PHONE] + (["--compact"] if compact else [])),
            patch.object(
                diag, "inspect", side_effect=[CONTAINERS, after or CONTAINERS]
            ),
            patch.object(diag, "query", side_effect=responses) as query,
            contextlib.redirect_stdout(output),
        ):
            try:
                diag.main()
            except ValueError as error:
                return str(error), query.call_args_list, output.getvalue()
        return None, query.call_args_list, output.getvalue()

    def test_ambiguous_identity_never_reads_app_records(self):
        error, calls, output = self.execute([[OWNER, PROFILE]])
        self.assertEqual(error, "ACCOUNT_AMBIGUOUS")
        self.assertEqual(len(calls), 1)
        self.assertEqual(output, "")

    def test_profile_owner_must_be_unique(self):
        error, calls, _ = self.execute([[OWNER], []])
        self.assertEqual(error, "PROFILE_NOT_UNIQUE")
        self.assertEqual(len(calls), 2)

    def test_report_is_owned_bounded_and_readonly(self):
        error, calls, output = self.execute(
            [[OWNER], [PROFILE], {"readOnly": "on", "sessions": [{}]}]
        )
        self.assertIsNone(error)
        sql = calls[2].args[3]
        self.assertIn("s.user_id='" + PROFILE + "'::uuid", sql)
        self.assertIn("engine.user_id=j.user_id", sql)
        self.assertIn("engine.project_id=j.project_id", sql)
        self.assertIn("i.user_id=t.user_id", sql)
        self.assertIn("interval '7 days'", sql)
        self.assertIn("limit 4", sql)
        self.assertIn("limit 12", sql)
        self.assertIn("limit 24", sql)
        self.assertNotIn("request_body", sql)
        self.assertNotIn("error_message", sql)
        self.assertNotIn(PHONE, output)
        self.assertNotIn(PROFILE, output)
        self.assertIn("paidCalls=0", output)

    def test_changed_runtime_does_not_print_partial_report(self):
        error, _, output = self.execute(
            [[OWNER], [PROFILE], {"readOnly": "on", "sessions": [{}]}], {"api": "other"}
        )
        self.assertEqual(error, "RUNTIME_CHANGED")
        self.assertEqual(output, "")

    def test_write_transaction_cannot_report_success(self):
        error, _, output = self.execute(
            [[OWNER], [PROFILE], {"readOnly": "off", "sessions": [{}]}]
        )
        self.assertEqual(error, "RING_RECORDS_NOT_FOUND")
        self.assertEqual(output, "")

    def test_invalid_account_cannot_be_interpolated(self):
        with self.assertRaisesRegex(ValueError, "PROFILE_INVALID"):
            diag.report_sql("x' OR true;--")

    def test_query_rolls_back_and_has_limits(self):
        with patch.object(diag, "run", return_value="{}") as run:
            diag.query("db", "fixture", "postgres", "select 1;")
        self.assertIn("REPEATABLE READ READ ONLY", run.call_args.args[1])
        self.assertIn("statement_timeout='8s'", run.call_args.args[1])
        self.assertTrue(run.call_args.args[1].endswith("ROLLBACK;"))


def failed_task(events=None):
    return {
        "ref": diag.FOCUS_REF, "sessionRef": "123456789abc", "status": "failed",
        "errorCode": "AI_AGENT_UNDELIVERED", "failureReason": "review_unavailable",
        "contentReviewDecision": "review", "submissionState": "bound", "attempts": 1,
        "providerInvoked": True, "sourceUsableNow": False,
        "billing": [{"attempt": 1, "credits": 1, "state": "released", "settledAt": "2026-10-03T10:11:12+00:00"}],
        "engine": {"ref": "9272e989bfa1", "status": "failed", "version": 4,
                   "errorType": "ProductionWorkflowError", "events": events or []},
    }


class CompactReport(unittest.TestCase):
    def render(self, tasks):
        return diag.compact_lines({"readOnly": "on", "checkedAt": "2026-10-03T10:11:12+00:00", "tasks": tasks})

    def test_focus_failure_billing_and_every_failure_in_window_precede_recent_events(self):
        events = [{"sequence": number, "type": "node_completed", "status": "completed", "node": "creative"} for number in range(2, 23)]
        events.insert(0, {"sequence": 1, "type": "node_failed", "status": "failed", "node": None,
                          "details": {"stage": "quality", "failure_code": "VISUAL_REVIEW_UNAVAILABLE", "visual_reviewed": False, "failed_asset_reviews": 1}})
        events.extend([{"sequence": 23, "type": "asset_stage_failed", "status": "failed", "details": {"stage": "download", "http_status": 503}},
                       {"sequence": 24, "type": "workflow_failed", "status": "failed", "details": {"error_type": "ProductionWorkflowError"}}])
        lines = self.render([{"ref": diag.COMPARISON_REF, "status": "completed", "engine": {"status": "completed"}}, failed_task(events)])
        text = "\n".join(lines)
        self.assertIn("TASK ref=a7f2ad48a470 status=failed", text)
        self.assertIn("FAIL failureReason=review_unavailable", text)
        self.assertIn("ENGINE errorType=ProductionWorkflowError", text)
        self.assertIn("BILL attempt=1 credits=1 state=released", text)
        traces = [line for line in lines if line.startswith("TRACE ")]
        self.assertIn("type=node_failed node=quality", traces[0])
        for event in ("node_failed", "workflow_failed", "asset_stage_failed"):
            self.assertTrue(any("type=" + event in line for line in traces))
        self.assertIn("failure_code=VISUAL_REVIEW_UNAVAILABLE", text)
        self.assertIn("visual_reviewed=false", text)
        self.assertIn("windowFull=true", text)
        self.assertIn("olderEventsNotQueried=true", text)
        self.assertLess(text.index("BILL attempt=1"), text.index("TRACE_WINDOW"))
        self.assertLess(text.index("TASK ref="), text.index("COMPARE ref="))
        self.assertTrue(all(len(line) <= 180 for line in lines))

    def test_comparison_remains_brief_and_does_not_print_its_trace_or_private_fields(self):
        comparison = {"ref": diag.COMPARISON_REF, "status": "completed", "billing": [{"state": "settled", "credits": 1}],
                      "engine": {"status": "completed", "events": [{"type": "node_failed", "details": {"stage": "COMPARISON_PRIVATE_STAGE"}}]},
                      "message": "private prompt"}
        text = "\n".join(self.render([comparison, failed_task()]))
        self.assertIn("COMPARE ref=21da502c829b status=completed", text)
        self.assertIn("COMPARE_BILL state=settled credits=1", text)
        self.assertNotIn("COMPARISON_PRIVATE_STAGE", text)
        self.assertNotIn("private prompt", text)
        self.assertIn("FAILURE_TRACE result=NONE_IN_WINDOW", text)

    def test_allowlist_redacts_identifiers_phone_url_prompt_and_packs_long_codes(self):
        task = failed_task([{"sequence": 1, "type": "node_failed", "status": "failed", "node": PROFILE,
                             "details": {"stage": "A" * 96, "failure_code": "B" * 96, "review_failure_code": "https://example.test/private",
                                         "error_type": PHONE, "duration_ms": int(PHONE), "prompt": "my private prompt", "user_id": OWNER}}])
        task.update({"message": "private user instruction", "errorCode": PROFILE, "failureReason": "phone_" + PHONE})
        data = {"readOnly": "on", "tasks": [task], "turns": [{"message": "private user instruction"}], "sessions": [{"title": "private product title"}]}
        lines = diag.compact_lines(data)
        text = "\n".join(lines)
        for secret in (PHONE, PROFILE, OWNER, "https://example.test/private", "private user instruction", "private product title", "my private prompt"):
            self.assertNotIn(secret, text)
        self.assertIn("REDACTED", text)
        self.assertIn("failure_code=" + "B" * 96, text)
        self.assertTrue(all(len(line) <= 180 for line in lines))

    def test_missing_focus_only_uses_already_scoped_results(self):
        task = failed_task(); task["ref"] = "abc123abc123"
        with patch.object(diag, "query") as query:
            text = "\n".join(self.render([task, {"ref": "aaaaaaaabbbb", "status": "completed"}]))
        query.assert_not_called()
        self.assertIn("FOCUS result=NOT_IN_OWNED_RECENT_QUERY", text)
        self.assertIn("TASK ref=abc123abc123 status=failed", text)
        self.assertNotIn("TASK ref=aaaaaaaabbbb", text)

    def test_last_model_and_asset_evidence_is_short_and_variant_specific(self):
        events = [
            {"sequence": 1, "type": "model_stage_completed", "details": {"capability": "image", "generation_variant": "initial", "duration_ms": 500}},
            {"sequence": 2, "type": "model_stage_completed", "details": {"capability": "image", "generation_variant": "refine-1", "duration_ms": 600}},
            {"sequence": 3, "type": "model_stage_failed", "details": {"capability": "vision", "generation_variant": "refine-1", "duration_ms": 700}},
            {"sequence": 4, "type": "asset_stage_completed", "details": {"role": "review_capture", "generation_variant": "refine-1", "duration_ms": 100}},
        ]
        text = "\n".join(self.render([failed_task(events)]))
        self.assertIn("MODEL_LAST capability=image event=model_stage_completed variant=refine-1 duration_ms=600", text)
        self.assertIn("MODEL_LAST capability=vision event=model_stage_failed variant=refine-1 duration_ms=700", text)
        self.assertIn("ASSET_LAST role=review_capture variant=refine-1", text)

    def test_explicit_compact_flag_preserves_account_lookup_and_original_sql(self):
        error, calls, output = Boundaries().execute([[OWNER], [PROFILE], {"readOnly": "on", "sessions": [{}], "tasks": [failed_task()]}], compact=True)
        self.assertIsNone(error)
        self.assertEqual(len(calls), 3)
        self.assertIn("s.user_id='" + PROFILE + "'::uuid", calls[2].args[3])
        self.assertIn("order by e.sequence desc limit 24", calls[2].args[3])
        self.assertIn("TASK ref=a7f2ad48a470 status=failed", output)
        self.assertNotIn('"tasks":', output)
        self.assertNotIn(PHONE, output)


TASK = "30000000-0000-4000-8000-000000000001"
PROJECT = "40000000-0000-4000-8000-000000000001"
GENERATION = "50000000-0000-4000-8000-000000000001"
TARGET = {"generation_id": GENERATION, "task_id": TASK, "user_id": PROFILE, "project_id": PROJECT}


def review_row():
    return {"complete": True, "shapeValid": True,
            "flags": {**dict.fromkeys(diag.REVIEW_FLAGS, True), "passed": False,
                      "user_intent_score": 0.4, "category_fit_score": 0.9},
            "missingCount": 1, "violationCount": 2,
            "missing": [{"text": "刻字只看到部分字母", "truncated": False}],
            "violations": [{"text": "字间距不一致", "truncated": False},
                           {"text": "局部重叠", "truncated": False}],
            "rationale": "仍需核对实际像素；模型评语并非已证实事实。", "rationaleTruncated": False}


def review_data(row=None):
    return {"readOnly": "on", "targetCount": 1, "reviews": [
        {"variant": "initial", "matches": []},
        {"variant": "refine-1", "matches": [row or review_row()]},
    ]}


class ReviewDetails(unittest.TestCase):
    def test_exact_identity_canonical_sha_matches_deployed_journal_algorithm(self):
        import hashlib
        import json
        value = {"task_id": TASK, "user_id": PROFILE, "project_id": PROJECT,
                 "capability": "vision", "asset_kind": "design", "generation_variant": "initial", "asset_index": "0"}
        self.assertEqual(diag.invocation_sha(TARGET, "initial"), hashlib.sha256(
            json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode()).hexdigest())
        self.assertNotEqual(diag.invocation_sha(TARGET, "initial"), diag.invocation_sha(TARGET, "refine-1"))
        with self.assertRaisesRegex(ValueError, "REVIEW_VARIANT_INVALID"):
            diag.invocation_sha(TARGET, "refine-2")
        with self.assertRaisesRegex(ValueError, "REVIEW_IDENTITY_INVALID"):
            diag.review_receipts_sql({**TARGET, "task_id": "x';DROP TABLE x;--"})

    def test_receipt_query_rebinds_user_task_project_and_only_projects_review_fields(self):
        sql = diag.review_receipts_sql(TARGET)
        for token in ("j.user_id='" + PROFILE, "engine.user_id=j.user_id", "engine.project_id=j.project_id",
                      "m.task_id=t.task_id", "m.user_id=t.user_id", "m.project_id=t.project_id",
                      "m.capability='vision'", "m.invocation_sha256=v.identity_sha", "position<=3", "limit 2"):
            self.assertIn(token, sql)
        for forbidden in ("request_body", "snapshot", "m.receipt::text", "image_url", "raw_id", "t.message"):
            self.assertNotIn(forbidden, sql)
        self.assertIn(diag.FOCUS_REF, sql)
        self.assertIn(diag.ENGINE_REF, sql)

    def test_compact_review_has_specific_bounded_prose_and_never_prompt_or_identity(self):
        row = review_row()
        row["missing"][0]["text"] = "\x1b[31m" + PROFILE + "\n" + PHONE + "\u202e https://private.test/image?token=secret " + "字" * 250
        row["missing"][0]["truncated"] = True
        row.update(prompt="original private prompt", raw_id=TASK, url="https://private.test/image")
        lines = diag.review_lines(review_data(row))
        text = "\n".join(lines)
        self.assertIn("refine-1 missing=1 violations=2", text)
        self.assertIn("refine-1 violations[1] 字间距不一致", text)
        self.assertIn("commentary=model_opinion", text)
        self.assertIn("[truncated]", text)
        self.assertIn("user_intent_score=0.4", text)
        self.assertLessEqual(len(lines), 20)
        self.assertTrue(all(len(line) <= 260 for line in lines))
        for forbidden in (PROFILE, TASK, PHONE, "private.test", "token=secret", "original private prompt", "\x1b", "\u202e"):
            self.assertNotIn(forbidden, text)

    def test_duplicate_receipts_wrong_shapes_or_changed_target_never_choose_arbitrarily(self):
        data = review_data()
        data["reviews"][1]["matches"].append(review_row())
        with self.assertRaisesRegex(ValueError, "REVIEW_RECEIPTS_AMBIGUOUS"):
            diag.review_lines(data)
        row = review_row(); row["flags"]["core_intent_preserved"] = "true"
        with self.assertRaisesRegex(ValueError, "REVIEW_RECEIPT_SHAPE_INVALID"):
            diag.review_lines(review_data(row))
        with self.assertRaisesRegex(ValueError, "REVIEW_TARGET_CHANGED"):
            diag.review_lines({**review_data(), "targetCount": 0})
        row = review_row(); row["complete"] = False
        text = "\n".join(diag.review_lines(review_data(row)))
        self.assertIn("refine-1 receipt=incomplete", text)
        self.assertNotIn("刻字只看到", text)

    def test_review_mode_reuses_verified_account_and_runtime_checks_before_output(self):
        output = io.StringIO()
        with (
            patch.object(diag.os, "geteuid", create=True, return_value=0),
            patch.object(diag.socket, "gethostname", return_value="ido-staging-app-01"),
            patch.object(diag.sys, "argv", ["diagnostic", PHONE, "--review-details"]),
            patch.object(diag, "inspect", side_effect=[CONTAINERS, CONTAINERS]),
            patch.object(diag, "query", side_effect=[[OWNER], [PROFILE],
                         {"readOnly": "on", "targets": [TARGET]}, review_data()]) as query,
            contextlib.redirect_stdout(output),
        ):
            diag.main()
        self.assertEqual(query.call_count, 4)
        self.assertIn("identity_issuer", query.call_args_list[1].args[3])
        self.assertNotIn("REPORT_SQL", query.call_args_list[2].args[3])
        self.assertIn("IDO_RING_REVIEW_READONLY_OK", output.getvalue())
        self.assertNotIn(PROFILE, output.getvalue())
        with (patch.object(diag, "query", side_effect=[{"readOnly": "on", "targets": [TARGET]}, review_data()]),
              patch.object(diag, "inspect", return_value={"api": "changed"}),
              contextlib.redirect_stdout(io.StringIO()) as changed_output,
              self.assertRaisesRegex(ValueError, "RUNTIME_CHANGED")):
            diag.read_review_details(CONTAINERS, PROFILE)
        self.assertEqual(changed_output.getvalue(), "")


class ReviewPostgres(unittest.TestCase):
    """Opt-in local synthetic database. Never reaches the candidate server."""

    @classmethod
    def setUpClass(cls):
        import os
        if os.environ.get("IDO_RING_REVIEW_PG") != "1":
            raise unittest.SkipTest("set IDO_RING_REVIEW_PG=1 with the owned local fixture running")
        cls.database = "ring_review_diag_test_20261004"
        cls.created = False
        cls.psql("postgres", "CREATE DATABASE " + cls.database + ";")
        cls.created = True
        cls.addClassCleanup(cls.cleanup)
        cls.psql(cls.database, """
CREATE TABLE ai_generation_jobs(id uuid,user_id uuid,project_id uuid,status text);
CREATE TABLE ai_designer_generations(id uuid,user_id uuid,session_id uuid);
CREATE TABLE ai_designer_sessions(id uuid,user_id uuid);
CREATE TABLE ai_agent_submissions(generation_id uuid,user_id uuid,task_id uuid);
CREATE TABLE agent_runtime_tasks(id uuid,user_id uuid,project_id uuid,status text);
CREATE TABLE agent_model_invocations(allowance_id text,invocation_sha256 text,task_id uuid,user_id uuid,project_id uuid,
 capability text,started_at timestamptz default now(),completed_at timestamptz,receipt jsonb);
""")

    @classmethod
    def psql(cls, database, sql):
        import subprocess
        result = subprocess.run([
            "docker", "--host", "npipe:////./pipe/docker_engine", "--config",
            "C:/Users/pp/AppData/Local/Temp/ido-readonly-empty-docker-config-20261003",
            "exec", "-i", "ido-designer-flow-20260924", "psql", "-X", "--no-password",
            "-U", "agent_app_test", "-d", database, "-qAt", "-v", "ON_ERROR_STOP=1",
        ], input=sql, capture_output=True, text=True, encoding="utf-8", timeout=20, check=False)
        if result.returncode:
            raise AssertionError("LOCAL_SYNTHETIC_SQL_FAILED " + result.stderr[:1000])
        return result.stdout.strip()

    @classmethod
    def cleanup(cls):
        if cls.created:
            cls.psql("postgres", "DROP DATABASE " + cls.database + ";")

    def setUp(self):
        import hashlib
        self.focus = patch.object(diag, "FOCUS_REF", hashlib.md5(GENERATION.encode()).hexdigest()[:12])
        self.engine = patch.object(diag, "ENGINE_REF", hashlib.md5(TASK.encode()).hexdigest()[:12])
        self.focus.start(); self.engine.start()
        self.addCleanup(self.focus.stop); self.addCleanup(self.engine.stop)
        self.psql(self.database, f"""
TRUNCATE ai_generation_jobs,ai_designer_generations,ai_designer_sessions,ai_agent_submissions,agent_runtime_tasks,agent_model_invocations;
INSERT INTO ai_generation_jobs VALUES('{GENERATION}','{PROFILE}','{PROJECT}','failed');
INSERT INTO ai_designer_generations VALUES('{GENERATION}','{PROFILE}','{OWNER}');
INSERT INTO ai_designer_sessions VALUES('{OWNER}','{PROFILE}');
INSERT INTO ai_agent_submissions VALUES('{GENERATION}','{PROFILE}','{TASK}');
INSERT INTO agent_runtime_tasks VALUES('{TASK}','{PROFILE}','{PROJECT}','failed');
""")

    def read(self, sql):
        import json
        return json.loads(self.psql(self.database, "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; "
                                  "SET LOCAL statement_timeout='8s'; SET LOCAL search_path=pg_catalog,public; "
                                  + sql + " ROLLBACK;"))

    def insert_review(self, variant="initial", allowance="synthetic", user=PROFILE, project=PROJECT,
                      task=TASK, capability="vision", identity=None, complete=True, output=None):
        import json
        if output is None:
            output = {**review_row()["flags"], "missing_requirements": ["missing " + "字" * 300, "second", "third", "omitted"],
                      "violations": ["different spacing", "overlap"], "rationale": "visible only"}
        receipt = json.dumps({"capability": capability, "output": output}, ensure_ascii=False).replace("'", "''")
        self.psql(self.database, f"INSERT INTO agent_model_invocations VALUES('{allowance}',"
                  f"'{identity or diag.invocation_sha(TARGET, variant)}','{task}','{user}','{project}',"
                  f"'{capability}',now(),{'now()' if complete else 'null'},'{receipt}'::jsonb);")

    def test_real_sql_exact_binding_variants_bounded_text_and_foreign_decoys(self):
        target = self.read(diag.review_identity_sql(PROFILE))
        self.assertEqual(target["targets"], [TARGET])
        self.insert_review()
        self.insert_review("refine-1")
        for values in ({"user": OWNER}, {"project": OWNER}, {"task": OWNER}, {"capability": "image"}, {"identity": "0" * 64}):
            self.insert_review(allowance="foreign", **values)
        data = self.read(diag.review_receipts_sql(TARGET))
        self.assertEqual(data["targetCount"], 1)
        for review in data["reviews"]:
            self.assertEqual(len(review["matches"]), 1)
            row = review["matches"][0]
            self.assertEqual(row["missingCount"], 4)
            self.assertEqual(len(row["missing"]), 3)
            self.assertEqual(len(row["missing"][0]["text"]), 220)
            self.assertTrue(row["missing"][0]["truncated"])
        self.assertIn("additional_entries_omitted=true", "\n".join(diag.review_lines(data)))

    def test_real_sql_owner_project_and_hash_binding_refuse_changed_or_wrong_target(self):
        self.assertEqual(self.read(diag.review_identity_sql(OWNER))["targets"], [])
        self.psql(self.database, f"UPDATE agent_runtime_tasks SET project_id='{OWNER}';")
        self.assertEqual(self.read(diag.review_identity_sql(PROFILE))["targets"], [])
        self.assertEqual(self.read(diag.review_receipts_sql(TARGET))["targetCount"], 0)
        self.psql(self.database, f"UPDATE agent_runtime_tasks SET project_id='{PROJECT}',id='{OWNER}';")
        self.assertEqual(self.read(diag.review_identity_sql(PROFILE))["targets"], [])

    def test_real_sql_missing_pending_duplicate_and_bad_receipts_are_not_passed_reviews(self):
        self.assertIn("receipt=not_recorded", "\n".join(diag.review_lines(self.read(diag.review_receipts_sql(TARGET)))))
        self.insert_review(complete=False)
        self.assertIn("initial receipt=incomplete", "\n".join(diag.review_lines(self.read(diag.review_receipts_sql(TARGET)))))
        self.insert_review(allowance="second")
        with self.assertRaisesRegex(ValueError, "REVIEW_RECEIPTS_AMBIGUOUS"):
            diag.review_lines(self.read(diag.review_receipts_sql(TARGET)))
        self.psql(self.database, "TRUNCATE agent_model_invocations;")
        self.insert_review(output={"missing_requirements": "bad", "violations": [], "rationale": "bad"})
        with self.assertRaisesRegex(ValueError, "REVIEW_RECEIPT_SHAPE_INVALID"):
            diag.review_lines(self.read(diag.review_receipts_sql(TARGET)))


if __name__ == "__main__":
    unittest.main()
