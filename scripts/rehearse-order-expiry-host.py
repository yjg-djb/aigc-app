"""Real root state reader and UID1000 worker; synthetic external Host adapters."""
import copy
import importlib.util
import json
from pathlib import Path
from types import ModuleType, SimpleNamespace
import unittest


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
