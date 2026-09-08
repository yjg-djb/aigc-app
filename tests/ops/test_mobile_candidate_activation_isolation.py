"""Internal controller must refuse host/mismatched context without any command."""
import importlib.util
import os
from pathlib import Path
import sys
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("activation_runner", ROOT / "tests/ops/verify_mobile_candidate_encrypted_activation.py")
V = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(V)
LABEL = "ido-a-activation-" + "a" * 32
OUTPUT = ROOT / ".tmp/a-activation-4"  # An existing public fixture is not authorization.


class IsolationTests(unittest.TestCase):
    def test_direct_inside_entry_rejected_before_any_command(self):
        with mock.patch.object(V, "command") as command:
            with self.assertRaises(RuntimeError):
                V.inside(OUTPUT, LABEL)
            command.assert_not_called()

    def test_nonisolated_controller_never_calls_any_command_or_loads_service(self):
        with mock.patch.object(V, "command") as command, mock.patch.object(V, "load") as load:
            with self.assertRaises(RuntimeError):
                V.controller(OUTPUT, LABEL)
            command.assert_not_called()
            load.assert_not_called()

    def test_invalid_label_never_reads_marker_or_calls_command(self):
        with mock.patch.object(V, "command") as command, mock.patch.object(V, "read_marker") as marker:
            with self.assertRaises(RuntimeError):
                V.controller(OUTPUT, "ido-controller.service")
            command.assert_not_called()
            marker.assert_not_called()

    @unittest.skipUnless(sys.platform == "linux" and os.geteuid() == 0, "Linux root namespace identity required")
    def test_copied_host_marker_cannot_authorize_host_namespaces(self):
        host = V.namespace_ids("self")
        marker = {"label": LABEL, "output": str(OUTPUT), "namespaces": host, "hostNamespaces": host}
        with mock.patch.object(V, "read_marker", return_value=marker), \
             mock.patch.object(V, "command") as command, mock.patch.object(V, "load") as load:
            with self.assertRaises(RuntimeError):
                V.controller(OUTPUT, LABEL)
            command.assert_not_called()
            load.assert_not_called()

    @unittest.skipUnless(sys.platform == "linux" and os.geteuid() == 0, "Linux root namespace identity required")
    def test_other_run_label_rejected_before_service_access(self):
        with mock.patch.object(V, "read_marker", return_value={"label": LABEL + "0", "output": str(OUTPUT)}), \
             mock.patch.object(V, "command") as command, mock.patch.object(V, "load") as load:
            with self.assertRaises(RuntimeError):
                V.controller(OUTPUT, LABEL)
            command.assert_not_called()
            load.assert_not_called()


if __name__ == "__main__":
    unittest.main()
