"""Opt-in real PostgreSQL check in an isolated disposable local database."""

import importlib.util
import json
import os
import subprocess
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location(
    "diag_sql", Path(__file__).with_name("ring-generation-readonly.py")
)
diag = importlib.util.module_from_spec(spec)
spec.loader.exec_module(diag)
DB = "ring_diag_test_20261003"
CONTAINER = "ido-designer-flow-20260924"
OWNER = "20000000-0000-4000-8000-000000000001"
OTHER = "20000000-0000-4000-8000-000000000002"
SESSION = "30000000-0000-4000-8000-000000000001"
TURN = "40000000-0000-4000-8000-000000000001"
PROJECT = "50000000-0000-4000-8000-000000000001"
ENGINE = "60000000-0000-4000-8000-000000000001"


def db(sql, database=DB):
    result = subprocess.run(
        [
            "docker",
            "exec",
            "-i",
            CONTAINER,
            "psql",
            "-X",
            "-qAt",
            "-U",
            "agent_app_test",
            "-d",
            database,
            "-v",
            "ON_ERROR_STOP=1",
        ],
        input=sql,
        text=True,
        encoding="utf-8",
        capture_output=True,
        check=False,
        timeout=25,
    )
    if result.returncode:
        raise AssertionError(result.stderr)
    return result.stdout.strip()


@unittest.skipUnless(
    os.environ.get("IDO_RING_DIAGNOSTIC_SQL_TEST") == "1",
    "local isolated PostgreSQL opt-in",
)
class SqlBoundary(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        db("CREATE DATABASE " + DB + ";", "postgres")
        cls.addClassCleanup(lambda: db("DROP DATABASE " + DB + ";", "postgres"))
        db("""
create schema designer_generation;
create schema saved_work;
create table ai_designer_sessions(id uuid,user_id uuid,template jsonb,version integer,updated_at timestamptz);
create table ai_designer_turns(id uuid,session_id uuid,user_id uuid,created_at timestamptz,state text,message text,result jsonb,expected_version integer,failure_code text);
create table designer_generation.intents(id uuid,user_id uuid,state text,failure_code text);
create table ai_generation_jobs(id uuid,user_id uuid,project_id uuid,created_at timestamptz,completed_at timestamptz,status text,error_code text,attempt_count integer,provider_invoked boolean);
create table ai_designer_generations(id uuid,user_id uuid,session_id uuid,session_version integer);
create table ai_credit_reservations(generation_id uuid,user_id uuid,attempt_count integer,credits integer,status text,settled_at timestamptz);
create table ai_agent_submissions(generation_id uuid,user_id uuid,state text,task_id uuid);
create table ai_agent_app_failures(generation_id uuid,user_id uuid,reason text,proof_json text);
create table saved_work.private_results(generation_id uuid,user_id uuid,state text,expires_at timestamptz);
create table agent_runtime_tasks(id uuid,user_id uuid,project_id uuid,status text,task_version integer,snapshot jsonb);
create table agent_runtime_task_traces(task_id uuid,sequence integer,event jsonb);
""")
        db(f"""
insert into ai_designer_sessions values('{SESSION}','{OWNER}','{{"title":"月弧素圈戒指"}}',2,now());
insert into ai_designer_turns values('{TURN}','{SESSION}','{OWNER}',now(),'completed','帮我在戒指刻上pp&zz一生一世','{{"status":"ready_to_generate"}}',1,null);
insert into designer_generation.intents values('{TURN}','{OWNER}','admitted',null);
insert into ai_generation_jobs values('{TURN}','{OWNER}','{PROJECT}',now(),now(),'failed','AI_AGENT_UPSTREAM_FAILED',1,true);
insert into ai_designer_generations values('{TURN}','{OWNER}','{SESSION}',2);
insert into ai_credit_reservations values('{TURN}','{OWNER}',1,1,'released',now());
insert into ai_agent_submissions values('{TURN}','{OWNER}','bound','{ENGINE}');
insert into ai_agent_app_failures values('{TURN}','{OWNER}','upstream_failed','{{"status":"failed"}}');
insert into agent_runtime_tasks values('{ENGINE}','{OWNER}','{PROJECT}','failed',4,'{{"error":"ProductionWorkflowError","private":"MUST_NOT_LEAK"}}');
insert into agent_runtime_task_traces values('{ENGINE}',1,'{{"event_type":"node_failed","status":"failed","node":"image","data":{{"failure_code":"IMAGE_VISUAL_REVIEW_UNAVAILABLE","quality_passed":true,"visual_passed":false,"review_failure_code":"timeout","prompt":"MUST_NOT_LEAK","error_type":"https://secret.invalid/token"}}}}');
""")

    def report(self, owner=OWNER):
        return json.loads(
            db(
                "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;"
                + diag.report_sql(owner)
                + "ROLLBACK;"
            )
        )

    def test_executes_and_reports_failure_and_release(self):
        report = self.report()
        self.assertEqual(report["readOnly"], "on")
        task = report["tasks"][0]
        self.assertEqual(task["failureReason"], "upstream_failed")
        self.assertEqual(task["billing"][0]["state"], "released")
        details = task["engine"]["events"][0]["details"]
        self.assertEqual(details["failure_code"], "IMAGE_VISUAL_REVIEW_UNAVAILABLE")
        self.assertFalse(details["visual_passed"])
        self.assertNotIn("MUST_NOT_LEAK", json.dumps(report))
        self.assertNotIn("secret.invalid", json.dumps(report))
        self.assertNotIn(OWNER, json.dumps(report))

    def test_other_owner_cannot_read_matching_message(self):
        report = self.report(OTHER)
        self.assertEqual(report["sessions"], [])
        self.assertEqual(report["turns"], [])
        self.assertEqual(report["tasks"], [])

    def test_engine_mismatched_owner_is_not_read(self):
        try:
            db(f"update agent_runtime_tasks set user_id='{OTHER}';")
            self.assertIsNone(self.report()["tasks"][0]["engine"])
        finally:
            db(f"update agent_runtime_tasks set user_id='{OWNER}';")


if __name__ == "__main__":
    unittest.main()
