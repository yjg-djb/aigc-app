"""Synthetic host transport checks; these are not evidence of live readiness."""

import contextlib
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import sys
import unittest
from unittest import mock


FOLDER = Path(__file__).resolve().parent


def load(name):
    spec = importlib.util.spec_from_file_location(name, FOLDER / (name + ".py"))
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


probe = load("purchase-environment-readonly")
prepare = load("prepare-purchase-environment-readonly")


def catalog():
    return {"readOnly": "on", "schemas": dict.fromkeys(probe.SCHEMAS, True),
            "tables": dict.fromkeys(probe.TABLES, True)}


class InventoryTests(unittest.TestCase):
    def invoke(self, *, host="ido-staging-app-01", identity=None, final_identity=None,
               final_runtime=None, initial_catalog=None, sources=None):
        before = {"app-db": {"id": "a" * 64}, "api": {"id": "b" * 64}}
        identity = identity if identity is not None else {**probe.IDENTITY, "readOnly": "on"}
        output = io.StringIO()
        with mock.patch.object(sys, "argv", ["probe"]), \
                mock.patch.object(probe, "SAMPLE_SQL", "select 1;"), \
                mock.patch.object(probe.os, "geteuid", create=True, return_value=0), \
                mock.patch.object(probe.socket, "gethostname", return_value=host), \
                mock.patch.object(probe, "manifest"), \
                mock.patch.object(probe, "inspect", side_effect=[before, final_runtime if final_runtime is not None else before]), \
                mock.patch.object(probe, "query", side_effect=[identity, initial_catalog or catalog(), final_identity or identity]) as query, \
                mock.patch.object(probe, "ledger_check", return_value="verified"), \
                mock.patch.object(probe, "source_inventory", return_value=sources or [{"synthetic": True}]), \
                mock.patch.object(probe, "sample_inventory", return_value={"status": "observed", "synthetic": True}), \
                contextlib.redirect_stdout(output):
            code = probe.main()
        return code, json.loads(output.getvalue()), query.call_count

    def test_observation_never_claims_purchase_or_device_acceptance(self):
        code, report, calls = self.invoke()
        self.assertEqual((code, calls), (0, 3))
        for key in ("releaseReady", "businessFlowsTested", "deviceAccepted", "fullPurchaseSchemaVerified"):
            self.assertIs(report[key], False)
        self.assertTrue(all(row["structuralVerification"] == "not_checked" for row in report["extensions"]))

    def test_wrong_host_does_not_query(self):
        code, report, calls = self.invoke(host="another-host")
        self.assertEqual((code, calls, report["code"]), (1, 0, "WRONG_HOST"))

    def runtime_rows(self):
        return [{"id": str(index + 1) * 64, "image": image, "running": True,
                 "started": "2026-10-05T00:00:00Z", "restarts": 0,
                 "deployment": probe.DEPLOYMENT, "role": role}
                for index, (role, image) in enumerate(probe.IMAGES.items())]

    def test_exact_images_are_checked_before_reading_database(self):
        rows = self.runtime_rows()
        with mock.patch.object(probe, "run", side_effect=[json.dumps(row) for row in rows]) as run:
            self.assertEqual(set(probe.inspect()), set(probe.IMAGES))
        self.assertTrue(all(call.args[0][0] == "inspect" for call in run.call_args_list))
        self.assertNotIn(".Config.Env", str(run.call_args_list))

    def test_wrong_image_deployment_role_or_stopped_container_refused(self):
        for change in ({"image": "sha256:" + "0" * 64}, {"deployment": "other"},
                       {"role": "app-db"}, {"running": False}, {"id": "short"},
                       {"restarts": True}, {"started": ""}):
            row = {**self.runtime_rows()[0], **change}
            with self.subTest(change=change), mock.patch.object(probe, "run", return_value=json.dumps(row)):
                with self.assertRaisesRegex(probe.ReadFailure, "RUNTIME_CHANGED"):
                    probe.inspect()

    def test_source_observed_digest_must_be_exact_and_never_contains_code(self):
        rows = [{"path": p, "status": "observed", "sha256": "a" * 64} for p in probe.SOURCE_PATHS]
        with mock.patch.object(probe, "run", return_value=json.dumps(rows)):
            self.assertEqual(probe.source_inventory("a"), rows)
        rows[0]["sha256"] = "not a digest"
        with mock.patch.object(probe, "run", return_value=json.dumps(rows)):
            with self.assertRaisesRegex(probe.ReadFailure, "SOURCE_SHAPE_INVALID"):
                probe.source_inventory("a")

    def test_unexpected_failure_does_not_echo_secret_exception(self):
        output = io.StringIO()
        with mock.patch.object(sys, "argv", ["probe"]), \
                mock.patch.object(probe, "SAMPLE_SQL", "select 1;"), \
                mock.patch.object(probe.os, "geteuid", create=True, side_effect=OSError("SECRET")), \
                contextlib.redirect_stdout(output):
            self.assertEqual(probe.main(), 1)
        self.assertNotIn("SECRET", output.getvalue())
        self.assertEqual(json.loads(output.getvalue())["code"], "READ_UNAVAILABLE")

    def test_wrong_database_does_not_read_business_data(self):
        code, report, calls = self.invoke(identity={"readOnly": "on", **probe.IDENTITY, "databaseOid": "1"})
        self.assertEqual((code, calls), (1, 1))
        self.assertNotIn("sourceFiles", report)

    def test_late_database_change_withholds_all_inventory(self):
        code, report, _ = self.invoke(final_identity={"readOnly": "on", **probe.IDENTITY, "databaseOid": "1"})
        self.assertEqual(code, 1)
        self.assertNotIn("sampleInventory", report)

    def test_late_runtime_change_withholds_all_inventory(self):
        code, report, _ = self.invoke(final_runtime={})
        self.assertEqual((code, report["code"]), (1, "RUNTIME_CHANGED"))
        self.assertNotIn("sourceFiles", report)

    def test_absence_is_distinct_from_unverified_presence(self):
        value = catalog()
        value["schemas"]["designer_cart"] = False
        code, report, _ = self.invoke(initial_catalog=value)
        self.assertEqual(code, 0)
        self.assertEqual(next(row for row in report["extensions"] if row["schema"] == "designer_cart"),
                         {"schema": "designer_cart", "presence": "absent", "structuralVerification": "not_checked"})

    def test_catalog_shape_does_not_accept_truthy_strings(self):
        value = catalog()
        value["schemas"]["designer_cart"] = "true"
        code, report, _ = self.invoke(initial_catalog=value)
        self.assertEqual((code, report["code"]), (1, "CATALOG_SHAPE_INVALID"))

    def test_catalog_extra_fields_rejected(self):
        value = catalog()
        value["schemas"]["secret"] = True
        with self.assertRaisesRegex(probe.ReadFailure, "CATALOG_SHAPE_INVALID"):
            probe.validate_catalog(value)

    def test_read_transaction_has_no_commit_and_is_bounded(self):
        with mock.patch.object(probe, "run", return_value='{"readOnly":"on"}') as run:
            probe.query("a" * 64, "select 1;")
        args, sql = run.call_args.args
        self.assertEqual(args[:4], ["exec", "-i", "--user", "postgres"])
        self.assertIn("--no-password", args)
        self.assertIn("-X", args)
        self.assertTrue(sql.startswith("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;"))
        self.assertTrue(sql.endswith("ROLLBACK;\n"))
        self.assertIn("statement_timeout='5s'", sql)
        self.assertIn("search_path=pg_catalog", sql)

    def test_writable_or_malformed_query_response_refused(self):
        for value in ('{}', '[]', '{"readOnly":"off"}', '{"readOnly":true}'):
            with self.subTest(value=value), mock.patch.object(probe, "run", return_value=value):
                with self.assertRaises(probe.ReadFailure):
                    probe.query("a" * 64, "select 1;")

    def test_command_error_does_not_print_stderr(self):
        result = mock.Mock(returncode=1, stdout="", stderr="password=SECRET and private SQL")
        with mock.patch.object(probe.subprocess, "run", return_value=result):
            with self.assertRaisesRegex(probe.ReadFailure, "^READ_FAILED$"):
                probe.run(["exec"])

    def test_timeout_is_sanitized(self):
        with mock.patch.object(probe.subprocess, "run", side_effect=subprocess.TimeoutExpired("SECRET", 25)):
            with self.assertRaisesRegex(probe.ReadFailure, "^READ_TIMEOUT$"):
                probe.run(["exec"])

    def test_oversize_output_rejected(self):
        with mock.patch.object(probe.subprocess, "run", return_value=mock.Mock(returncode=0, stdout="x" * 131073)):
            with self.assertRaisesRegex(probe.ReadFailure, "^OUTPUT_LIMIT$"):
                probe.run(["exec"])

    def test_ledger_absence_does_not_query_or_install(self):
        with mock.patch.object(probe, "query") as query:
            self.assertEqual(probe.ledger_check("a", False), "absent_or_not_base_table")
        query.assert_not_called()

    def test_ledger_error_and_wrong_rows_remain_unconfirmed(self):
        for rows in (None, [], [["0138_designer_order_intents", "a" * 64]]):
            with self.subTest(rows=rows), mock.patch.object(probe, "query", return_value={"rows": rows}):
                self.assertEqual(probe.ledger_check("a", True), "not_confirmed")
        with mock.patch.object(probe, "query", side_effect=probe.ReadFailure("READ_FAILED")):
            self.assertEqual(probe.ledger_check("a", True), "not_confirmed")

    def test_missing_sample_table_does_not_query(self):
        tables = catalog()["tables"]
        tables["saved_work.assets"] = False
        with mock.patch.object(probe, "query") as query:
            self.assertEqual(probe.sample_inventory("a", tables)["status"], "not_checked")
        query.assert_not_called()

    def test_sample_read_failure_does_not_mean_no_works(self):
        with mock.patch.object(probe, "query", side_effect=probe.ReadFailure("READ_FAILED")):
            result = probe.sample_inventory("a", catalog()["tables"])
        self.assertEqual(result, {"status": "not_confirmed", "reason": "SAMPLE_READ_FAILED"})
        self.assertNotIn("counts", result)

    def test_counts_have_no_user_or_purchase_acceptance_claim(self):
        counts = dict.fromkeys(probe.SAMPLE_KEYS, 1)
        with mock.patch.object(probe, "query", return_value={"counts": counts}):
            result = probe.sample_inventory("a", catalog()["tables"])
        self.assertEqual(result["counts"], counts)
        self.assertIs(result["userSpecific"], False)
        self.assertIs(result["purchaseEligibilityVerified"], False)

    def test_invalid_or_private_sample_data_not_released(self):
        for invalid in (True, -1, 201, "1"):
            counts = {**dict.fromkeys(probe.SAMPLE_KEYS, 1), "ownerHasAddress": invalid}
            with self.subTest(value=invalid), mock.patch.object(probe, "query", return_value={"counts": counts}):
                self.assertEqual(probe.sample_inventory("a", catalog()["tables"])["status"], "not_confirmed")
        counts = {**dict.fromkeys(probe.SAMPLE_KEYS, 1), "privateUrl": "SECRET"}
        with mock.patch.object(probe, "query", return_value={"counts": counts}):
            self.assertNotIn("counts", probe.sample_inventory("a", catalog()["tables"]))

    def test_source_missing_differs_from_failure_and_is_sanitized(self):
        rows = [{"path": p, "status": "absent"} for p in probe.SOURCE_PATHS]
        rows[0] = {"path": probe.SOURCE_PATHS[0], "status": "not_confirmed"}
        with mock.patch.object(probe, "run", return_value=json.dumps(rows)) as run:
            self.assertEqual(probe.source_inventory("a"), rows)
        self.assertEqual(run.call_args.args[0], ["exec", "-i", "--user", "1000:1000", "a", "node", "--input-type=module"])
        self.assertNotIn("process.env", run.call_args.args[1])

    def test_source_arbitrary_fields_rejected(self):
        rows = [{"path": p, "status": "absent"} for p in probe.SOURCE_PATHS]
        rows[0]["secret"] = "SECRET"
        with mock.patch.object(probe, "run", return_value=json.dumps(rows)):
            with self.assertRaises(probe.ReadFailure):
                probe.source_inventory("a")

    def test_generated_command_contains_exact_sql_and_compiles(self):
        text = prepare.command(FOLDER)
        source = text.split("\n", 1)[1].removesuffix("IDO_PURCHASE_INVENTORY\n")
        self.assertNotIn('SAMPLE_SQL = "__SAMPLE_SQL__"', source)
        namespace = {"__name__": "test"}
        exec(compile(source, "<command>", "exec"), namespace)
        self.assertEqual(namespace["SAMPLE_SQL"], (FOLDER / "purchase-environment-samples.sql").read_text(encoding="utf-8"))

    def test_unprepared_source_does_not_attempt_host_or_database(self):
        output = io.StringIO()
        with mock.patch.object(sys, "argv", ["probe"]), mock.patch.object(probe, "inspect") as inspect, \
                contextlib.redirect_stdout(output):
            self.assertEqual(probe.main(), 1)
        self.assertEqual(json.loads(output.getvalue())["code"], "PREPARED_COMMAND_REQUIRED")
        inspect.assert_not_called()


if __name__ == "__main__":
    unittest.main()
