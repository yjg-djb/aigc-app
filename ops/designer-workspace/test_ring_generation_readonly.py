"""Account boundaries for the generation comparison; no live calls."""

import contextlib
import importlib.util
import io
import unittest
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location(
    "generation_diagnostic", Path(__file__).with_name("ring-generation-readonly.py")
)
diag = importlib.util.module_from_spec(spec)
spec.loader.exec_module(diag)
PHONE = "13800000001"
OWNER = "10000000-0000-4000-8000-000000000001"
PROFILE = "20000000-0000-4000-8000-000000000001"
CONTAINERS = {"identity-db": "identity", "app-db": "db", "api": "api", "agent": "agent"}


class Boundaries(unittest.TestCase):
    def execute(self, responses, after=None):
        output = io.StringIO()
        with (
            patch.object(diag.os, "geteuid", create=True, return_value=0),
            patch.object(diag.socket, "gethostname", return_value="ido-staging-app-01"),
            patch.object(diag.sys, "argv", ["diagnostic", PHONE]),
            patch.object(
                diag, "inspect", side_effect=[CONTAINERS, after or CONTAINERS]
            ),
            patch.object(diag, "query", side_effect=responses) as query,
            contextlib.redirect_stdout(output),
        ):
            try:
                diag.main()
            except ValueError as error:
                return str(error), query.call_args_list, output.getvalue()
        return None, query.call_args_list, output.getvalue()

    def test_ambiguous_identity_never_reads_app_records(self):
        error, calls, output = self.execute([[OWNER, PROFILE]])
        self.assertEqual(error, "ACCOUNT_AMBIGUOUS")
        self.assertEqual(len(calls), 1)
        self.assertEqual(output, "")

    def test_profile_owner_must_be_unique(self):
        error, calls, _ = self.execute([[OWNER], []])
        self.assertEqual(error, "PROFILE_NOT_UNIQUE")
        self.assertEqual(len(calls), 2)

    def test_report_is_owned_bounded_and_readonly(self):
        error, calls, output = self.execute(
            [[OWNER], [PROFILE], {"readOnly": "on", "sessions": [{}]}]
        )
        self.assertIsNone(error)
        sql = calls[2].args[3]
        self.assertIn("s.user_id='" + PROFILE + "'::uuid", sql)
        self.assertIn("engine.user_id=j.user_id", sql)
        self.assertIn("engine.project_id=j.project_id", sql)
        self.assertIn("i.user_id=t.user_id", sql)
        self.assertIn("interval '7 days'", sql)
        self.assertIn("limit 4", sql)
        self.assertIn("limit 12", sql)
        self.assertIn("limit 24", sql)
        self.assertNotIn("request_body", sql)
        self.assertNotIn("error_message", sql)
        self.assertNotIn(PHONE, output)
        self.assertNotIn(PROFILE, output)
        self.assertIn("paidCalls=0", output)

    def test_changed_runtime_does_not_print_partial_report(self):
        error, _, output = self.execute(
            [[OWNER], [PROFILE], {"readOnly": "on", "sessions": [{}]}], {"api": "other"}
        )
        self.assertEqual(error, "RUNTIME_CHANGED")
        self.assertEqual(output, "")

    def test_write_transaction_cannot_report_success(self):
        error, _, output = self.execute(
            [[OWNER], [PROFILE], {"readOnly": "off", "sessions": [{}]}]
        )
        self.assertEqual(error, "RING_RECORDS_NOT_FOUND")
        self.assertEqual(output, "")

    def test_invalid_account_cannot_be_interpolated(self):
        with self.assertRaisesRegex(ValueError, "PROFILE_INVALID"):
            diag.report_sql("x' OR true;--")

    def test_query_rolls_back_and_has_limits(self):
        with patch.object(diag, "run", return_value="{}") as run:
            diag.query("db", "fixture", "postgres", "select 1;")
        self.assertIn("REPEATABLE READ READ ONLY", run.call_args.args[1])
        self.assertIn("statement_timeout='8s'", run.call_args.args[1])
        self.assertTrue(run.call_args.args[1].endswith("ROLLBACK;"))


if __name__ == "__main__":
    unittest.main()
