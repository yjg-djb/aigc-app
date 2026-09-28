"""Real Docker/psql bridge tests in the dedicated network-disabled fixture only."""
import copy
import hashlib
import importlib.util
import json
import os
import queue
import subprocess
import tempfile
import threading
import unittest
from pathlib import Path


def load(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name + ".py"))
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


M, F, D = load("database"), load("test_transition"), load("drain")
CONTAINER = "ido-review-policy-test-20260927"


class Common:
    def __init__(self):
        self.writes = 0
        self.lose_ack = False
        self.before_write = None

    def inspect(self, _kind, identifier):
        return json.loads(subprocess.run(["docker", "inspect", identifier], capture_output=True,
                                        check=True, timeout=10).stdout)[0]

    def docker(self, args, data, *, timeout, limit):
        if data.startswith(b"BEGIN;\n"):
            self.writes += 1
            if self.before_write:
                self.before_write()
        result = subprocess.run(["docker", *args], input=data, capture_output=True, timeout=timeout, check=True)
        if self.lose_ack and data.startswith(b"BEGIN;\n"):
            raise TimeoutError("SYNTHETIC_COMMIT_ACK_LOST")
        if len(result.stdout) > limit:
            raise ValueError("OUTPUT_TOO_LARGE")
        return result.stdout


class DatabasePostgres(unittest.TestCase):
    def setUp(self):
        self.common = Common()
        container = self.common.inspect("container", CONTAINER)
        self.assertEqual(container["Config"]["Labels"].get("codex.task"), "review-database-adapter-20260928")
        self.assertEqual(container["HostConfig"]["NetworkMode"], "none")
        self.fixture = F.Transition()
        self.fixture.setUp()
        # Minimal extra drain relations; previous full application-schema tests
        # verify their real definitions. Do not weaken any production guard.
        F.db("""CREATE TABLE ai_credit_reservations(status text);
CREATE TABLE ai_generation_jobs(id uuid,status text);
CREATE TABLE ai_agent_submissions(state text);
CREATE TABLE ai_display_agent_submissions(state text);
CREATE TABLE ai_designer_turns(state text);
CREATE SCHEMA IF NOT EXISTS designer_generation;
DROP TABLE IF EXISTS designer_generation.intents;
CREATE TABLE designer_generation.intents(state text);
CREATE TABLE ai_private_publications(generation_id uuid);
CREATE TABLE ai_display_publications(state text);
CREATE TABLE ai_agent_app_tasks(generation_id uuid,agent text);
CREATE TABLE ai_confirmed_design_sources(generation_id uuid);""")
        self.source = {"containerId": container["Id"], "image": container["Image"],
                       "user": "postgres", "database": "review_policy_test"}
        identity = json.loads(F.db(M.IDENTITY).stdout)
        self.identity = hashlib.sha256(json.dumps(identity, separators=(",", ":")).encode()).hexdigest()
        self.temporary = tempfile.TemporaryDirectory(prefix="review-database-claim-")
        self.addCleanup(self.temporary.cleanup)
        self.swapped = False
        self.adapter = self.make()

    def tearDown(self):
        if self.swapped:
            self.admin("DROP DATABASE review_policy_test")
            self.admin("ALTER DATABASE review_policy_original RENAME TO review_policy_test")

    def admin(self, sql):
        subprocess.run(["docker", "exec", "-i", self.source["containerId"], "psql", "-X", "-qAt", "-v",
                        "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres"],
                       input=sql.encode(), check=True, capture_output=True, timeout=25)

    def make(self, expected=None):
        return M.PolicyDatabase(self.common, lambda: copy.deepcopy(self.source), lambda: True,
            expected or self.identity, F.SCOPE, transition=F.transition, drain=D,
            drain_sql=Path(__file__).with_name("drain.sql").read_text())

    def claim(self, authorization):
        # Same exclusive-create + fsync requirement as the production host journal.
        path = Path(self.temporary.name) / authorization
        try:
            with path.open("x") as stream:
                stream.write(authorization); stream.flush(); os.fsync(stream.fileno())
        except FileExistsError:
            return False
        return True

    def ready(self):
        F.db("UPDATE agent_model_invocations SET receipt='{}',receipt_sha256=repeat('f',64),completed_at=clock_timestamp()")
        return self.fixture.plan()

    def migrate(self, plan, adapter=None):
        return (adapter or self.adapter).migrate(plan, M.digest(plan), stopped=lambda: True, claim=self.claim)

    def test_unresolved_call_blocks_real_dispatch_then_zero_snapshot_is_read_only(self):
        before = self.fixture.history()
        self.assertEqual(self.adapter.drain()["counters"]["modelUnresolved"], 1)
        with self.assertRaisesRegex(ValueError, "NOT_DRAINED"):
            self.migrate(self.fixture.plan())
        self.assertEqual(self.fixture.history(), before)
        self.assertEqual(self.common.writes, 0)
        self.assertEqual(list(Path(self.temporary.name).iterdir()), [])
        self.ready()
        self.assertTrue(all(count == 0 for count in self.adapter.drain()["counters"].values()))

    def test_real_forward_reverse_migration_and_audit_preserve_history(self):
        plan = self.ready(); history = self.fixture.history()
        self.assertFalse(self.adapter.committed(plan))
        self.assertTrue(self.migrate(plan))
        self.assertTrue(self.adapter.committed(plan))
        self.assertTrue(self.adapter.verify_snapshot(plan["after"]))
        reverse = self.fixture.plan(reverse=True)
        self.assertTrue(self.migrate(reverse))
        self.assertTrue(self.adapter.committed(reverse))
        self.assertEqual(self.fixture.snapshot(), plan["before"])
        self.assertEqual(self.fixture.history(), history)
        self.assertEqual(self.common.writes, 2)

    def test_committed_response_loss_is_reconciled_without_second_dispatch(self):
        plan = self.ready(); self.common.lose_ack = True
        with self.assertRaisesRegex(TimeoutError, "COMMIT_ACK_LOST"):
            self.migrate(plan)
        restarted = self.make()
        self.assertTrue(restarted.committed(plan))
        with self.assertRaisesRegex(ValueError, "STATE_CHANGED"):
            self.migrate(plan, restarted)
        self.assertEqual(self.common.writes, 1)
        self.assertEqual(F.db("SELECT count(*) FROM platform_admin_audit_events").stdout.strip(), "1")

    def test_failure_before_commit_keeps_exclusive_claim_across_restart(self):
        self.ready()
        plan = self.fixture.plan(actor="22222222-2222-4222-8222-222222222222")
        with self.assertRaises(subprocess.CalledProcessError): self.migrate(plan)
        self.assertFalse(self.adapter.committed(plan))
        self.assertEqual(self.fixture.snapshot(), plan["before"])
        with self.assertRaisesRegex(ValueError, "ALREADY_CLAIMED"):
            self.migrate(plan, self.make())
        self.assertEqual(self.common.writes, 1)

    def test_wrong_database_identity_never_dispatches_mutation(self):
        plan = self.ready()
        with self.assertRaisesRegex(ValueError, "IDENTITY_MISMATCH"):
            self.migrate(plan, self.make("0" * 64))
        self.assertEqual(self.common.writes, 0)
        self.assertEqual(self.fixture.snapshot(), plan["before"])

    def test_database_replaced_after_readback_is_rejected_inside_write_transaction(self):
        plan = self.ready()
        def replace_database():
            self.admin("CREATE DATABASE review_policy_swap TEMPLATE review_policy_test")
            self.admin("ALTER DATABASE review_policy_test RENAME TO review_policy_original")
            self.swapped = True
            self.admin("ALTER DATABASE review_policy_swap RENAME TO review_policy_test")
        self.common.before_write = replace_database
        with self.assertRaises(subprocess.CalledProcessError) as caught:
            self.migrate(plan)
        self.assertIn(b"REVIEW_DATABASE_IDENTITY_MISMATCH", caught.exception.stderr)
        self.assertEqual(self.fixture.snapshot(), plan["before"])
        self.assertEqual(F.db("SELECT count(*) FROM platform_admin_audit_events").stdout.strip(), "0")

    def test_recovery_evidence_separates_exact_audit_from_later_usage(self):
        plan = self.ready(); self.migrate(plan)
        F.db("UPDATE agent_model_allowances SET image_used=image_used+2")
        history = self.fixture.history()
        self.assertFalse(self.adapter.committed(plan))
        evidence = self.adapter.transition_evidence(plan)
        self.assertEqual(evidence["audit_state"], "committed")
        self.assertEqual(evidence["policy"]["allowance"]["image_used"], 5)
        self.assertTrue(all(n == 0 for n in evidence["drain"]["counters"].values()))
        reverse = self.fixture.plan(before=evidence["policy"], reverse=True)
        self.assertTrue(self.migrate(reverse))
        self.assertEqual(self.fixture.snapshot()["allowance"]["image_used"], 5)
        self.assertEqual(self.fixture.history(), history)
        self.assertEqual(self.common.writes, 2)

    def test_recovery_audit_missing_conflicting_or_wrong_database_is_read_only(self):
        plan = self.ready()
        self.assertEqual(self.adapter.transition_evidence(plan)["audit_state"], "absent")
        self.migrate(plan)
        F.db("UPDATE platform_admin_audit_events SET metadata=jsonb_set(metadata,'{fingerprint}',to_jsonb(repeat('a',64)))")
        before = self.fixture.snapshot()
        self.assertEqual(self.adapter.transition_evidence(plan)["audit_state"], "conflict")
        with self.assertRaisesRegex(ValueError, "IDENTITY_MISMATCH"):
            self.make("0" * 64).transition_evidence(plan)
        self.assertEqual(self.fixture.snapshot(), before)
        self.assertEqual(self.common.writes, 1)

    def test_recovery_global_idle_retains_payments_refunds_and_personal_media(self):
        path = Path(__file__).resolve().parents[1] / "mobile-candidate/session-review-database.py"
        spec = importlib.util.spec_from_file_location("original_global_idle", path)
        module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
        F.db("""CREATE TABLE ai_personal_try_on_media(state text);
CREATE TABLE payments(status text);
CREATE TABLE payment_query_jobs(status text);
CREATE TABLE payment_refunds(status text);
CREATE TABLE payment_refund_commands(status text);""")
        self.assertTrue(self.adapter.verify_global_idle(module))
        for table, column, state in (("payments", "status", "pending"),
                                     ("payment_refunds", "status", "processing"),
                                     ("ai_personal_try_on_media", "state", "publishing")):
            with self.subTest(table=table):
                F.db(f"INSERT INTO {table}({column}) VALUES('{state}')")
                with self.assertRaisesRegex(ValueError, "GLOBAL_NOT_IDLE"):
                    self.adapter.verify_global_idle(module)
                F.db(f"DELETE FROM {table}")
        self.assertTrue(self.adapter.verify_global_idle(module))
        self.assertEqual(self.common.writes, 0)

    def test_audit_absent_while_original_transaction_pending_can_later_commit(self):
        plan = self.ready()
        self.assertTrue(plan["sql"].endswith("COMMIT;\n"))
        process = subprocess.Popen(["docker", "exec", "-i", self.source["containerId"], "psql",
            "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "review_policy_test"],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        try:
            process.stdin.write(plan["sql"].removesuffix("COMMIT;\n") + "SELECT 'inspection-pending';\n")
            process.stdin.flush()
            lines = queue.Queue()
            reader = threading.Thread(target=lambda: lines.put(process.stdout.readline()), daemon=True)
            reader.start()
            self.assertEqual(lines.get(timeout=10).strip(), "inspection-pending")
            pending = self.adapter.transition_evidence(plan)
            self.assertEqual(pending["audit_state"], "absent")
            self.assertEqual(pending["policy"], plan["before"])
            output, errors = process.communicate("COMMIT;\n", timeout=10)
            self.assertEqual((process.returncode, output, errors), (0, "", ""))
            committed = self.adapter.transition_evidence(plan)
            self.assertEqual(committed["audit_state"], "committed")
            self.assertEqual(committed["policy"], plan["after"])
            self.assertEqual(F.db("SELECT count(*) FROM platform_admin_audit_events").stdout.strip(), "1")
            self.assertEqual(self.common.writes, 0)  # Both evidence calls were RO.
        finally:
            if process.poll() is None:
                process.communicate("ROLLBACK;\n", timeout=10)
            process.stdin.close(); process.stdout.close(); process.stderr.close()
