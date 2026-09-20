"""Local disposable PostgreSQL; synthetic runtime metadata, real fixed queries."""
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('database_tests', ROOT / 'tests/ops/test_session_review_database.py')
T = importlib.util.module_from_spec(spec)
spec.loader.exec_module(T)
D, R, W = T.D, T.R, T.W
CID = os.environ['SESSION_DATABASE_REHEARSAL_ID']
TAG = os.environ['SESSION_DATABASE_REHEARSAL_TAG']
assert re.fullmatch('[a-f0-9]{64}', CID) and re.fullmatch('[a-f0-9]{32}', TAG)
meta = json.loads(subprocess.check_output(['docker', 'inspect', CID]))[0]
assert meta['Id'] == CID and meta['Config']['Labels']['codex.session-database-rehearsal'] == TAG
assert meta['HostConfig']['NetworkMode'] == 'none' and not meta['HostConfig']['Binds']
assert all(m['Type'] == 'tmpfs' for m in meta['Mounts'])
DATABASE = 'ido_mobile_candidate_' + D.ID


def sql(query, check=True):
    result = subprocess.run(['docker', 'exec', '-i', '--user', 'postgres', CID, 'psql', '-X', '--no-password',
                             '-h', '/var/run/postgresql', '-U', 'postgres', '-d', DATABASE, '-qAt', '-v', 'ON_ERROR_STOP=1'],
                            input=query.encode(), stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=15)
    if check and result.returncode:
        raise RuntimeError('LOCAL_POSTGRES_FIXTURE_FAILED')
    return result


def fixture():
    tables = {'ai_generation_jobs': 'status', 'agent_runtime_tasks': 'status', 'ai_designer_turns': 'state',
              'ai_personal_try_on_media': 'state', 'payments': 'status', 'payment_query_jobs': 'status',
              'payment_refunds': 'status', 'payment_refund_commands': 'status'}
    statements = [f'CREATE TABLE {table} ({field} text NOT NULL);' for table, field in tables.items()]
    statements += ["CREATE TABLE ai_agent_safety_reviews(data_id text PRIMARY KEY,scope_hash text,state text,purpose text,decision text,completed_at timestamptz);",
                   "CREATE TABLE ai_agent_safety_budgets(scope_hash text PRIMARY KEY,max_calls integer);",
                   f"INSERT INTO ai_agent_safety_budgets VALUES('{R.SCOPE}',18);",
                   f"INSERT INTO ai_agent_safety_reviews VALUES('{R.OLD_ACCEPTANCE}','{R.SCOPE}','completed','probe','allow',now()-interval '1 hour');",
                   f"INSERT INTO ai_agent_safety_reviews SELECT 'fixture-'||n,'{R.SCOPE}',CASE WHEN n<=2 THEN 'uncertain' ELSE 'completed' END,'probe','allow',now()-interval '1 hour' FROM generate_series(1,11) n;",
                   f"INSERT INTO ai_agent_safety_reviews VALUES('{D.ACCEPTANCE}','{R.SCOPE}','completed','probe','allow',now()-interval '1 hour');"]
    sql('\n'.join(statements))


class LiveTests(unittest.TestCase):
    guard = T.DatabaseTests.guard
    docker = T.DatabaseTests.docker

    def setUp(self):
        T.DatabaseTests.setUp(self)
        sql('DELETE FROM payments;')  # Only this owned temporary fixture database.
        def dispatch(args, raw, **options):
            self.assertEqual(args[:5], ['exec', '-i', '--user', 'postgres', 'a' * 64])
            args = [*args[:4], CID, *args[5:]]
            process = subprocess.run(['docker', *args], input=raw, stdout=subprocess.PIPE,
                                     stderr=subprocess.DEVNULL, timeout=options['timeout'])
            self.assertEqual(process.returncode, 0)
            self.assertLessEqual(len(process.stdout), options['limit'])
            return process.stdout
        self.common.docker = dispatch

    def test_real_empty_workload_is_idle(self):
        self.assertTrue(self.db.verify_idle(self.state))

    def test_real_pending_payment_blocks(self):
        sql("INSERT INTO payments VALUES('pending');")
        with self.assertRaises(ValueError):
            self.db.verify_idle(self.state)

    def test_real_review_snapshot_time_and_fingerprint(self):
        snapshot = R.snapshot(self.db)
        R.validate(snapshot, after=True)
        proof = self.db.database(W.SQL)
        self.assertEqual(proof['acceptanceId'], D.ACCEPTANCE)
        self.assertEqual(proof['state'], 'completed')
        self.assertRegex(self.db.database(D.ROW_SQL), '^[a-f0-9]{64}$')

    def test_postgres_rejects_write_inside_readonly_prefix(self):
        result = sql(D.PREFIX + "INSERT INTO payments VALUES('pending');\nROLLBACK;", check=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(b'read-only transaction', result.stderr)
        self.assertEqual(sql('SELECT count(*) FROM payments;').stdout.strip(), b'0')


if __name__ == '__main__':
    fixture()
    result = unittest.TextTestRunner().run(unittest.defaultTestLoader.loadTestsFromTestCase(LiveTests))
    print(json.dumps({'suite': 'session-database-postgres', 'tests': result.testsRun, 'passed': result.wasSuccessful(),
                      'realPostgresTransactions': True, 'schemaAndRuntimeSynthetic': True, 'deployed': False}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
