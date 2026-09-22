import hashlib
import importlib.util
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[2] / 'ops/designer-orders'
def load(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / (name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

host_module, renewal = load('renew-review-host'), load('renew-review')


class HostTests(unittest.TestCase):
    def setUp(self):
        self.baseline = {'revision': 235, 'phase': 'opened', 'manifestSha256': 'a' * 64}
        self.progress = SimpleNamespace(value=self.baseline)
        self.C = Mock(PRIVATE=Path('/fixture'))
        self.C.read.return_value = renewal.canonical(self.baseline)
        self.C.Progress.return_value = self.progress
        self.observer = Mock(spec=['state', 'assert_lease', 'admission', 'health'])
        self.observer.state.return_value = {'runtimeTemplateSha256': renewal.TEMPLATE_SHA}
        self.observer.assert_lease.return_value = self.observer.admission.return_value = True
        self.observer.health.verify_ready.return_value = True
        self.reader = Mock(allowed={})
        self.reader.verify_schema.return_value = self.reader.verify_idle.return_value = True
        self.context = {'common': self.C, 'binding': Mock(), 'runtimes': {}, 'modules': {
            'database': SimpleNamespace(Database=Mock(return_value=self.reader)), 'renewal': object(), 'window': object()}}
        self.context['binding'].verify_effective_units.return_value = True
        self.stop = SimpleNamespace(RuntimeStopGuard=Mock(return_value=self.observer))
        self.pin = patch.object(renewal, 'PROGRESS_SHA', hashlib.sha256(renewal.canonical(self.baseline)).hexdigest())
        self.pin.start()
        self.addCleanup(self.pin.stop)
        self.host = host_module.Host(self.context, self.stop, renewal)

    def test_preflight_installs_only_fixed_new_queries_without_credentials(self):
        self.host.acquire()
        self.assertEqual(len(self.reader.allowed), 3)
        self.assertIn(host_module.LEDGER_OBJECT_SQL, self.reader.allowed)
        acceptance = renewal.sha(__import__('json').dumps({'scopeHash': renewal.SCOPE, 'probeId': renewal.NEW_PROBE}, separators=(',', ':')).encode())
        self.assertTrue(any(acceptance in sql and "'acceptanceId'" in sql for sql in self.host.queries))
        self.C.credentials.assert_not_called()
        self.C.transient.assert_not_called()
        self.reader.verify_idle.assert_called_once()

    def test_only_fixed_queries_allowed_and_ledger_shape_checked(self):
        self.host.acquire()
        self.reader.database.return_value = {'ledger': [{'id': 'example'}]}
        self.assertEqual(self.host.database(host_module.LEDGER_SQL), [{'id': 'example'}])
        self.reader.database.assert_called_with(host_module.LEDGER_OBJECT_SQL)
        self.reader.database.reset_mock()
        with self.assertRaises(ValueError):
            self.host.database('SELECT 1;')
        self.reader.database.assert_not_called()
        self.reader.database.return_value = {'ledger': 'invalid'}
        with self.assertRaises(ValueError):
            self.host.database(host_module.LEDGER_SQL)

    def test_changed_state_or_closed_admission_refuses_queries(self):
        self.host.acquire()
        self.observer.admission.return_value = False
        with self.assertRaises(ValueError):
            self.host.database(host_module.LEDGER_SQL)
        self.reader.database.assert_not_called()
        self.observer.admission.return_value = True
        self.observer.state.return_value = {'runtimeTemplateSha256': 'changed'}
        with self.assertRaises(ValueError):
            self.host.state()


if __name__ == '__main__':
    unittest.main()
