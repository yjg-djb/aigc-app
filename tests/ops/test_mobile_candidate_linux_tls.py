"""TLS cryptography and secret-file checks in isolated Linux, supplied ephemeral fixtures."""
import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import socket
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("linux_tls", ROOT / "ops/mobile-candidate/linux-tls.py")
TLS = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(TLS)
ID = "a" * 32


class InvocationTests(unittest.TestCase):
    def test_preview_and_wrong_target_never_read_private_file(self):
        with patch.object(TLS, "read_tls", side_effect=AssertionError("file access")), patch.object(TLS.CREDENTIALS, "target_matches", return_value=False):
            output = io.StringIO()
            with contextlib.redirect_stdout(output):
                self.assertEqual(TLS.main([]), 0)
            self.assertFalse(json.loads(output.getvalue())["credentialsRead"])
            with self.assertRaisesRegex(TLS.Error, "TARGET_MISMATCH"):
                TLS.main(["--check", ID, "f" * 64])

    def test_binding_validation_precedes_private_file_access(self):
        with patch.object(TLS.CREDENTIALS, "read_private_credential", side_effect=AssertionError("file access")):
            for identifier, pin in [("../other", "f" * 64), (ID, "F" * 64), (ID, None)]:
                with self.assertRaises(TLS.Error):
                    TLS.read_tls(identifier, pin)

    def test_private_file_names_cannot_override_path(self):
        with patch.object(TLS.CREDENTIALS.os, "open", side_effect=AssertionError("file access")):
            for name in ["tls/../runtime", "/etc/shadow", "key", None]:
                with self.assertRaisesRegex(TLS.Error, "NAME_INVALID"):
                    TLS.CREDENTIALS.read_private_credential(name)


@unittest.skipUnless(sys.platform == "linux" and os.geteuid() == 0, "isolated Linux with PKI fixtures required")
class LinuxTLSTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if os.environ.get("IDO_TLS_TMPFS_TEST") != "1":
            raise unittest.SkipTest("explicit isolated TLS test required")
        raw = sys.stdin.buffer.read(262145)
        if not 1 <= len(raw) <= 262144:
            raise AssertionError("fixture input limit")
        data = json.loads(raw)
        cls.pin = data["authorityPin"]
        cls.cases = data["cases"]

    def validate(self, name="good", value=None, pin=None):
        raw = json.dumps(self.cases[name] if value is None else value).encode()
        return TLS.validate_tls(raw, ID, self.pin if pin is None else pin)

    def rejected(self, name, code):
        with self.assertRaisesRegex(TLS.Error, code):
            self.validate(name)

    def test_real_rsa_ecdsa_and_intermediate_chain_pass(self):
        for name in ["good", "ecdsa", "chain"]:
            material = self.validate(name)
            try:
                self.assertEqual(material.report["serverName"], "staging.fcztcx.com")
                self.assertIn(material.report["protocol"], ["TLSv1.2", "TLSv1.3"])
                self.assertEqual(material.report["authoritySha256"], self.pin)
                self.assertFalse(material.report["deploymentReady"])
                self.assertFalse(material.report["revocationChecked"])
                frame = material.edge_frame()
                parsed = json.loads(frame)
                self.assertEqual(set(parsed), {"id", "origin", "key", "certificate"})
                self.assertEqual(parsed["origin"], "https://staging.fcztcx.com")
                frame[:] = b"\0" * len(frame)
                self.assertNotIn("BEGIN PRIVATE", repr(material))
            finally:
                material.close()
            with self.assertRaisesRegex(TLS.Error, "ALREADY_CLOSED"):
                material.edge_frame()

    def test_mismatched_key_rejected(self):
        self.rejected("wrong_key", "CRYPTOGRAPHIC_VALIDATION_FAILED")

    def test_probe_context_uses_only_pinned_authority_and_requires_current_material(self):
        material = self.validate()
        try:
            context = material.client_context()
            self.assertTrue(context.check_hostname)
            self.assertFalse(context.hostname_checks_common_name)
            self.assertEqual(context.verify_mode, TLS.ssl.CERT_REQUIRED)
            self.assertEqual(context.minimum_version, TLS.ssl.TLSVersion.TLSv1_2)
            self.assertEqual(context.cert_store_stats()["x509_ca"], 1)
            self.assertIsNone(context.keylog_filename)
            with patch.object(TLS.time, "monotonic", return_value=material._checked_monotonic + 901):
                with self.assertRaisesRegex(TLS.Error, "VALIDATION_STALE"):
                    material.client_context()
        finally:
            material.close()
        with self.assertRaisesRegex(TLS.Error, "ALREADY_CLOSED"):
            material.client_context()

    def test_wrong_hostname_and_cn_only_rejected(self):
        self.rejected("wrong_san", "CRYPTOGRAPHIC_VALIDATION_FAILED")
        self.rejected("cn_only", "CRYPTOGRAPHIC_VALIDATION_FAILED")

    def test_wildcard_does_not_replace_exact_san(self):
        self.rejected("wildcard", "EXACT_DNS_SAN_REQUIRED")

    def test_expired_and_future_certificates_rejected(self):
        self.rejected("expired", "CRYPTOGRAPHIC_VALIDATION_FAILED")
        self.rejected("future", "CRYPTOGRAPHIC_VALIDATION_FAILED")

    def test_near_expiry_rejected(self):
        self.rejected("near_expiry", "LEAF_VALIDITY_WINDOW")

    def test_client_only_and_weak_key_rejected(self):
        self.rejected("client_only", "CRYPTOGRAPHIC_VALIDATION_FAILED")
        self.rejected("weak_key", "CRYPTOGRAPHIC_VALIDATION_FAILED")

    def test_chain_cannot_use_an_untrusted_issuer(self):
        self.rejected("wrong_issuer", "CRYPTOGRAPHIC_VALIDATION_FAILED")

    def test_pin_is_external_to_credential_and_checked_before_crypto(self):
        with patch.object(TLS, "sealed_memory_file", side_effect=AssertionError("crypto started")):
            with self.assertRaisesRegex(TLS.Error, "TRUST_PIN_MISMATCH"):
                self.validate(pin="f" * 64)

    def test_unknown_schema_keys_duplicate_keys_and_id_rejected(self):
        with self.assertRaisesRegex(TLS.Error, "SCHEMA_INVALID"):
            self.validate(value={**self.cases["good"], "origin": "https://other.invalid"})
        with self.assertRaisesRegex(TLS.Error, "BINDING_MISMATCH"):
            self.validate(value={**self.cases["good"], "executionId": "b" * 32})
        raw = json.dumps(self.cases["good"]).replace('"format":', '"format":"duplicate","format":', 1).encode()
        with self.assertRaisesRegex(TLS.Error, "DUPLICATE_KEY"):
            TLS.validate_tls(raw, ID, self.pin)

    def test_extra_pem_content_encrypted_keys_and_duplicate_certs_rejected(self):
        good = self.cases["good"]
        for change, code in [({"certificatePem": good["certificatePem"] + "PRIVATE_MARKER"}, "CERTIFICATE_FORMAT_INVALID"),
                             ({"certificatePem": good["certificatePem"] * 2}, "DUPLICATE_CERTIFICATE"),
                             ({"keyPem": good["keyPem"].replace("PRIVATE KEY", "ENCRYPTED PRIVATE KEY")}, "KEY_FORMAT_INVALID")]:
            with self.assertRaisesRegex(TLS.Error, code) as failure:
                self.validate(value={**good, **change})
            self.assertNotIn("PRIVATE_MARKER", str(failure.exception))

    def test_no_network_no_persistent_key_or_keylog_and_no_fd_leak(self):
        before = set(os.listdir("/proc/self/fd"))
        keylog = "/run/credentials/forbidden-keylog"
        with patch.dict(os.environ, {"SSLKEYLOGFILE": keylog}), patch.object(socket, "socket", side_effect=AssertionError("network")):
            material = self.validate()
            material.close()
            self.rejected("wrong_key", "CRYPTOGRAPHIC_VALIDATION_FAILED")
        self.assertFalse(Path(keylog).exists())
        self.assertEqual(set(os.listdir("/proc/self/fd")), before)

    def test_sealed_memory_file_is_read_only_and_closed_on_error(self):
        import fcntl
        handle = TLS.sealed_memory_file("test-only-public-bytes", b"public-test")
        try:
            self.assertTrue(fcntl.fcntl(handle, fcntl.F_GET_SEALS) & fcntl.F_SEAL_WRITE)
            with self.assertRaises(OSError):
                os.write(handle, b"x")
        finally:
            os.close(handle)

    def test_stale_validation_cannot_emit_private_frame(self):
        material = self.validate()
        try:
            with patch.object(TLS.time, "monotonic", return_value=material._checked_monotonic + 901):
                with self.assertRaisesRegex(TLS.Error, "VALIDATION_STALE"):
                    material.edge_frame()
            report_copy = material.report
            report_copy["notAfterEpoch"] = 9999999999
            with patch.object(TLS.time, "time", return_value=material.report["notAfterEpoch"] + 1):
                with self.assertRaisesRegex(TLS.Error, "VALIDATION_STALE"):
                    material.edge_frame()
        finally:
            material.close()

    def test_actual_systemd_credential_path_read_and_permissions(self):
        directory = Path(TLS.CREDENTIALS.CREDENTIAL_DIRECTORY)
        self.assertFalse(directory.exists())
        directory.mkdir(mode=0o700)
        path = directory / "tls"
        try:
            path.write_bytes(json.dumps(self.cases["good"]).encode())
            path.chmod(0o400)
            material = TLS.read_tls(ID, self.pin)
            material.close()
            path.chmod(0o644)
            with self.assertRaisesRegex(TLS.Error, "FILE_UNSAFE"):
                TLS.read_tls(ID, self.pin)
        finally:
            path.unlink()
            directory.rmdir()


if __name__ == "__main__":
    unittest.main()
