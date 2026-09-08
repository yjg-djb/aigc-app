"""Credential sealing contracts; real keys exist only in an explicit private tmpfs."""
import contextlib
import copy
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "ops/mobile-candidate/linux-seal.py"
SPEC = importlib.util.spec_from_file_location("linux_seal", SOURCE)
S = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(S)
ID, PIN = "a" * 32, "f" * 64
ENV = {"PATH": "/usr/bin:/bin", "LANG": "C", "LC_ALL": "C"}


class ForbiddenInput:
    def isatty(self):
        raise AssertionError("input accessed")

    @property
    def buffer(self):
        raise AssertionError("input accessed")

    def fileno(self):
        raise AssertionError("input accessed")


class InvocationTests(unittest.TestCase):
    def test_preview_has_no_target_command_or_input_access(self):
        with mock.patch.object(S, "target_matches", side_effect=AssertionError("target access")), \
             mock.patch.object(S, "run_command", side_effect=AssertionError("command access")), \
             mock.patch.object(S.sys, "stdin", ForbiddenInput()):
            output = io.StringIO()
            with contextlib.redirect_stdout(output):
                self.assertEqual(S.main([]), 0)
            self.assertEqual(json.loads(output.getvalue())["status"], "preview")

    def test_bad_binding_precedes_private_input(self):
        with mock.patch.object(S.sys, "stdin", ForbiddenInput()):
            for args in (["--seal", "../x", PIN], ["--seal", ID, "F" * 64], ["--other", ID, PIN]):
                with self.subTest(args=args), self.assertRaises(S.SealError):
                    S.main(args)

    def test_wrong_target_precedes_private_input(self):
        with mock.patch.object(S, "target_matches", return_value=False), \
             mock.patch.object(S.sys, "stdin", ForbiddenInput()), self.assertRaises(S.SealError):
            S.main(["--seal", ID, PIN])


@unittest.skipUnless(sys.platform == "linux" and os.environ.get("IDO_SEAL_TMPFS_TEST") == "1",
                     "explicit isolated Linux mount/net/uts fixture required")
class LinuxSealTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        assert os.geteuid() == 0
        for kind in ("mnt", "net", "uts"):
            assert os.readlink("/proc/self/ns/" + kind) != os.readlink("/proc/1/ns/" + kind)
        cls.key = Path("/var/lib/systemd/credential.secret")
        assert not cls.key.exists()
        setup = subprocess.run(["/usr/bin/systemd-creds", "setup"], capture_output=True, timeout=10, env=ENV)
        assert setup.returncode == 0
        cls.original_key = bytearray(cls.key.read_bytes())  # Synthetic namespace key only.
        fixture = json.loads(sys.stdin.buffer.read(262145))
        cls.pin = fixture["authorityPin"]
        cls.cases = fixture["cases"]
        cls.runtime = {"format": "ido-linux-runtime-credentials-v1", "executionId": ID,
                       "secrets": {name: secrets.token_hex(32) for name in
                                  ("CANDIDATE_APP_DB_PASSWORD", "CANDIDATE_IDENTITY_DB_PASSWORD",
                                   "CANDIDATE_A_PASSWORD", "CANDIDATE_B_PASSWORD")}}

    @classmethod
    def tearDownClass(cls):
        cls.original_key[:] = b"\0" * len(cls.original_key)

    def setUp(self):
        # Only this process's explicit tmpfs fixture; never the host systemd store.
        subprocess.run(["/usr/bin/mount", "-o", "remount,bind,rw", "/var/lib/systemd"],
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        self.key.unlink(missing_ok=True)
        fd = os.open(self.key, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o400)
        with os.fdopen(fd, "wb") as stream:
            stream.write(self.original_key)

    def raw(self, case="good", value=None):
        value = value or {"format": "ido-linux-seal-input-v1", "executionId": ID,
                          "runtime": self.runtime, "tls": self.cases[case]}
        return bytearray(json.dumps(value, separators=(",", ":")).encode())

    def bundle(self, case="good", value=None):
        S.prepare_namespace()
        raw = self.raw(case, value)
        try:
            return S.seal_bundle(raw, ID, self.pin)
        finally:
            raw[:] = b"\0" * len(raw)

    def test_parse_closes_private_buffers(self):
        raw = self.raw()
        parsed = S.parse_input(raw, ID, self.pin)
        try:
            self.assertTrue(len(parsed.runtime_raw) > 0 and len(parsed.tls_raw) > 0)
            self.assertNotIn("PRIVATE KEY", repr(parsed))
        finally:
            parsed.close()
            raw[:] = b"\0" * len(raw)
        self.assertFalse(any(parsed.runtime_raw) or any(parsed.tls_raw))

    def test_duplicate_extra_and_oversized_inputs_rejected(self):
        raw = self.raw()
        duplicates = b'{"format":"x","format":"y"}'
        value = json.loads(raw)
        value["unexpected"] = True
        for invalid in (duplicates, b"x" * 49153, json.dumps(value).encode(), b"[]", b"\xff"):
            with self.subTest(kind=len(invalid)), self.assertRaises(S.SealError):
                S.parse_input(invalid, ID, self.pin)

    def test_nested_execution_id_mismatch_rejected(self):
        for part in ("runtime", "tls"):
            value = json.loads(self.raw())
            value[part]["executionId"] = "b" * 32
            with self.subTest(part=part), self.assertRaises(S.SealError):
                S.parse_input(json.dumps(value).encode(), ID, self.pin)

    def test_invalid_passwords_and_reuse_rejected(self):
        value = json.loads(self.raw())
        values = value["runtime"]["secrets"]
        names = list(values)
        values[names[1]] = values[names[0]]
        with self.assertRaises(S.SealError):
            S.parse_input(json.dumps(value).encode(), ID, self.pin)

    def test_wrong_pin_key_san_and_near_expiry_rejected_before_encrypt(self):
        for case, pin in (("good", "0" * 64), ("wrong_key", self.pin),
                          ("wrong_san", self.pin), ("near_expiry", self.pin)):
            with self.subTest(case=case), mock.patch.object(S, "run_command", side_effect=AssertionError("encrypted invalid input")):
                with self.assertRaises(S.SealError):
                    S.parse_input(self.raw(case), ID, pin)

    def test_missing_key_does_not_initialize_store(self):
        self.key.unlink()
        S.prepare_namespace()
        with self.assertRaises(S.SealError):
            S.seal_bundle(self.raw(), ID, self.pin)
        self.assertFalse(self.key.exists())

    def test_host_key_permissions_and_hard_links_rejected(self):
        os.chmod(self.key, 0o600)
        with self.assertRaises(S.SealError), S.HostKeyGuard():
            pass
        os.chmod(self.key, 0o400)
        link = self.key.with_name("synthetic-hardlink")
        os.link(self.key, link)
        try:
            with self.assertRaises(S.SealError), S.HostKeyGuard():
                pass
        finally:
            link.unlink()

    def test_host_key_symlink_rejected(self):
        other = self.key.with_name("synthetic-link-target")
        self.key.rename(other)
        self.key.symlink_to(other)
        try:
            with self.assertRaises(S.SealError), S.HostKeyGuard():
                pass
        finally:
            self.key.unlink()
            other.rename(self.key)

    def test_writable_namespace_cannot_seal_directly(self):
        with self.assertRaises(S.SealError):
            S.seal_bundle(self.raw(), ID, self.pin)

    def test_guard_detects_replacement_of_opened_host_key(self):
        guard = S.HostKeyGuard()
        guard.__enter__()
        try:
            self.key.unlink()
            descriptor = os.open(self.key, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o400)
            with os.fdopen(descriptor, "wb") as stream:
                stream.write(self.original_key)
            with self.assertRaises(S.SealError):
                guard.verify()
        finally:
            guard.close()

    def test_private_stream_tty_empty_oversize_and_missing_eof_refused(self):
        read_fd, write_fd = os.pipe()
        try:
            with self.assertRaises(S.SealError):
                S.read_bounded_stream(read_fd, timeout=0.01)
        finally:
            os.close(read_fd)
            os.close(write_fd)
        for value in (b"", b"x" * 49153):
            descriptor = os.memfd_create("ido-seal-test-stream", os.MFD_CLOEXEC)
            try:
                os.write(descriptor, value)
                os.lseek(descriptor, 0, os.SEEK_SET)
                with self.assertRaises(S.SealError):
                    S.read_bounded_stream(descriptor)
            finally:
                os.close(descriptor)
        master, slave = os.openpty()
        try:
            with self.assertRaises(S.SealError):
                S.read_bounded_stream(slave)
        finally:
            os.close(master)
            os.close(slave)

    def test_second_credential_failure_does_not_publish_a_partial_bundle(self):
        command = S.run_command
        calls = []
        def fail_second(arguments, *args, **kwargs):
            if arguments[0] == "/usr/bin/systemd-creds":
                calls.append(arguments[1])
                if arguments[1] == "encrypt" and "--name=tls" in arguments:
                    raise S.SealError("SEAL_SYNTHETIC_SECOND_FAILURE")
            return command(arguments, *args, **kwargs)
        output = io.StringIO()
        with mock.patch.object(S, "run_command", side_effect=fail_second), contextlib.redirect_stdout(output):
            with self.assertRaises(S.SealError):
                self.bundle()
        self.assertTrue(calls == ["encrypt", "decrypt", "encrypt"] and not output.getvalue())

    def test_machine_binding_mismatch_cannot_delete_or_replace_key(self):
        bad = bytearray(self.original_key)
        bad[0] ^= 1
        self.key.unlink()
        fd = os.open(self.key, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o400)
        with os.fdopen(fd, "wb") as stream:
            stream.write(bad)
        before = self.key.stat()
        digest = hashlib.sha256(self.key.read_bytes()).digest()
        with self.assertRaises(S.SealError):
            self.bundle()
        self.assertTrue(self.key.exists() and hashlib.sha256(self.key.read_bytes()).digest() == digest)
        self.assertEqual(self.key.stat().st_ino, before.st_ino)
        bad[:] = b"\0" * len(bad)

    def test_actual_encryption_roundtrip_wrong_name_and_tamper(self):
        result = self.bundle()
        encoded = json.dumps(result)
        self.assertTrue(all(secret not in encoded for secret in self.runtime["secrets"].values()))
        self.assertTrue("BEGIN PRIVATE KEY" not in encoded)
        self.assertFalse(result["deploymentReady"])
        self.assertTrue(hashlib.sha256(self.key.read_bytes()).digest() == hashlib.sha256(self.original_key).digest())
        for name, expected in (("runtime", self.runtime), ("tls", self.cases["good"])):
            ciphertext = result["encrypted"][name].encode()
            plain = S.run_command(["/usr/bin/systemd-creds", "decrypt", "--name=" + name,
                                   "--newline=no", "-", "-"], ciphertext)
            self.assertTrue(json.loads(plain) == expected, "decrypted credential mismatch")
            with self.assertRaises(S.SealError):
                S.run_command(["/usr/bin/systemd-creds", "decrypt", "--name=other", "--newline=no", "-", "-"], ciphertext)
            import base64
            damaged = bytearray(base64.b64decode(ciphertext))
            damaged[-1] ^= 1
            with self.assertRaises(S.SealError):
                S.run_command(["/usr/bin/systemd-creds", "decrypt", "--name=" + name, "--newline=no", "-", "-"],
                              base64.b64encode(damaged))
            damaged[:] = b"\0" * len(damaged)

    def test_command_timeout_and_output_limit(self):
        popen = subprocess.Popen
        for code, timeout in (("import time;time.sleep(30)", 0.1),
                              ("import os;os.write(1,b'x'*131072)", 5)):
            # Fault injection only at process launch; production command allowlist stays intact.
            def child(_argv, **kwargs):
                return popen(["/usr/bin/python3", "-I", "-B", "-c", code], **kwargs)
            with self.subTest(timeout=timeout), mock.patch.object(S.subprocess, "Popen", side_effect=child), self.assertRaises(S.SealError):
                S.run_command(["/usr/bin/systemd-creds", "--version"], b"", timeout=timeout)

    def test_command_environment_does_not_inherit_host_key_override(self):
        code = "import os;print('ok' if 'SYSTEMD_CREDENTIAL_SECRET' not in os.environ and 'SSLKEYLOGFILE' not in os.environ else 'bad')"
        popen = subprocess.Popen
        def child(_argv, **kwargs):
            return popen(["/usr/bin/python3", "-I", "-B", "-c", code], **kwargs)
        with mock.patch.dict(os.environ, {"SYSTEMD_CREDENTIAL_SECRET": "/tmp/should-not-exist", "SSLKEYLOGFILE": "/tmp/should-not-exist"}), \
             mock.patch.object(S.subprocess, "Popen", side_effect=child):
            result = S.run_command(["/usr/bin/systemd-creds", "--version"], b"")
        self.assertTrue(bytes(result).strip() == b"ok")

    def test_process_protection_precedes_input_and_filter_survives_exec(self):
        import ctypes
        import resource
        S.harden_process()
        self.assertEqual(ctypes.CDLL(None).prctl(3, 0, 0, 0, 0), 0)
        self.assertEqual(resource.getrlimit(resource.RLIMIT_CORE), (0, 0))
        popen = subprocess.Popen
        code = "import resource;print(resource.getrlimit(resource.RLIMIT_CORE));print(open('/proc/self/coredump_filter').read().strip())"
        def child(_argv, **kwargs):
            return popen(["/usr/bin/python3", "-I", "-B", "-c", code], **kwargs)
        with mock.patch.object(S.subprocess, "Popen", side_effect=child):
            output = S.run_command(["/usr/bin/systemd-creds", "--version"], b"")
        self.assertTrue(output.splitlines() == [b"(0, 0)", b"00000000"])

    def test_actual_cli_pipe_outputs_only_complete_ciphertext_bundle(self):
        raw = self.raw()
        try:
            result = subprocess.run([sys.executable, "-I", "-B", str(SOURCE), "--seal", ID, self.pin],
                                    input=raw, capture_output=True, timeout=55, env=ENV)
        finally:
            raw[:] = b"\0" * len(raw)
        self.assertEqual(result.returncode, 0, "seal CLI failed; inspect fixed error code separately")
        value = json.loads(result.stdout)
        self.assertEqual(set(value["encrypted"]), {"runtime", "tls"})
        self.assertFalse(value["deploymentReady"])
        self.assertTrue(not result.stderr)
        self.assertTrue(all(secret.encode() not in result.stdout for secret in self.runtime["secrets"].values()))


if __name__ == "__main__":
    unittest.main()
