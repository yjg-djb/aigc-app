"""Read-only collector boundaries; these synthetic checks are not remote evidence."""
import contextlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("ingress", ROOT / "ops/mobile-candidate/inspect-ingress.py")
INGRESS = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(INGRESS)
IDENTIFIER = "a" * 64


class IngressTests(unittest.TestCase):
    def invocation(self, arguments):
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            status = INGRESS.main(arguments)
        return status, json.loads(output.getvalue())

    def test_preview_and_invalid_flags_do_not_even_resolve_target(self):
        with patch.object(INGRESS, "target_matches", side_effect=AssertionError("target access")), patch.object(INGRESS, "collect", side_effect=AssertionError("inventory")):
            self.assertEqual(self.invocation([])[1]["status"], "preview")
            for args in [["--collect", "--host", "other"], ["--load"], ["--collect", "--collect"]]:
                self.assertEqual(self.invocation(args)[0], 2)

    def test_wrong_host_never_invokes_inventory(self):
        with patch.object(INGRESS, "target_matches", return_value=False), patch.object(INGRESS, "collect", side_effect=AssertionError("inventory")):
            self.assertEqual(self.invocation(["--collect"]), (2, {"status": "target-mismatch", "inventoryExecuted": False}))

    def test_windows_short_circuits_hostname_and_user_access(self):
        with patch.object(INGRESS.sys, "platform", "win32"), patch.object(INGRESS.socket, "gethostname", side_effect=AssertionError("hostname")):
            self.assertFalse(INGRESS.target_matches())

    def test_real_user_and_host_must_both_match(self):
        class User:
            pw_name = "root"
        class Pwd:
            @staticmethod
            def getpwuid(uid):
                return User()
        with patch.object(INGRESS.sys, "platform", "linux"), patch.dict("sys.modules", {"pwd": Pwd}), patch.object(INGRESS.os, "geteuid", create=True, return_value=0), patch.object(INGRESS.socket, "gethostname", return_value=INGRESS.HOST):
            self.assertFalse(INGRESS.target_matches())
            User.pw_name = INGRESS.USER
            self.assertTrue(INGRESS.target_matches())
            with patch.object(INGRESS.socket, "gethostname", return_value="other-host"):
                self.assertFalse(INGRESS.target_matches())

    def test_listener_missing_owner_is_unknown_and_ipv6_supported(self):
        rows = INGRESS.parse_listeners('LISTEN 0 511 0.0.0.0:443 0.0.0.0:*\nLISTEN 0 511 [::]:80 [::]:* users:(("nginx",pid=102,fd=9))')
        self.assertEqual(rows[0]["ownerEvidence"], "unavailable")
        self.assertEqual(rows[1]["owners"], [{"process": "nginx", "pid": 102}])
        self.assertEqual(INGRESS.parse_listeners(""), [])
        for raw in ["LISTEN 0 3 *:22 *:*", "ESTAB 0 0 *:443 *:*", "garbage", "LISTEN 0 3 invalid:443 *:*"]:
            with self.assertRaises(ValueError):
                INGRESS.parse_listeners(raw)

    def test_storage_filters_unrelated_metadata_and_does_not_accept_import(self):
        row = {"driver": "overlayfs", "driverStatus": [["driver-type", "io.containerd.snapshotter.v1"], ["unrelated", "PRIVATE_MARKER"]], "root": "/var/lib/docker", "version": "29.1.3"}
        parsed = INGRESS.parse_storage(json.dumps(row))
        self.assertTrue(parsed["containerdSnapshotterReported"])
        self.assertFalse(parsed["offlineImportVerified"])
        self.assertNotIn("PRIVATE_MARKER", json.dumps(parsed))
        row["driverStatus"] = None
        self.assertFalse(INGRESS.parse_storage(json.dumps(row))["containerdSnapshotterReported"])

    def test_filters_unrelated_ports_and_includes_host_network_as_unverified(self):
        row = {"id": IDENTIFIER, "name": "/edge", "networkMode": "bridge", "ports": {"443/tcp": [{"HostIp": "0.0.0.0", "HostPort": "443"}], "22/tcp": [{"HostIp": "0.0.0.0", "HostPort": "22"}]}}
        parsed = INGRESS.ingress_container(json.dumps(row))
        self.assertEqual(len(parsed["bindings"]), 1)
        self.assertEqual(parsed["ownership"], "needs-config-review")
        row["ports"] = {"8080/tcp": None}
        self.assertIsNone(INGRESS.ingress_container(json.dumps(row)))
        row["networkMode"] = "host"
        self.assertEqual(INGRESS.ingress_container(json.dumps(row))["bindings"], [])

    def test_metadata_does_not_read_config_or_private_key_contents(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "service.conf"
            path.write_text("PRIVATE_CONFIG_MARKER", encoding="utf-8")
            with patch.object(Path, "read_text", side_effect=AssertionError("read content")), patch.object(Path, "read_bytes", side_effect=AssertionError("read content")):
                data = INGRESS.path_metadata(str(path))
                self.assertEqual(data["state"], "file")
                self.assertNotIn("PRIVATE_CONFIG_MARKER", json.dumps(data))
                self.assertEqual(INGRESS.path_metadata(str(path.parent / "absent"))["state"], "absent")

    def test_symlink_is_reported_without_traversing(self):
        with patch.object(Path, "is_symlink", return_value=True), patch.object(Path, "lstat", side_effect=AssertionError("symlink traversal")):
            result = INGRESS.path_metadata(str(ROOT / "placeholder"))
            self.assertEqual(result["state"], "ancestor-symlink")

    def test_failure_fields_are_null_and_raw_error_is_never_reported(self):
        with patch.object(INGRESS, "command", side_effect=OSError("PRIVATE_ERROR_MARKER")), patch.object(INGRESS, "config_metadata", side_effect=PermissionError("PRIVATE_ERROR_MARKER")), patch.object(INGRESS, "filesystem", side_effect=PermissionError("PRIVATE_ERROR_MARKER")):
            report = INGRESS.collect()
        self.assertEqual(report["status"], "partial-metadata")
        self.assertIsNone(report["listeners"])
        self.assertIsNone(report["ingressContainers"])
        self.assertFalse(report["deploymentReady"])
        self.assertNotIn("PRIVATE_ERROR_MARKER", json.dumps(report))

    def test_complete_metadata_still_requires_real_configuration_review(self):
        commands = []
        def run(args, deadline):
            commands.append(args)
            if args[0] == "ss":
                return "LISTEN 0 511 *:443 *:*"
            if args[0] == "systemctl":
                if args[1] == "--version":
                    return "systemd 255 (255.4-1ubuntu8)\n+PAM +AUDIT"
                return "LoadState=loaded\nActiveState=active\nSubState=running\nFragmentPath=/lib/systemd/system/nginx.service"
            if args[3] == "info":
                return json.dumps({"driver": "overlayfs", "driverStatus": [["driver-type", "io.containerd.snapshotter.v1"]], "root": "/var/lib/docker", "version": "29.1.3"})
            if args[4] == "ls":
                return ""
            raise AssertionError(args)
        with patch.object(INGRESS, "command", side_effect=run), patch.object(INGRESS, "config_metadata", return_value={"state": "absent"}), patch.object(INGRESS, "filesystem", return_value={"state": "observed"}), patch.object(Path, "open", return_value=io.BytesIO(b"systemd\n")):
            report = INGRESS.collect()
        self.assertEqual(report["collectionErrors"], [])
        self.assertEqual(report["status"], "metadata-collected-review-required")
        self.assertFalse(report["ingressOwnershipVerified"])
        self.assertFalse(report["actualContainerdRootVerified"])
        self.assertEqual(report["serviceManager"]["pidOne"], "systemd")
        self.assertFalse(report["deploymentReady"])
        for command in commands:
            if command[0] == "docker":
                self.assertEqual(command[1:3], ["--host", "unix:///var/run/docker.sock"])

    def test_command_deadline_precedes_subprocess_and_metadata_rejects_controls(self):
        with patch.object(INGRESS.subprocess, "Popen", side_effect=AssertionError("must not launch")):
            with self.assertRaises(TimeoutError):
                INGRESS.command(["anything"], -1)
        for value in ["hidden\nvalue", "a" * 513, None]:
            with self.assertRaises(ValueError):
                INGRESS.text_value(value)


if __name__ == "__main__":
    unittest.main()
