"""Independent failure regressions for host-boundary and maintenance observation.

The delivered v4 package/SQL/validators are real. Files, lease callbacks and
Docker command responses use the existing explicit synthetic fixtures. These
tests do not execute SQL, Docker, runtime stop or a production adapter.
"""

from contextlib import redirect_stderr, redirect_stdout
import copy
import hashlib
import io
import json
from pathlib import Path
import types
import unittest

import test_maintenance_observation_transport as observation
import test_review11_database_containment as containment


HERE = Path(__file__).resolve().parent
PRIVATE = "SYNTHETIC_PRIVATE_ROW_ERROR_MUST_NOT_ESCAPE"


class IndependentHostReviewTests(unittest.TestCase):
    def assert_observation_refused(self, function):
        output, errors = io.StringIO(), io.StringIO()
        with redirect_stdout(output), redirect_stderr(errors):
            with self.assertRaises(observation.m.ObservationRefused) as caught:
                function()
        self.assertNotIn(PRIVATE, str(caught.exception))
        self.assertEqual(output.getvalue(), "")
        self.assertEqual(errors.getvalue(), "")

    def test_constructor_does_not_leak_source_callback_error_or_interrupt(self):
        for exception in (RuntimeError, KeyboardInterrupt, SystemExit):
            with self.subTest(exception=exception.__name__):
                f = observation.Fixture()
                def fail(_role):
                    raise exception(PRIVATE)
                f.owned.source = fail
                self.assert_observation_refused(lambda: observation.m.MaintenanceObservation(
                    observation.SEALED.read_bytes(), f.boundary, f.owned, f.files, f.context,
                    f.lease_guard, clock_ns=f.clock))
                self.assertEqual(f.query_count, 0)

    def test_different_producer_cannot_supply_owned_handle_for_another_boundary(self):
        f = observation.Fixture()
        other = types.SimpleNamespace(runtime=types.SimpleNamespace(
            execution_id=f.context.execution_id, scope_sha256=f.context.scope_sha256,
            template_sha256="bdef42c9662ff672a778abe4946ff25aa9f1a5fe4f30012e078b40da5d8be6e6",
            launcher_sha256="f" * 64))
        self.assert_observation_refused(lambda: observation.m.MaintenanceObservation(
            observation.SEALED.read_bytes(), other, f.owned, f.files, f.context,
            f.lease_guard, clock_ns=f.clock))
        self.assertEqual(f.query_count, 0)

    def test_owned_handle_producer_change_after_construction_refuses_before_sql(self):
        f = observation.Fixture()
        f.owned.boundary = types.SimpleNamespace(runtime=f.boundary.runtime)
        self.assert_observation_refused(f.collector.observe)
        self.assertEqual(f.query_count, 0)

    def test_modified_sql_never_reaches_command_adapter(self):
        for replacement in (b"DELETE FROM synthetic_records;", b"SELECT 'changed-query';"):
            with self.subTest(replacement=replacement[:6].decode()):
                f = observation.Fixture()
                f.collector.sql = replacement
                self.assert_observation_refused(f.collector.observe)
                self.assertEqual(f.query_count, 0)
                self.assertEqual(f.calls, [])

    def test_source_dictionary_cannot_be_rebased_in_place(self):
        f = observation.Fixture()
        f.owned.value["containerId"] = "e" * 64
        f.collector._source["containerId"] = "e" * 64
        self.assert_observation_refused(f.collector.observe)
        self.assertEqual(f.query_count, 0)

    def test_checked_report_rejects_raw_field_and_boolean_count(self):
        for mutation in ("raw-field", "bool-count"):
            with self.subTest(mutation=mutation):
                f = observation.Fixture()
                transport_class = f.collector.transport.WorkerTransport
                original = transport_class.classify
                def altered(worker, snapshot):
                    result = original(worker, snapshot)
                    if mutation == "raw-field":
                        result["rawUserValue"] = PRIVATE
                    else:
                        result["unknownRows"] = False
                    return result
                transport_class.classify = altered
                try:
                    self.assert_observation_refused(f.collector.observe)
                finally:
                    transport_class.classify = original
                self.assertEqual(f.query_count, 1)
                self.assertEqual(f.started, f.removed)
                self.assertIsNone(f.collector._pending)

    def test_public_boundary_callbacks_close_interrupts_without_retry(self):
        B = containment.B
        for channel in ("lease", "source", "stopped", "docker"):
            for exception in (KeyboardInterrupt, SystemExit):
                with self.subTest(channel=channel, exception=exception.__name__):
                    f = containment.Fixture()
                    def fail(*_args):
                        raise exception(PRIVATE)
                    if channel == "docker":
                        f.before_command = fail
                        boundary = f.boundary()
                    else:
                        boundary = f.boundary(**{channel: fail})
                    with self.assertRaises(B.BoundaryRefused) as caught:
                        boundary.verify_owned(f.ids)
                    self.assertNotIn(PRIVATE, str(caught.exception))
                    self.assertLessEqual(len(f.calls), 1)

    def test_already_verified_handle_closes_recheck_and_source_interrupts(self):
        for operation in ("recheck", "source"):
            for exception in (KeyboardInterrupt, SystemExit):
                with self.subTest(operation=operation, exception=exception.__name__):
                    f = containment.Fixture()
                    owned = f.boundary().verify_owned(f.ids)
                    before = len(f.calls)
                    def fail(*_args):
                        raise exception(PRIVATE)
                    f.before_command = fail
                    with self.assertRaises(containment.B.BoundaryRefused) as caught:
                        owned.recheck() if operation == "recheck" else owned.source("app-db")
                    self.assertNotIn(PRIVATE, str(caught.exception))
                    self.assertEqual(len(f.calls), before + 1)

    def test_readonly_release_observation_closes_interrupt_and_does_not_remove(self):
        f = containment.Fixture()
        original_containers = copy.deepcopy(f.containers)
        def fail(*_args):
            raise SystemExit(PRIVATE)
        f.before_command = fail
        with self.assertRaises(containment.B.BoundaryRefused) as caught:
            f.boundary().verify_released()
        self.assertNotIn(PRIVATE, str(caught.exception))
        self.assertEqual(f.containers, original_containers)
        self.assertEqual(len(f.calls), 1)


if __name__ == "__main__":
    stream = io.StringIO()
    result = unittest.TextTestRunner(stream=stream, verbosity=2).run(
        unittest.defaultTestLoader.loadTestsFromTestCase(IndependentHostReviewTests))
    report = {
        "format": "ido-review11-host-adapter-independent-review-v1",
        "passed": result.wasSuccessful(), "testsRun": result.testsRun,
        "errors": len(result.errors), "failures": len(result.failures), "skipped": len(result.skipped),
        "actualV4LoaderSqlAndReportValidators": True,
        "filesystemLeaseAndDockerResponsesSimulated": True,
        "actualSqlExecuted": False, "actualDockerCommandsExecuted": 0,
        "serverConnected": False, "productionHostAdapterComplete": False, "rolloutReady": False,
        "files": {name: {"bytes": (HERE/name).stat().st_size,
                          "sha256": hashlib.sha256((HERE/name).read_bytes()).hexdigest()}
                  for name in ("maintenance-observation-transport.py", "review11-database-containment.py",
                               "test_maintenance_observation_transport.py", "test_review11_database_containment.py",
                               Path(__file__).name)},
        "results": stream.getvalue(),
    }
    (HERE / "local-host-adapter-independent-review.json").write_text(
        json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(stream.getvalue(), end="")
    raise SystemExit(0 if result.wasSuccessful() else 1)
