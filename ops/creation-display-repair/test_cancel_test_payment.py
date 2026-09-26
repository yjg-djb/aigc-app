"""Real PostgreSQL transaction tests; disposable tmpfs container, no network."""
import importlib.util
import json
import subprocess
import time
import unittest
import uuid
from pathlib import Path

SPEC = importlib.util.spec_from_file_location('test_void_tool', Path(__file__).with_name('cancel-test-payment.py'))
TOOL = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(TOOL)
IMAGE = 'sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94'
FIXTURE = """
DROP SCHEMA public CASCADE; CREATE SCHEMA public;
CREATE TABLE orders(id uuid primary key,status text,payment_status text,payment_anomaly text,payment_due_at timestamptz);
CREATE TABLE payments(id uuid primary key,order_id uuid references orders(id),status text,failure_code text,
 created_at timestamptz,updated_at timestamptz,completed_at timestamptz,metadata jsonb);
CREATE TABLE payment_query_jobs(id uuid primary key,payment_id uuid references payments(id),status text,lease_owner text,lease_until timestamptz);
CREATE TABLE payment_provider_events(id uuid primary key,payment_id uuid references payments(id));
CREATE TABLE payment_refunds(id uuid primary key,payment_id uuid references payments(id));
INSERT INTO orders VALUES('00000000-0000-0000-0000-000000000001','cancelled','unpaid',null,now()-interval '1 day');
INSERT INTO payments VALUES('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000001',
 'pending',null,now()-interval '2 days',now()-interval '1 day',null,'{"original":"preserve"}');
INSERT INTO payment_query_jobs VALUES('00000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000002','dead_letter',null,null);
"""


class CancellationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.container = 'ido-test-void-' + uuid.uuid4().hex[:12]
        subprocess.run(['docker', 'run', '--detach', '--rm', '--pull=never', '--network=none',
            '--name', cls.container, '--label', 'io.ido.test=payment-void-20260927',
            '--tmpfs', '/var/lib/postgresql/data:rw,nosuid,nodev',
            '--env', 'POSTGRES_HOST_AUTH_METHOD=trust', IMAGE], capture_output=True, check=True)
        for _ in range(50):
            if subprocess.run(['docker', 'exec', cls.container, 'pg_isready', '-U', 'postgres'],
                              capture_output=True, check=False).returncode == 0:
                return
            time.sleep(0.2)
        cls.tearDownClass()
        raise RuntimeError('ISOLATED_DATABASE_NOT_READY')

    @classmethod
    def tearDownClass(cls):
        subprocess.run(['docker', 'stop', '--time', '3', cls.container], capture_output=True, check=True)

    def sql(self, sql, ok=True):
        result = subprocess.run(['docker', 'exec', '-i', self.container, 'psql', '-X', '-U', 'postgres',
            '-d', 'postgres', '-qAt', '-v', 'ON_ERROR_STOP=1'], input=sql, capture_output=True, text=True, check=False)
        if ok:
            self.assertEqual(result.returncode, 0, result.stderr)
        else:
            self.assertNotEqual(result.returncode, 0)
        return result.stdout.strip()

    def setUp(self):
        self.sql(FIXTURE)

    def snapshot(self):
        return json.loads(self.sql(TOOL.SNAPSHOT))

    def contents(self):
        return self.sql("SELECT json_build_object('p',(SELECT json_agg(p) FROM payments p),"
            "'o',(SELECT json_agg(o) FROM orders o),'q',(SELECT json_agg(q) FROM payment_query_jobs q));")

    def test_cancel_preserves_order_queries_and_complete_before_values(self):
        before = json.loads(self.contents())
        row = TOOL.validate(self.snapshot())
        self.sql(TOOL.mutation(row))
        after = json.loads(self.contents())
        self.assertEqual(before['o'], after['o'])
        self.assertEqual(before['q'], after['q'])
        payment = after['p'][0]
        self.assertEqual(payment['status'], 'failed')
        self.assertEqual(payment['failure_code'], 'USER_CONFIRMED_TEST_VOID')
        audit = payment['metadata'][TOOL.AUDIT]
        self.assertEqual(audit['providerOutcome'], 'not_asserted')
        self.assertEqual(payment['metadata']['original'], 'preserve')
        self.assertEqual(audit['before'], {k: before['p'][0][k] for k in ('status','failure_code','completed_at','updated_at')})
        receipt = json.loads(self.sql(TOOL.receipt_sql(row['reference'])))
        self.assertEqual(receipt['remainingPending'], 0)
        self.assertTrue(receipt['auditSaved'])

    def test_repeated_transaction_cannot_void_another_payment(self):
        sql = TOOL.mutation(TOOL.validate(self.snapshot()))
        self.sql(sql)
        before = self.contents()
        self.sql(sql, ok=False)
        self.assertEqual(before, self.contents())

    def test_audited_before_values_allow_exact_restoration_in_isolation(self):
        before = self.contents()
        self.sql(TOOL.mutation(TOOL.validate(self.snapshot())))
        self.sql("UPDATE payments SET status=metadata->'" + TOOL.AUDIT + "'->'before'->>'status',"
            "failure_code=metadata->'" + TOOL.AUDIT + "'->'before'->>'failure_code',"
            "completed_at=(metadata->'" + TOOL.AUDIT + "'->'before'->>'completed_at')::timestamptz,"
            "updated_at=(metadata->'" + TOOL.AUDIT + "'->'before'->>'updated_at')::timestamptz,metadata=metadata-'" + TOOL.AUDIT + "';")
        self.assertEqual(before, self.contents())

    def test_snapshot_refuses_unclosed_order(self):
        self.sql("UPDATE orders SET status='pending_payment';")
        with self.assertRaisesRegex(ValueError, 'TEST_ORDER_NOT_CANCELLED'):
            TOOL.validate(self.snapshot())

    def test_snapshot_refuses_two_pending_payments(self):
        self.sql("INSERT INTO payments SELECT '00000000-0000-0000-0000-000000000004',order_id,status,failure_code,created_at,updated_at,completed_at,metadata FROM payments;")
        with self.assertRaisesRegex(ValueError, 'TEST_PAYMENT_NOT_UNIQUE'):
            TOOL.validate(self.snapshot())

    def test_snapshot_rejects_injected_reference(self):
        row = TOOL.validate(self.snapshot())
        row['reference'] = "'; SELECT 1; --"
        with self.assertRaisesRegex(ValueError, 'TEST_PAYMENT_SNAPSHOT_INVALID'):
            TOOL.mutation(row)

    def test_concurrent_changes_refuse_without_partial_void(self):
        changes = [
            "UPDATE payments SET status='succeeded';",
            "UPDATE orders SET payment_status='paid';",
            "UPDATE orders SET status='pending_payment';",
            "UPDATE orders SET payment_anomaly='late_succeeded';",
            "UPDATE payment_query_jobs SET status='leased',lease_owner='worker',lease_until=now()+interval '1 minute';",
            "INSERT INTO payment_provider_events SELECT '00000000-0000-0000-0000-000000000004',id FROM payments;",
            "INSERT INTO payment_refunds SELECT '00000000-0000-0000-0000-000000000004',id FROM payments;",
            "UPDATE payments SET updated_at=now();",
            "UPDATE payments SET metadata=metadata||'{\"changed\":true}';",
            "UPDATE orders SET payment_due_at=now()+interval '30 minutes';",
        ]
        for change in changes:
            with self.subTest(change=change):
                self.sql(FIXTURE)
                sql = TOOL.mutation(TOOL.validate(self.snapshot()))
                self.sql(change)
                before = self.contents()
                self.sql(sql, ok=False)
                self.assertEqual(before, self.contents())


if __name__ == '__main__':
    unittest.main()
