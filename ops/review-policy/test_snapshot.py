import copy
import importlib.util
import json
import unittest
from pathlib import Path
from types import SimpleNamespace

spec = importlib.util.spec_from_file_location("snapshot", Path(__file__).with_name("snapshot.py"))
M = importlib.util.module_from_spec(spec); spec.loader.exec_module(M)


class Snapshot(unittest.TestCase):
    def fixture(self, tables=None, rows=None):
        tables = tables if tables is not None else [["ai_operations", "calls"], ["company_asset_lifecycle", "assets"],
            ["designer_generation", "intents"], ["public", "jobs"]]
        rows = rows if rows is not None else [{"name": ".".join(pair), "n": 1, "h": "a" * 64} for pair in tables]
        answers = iter((json.dumps(tables), json.dumps(rows)))
        return SimpleNamespace(query=lambda _sql: next(answers))

    def test_all_business_schemas_contribute_to_fingerprint(self):
        result = M.fingerprint(self.fixture())
        self.assertEqual(result["tables"], 4); self.assertEqual(result["rows"], 4)
        rows = [{"name": "designer_generation.intents", "n": 1, "h": "a" * 64}]
        before = M.fingerprint(self.fixture([["designer_generation", "intents"]], rows))
        rows[0]["h"] = "b" * 64
        self.assertNotEqual(M.fingerprint(self.fixture([["designer_generation", "intents"]], rows))["sha256"], before["sha256"])

    def test_system_unsafe_duplicate_or_unbounded_table_sets_are_refused(self):
        for tables in ([], [["public", "a"]] * 551, [["pg_catalog", "a"]], [["pg_temp_1", "a"]],
                       [["information_schema", "a"]], [["public", 'a";drop']], [["public", "a"]] * 2):
            with self.subTest(tables=tables[:2]), self.assertRaises(ValueError): M.fingerprint(self.fixture(tables))

    def test_missing_duplicate_or_invalid_row_evidence_is_refused(self):
        row = {"name": "public.jobs", "n": 1, "h": "a" * 64}
        for rows in ([], [row, row], [{**row, "name": "public.other"}], [{**row, "n": True}],
                     [{**row, "n": -1}], [{**row, "h": "bad"}], [{**row, "extra": "raw"}]):
            with self.subTest(rows=rows), self.assertRaises(ValueError): M.fingerprint(self.fixture([["public", "jobs"]], rows))

    def test_only_the_private_backup_instance_is_reconfigured(self):
        original = SimpleNamespace(fingerprint=lambda _s: None, restore=lambda: None)
        private = copy.copy(original)
        M.configure_backup_owner(private)
        self.assertIs(private.fingerprint, M.fingerprint)
        self.assertIsNot(original.fingerprint, private.fingerprint)
        with self.assertRaises(ValueError): M.configure_backup_owner(SimpleNamespace())
