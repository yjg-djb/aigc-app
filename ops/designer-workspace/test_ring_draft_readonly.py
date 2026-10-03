"""Offline diagnostic boundaries; synthetic account and no Docker/network."""
import contextlib
import importlib.util
import io
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("ring_diagnostic", Path(__file__).with_name("ring-draft-readonly.py"))
diagnostic = importlib.util.module_from_spec(spec)
spec.loader.exec_module(diagnostic)
PHONE = "13800000001"
SUBJECT = "10000000-0000-4000-8000-000000000001"
PROFILE = "20000000-0000-4000-8000-000000000001"
CONTAINERS = {"identity-db": "identity-container", "app-db": "app-container", "api": "api-container"}

class DiagnosticBoundaries(unittest.TestCase):
    def execute(self, responses):
        with patch.object(diagnostic.os, "geteuid", create=True, return_value=0), \
             patch.object(diagnostic.socket, "gethostname", return_value="ido-staging-app-01"), \
             patch.object(diagnostic.sys, "argv", ["diagnostic", PHONE]), \
             patch.object(diagnostic, "inspect", return_value=CONTAINERS), \
             patch.object(diagnostic, "query", side_effect=responses) as query, \
             patch.object(diagnostic, "run", return_value='{"status":"synthetic-only"}') as run, \
             contextlib.redirect_stdout(io.StringIO()):
            try:
                diagnostic.main()
            except ValueError as error:
                return str(error), query.call_args_list, run.call_args_list
            return None, query.call_args_list, run.call_args_list

    def test_no_account_cannot_read_application_database(self):
        error, calls, commands = self.execute([[]])
        self.assertEqual(error, "ACCOUNT_NOT_FOUND")
        self.assertEqual(len(calls), 1)
        self.assertFalse(commands)

    def test_ambiguous_account_cannot_read_any_draft(self):
        error, calls, commands = self.execute([[SUBJECT, PROFILE]])
        self.assertEqual(error, "ACCOUNT_AMBIGUOUS")
        self.assertEqual(len(calls), 1)
        self.assertFalse(commands)

    def test_ambiguous_profile_cannot_read_any_draft(self):
        error, calls, commands = self.execute([[SUBJECT], [SUBJECT, PROFILE]])
        self.assertEqual(error, "PROFILE_NOT_UNIQUE")
        self.assertEqual(len(calls), 2)
        self.assertFalse(commands)

    def test_unique_owner_only_compiles_the_named_owned_draft(self):
        result = {"readOnly": "on", "id": PROFILE, "template": {}, "turns": [{"id": SUBJECT}]}
        error, calls, commands = self.execute([[SUBJECT], [PROFILE], result])
        self.assertIsNone(error)
        identity_sql, profile_sql, draft_sql = [call.args[3] for call in calls]
        self.assertIn("r.name='" + diagnostic.REALM + "'", identity_sql)
        self.assertIn("u.username in('" + PHONE + "','+86" + PHONE + "')", identity_sql)
        self.assertIn("phone_number_verified", identity_sql)
        self.assertIn("identity_subject='" + SUBJECT + "'", profile_sql)
        self.assertIn("identity_issuer='" + diagnostic.ISSUER + "'", profile_sql)
        self.assertIn("account_domain='consumer'", profile_sql)
        self.assertIn("s.user_id='" + PROFILE + "'::uuid", draft_sql)
        self.assertIn("c.user_id=t.user_id", draft_sql)
        self.assertIn("i.user_id=t.user_id", draft_sql)
        self.assertIn("limit 6", draft_sql)
        self.assertEqual(len(commands), 1)
        self.assertEqual(commands[0].args[0][0:3], ["exec", "-i", CONTAINERS["api"]])
        self.assertNotIn(PHONE, commands[0].args[1])

    def test_database_read_only_is_required_before_compiling(self):
        error, _, commands = self.execute([[SUBJECT], [PROFILE], {"readOnly": "off", "id": PROFILE, "turns": [{}]}])
        self.assertEqual(error, "DRAFT_NOT_FOUND")
        self.assertFalse(commands)

    def test_query_sets_transaction_limits_without_write(self):
        with patch.object(diagnostic, "run", return_value="[]") as run:
            diagnostic.query("fixture", "keycloak", "keycloak", "select 1;")
        sql = run.call_args.args[1]
        self.assertIn("REPEATABLE READ READ ONLY", sql)
        self.assertIn("statement_timeout='8s'", sql)
        self.assertTrue(sql.endswith("ROLLBACK;"))

if __name__ == "__main__":
    unittest.main()
