"""Isolated local PostgreSQL proof of the unchanged R10 expiry filter; no provider calls."""

import argparse
import ast
import hashlib
import io
import json
import subprocess
import unittest
from datetime import datetime, timezone
from pathlib import Path

SOURCE = "631f201c90eafcd9560931a756e0b5f4a7f4556c"
SQL_SHA = "eafc25a7b096a4d3f753f97b6237f09e3f80d471aa7789f933836206ddeaba5b"
SCHEMA = """
CREATE TABLE public.orders (id integer PRIMARY KEY, status text, payment_status text,
 payment_due_at timestamptz);
CREATE TABLE public.payments (id integer PRIMARY KEY, order_id integer, provider text,
 provider_payment_id text, status text, provider_expires_at timestamptz);
CREATE TABLE public.payment_query_jobs (payment_id integer, status text);
"""
BASE = """
INSERT INTO public.orders VALUES(1,'cancelled','unpaid',now()-interval '2 hours');
INSERT INTO public.payments VALUES(1,1,'alipay',NULL,'pending',now()-interval '2 hours');
"""
SESSION = None
SQL = None
OLD_SQL = None
PREFIX = None


class PriorExpiryTests(unittest.TestCase):
    def setUp(self):
        self.db = SESSION
        self.db.execute("TRUNCATE public.payment_query_jobs,public.payments,public.orders;")

    def assert_counts(self, pending, matching, prefix=None):
        raw = self.db.execute((PREFIX if prefix is None else prefix) + SQL + OLD_SQL + "ROLLBACK;")
        actual, old = [json.loads(line) for line in raw.splitlines() if line.strip()]
        self.assertEqual(actual, {"pending": pending, "matchesPriorExpiryFilter": matching})
        self.assertTrue(all(type(n) is int and n >= 0 for n in actual.values()))
        self.assertEqual(old, {"pending": pending, "expiredUnpayable": matching})

    def test_empty_exact_zeros(self):
        self.assert_counts(0, 0)

    def test_qualifying_two_providers_reference_not_required(self):
        self.db.execute(
            BASE
            + """
INSERT INTO public.orders VALUES(2,'cancelled','unpaid',now()-interval '2 hours');
INSERT INTO public.payments VALUES(2,2,'synthetic-other',NULL,'pending',now()-interval '2 hours');
"""
        )
        self.assert_counts(2, 2)
        self.db.execute("UPDATE public.payments SET provider_expires_at=now() WHERE id=2;")
        self.assert_counts(2, 1)

    def test_nonpending_excluded(self):
        self.db.execute(BASE + "UPDATE public.payments SET status='failed';")
        self.assert_counts(0, 0)

    def test_order_status_payment_state_and_missing_order(self):
        self.db.execute("""
INSERT INTO public.orders VALUES
 (1,'pending_payment','unpaid',now()-interval '2 hours'),
 (2,'cancelled','paid',now()-interval '2 hours'),
 (3,NULL,'unpaid',now()-interval '2 hours'),
 (4,'cancelled',NULL,now()-interval '2 hours');
INSERT INTO public.payments
 SELECT n,n,'alipay',NULL,'pending',now()-interval '2 hours' FROM generate_series(1,5) n;
""")
        self.assert_counts(5, 0)

    def test_null_future_and_recent_deadlines(self):
        self.db.execute("""
INSERT INTO public.orders VALUES
 (1,'cancelled','unpaid',NULL),
 (2,'cancelled','unpaid',now()+interval '1 hour'),
 (3,'cancelled','unpaid',now()-interval '30 minutes'),
 (4,'cancelled','unpaid',now()-interval '2 hours'),
 (5,'cancelled','unpaid',now()-interval '2 hours'),
 (6,'cancelled','unpaid',now()-interval '2 hours');
INSERT INTO public.payments
 SELECT n,n,'alipay',NULL,'pending',CASE n WHEN 4 THEN NULL WHEN 5 THEN
 now()+interval '1 hour' WHEN 6 THEN now()-interval '30 minutes'
 ELSE now()-interval '2 hours' END FROM generate_series(1,6) n;
""")
        self.assert_counts(6, 0)

    def test_strict_one_hour_boundary_same_transaction_clock(self):
        # This one synthetic fixture uses a write transaction to hold one now() for insert/SELECT.
        # The unmodified SELECT is then compared with R10; the other reads use READ ONLY.
        self.assert_counts(
            3,
            1,
            prefix="""BEGIN;
INSERT INTO public.orders VALUES
 (1,'cancelled','unpaid',now()-interval '1 hour'),
 (2,'cancelled','unpaid',now()-interval '1 hour 1 microsecond'),
 (3,'cancelled','unpaid',now()-interval '59 minutes 59.999999 seconds');
INSERT INTO public.payments
 SELECT id,id,'alipay',NULL,'pending',payment_due_at FROM public.orders;
""",
        )

    def test_each_legacy_active_query_state_blocks(self):
        self.db.execute(BASE)
        for state in ("scheduled", "leased", "retry_wait", "processing", "running"):
            with self.subTest(state=state):
                self.db.execute(
                    "TRUNCATE public.payment_query_jobs;"
                    + "INSERT INTO public.payment_query_jobs VALUES(1,'"
                    + state
                    + "');"
                )
                self.assert_counts(1, 0)

    def test_completed_dead_letter_and_unrelated_active_do_not_block(self):
        self.db.execute(
            BASE
            + """
INSERT INTO public.payment_query_jobs VALUES(1,'completed'),(1,'dead_letter'),(2,'leased');
"""
        )
        self.assert_counts(1, 1)

    def test_unknown_null_query_states_do_not_strengthen_legacy_rule(self):
        self.db.execute(
            BASE
            + """
INSERT INTO public.payment_query_jobs VALUES(1,'synthetic-unknown'),(1,NULL);
"""
        )
        self.assert_counts(1, 1)

    def test_readonly_transaction_rejects_write(self):
        result = self.db.query(PREFIX + "INSERT INTO public.orders(id) VALUES(123);ROLLBACK;")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(b"25006", result.stderr)
        self.assert_counts(0, 0)


def main():
    global SESSION, SQL, OLD_SQL, PREFIX
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run-local-postgres", required=True, action="store_true")
    parser.add_argument("--repo", required=True, type=Path)
    parser.add_argument("--git", required=True)
    parser.add_argument("--report", required=True, type=Path)
    args = parser.parse_args()
    if args.report.exists():
        raise ValueError("REPORT_EXISTS")
    sql_raw = (args.repo / "ops/creation-review11-release-20261021/payment-expiry.sql").read_bytes()
    if hashlib.sha256(sql_raw).hexdigest() != SQL_SHA:
        raise ValueError("SQL_PIN")
    SQL = sql_raw.decode()
    helper_raw = (
        args.repo / "ops/creation-review11-release-20261021/test_database_activity_postgres.py"
    ).read_bytes()
    namespace = {"__name__": "local_pg_helper"}
    exec(compile(helper_raw, "local_pg_helper", "exec"), namespace)
    namespace["SCHEMA"] = SCHEMA
    PREFIX = namespace["PREFIX"]
    original = subprocess.run(
        [
            args.git,
            "-C",
            str(args.repo),
            "show",
            SOURCE + ":ops/creation-review10-release-20261020/switch.py",
        ],
        capture_output=True,
        check=True,
    ).stdout
    for node in ast.parse(original).body:
        if isinstance(node, ast.Assign) and any(
            isinstance(target, ast.Name) and target.id == "STALE_PAYMENTS_SQL"
            for target in node.targets
        ):
            OLD_SQL = ast.literal_eval(node.value)
    if not isinstance(OLD_SQL, str):
        raise ValueError("SOURCE_SQL_MISSING")
    SESSION = namespace["LocalPostgres"](SQL)
    stream = io.StringIO()
    try:
        SESSION.start()
        suite = unittest.defaultTestLoader.loadTestsFromTestCase(PriorExpiryTests)
        result = unittest.TextTestRunner(stream=stream, verbosity=2).run(suite)
    finally:
        SESSION.close()
    report = {
        "format": "ido-review11-local-pending-payment-classification-validation-v1",
        "checkedAtUtc": datetime.now(timezone.utc).isoformat(),
        "status": "passed" if result.wasSuccessful() else "failed",
        "testsRun": result.testsRun,
        "failures": len(result.failures),
        "errors": len(result.errors),
        "skipped": len(result.skipped),
        "postgresVersion": SESSION.version,
        "image": namespace["IMAGE"],
        "cleanupConfirmed": SESSION.cleanup_confirmed,
        "sourceCommit": SOURCE,
        "sqlBytes": len(sql_raw),
        "sqlSha256": hashlib.sha256(sql_raw).hexdigest(),
        "legacySqlSha256": hashlib.sha256(OLD_SQL.encode()).hexdigest(),
        "helperSha256": hashlib.sha256(helper_raw).hexdigest(),
        "testScriptSha256": hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
        "legacyFilterResultsEqualAcrossAllCountAssertions": result.wasSuccessful(),
        "testMethods": unittest.defaultTestLoader.getTestCaseNames(PriorExpiryTests),
        "exactBoundaryFixtureUsesSingleLocalWriteTransaction": True,
        "otherCountAssertionsUseRepeatableReadReadOnly": True,
        "providerAgnosticLegacyRule": True,
        "unknownQueryStatesExcludedFromLegacyActiveSet": True,
        "noProviderCalls": True,
        "noServerAccess": True,
        "network": "none",
        "hostMounts": 0,
        "publishedPorts": 0,
        "imagesPulled": 0,
        "imagesBuilt": 0,
        "scope": "synthetic schema and historical local filter; no provider or release proof",
        "rolloutReady": False,
    }
    args.report.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(
        json.dumps(
            {
                "testsRun": result.testsRun,
                "passed": result.wasSuccessful(),
                "cleanupConfirmed": SESSION.cleanup_confirmed,
            }
        )
    )
    if not result.wasSuccessful():
        print(stream.getvalue())
    return 0 if result.wasSuccessful() else 1


if __name__ == "__main__":
    raise SystemExit(main())
