"""Real sealed package, original guards/SQL/validator; synthetic host and Docker I/O."""

import contextlib
import copy
import hashlib
import json
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, "/repo/ops/review11")
import test_process_database_observation as fixtures
from test_process_entry_integration import FakeHost


def load(path, name):
    result = types.ModuleType(name)
    exec(compile(Path(path).read_bytes(), path, "exec"), result.__dict__)
    return result


diagnostic = load("/work/diagnose-process-projection.py", "diagnostic")
sealed = Path("/sealed.py").read_bytes()
assert len(sealed) == 362085 and hashlib.sha256(sealed).hexdigest() == diagnostic.SHA
projection = load("/repo/ops/review11/process-snapshot-query.py", "projection_fixture")


class DiagnosticTests(unittest.TestCase):
    def execute(self, value, *, guard_failure=False, identity_failure=False,
                hostname="ido-staging-app-01"):
        entry = types.ModuleType("sealed_diagnostic_test")
        exec(compile(sealed, "sealed.py", "exec"), entry.__dict__)
        host = FakeHost("success")
        original_module = entry.module
        run = host.run

        def query(guard, args, data=b"", **kwargs):
            result = run(guard, args, data, **kwargs)
            if args[0] == "exec":
                self.assertEqual(hashlib.sha256(data).hexdigest(),
                                 "864d2aa3220b42468c13e40be100fe2768897c8a1f3cc0bab8317bec36205724")
                outer = json.loads(result)
                outer["process"] = value
                result = json.dumps(outer).encode()
            return result

        host.run = query

        def install(source, name):
            module = original_module(source, name)
            if name == "review11_gates":
                original_load = module.load_base

                def base(raw):
                    namespace = host.install(original_load(raw))
                    if identity_failure:
                        host.outer["identity"]["database"] = "wrong-database"
                    namespace["Snapshot"] = lambda: contextlib.nullcontext(host.guard)
                    if guard_failure:
                        def fail():
                            raise ValueError("REVIEW11_DATABASE_SYNTHETIC_GUARD")
                        host.guard.verify = fail
                    return namespace

                module.load_base = base
            return module

        entry.module = install
        with patch("sys.argv", ["diagnostic"]), patch("socket.gethostname", return_value=hostname):
            report = diagnostic.diagnose(entry.__dict__)
        self.assertFalse(host.created or host.started or host.removed)
        self.assertFalse(report["rolloutReady"] or report["snapshotCompatibilityVerified"])
        self.assertFalse(report["postQueryBindingsRechecked"])
        return report, host

    def test_accepted_projection_still_stops_before_workers(self):
        report, host = self.execute(fixtures.empty_projection(projection))
        self.assertTrue(report["projectionAccepted"])
        self.assertEqual(report["validatorCode"], "ACCEPTED_ON_RECHECK")
        self.assertEqual(sum(name == "exec" for name, _ in host.calls), 1)
        self.assertEqual(report["catalogIssues"], [])

    def test_all_six_refusals_keep_original_validator_and_query(self):
        for reason in diagnostic.REASONS[:-1]:
            with self.subTest(reason=reason):
                value = fixtures.empty_projection(projection)
                value.update(status="refused", reason=reason, snapshot=None)
                report, _ = self.execute(value)
                self.assertEqual(report["validatorCode"], "REVIEW11_PROCESS_QUERY_" + reason)
                self.assertEqual(report["reason"], reason)
                self.assertFalse(report["projectionAccepted"])

    def test_wrong_host_never_configures_or_queries(self):
        report, host = self.execute({}, hostname="wrong-host")
        self.assertEqual(report["status"], "STOPPED_BEFORE_PROJECTION")
        self.assertEqual(host.calls, [])

    def test_original_file_guard_stops_before_query(self):
        report, host = self.execute({}, guard_failure=True)
        self.assertEqual(report["status"], "STOPPED_BEFORE_PROJECTION")
        self.assertTrue(all(name == "inspect" for name, _ in host.calls))

    def test_original_database_identity_stops_before_projection(self):
        report, host = self.execute(fixtures.empty_projection(projection), identity_failure=True)
        self.assertEqual(report["status"], "STOPPED_BEFORE_PROJECTION")
        self.assertNotIn("projectionAccepted", report)
        self.assertEqual(sum(name == "exec" for name, _ in host.calls), 1)

    def test_shape_failure_is_not_catalog_or_compatibility_failure(self):
        report, _ = self.execute({"private": "secret-marker"})
        self.assertEqual(report["validatorCode"], "REVIEW11_PROCESS_QUERY_RESULT")
        self.assertEqual(report["reason"], "UNKNOWN_SHAPE")
        self.assertNotIn("secret-marker", json.dumps(report))

    def test_metadata_whitelist_and_invalid_counts(self):
        value = fixtures.empty_projection(projection)
        value["snapshot"]["private"] = "secret-marker"
        value["catalog"]["columns"][0]["actualType"] = "secret-marker"
        value["catalog"]["columns"].append(copy.deepcopy(value["catalog"]["columns"][1]))
        value["catalog"]["tables"][0]["table"] = "secret-marker"
        value["catalog"]["private"] = "secret-marker"
        for invalid in (True, -1, 2**63, "secret-marker"):
            with self.subTest(invalid=invalid):
                value["enumeration"]["product_templates"]["totalRows"] = invalid
                value["limits"]["maxRows"] = invalid
                report, _ = self.execute(value)
                self.assertIsNone(report["counts"]["product_templates"]["totalRows"])
                self.assertIsNone(report["limits"]["maxRows"])
                self.assertNotIn("secret-marker", json.dumps(report))
                self.assertTrue(report["catalogIssues"])

    def test_unknown_exception_text_is_not_emitted(self):
        def fail(_):
            raise RuntimeError("secret-marker")
        report = diagnostic.details({}, projection, fail)
        self.assertEqual(report["validatorCode"], "UNEXPECTED_VALIDATOR_ERROR")
        self.assertNotIn("secret-marker", json.dumps(report))


if __name__ == "__main__":
    unittest.main()
