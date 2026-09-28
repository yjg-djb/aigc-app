"""Real paired PostgreSQL identities and policy evidence; host guard is a fixture."""
import copy
import hashlib
import importlib.util
import json
import queue
import subprocess
import threading
import time
import unittest
from pathlib import Path

import test_database_postgres as F

P = F.load("poststop")
IDENTITY_CONTAINER = "ido-review-policy-identity-test-20260928"
IDENTITY_DATABASE = "review_identity_test"
path = Path(__file__).resolve().parents[1] / "mobile-candidate/session-review-database.py"
spec = importlib.util.spec_from_file_location("poststop_original_idle", path)
IDLE = importlib.util.module_from_spec(spec); spec.loader.exec_module(IDLE)


class PoststopPostgres(unittest.TestCase):
    def setUp(self):
        self.f = F.DatabasePostgres(); self.addCleanup(self.f.doCleanups)
        self.f.setUp(); self.addCleanup(self.f.tearDown)
        self.common, self.allowed, self.calls = self.f.common, True, []
        identity = self.common.inspect("container", IDENTITY_CONTAINER)
        self.assertEqual(identity["Config"]["Labels"].get("codex.task"), "review-database-adapter-20260928")
        self.assertEqual(identity["HostConfig"]["NetworkMode"], "none")
        self.assertNotEqual(identity["Id"], self.f.source["containerId"])
        self.identity_source = {"containerId": identity["Id"], "image": identity["Image"],
            "user": "postgres", "database": IDENTITY_DATABASE}
        value = json.loads(self.identity_sql(F.M.IDENTITY))
        expected = hashlib.sha256(json.dumps(value, separators=(",", ":")).encode()).hexdigest()
        identity_adapter = F.M.PolicyDatabase(self.common, lambda: copy.deepcopy(self.identity_source), self.guard,
            expected, F.F.SCOPE, transition=F.F.transition, drain=F.D, drain_sql=Path(__file__).with_name("drain.sql").read_text())
        self.databases = {"app-db": self.f.adapter, "identity-db": identity_adapter}
        self.databases["app-db"].guard = self.guard
        F.F.db("""CREATE TABLE ai_personal_try_on_media(state text); CREATE TABLE payments(status text);
CREATE TABLE payment_query_jobs(status text); CREATE TABLE payment_refunds(status text);
CREATE TABLE payment_refund_commands(status text);""")
        self.plan = self.f.ready()
        self.plan["host"] = {"database_identity": self.f.identity, "identity_database_identity": expected}
        execute = self.common.docker
        def query(args, data, **kw):
            self.calls.append(data)
            return execute(args, data, **kw)
        self.common.docker = query

    def guard(self): return self.allowed

    def identity_sql(self, sql, database=IDENTITY_DATABASE):
        return subprocess.run(["docker", "exec", "-i", self.identity_source["containerId"], "psql", "-X", "-qAt", "-v",
            "ON_ERROR_STOP=1", "-U", "postgres", "-d", database], input=sql.encode(), capture_output=True, check=True, timeout=25).stdout

    def collect(self): return P.collect(self.databases, self.guard, self.plan, IDLE, F.D, F.M.digest)

    def test_lost_commit_ack_is_verified_and_later_usage_is_preserved(self):
        self.common.lose_ack = True
        with self.assertRaises(TimeoutError): self.f.migrate(self.plan)
        self.common.lose_ack = False
        F.F.db("UPDATE agent_model_allowances SET image_used=image_used+2")
        history = self.f.fixture.history(); self.calls.clear()
        result = self.collect(); report = result["report"]
        self.assertEqual(report["commit"], "committed"); self.assertEqual(report["policyMatch"], "changed")
        self.assertEqual(result["privatePolicySnapshot"]["allowance"]["image_used"], 5)
        self.assertTrue(report["globalIdle"]); self.assertFalse(report["resumeAuthorized"])
        self.assertEqual(self.f.fixture.history(), history); self.assertEqual(self.common.writes, 1)
        self.assertEqual(len(self.calls), 4)
        self.assertTrue(all(sql.startswith(F.M.PREFIX.encode()) and sql.endswith(b"ROLLBACK;") for sql in self.calls))
        self.assertEqual(sum(F.M.IDENTITY.encode() in sql and b"pendingPayments" in sql and
            b"platform_admin_audit_events" in sql for sql in self.calls), 1)

    def test_pending_migration_after_real_stop_restart_is_still_not_authority_to_replay(self):
        app = self.f.source["containerId"]
        process = subprocess.Popen(["docker", "exec", "-i", app, "psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1",
            "-U", "postgres", "-d", "review_policy_test"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        try:
            process.stdin.write(self.plan["sql"].removesuffix("COMMIT;\n") + "SELECT 'poststop-pending';\n"); process.stdin.flush()
            lines = queue.Queue(); threading.Thread(target=lambda: lines.put(process.stdout.readline()), daemon=True).start()
            self.assertEqual(lines.get(timeout=10).strip(), "poststop-pending")
            subprocess.run(["docker", "container", "kill", "--signal=SIGINT", app], check=True, capture_output=True, timeout=15)
            subprocess.run(["docker", "container", "wait", app], check=True, capture_output=True, timeout=25)
            process.communicate(timeout=10)
            self.assertEqual(self.common.inspect("container", app)["State"]["ExitCode"], 0)
            subprocess.run(["docker", "container", "start", app], check=True, capture_output=True, timeout=15)
            deadline = time.monotonic() + 30
            while True:
                ready = subprocess.run(["docker", "exec", app, "pg_isready", "-U", "postgres", "-d", "review_policy_test"],
                    check=False, capture_output=True, timeout=5)
                if ready.returncode == 0: break
                if time.monotonic() >= deadline: raise TimeoutError("FIXTURE_RESTART_TIMEOUT")
                time.sleep(.2)
        finally:
            if process.poll() is None: process.communicate("ROLLBACK;\n", timeout=10)
            process.stdin.close(); process.stdout.close(); process.stderr.close()
        result = self.collect()
        self.assertEqual(result["report"]["commit"], "unproven")
        self.assertEqual(result["privatePolicySnapshot"], self.plan["before"])
        self.assertFalse(result["report"]["automaticRetry"]); self.assertEqual(self.common.writes, 0)
        self.assertEqual(F.F.db("SELECT count(*) FROM platform_admin_audit_events").stdout.strip(), "0")

    def test_wrong_identity_database_rejected_before_policy_query(self):
        name = "review_identity_wrong"
        self.identity_sql("CREATE DATABASE " + name, "postgres")
        self.addCleanup(lambda: self.identity_sql("DROP DATABASE " + name, "postgres"))
        self.identity_source["database"] = name
        with self.assertRaisesRegex(ValueError, "IDENTITY_MISMATCH"): self.collect()
        self.assertFalse(any(b"platform_admin_audit_events" in sql for sql in self.calls))
        self.assertEqual(self.common.writes, 0)

    def test_real_business_blockers_and_conflicting_audit_do_not_grant_resume(self):
        self.f.migrate(self.plan)
        F.F.db("""INSERT INTO payments VALUES('pending'); INSERT INTO payment_refunds VALUES('processing');
INSERT INTO ai_personal_try_on_media VALUES('publishing'); INSERT INTO designer_generation.intents VALUES('pending');
UPDATE platform_admin_audit_events SET metadata=jsonb_set(metadata,'{fingerprint}',to_jsonb(repeat('0',64)));""")
        result = self.collect(); report = result["report"]
        self.assertEqual(report["commit"], "conflict")
        self.assertFalse(report["globalIdle"]); self.assertFalse(report["aiDrained"])
        self.assertEqual({v["kind"] for v in report["globalBlockers"]}, {"pendingPayments", "refunds", "personal"})
        self.assertEqual({v["kind"] for v in report["aiBlockers"]}, {"designerPendingIntents"})
        self.assertFalse(report["resumeAuthorized"]); self.assertEqual(self.common.writes, 1)
