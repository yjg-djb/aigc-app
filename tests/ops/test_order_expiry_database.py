"""Inherited bound query transport checks plus fixed expiry schema validation."""
import importlib.util
import json
from pathlib import Path
import unittest


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


ROOT = Path(__file__).resolve().parents[2]
T = load('old_database_tests', Path(__file__).with_name('test_session_review_database.py'))
N = load('expiry_database', ROOT / 'ops/mobile-candidate/order-expiry-database.py')
T.D = N.BASE
T.D.Database = N.Database


class Tests(T.DatabaseTests):
    def test_all_existing_evidence_queries_are_allowlisted(self):
        self.assertEqual(len(self.db.allowed), 6)
        self.assertIn(T.W.SQL, self.db.allowed)
        self.assertIn(N.SCHEMA_SQL, self.db.allowed)
        self.output = ('f' * 64 + '\n').encode()
        self.assertEqual(self.db.database(T.D.ROW_SQL), 'f' * 64)

    def test_exact_schema_uses_readonly_transport(self):
        self.output = json.dumps(N.EXPECTED).encode()
        self.assertTrue(self.db.verify_schema())
        self.assertEqual(self.calls[0][1], (T.D.PREFIX + N.SCHEMA_SQL + '\nROLLBACK;\n').encode())

    def test_incomplete_changed_or_agent_missing_rejected(self):
        for key, wrong in [('count', 122), ('count', 124), ('sha256', 'a' * 64),
                           ('head', '0138_other'), ('agentTables', False), ('agentGuard', False),
                           ('agentGuard', 1)]:
            self.output = json.dumps({**N.EXPECTED, key: wrong}).encode()
            with self.assertRaises(ValueError):
                self.db.verify_schema()


if __name__ == '__main__':
    unittest.main()
