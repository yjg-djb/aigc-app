"""Real root state reader and UID1000 worker; synthetic external Host adapters."""
import copy
import importlib.util
import json
from pathlib import Path
from types import ModuleType, SimpleNamespace
import unittest
from unittest.mock import patch


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


W = load('expiry_worker_tests', '/scripts/rehearse-order-expiry-transition-worker.py')
N = load('expiry_host', '/work/ops/mobile-candidate/order-expiry-host.py')
C = load('common', '/deployment-common.py')
N.BASE.Host = N.Host
source = Path('/scripts/rehearse-session-host.py').read_text()
source = source.replace("R = load('rehearse-session-transition-worker')", 'R = EXPIRY_WORKER')
source = source.replace("H = load('session-review-host')", 'H = EXPIRY_HOST')
T = ModuleType('expiry_host_tests')
T.EXPIRY_WORKER, T.EXPIRY_HOST = W.H, N.BASE
exec(compile(source, 'adapted-host-tests', 'exec'), T.__dict__)


class Tests(T.HostTests):
    def test_new_factory_wires_database_and_lazy_maintenance(self):
        capture = {}
        class Host:
            def __init__(inner, common, modules, runtimes, gates, binding, authorization, database, idle):
                inner.database, inner.idle = database, idle
                inner.reader = SimpleNamespace(read=lambda: {})
            def attach(inner, op):
                return op
            def authorize(inner, plan, mode):
                return self.authorized
        def operator(common, progress, host, baseline, factory, sample):
            capture.update(host=host, factory=factory)
            return SimpleNamespace(plan={'fixture': True}, mode='apply',
                                   assert_lease_and_plan=lambda plan: True)
        class Database:
            def __init__(inner, common, runtimes, read, guard, renewal, window):
                inner.guard = guard
            def database(inner, sql):
                assert inner.guard()
                return sql
            def verify_idle(inner, state):
                return inner.guard()
        self.authorized = True
        modules = {'operator': SimpleNamespace(SwitchOperator=operator),
                   'maintenance': SimpleNamespace(create=lambda common, op, backup, projection: (op, backup, projection)),
                   'database': SimpleNamespace(Database=Database), 'renewal': object(), 'window': object()}
        with patch.object(N, 'Host', Host):
            op = N.build_with_database(None, None, modules, {}, {}, SimpleNamespace(baseline_units=lambda: {}),
                                       None, 'backup-module', 'projection-module', lambda: {})
        self.assertEqual(capture['factory'](), (op, 'backup-module', 'projection-module'))
        self.assertEqual(capture['host'].database('fixed-query'), 'fixed-query')
        self.authorized = False
        with self.assertRaises(ValueError):
            capture['host'].database('fixed-query')

    def schema_fixture(self):
        C.PRIVATE = Path(self.temp.name)
        self.host.C = C
        self.schema = copy.deepcopy(N.D.EXPECTED)
        self.state = {'status': 'ready'}
        self.host.reader = SimpleNamespace(read=lambda: dict(self.state))
        self.op.read_entry = lambda: None
        def query(sql):
            self.assertEqual(sql, N.D.SCHEMA_SQL)
            return copy.deepcopy(self.schema)
        self.host.database = query

    def test_schema_saved_before_stop_reused_offline_then_rechecked_live(self):
        self.schema_fixture()
        self.assertTrue(self.host.verify_schema_and_agent_storage(self.op.plan))
        self.state['status'] = 'stopped'
        self.op.read_entry = lambda: {'stopAttempted': True}
        query = self.host.database
        self.host.database = lambda sql: self.fail('no stopped database query')
        self.assertTrue(self.host.verify_schema_and_agent_storage(self.op.plan))
        self.host.database = query
        self.state['status'] = 'ready'
        self.schema['sha256'] = 'f' * 64
        with self.assertRaises(ValueError):
            self.host.verify_schema_and_agent_storage(self.op.plan)

    def test_missing_offline_evidence_cannot_be_created(self):
        self.schema_fixture()
        self.state['status'] = 'stopped'
        self.op.read_entry = lambda: {'stopAttempted': True}
        with self.assertRaises(FileNotFoundError):
            self.host.verify_schema_and_agent_storage(self.op.plan)

    def test_missing_agent_guard_cannot_create_evidence(self):
        self.schema_fixture()
        self.schema['agentGuard'] = False
        with self.assertRaises(ValueError):
            self.host.verify_schema_and_agent_storage(self.op.plan)
        self.assertFalse((C.PRIVATE / 'order-expiry-schema.json').exists())


if __name__ == '__main__':
    result = unittest.TextTestRunner().run(unittest.defaultTestLoader.loadTestsFromTestCase(Tests))
    print(json.dumps({'tests': result.testsRun, 'passed': result.wasSuccessful(),
                      'realStateReaderWorkerEvidenceFiles': True, 'externalAdaptersSynthetic': True,
                      'deployed': False}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
