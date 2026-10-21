"""Opt-in, cached-image PostgreSQL activity SQL tests using disposable synthetic data.

Run: python -B test_database_activity_postgres.py --run-local-postgres --report PATH
No network, host mounts, ports, business schema, credentials, services or live DB access.
"""

import argparse
import hashlib
import io
import json
import re
import subprocess
import time
import unittest
import uuid
from datetime import datetime, timezone
from pathlib import Path

IMAGE = "sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94"
SQL_SHA = "20e5b7906f9d8b9704b7cf4343427b618754414bc05b5b470a46b71df815c95e"
KEYS = (
    "jobs",
    "agent",
    "text",
    "personal",
    "pendingPayments",
    "queries",
    "refunds",
    "refundCommands",
    "creativeCompletedWithoutConfirmedSource",
    "creativeDeliveryEligibleAnyScope",
    "designerOutcomeUnknown",
    "designerGenerationIntentsPending",
    "creativeSubmissionsPrepared",
    "creativeSubmissionsDispatching",
    "creativeSubmissionsOutcomeUnknown",
    "displaySubmissionsPrepared",
    "displaySubmissionsDispatching",
    "displaySubmissionsOutcomeUnknown",
    "purchaseIntentsPrepared",
    "generationJobsUnknownState",
    "engineTasksUnknownState",
    "designerTurnsUnknownState",
    "designerGenerationIntentsUnknownState",
    "creativeSubmissionsUnknownState",
    "displaySubmissionsUnknownState",
    "purchaseIntentsUnknownState",
)
SCHEMA = """
CREATE SCHEMA designer_generation;
CREATE TABLE public.ai_generation_jobs (id integer, status text);
CREATE TABLE public.agent_runtime_tasks (status text);
CREATE TABLE public.ai_designer_turns (id integer, state text);
CREATE TABLE public.ai_personal_try_on_media (state text);
CREATE TABLE public.payments (status text);
CREATE TABLE public.payment_query_jobs (status text);
CREATE TABLE public.payment_refunds (status text);
CREATE TABLE public.payment_refund_commands (status text);
CREATE TABLE public.ai_agent_app_tasks (
 generation_id integer, user_id integer, agent text, next_check_at timestamptz, reason text
);
CREATE TABLE public.profiles (id integer, account_status text);
CREATE TABLE public.ai_confirmed_design_sources (generation_id integer);
CREATE TABLE public.ai_display_result_reviews (generation_id integer);
CREATE TABLE public.ai_agent_app_failures (generation_id integer);
CREATE TABLE public.ai_private_results (generation_id integer, state text, expires_at timestamptz);
CREATE TABLE designer_generation.intents (id integer, state text);
CREATE TABLE public.ai_agent_submissions (generation_id integer, state text);
CREATE TABLE public.ai_display_agent_submissions (generation_id integer, state text);
CREATE TABLE public.designer_order_intents (state text, expires_at timestamptz);
"""
TABLES = re.findall(r"CREATE TABLE ([a-z_.]+)", SCHEMA)
PREFIX = """BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='8s';
SET LOCAL lock_timeout='2s';
SET LOCAL idle_in_transaction_session_timeout='10s';
SET LOCAL search_path=pg_catalog,public;
SET LOCAL row_security=off;
"""
SESSION = None


def require(ok, code):
    if ok is not True:
        raise RuntimeError(code)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


class LocalPostgres:
    def __init__(self, sql):
        self.sql = sql
        self.name = "ido-r11-activity-test-" + uuid.uuid4().hex
        self.container = None
        self.created = False
        self.cleanup_confirmed = False
        self.version = None

    @staticmethod
    def docker(args, data=None, timeout=20):
        return subprocess.run(
            ["docker", *args],
            input=data,
            capture_output=True,
            timeout=timeout,
            check=False,
        )

    def start(self):
        found = self.docker(["image", "inspect", "--format", "{{.Id}}", IMAGE])
        require(
            found.returncode == 0 and found.stdout.decode().strip() == IMAGE,
            "ACTIVITY_TEST_CACHED_IMAGE_REQUIRED",
        )
        created = self.docker(
            [
                "create",
                "--pull=never",
                "--name",
                self.name,
                "--label",
                "io.ido.review11.activity-test=" + self.name,
                "--network",
                "none",
                "--read-only",
                "--memory",
                "512m",
                "--cpus",
                "1",
                "--pids-limit",
                "128",
                "--security-opt",
                "no-new-privileges",
                "--tmpfs",
                "/var/lib/postgresql/data:rw,nosuid,nodev,mode=0700,size=256m",
                "--tmpfs",
                "/var/run/postgresql:rw,nosuid,nodev,mode=0755,size=8m",
                "--tmpfs",
                "/tmp:rw,nosuid,nodev,noexec,mode=0700,size=16m",
                "--env",
                "POSTGRES_HOST_AUTH_METHOD=trust",
                "--env",
                "POSTGRES_DB=activity_fixture",
                IMAGE,
                "postgres",
                "-c",
                "shared_buffers=16MB",
                "-c",
                "max_connections=10",
            ]
        )
        require(created.returncode == 0, "ACTIVITY_TEST_CREATE_FAILED")
        self.created = True
        identifier = created.stdout.decode().strip()
        require(re.fullmatch("[a-f0-9]{64}", identifier) is not None, "ACTIVITY_TEST_CONTAINER_ID")
        self.container = identifier
        inspected = self.docker(["inspect", self.container])
        require(inspected.returncode == 0, "ACTIVITY_TEST_INSPECT_FAILED")
        row = json.loads(inspected.stdout)[0]
        require(
            row["Id"] == self.container
            and row["Image"] == IMAGE
            and row["Name"] == "/" + self.name
            and row["Config"]["Labels"]["io.ido.review11.activity-test"] == self.name
            and row["HostConfig"]["NetworkMode"] == "none"
            and row["HostConfig"]["ReadonlyRootfs"] is True
            and not row["HostConfig"]["PortBindings"]
            and not row["HostConfig"]["Binds"]
            and all(m["Type"] == "tmpfs" for m in row["Mounts"]),
            "ACTIVITY_TEST_ISOLATION_FAILED",
        )
        require(
            self.docker(["start", self.container]).returncode == 0, "ACTIVITY_TEST_START_FAILED"
        )
        for _ in range(100):
            ready = self.docker(
                [
                    "exec",
                    "--user",
                    "postgres",
                    self.container,
                    "pg_isready",
                    "-q",
                    "-d",
                    "activity_fixture",
                ]
            )
            if ready.returncode == 0:
                break
            time.sleep(0.1)
        else:
            raise RuntimeError("ACTIVITY_TEST_START_TIMEOUT")
        self.version = self.execute("SHOW server_version;").strip()
        require(
            re.fullmatch(r"16\.[0-9]+(?: \([A-Za-z0-9 .+~:-]+\))?", self.version) is not None,
            "ACTIVITY_TEST_POSTGRES_VERSION",
        )
        self.execute(SCHEMA)

    def query(self, sql):
        require(self.container is not None, "ACTIVITY_TEST_NOT_STARTED")
        return self.docker(
            [
                "exec",
                "-i",
                "--user",
                "postgres",
                self.container,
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
            ],
            sql.encode(),
        )

    def execute(self, sql):
        result = self.query(sql)
        require(result.returncode == 0, "ACTIVITY_TEST_FIXTURE_QUERY_FAILED")
        return result.stdout.decode()

    def counts(self):
        raw = self.execute(PREFIX + self.sql + "\nROLLBACK;\n")
        value = json.loads(raw)
        require(
            set(value) == set(KEYS) and all(type(n) is int and n >= 0 for n in value.values()),
            "ACTIVITY_TEST_RESULT_CONTRACT",
        )
        return value

    def reset(self):
        self.execute("TRUNCATE " + ",".join(TABLES) + ";")

    def close(self):
        if not self.created:
            return
        target = self.container or self.name
        inspected = self.docker(["inspect", target])
        require(inspected.returncode == 0, "ACTIVITY_TEST_CLEANUP_OWNERSHIP_UNCONFIRMED")
        row = json.loads(inspected.stdout)[0]
        require(
            row["Name"] == "/" + self.name
            and row["Image"] == IMAGE
            and row["Config"]["Labels"].get("io.ido.review11.activity-test") == self.name
            and (self.container is None or row["Id"] == self.container),
            "ACTIVITY_TEST_CLEANUP_OWNERSHIP_UNCONFIRMED",
        )
        removed = self.docker(["rm", "--force", row["Id"]])
        require(
            removed.returncode == 0 and removed.stdout.decode().strip() == row["Id"],
            "ACTIVITY_TEST_CLEANUP_FAILED",
        )
        remaining = self.docker(
            ["ps", "-a", "--no-trunc", "--filter", "id=" + row["Id"], "--format", "{{.ID}}"]
        )
        require(
            remaining.returncode == 0 and remaining.stdout.strip() == b"",
            "ACTIVITY_TEST_CLEANUP_UNCONFIRMED",
        )
        self.cleanup_confirmed = True


class DatabaseActivityPostgresTests(unittest.TestCase):
    def setUp(self):
        require(SESSION is not None, "ACTIVITY_TEST_OPT_IN_REQUIRED")
        self.db = SESSION
        self.db.reset()

    def assert_counts(self, **expected):
        actual = self.db.counts()
        self.assertEqual(actual, dict.fromkeys(KEYS, 0) | expected)

    def creative(self):
        self.db.execute("""
INSERT INTO public.profiles VALUES (1,'active');
INSERT INTO public.ai_generation_jobs VALUES (1,'completed');
INSERT INTO public.ai_agent_app_tasks VALUES (1,1,'creative',now()-interval '1 day',NULL);
""")

    def test_empty_is_exact_26_nonnegative_integer_zeros(self):
        self.assert_counts()

    def test_legacy_eight_predicates_and_terminal_exclusions(self):
        self.db.execute("""
INSERT INTO ai_generation_jobs(status) VALUES ('queued'),('processing'),('cancel_requested'),
 ('completed'),('failed'),('cancelled');
INSERT INTO agent_runtime_tasks VALUES ('queued'),('running'),('completed'),('failed');
INSERT INTO ai_designer_turns(state) VALUES ('queued'),('running'),('completed'),('failed');
INSERT INTO ai_personal_try_on_media VALUES ('reviewing'),('publishing'),('active');
INSERT INTO payments VALUES ('pending'),('succeeded');
INSERT INTO payment_query_jobs VALUES ('scheduled'),('leased'),('retry_wait'),('processing'),
 ('running'),('completed');
INSERT INTO payment_refunds VALUES ('pending'),('processing'),('succeeded');
INSERT INTO payment_refund_commands VALUES ('pending'),('scheduled'),('leased'),('retry_wait'),
 ('processing'),('completed');
""")
        self.assert_counts(
            jobs=3,
            agent=2,
            text=2,
            personal=2,
            pendingPayments=1,
            queries=5,
            refunds=2,
            refundCommands=5,
        )

    def test_all_new_submission_states_remain_separate(self):
        self.db.execute("""
INSERT INTO ai_agent_submissions(state) VALUES ('prepared'),('dispatching'),
 ('outcome_unknown'),('bound');
INSERT INTO ai_display_agent_submissions(state) VALUES ('prepared'),('dispatching'),
 ('outcome_unknown'),('bound');
""")
        self.assert_counts(
            creativeSubmissionsPrepared=1,
            creativeSubmissionsDispatching=1,
            creativeSubmissionsOutcomeUnknown=1,
            displaySubmissionsPrepared=1,
            displaySubmissionsDispatching=1,
            displaySubmissionsOutcomeUnknown=1,
        )

    def test_completed_creative_without_source_is_due(self):
        self.creative()
        self.assert_counts(
            creativeCompletedWithoutConfirmedSource=1, creativeDeliveryEligibleAnyScope=1
        )

    def test_confirmed_source_removes_both_delivery_candidates(self):
        self.creative()
        self.db.execute("INSERT INTO ai_confirmed_design_sources VALUES (1);")
        self.assert_counts()

    def test_inactive_owner_and_future_check_keep_unresolved_inventory(self):
        for statement in (
            "UPDATE profiles SET account_status='suspended';",
            "UPDATE ai_agent_app_tasks SET next_check_at=now()+interval '1 day';",
        ):
            with self.subTest(condition=statement):
                self.db.reset()
                self.creative()
                self.db.execute(statement)
                self.assert_counts(creativeCompletedWithoutConfirmedSource=1)

    def test_three_blocked_reasons_keep_inventory_but_not_eligibility(self):
        for reason in (
            "AI_AGENT_UPSTREAM_FAILED",
            "AI_AGENT_INPUT_REVIEW_REQUIRED",
            "AI_AGENT_CONTENT_REVIEW_REQUIRED",
        ):
            with self.subTest(reason=reason):
                self.db.reset()
                self.creative()
                self.db.execute("UPDATE ai_agent_app_tasks SET reason='" + reason + "';")
                self.assert_counts(creativeCompletedWithoutConfirmedSource=1)

    def test_receipt_pending_reason_is_still_eligible(self):
        self.creative()
        self.db.execute("UPDATE ai_agent_app_tasks SET reason='AI_AGENT_RECEIPT_PENDING';")
        self.assert_counts(
            creativeCompletedWithoutConfirmedSource=1, creativeDeliveryEligibleAnyScope=1
        )

    def test_review_or_failure_receipt_blocks_eligibility_only(self):
        for table in ("ai_display_result_reviews", "ai_agent_app_failures"):
            with self.subTest(table=table):
                self.db.reset()
                self.creative()
                self.db.execute("INSERT INTO " + table + " VALUES (1);")
                self.assert_counts(creativeCompletedWithoutConfirmedSource=1)

    def test_revoked_expired_and_valid_assets_follow_claim_predicate(self):
        for state, interval, eligible in (
            ("revoked", "1 day", 0),
            ("active", "-1 day", 0),
            ("active", "1 day", 1),
        ):
            with self.subTest(state=state, interval=interval):
                self.db.reset()
                self.creative()
                self.db.execute(
                    "INSERT INTO ai_private_results VALUES (1,'"
                    + state
                    + "',now()+interval '"
                    + interval
                    + "');"
                )
                self.assert_counts(
                    creativeCompletedWithoutConfirmedSource=1,
                    creativeDeliveryEligibleAnyScope=eligible,
                )

    def test_display_completed_and_failed_creative_are_not_delivery_candidates(self):
        self.creative()
        self.db.execute("UPDATE ai_agent_app_tasks SET agent='display';")
        self.assert_counts()
        self.db.execute(
            "UPDATE ai_agent_app_tasks SET agent='creative';"
            "UPDATE ai_generation_jobs SET status='failed';"
        )
        self.assert_counts()

    def test_terminal_turns_still_leave_durable_pending_intents(self):
        self.db.execute("""
INSERT INTO ai_designer_turns VALUES (1,'completed'),(2,'failed'),(3,'outcome_unknown');
INSERT INTO designer_generation.intents VALUES (1,'pending'),(2,'pending'),(3,'pending'),
 (4,'admitted'),(5,'rejected'),(6,'needs_clarification');
""")
        self.assert_counts(designerOutcomeUnknown=1, designerGenerationIntentsPending=3)

    def test_terminal_jobs_do_not_hide_unbound_submissions(self):
        self.db.execute("""
INSERT INTO ai_generation_jobs VALUES (1,'failed'),(2,'cancelled'),(3,'completed');
INSERT INTO ai_agent_submissions VALUES (1,'prepared'),(2,'dispatching'),(3,'outcome_unknown');
INSERT INTO ai_display_agent_submissions VALUES (1,'prepared'),(2,'dispatching'),
 (3,'outcome_unknown');
""")
        self.assert_counts(
            creativeSubmissionsPrepared=1,
            creativeSubmissionsDispatching=1,
            creativeSubmissionsOutcomeUnknown=1,
            displaySubmissionsPrepared=1,
            displaySubmissionsDispatching=1,
            displaySubmissionsOutcomeUnknown=1,
        )

    def test_expired_time_does_not_hide_prepared_purchase_intent(self):
        self.db.execute("""
INSERT INTO designer_order_intents VALUES ('prepared',now()-interval '1 day'),
 ('prepared',now()+interval '1 day'),('resolved',now()),('expired',now());
""")
        self.assert_counts(purchaseIntentsPrepared=2)

    def test_unknown_and_null_states_are_counted_in_all_seven_domains(self):
        for table, column in (
            ("ai_generation_jobs", "status"),
            ("agent_runtime_tasks", "status"),
            ("ai_designer_turns", "state"),
            ("designer_generation.intents", "state"),
            ("ai_agent_submissions", "state"),
            ("ai_display_agent_submissions", "state"),
            ("designer_order_intents", "state"),
        ):
            self.db.execute(
                "INSERT INTO " + table + "(" + column + ") VALUES ('synthetic_unknown'),(NULL);"
            )
        self.assert_counts(
            generationJobsUnknownState=2,
            engineTasksUnknownState=2,
            designerTurnsUnknownState=2,
            designerGenerationIntentsUnknownState=2,
            creativeSubmissionsUnknownState=2,
            displaySubmissionsUnknownState=2,
            purchaseIntentsUnknownState=2,
        )

    def test_read_only_transaction_rejects_writes_with_sqlstate_25006(self):
        result = self.db.query(PREFIX + "INSERT INTO public.payments VALUES ('pending');ROLLBACK;")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(b"25006", result.stderr)
        self.assert_counts()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run-local-postgres", action="store_true", required=True)
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    sql_raw = Path(__file__).with_name("database-activity.sql").read_bytes()
    require(digest(sql_raw) == SQL_SHA, "ACTIVITY_TEST_SQL_CHANGED")
    session = LocalPostgres(sql_raw.decode())
    global SESSION
    SESSION = session
    result = None
    failure = None
    started = time.monotonic()
    try:
        session.start()
        suite = unittest.defaultTestLoader.loadTestsFromTestCase(DatabaseActivityPostgresTests)
        result = unittest.TextTestRunner(stream=io.StringIO(), verbosity=2).run(suite)
    except (RuntimeError, OSError, ValueError, subprocess.SubprocessError) as error:
        failure = (
            str(error) if re.fullmatch("ACTIVITY_TEST_[A-Z_]+", str(error)) else "TEST_REFUSED"
        )
    finally:
        try:
            session.close()
        except (RuntimeError, OSError, ValueError, subprocess.SubprocessError):
            failure = "ACTIVITY_TEST_CLEANUP_UNCONFIRMED"
        SESSION = None
    passed = (
        result is not None and result.wasSuccessful() and session.cleanup_confirmed and not failure
    )
    report = {
        "format": "ido-review11-local-database-activity-validation-v1",
        "status": "passed" if passed else "failed",
        "checkedAtUtc": datetime.now(timezone.utc).isoformat(),
        "postgresImage": IMAGE,
        "postgresVersion": session.version,
        "sqlSha256": SQL_SHA,
        "sqlBytes": len(sql_raw),
        "testSourceSha256": digest(Path(__file__).read_bytes()),
        "testSourceBytes": Path(__file__).stat().st_size,
        "testsRun": 0 if result is None else result.testsRun,
        "failures": 0 if result is None else len(result.failures),
        "errors": 0 if result is None else len(result.errors),
        "skipped": 0 if result is None else len(result.skipped),
        "failureCode": failure,
        "failedTests": []
        if result is None
        else sorted(t.id().split(".")[-1] for t, _ in result.failures + result.errors),
        "elapsedSeconds": round(time.monotonic() - started, 3),
        "activityKeyCount": len(KEYS),
        "activityKeys": list(KEYS),
        "syntheticSchemaOnly": True,
        "completeProductionCatalogVerified": False,
        "network": "none",
        "hostPorts": 0,
        "hostMounts": 0,
        "imagePulls": 0,
        "postgresDataStorage": "disposable-tmpfs",
        "containerCreated": session.created,
        "containerCleanupConfirmed": session.cleanup_confirmed,
        "onlineDatabaseAccessed": False,
        "businessServicesChanged": False,
        "writerQuiescenceVerified": False,
        "rollbackCompatibilityVerified": False,
        "rolloutReady": False,
    }
    raw = (json.dumps(report, sort_keys=True, indent=2) + "\n").encode()
    if args.report:
        require(not args.report.exists(), "ACTIVITY_TEST_REPORT_EXISTS")
        args.report.write_bytes(raw)
    print(raw.decode(), end="")
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
