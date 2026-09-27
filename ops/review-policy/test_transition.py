"""Real PostgreSQL in a dedicated network-disabled local container; zero provider calls."""

import importlib.util
import json
import subprocess
import unittest
from pathlib import Path

from app.models.allowance_plan import PublicArkConfiguration, parse_manifest
from app.models.invocations import digest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location(
    "transition", Path(__file__).with_name("transition.py")
)
transition = importlib.util.module_from_spec(spec)
spec.loader.exec_module(transition)
SCOPE = "test-review-policy"
ACTOR = "11111111-1111-4111-8111-111111111111"
CONFIG = PublicArkConfiguration(
    image_model="synthetic-image",
    vision_model="synthetic-vision",
    reference_origins=("https://example.com",),
    image_origins=("https://example.com",),
    vision_max_output_tokens=4000,
)
SCHEMA = (ROOT / "server/storage/postgres/ai-operations.sql").read_text(
    encoding="utf-8"
)
import hashlib

CHECKSUM = hashlib.sha256(SCHEMA.encode()).hexdigest()


def db(sql, check=True):
    result = subprocess.run(
        [
            "docker",
            "exec",
            "-i",
            "ido-review-policy-test-20260927",
            "psql",
            "-X",
            "-qAt",
            "-v",
            "ON_ERROR_STOP=1",
            "-U",
            "postgres",
            "-d",
            "review_policy_test",
        ],
        input=sql,
        text=True,
        capture_output=True,
        timeout=25,
        check=False,
    )
    if check and result.returncode:
        raise AssertionError(result.stderr)
    return result


class Transition(unittest.TestCase):
    def setUp(self):
        backend = ROOT / "ido-ai-engine/backend/migrations"
        audit_source = (
            ROOT / "server/storage/postgres/schema-migrations.ts"
        ).read_text(encoding="utf-8")
        audit = audit_source.split(
            "create table if not exists platform_admin_audit_events(", 1
        )[1].split("create table if not exists platform_admin_takeover_plans", 1)[0]
        db(
            "DROP SCHEMA IF EXISTS ai_operations CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public;"
            + "".join(
                (backend / name).read_text(encoding="utf-8")
                for name in (
                    "0003_durable_creative_tasks.sql",
                    "0005_model_invocation_allowances.sql",
                    "0006_model_allowance_provisions.sql",
                )
            )
            + SCHEMA
            + "CREATE TABLE profiles(id uuid primary key);"
            + "create table if not exists platform_admin_audit_events("
            + audit
        )
        old = digest(CONFIG.policy(version=3))
        db(f"""INSERT INTO profiles VALUES('{ACTOR}');
INSERT INTO ai_operations.schema_version VALUES(1,'{CHECKSUM}');
INSERT INTO agent_model_allowances VALUES('{SCOPE}','{old}',10,20,3,4,'2020-01-01Z',false);
INSERT INTO ai_operations.bindings(capability,scope,policy_sha256,acceptance_data_id) VALUES
 ('image','{SCOPE}','{old}',null),('vision','{SCOPE}','{old}',null),
 ('dialogue','other',repeat('d',64),null),('review','review',repeat('e',64),repeat('f',64));
INSERT INTO agent_model_invocations(allowance_id,invocation_sha256,task_id,user_id,project_id,capability,request_sha256,claim_token)
 VALUES('{SCOPE}',repeat('a',64),'{ACTOR}','{ACTOR}','{ACTOR}','image',repeat('b',64),'{ACTOR}');
INSERT INTO ai_operations.calls(capability,intent,fingerprint,scope,policy_sha256,month,settings_version)
 VALUES('image','historic',repeat('a',64),'{SCOPE}','{old}','2026-09-01',1);
""")

    def snapshot(self):
        return json.loads(db(transition.snapshot_query(SCOPE)).stdout)

    def plan(self, before=None, reverse=False, actor=ACTOR):
        return transition.prepare(
            before or self.snapshot(),
            CONFIG,
            scope=SCOPE,
            old_version=4 if reverse else 3,
            new_version=3 if reverse else 4,
            schema_sha256=CHECKSUM,
            event_key="review-policy:rollback" if reverse else "review-policy:apply",
            actor_id=actor,
            authorization_ref="local-test-only",
        )

    def history(self):
        return db(
            "SELECT row_to_json(i) FROM agent_model_invocations i; SELECT row_to_json(c) FROM ai_operations.calls c;"
        ).stdout

    def test_apply_and_reverse_preserve_history_and_usage(self):
        history = self.history()
        plan = self.plan()
        db(plan["sql"])
        self.assertEqual(self.snapshot(), plan["after"])
        db(self.plan(reverse=True)["sql"])
        self.assertEqual(self.snapshot(), plan["before"])
        self.assertEqual(self.history(), history)
        self.assertEqual(
            db("SELECT count(*) FROM platform_admin_audit_events").stdout.strip(), "2"
        )

    def test_managed_provision_roundtrip(self):
        manifest = parse_manifest(
            json.dumps(
                {
                    "version": 3,
                    "deployment_ref": "test",
                    "authorization_ref": "test",
                    "allowance_id": SCOPE,
                    "target": {
                        "hostname": "localhost",
                        "port": 5432,
                        "database": "review_policy_test",
                        "role": "postgres",
                        "schema_name": "public",
                    },
                    "configuration": CONFIG.model_dump(mode="json"),
                    "image_limit": 10,
                    "vision_limit": 20,
                    "expires_at": "2020-01-01T00:00:00.000Z",
                }
            ).encode()
        )
        db(
            f"INSERT INTO agent_model_allowance_provisions(allowance_id,plan_sha256,manifest) VALUES('{SCOPE}','{manifest.plan_sha256}',{transition.literal(manifest.model_dump_json())}::jsonb)"
        )
        before = self.snapshot()
        db(self.plan()["sql"])
        self.assertEqual(self.snapshot()["provision"]["manifest"]["version"], 4)
        db(self.plan(reverse=True)["sql"])
        self.assertEqual(self.snapshot(), before)

    def test_audit_failure_rolls_back_every_binding(self):
        before = self.snapshot()
        plan = self.plan(actor="22222222-2222-4222-8222-222222222222")
        self.assertNotEqual(db(plan["sql"], False).returncode, 0)
        self.assertEqual(self.snapshot(), before)

    def test_changed_state_refused(self):
        plan = self.plan()
        db("UPDATE ai_operations.settings SET image_limit=image_limit+1")
        before = self.snapshot()
        self.assertIn("REVIEW_POLICY_STATE_CHANGED", db(plan["sql"], False).stderr)
        self.assertEqual(self.snapshot(), before)

    def test_duplicate_dispatch_refused_after_rollback(self):
        plan = self.plan()
        db(plan["sql"])
        db(self.plan(reverse=True)["sql"])
        self.assertIn("REVIEW_POLICY_ALREADY_DISPATCHED", db(plan["sql"], False).stderr)

    def test_active_tasks_refused(self):
        db(f"""INSERT INTO agent_runtime_tasks(id,user_id,project_id,task_version,status,snapshot)
 VALUES('{ACTOR}','{ACTOR}','{ACTOR}',1,'queued',
 '{{"task_id":"{ACTOR}","task_version":1,"status":"queued","context":{{"user_id":"{ACTOR}","project_id":"{ACTOR}"}}}}');""")
        before = self.snapshot()
        self.assertIn(
            "REVIEW_POLICY_TASKS_NOT_DRAINED", db(self.plan()["sql"], False).stderr
        )
        self.assertEqual(self.snapshot(), before)

    def test_unsafe_inputs_refused(self):
        for key in ("enabled",):
            before = self.snapshot()
            before["settings"][key] = True
            with self.assertRaises(ValueError):
                self.plan(before)
        before = self.snapshot()
        before["bindings"][1]["policy_sha256"] = "a" * 64
        with self.assertRaises(ValueError):
            self.plan(before)

    def test_readback_is_read_only(self):
        before = self.snapshot()
        lines = db(transition.readback_sql(SCOPE)).stdout.splitlines()
        self.assertEqual(json.loads(lines[0]), before)
        self.assertEqual(json.loads(lines[1])["unresolved"], 1)
        self.assertEqual(self.snapshot(), before)

    def test_rollback_keeps_calls_and_receipts_created_after_switch(self):
        db(self.plan()["sql"])
        db(f"""UPDATE agent_model_allowances SET image_used=5 WHERE id='{SCOPE}';
UPDATE agent_model_invocations SET receipt='{{"status":"completed"}}', receipt_sha256=repeat('c',64), completed_at=clock_timestamp();
INSERT INTO ai_operations.calls(capability,intent,fingerprint,scope,policy_sha256,month,settings_version)
 VALUES('vision','after-switch',repeat('c',64),'{SCOPE}',
 '{digest(CONFIG.policy(version=4))}','2026-09-01',1);""")
        history = self.history()
        db(self.plan(reverse=True)["sql"])
        self.assertEqual(self.history(), history)
        self.assertEqual(self.snapshot()["allowance"]["image_used"], 5)

    def test_lock_conflict_changes_nothing(self):
        before = self.snapshot()
        holder = subprocess.Popen(
            [
                "docker",
                "exec",
                "-i",
                "ido-review-policy-test-20260927",
                "psql",
                "-X",
                "-qAt",
                "-U",
                "postgres",
                "-d",
                "review_policy_test",
            ],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        try:
            holder.stdin.write(
                "BEGIN; LOCK TABLE agent_model_allowances IN EXCLUSIVE MODE; SELECT 1;\n"
            )
            holder.stdin.flush()
            self.assertEqual(holder.stdout.readline().strip(), "1")
            result = db(self.plan(before)["sql"], False)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("lock timeout", result.stderr)
        finally:
            holder.communicate("ROLLBACK;\n", timeout=10)
        self.assertEqual(self.snapshot(), before)


if __name__ == "__main__":
    unittest.main()
