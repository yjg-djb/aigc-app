"""Actual host-encrypted reception; run only in the explicit disposable namespace."""
import copy
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]


def load(path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


R = load(ROOT / "ops/mobile-candidate/linux-receive.py")
ID = "a" * 32


class PreviewTests(unittest.TestCase):
    def test_preview_without_input_or_target(self):
        with mock.patch.object(R.S, "target_matches", side_effect=AssertionError), \
             mock.patch.object(R, "read_input", side_effect=AssertionError):
            self.assertEqual(R.main([]), 0)

    def test_bad_parameters(self):
        for args in (["--install", "bad", "f" * 64, "f" * 64], ["--install"], ["--activate"]):
            with self.assertRaises(R.Error):
                R.main(args)


@unittest.skipUnless(sys.platform == "linux" and os.environ.get("IDO_RECEIVE_TEST") == "1",
                     "requires tests/ops/run_mobile_candidate_receive_tests.py")
class ReceiveTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        assert os.geteuid() == 0
        R.S.require_private_namespaces()
        assert os.readlink("/proc/self/ns/uts") != os.readlink("/proc/1/ns/uts")
        assert not Path("/var/lib/systemd/credential.secret").exists()
        subprocess.run(["/usr/bin/systemd-creds", "setup"], check=True, capture_output=True)
        cls.key_identity = R.S.file_identity(Path("/var/lib/systemd/credential.secret").stat())
        fixture = load(ROOT / "tests/ops/tls_fixtures.py").generate()
        cls.pin = fixture["authorityPin"]
        cls.private = {"format": "ido-linux-seal-input-v1", "executionId": ID,
                       "runtime": {"format": "ido-linux-runtime-credentials-v1", "executionId": ID,
                                   "secrets": {name: secrets.token_hex(32) for name in
                                               ("CANDIDATE_APP_DB_PASSWORD", "CANDIDATE_IDENTITY_DB_PASSWORD",
                                                "CANDIDATE_A_PASSWORD", "CANDIDATE_B_PASSWORD")}},
                       "tls": fixture["cases"]["good"]}
        R.S.prepare_namespace()
        cls.bundle = R.S.seal_bundle(json.dumps(cls.private).encode(), ID, cls.pin)

    def setUp(self):
        self.assertFalse(Path("/etc/ido-mobile-candidate-v1").exists())
        self.assertFalse(Path("/etc/nginx/ido-mobile-candidate").exists())

    def tearDown(self):
        # Only the namespace's empty tmpfs /etc belongs to this fixture.
        import shutil
        for parent, name in (("/etc", "ido-mobile-candidate-v1"), ("/etc/nginx", "ido-mobile-candidate")):
            path = Path(parent) / name
            if path.is_symlink():
                path.unlink()
            elif path.exists():
                shutil.rmtree(path)
            self.assertFalse(any(item.name.startswith(".ido-receive-") for item in Path(parent).iterdir()))
        self.assertEqual(R.S.file_identity(Path("/var/lib/systemd/credential.secret").stat()), self.key_identity)

    def raw(self, value=None):
        return json.dumps(self.bundle if value is None else value).encode()

    def verify(self, value=None, raw=None):
        raw = self.raw(value) if raw is None else raw
        return R.verify_bundle(raw, ID, self.pin, hashlib.sha256(raw).hexdigest())

    def install(self):
        raw = self.raw()
        return R.install(raw, ID, self.pin, hashlib.sha256(raw).hexdigest())

    def test_actual_decryption_and_public_binding(self):
        self.assertEqual(self.verify(), self.bundle)

    def test_full_outer_install_cli(self):
        raw = self.raw()
        result = subprocess.run(["/usr/bin/python3", "-I", "-B", str(ROOT / "ops/mobile-candidate/linux-receive.py"),
                                 "--install", ID, self.pin, hashlib.sha256(raw).hexdigest()],
                                input=raw, capture_output=True, timeout=65, env=R.S.ENVIRONMENT)
        self.assertEqual(result.returncode, 0, "outer install CLI failed")
        self.assertEqual(json.loads(result.stdout)["status"], "installed-not-activated")
        self.assertTrue(Path("/etc/ido-mobile-candidate-v1/runtime.cred").is_file())
        self.assertEqual(result.stderr, b"")

    def test_receipt_and_independent_pin(self):
        raw = self.raw()
        for pin, receipt in ((self.pin, "0" * 64), ("0" * 64, hashlib.sha256(raw).hexdigest())):
            with self.assertRaises(R.Error):
                R.verify_bundle(raw, ID, pin, receipt)

    def test_duplicate_extra_half_and_invalid_cipher(self):
        cases = [b'{"a":1,"a":2}', b"x" * 65536, b"[]", b"\xff"]
        for path, item in (("extra", True), ("encrypted", {"runtime": self.bundle["encrypted"]["runtime"]}),
                           ("encrypted", {"runtime": "!" * 200, "tls": "A" * 200}),
                           ("executionId", "b" * 32), ("hostKeyCreated", 0)):
            value = copy.deepcopy(self.bundle)
            value[path] = item
            cases.append(self.raw(value))
        cases.append(self.raw().replace(b'"encrypted": {', b'"encrypted": {"runtime":"AAAA",', 1))
        for raw in cases:
            with self.subTest(size=len(raw)), self.assertRaises(R.Error):
                self.verify(raw=raw)

    def test_wrong_names_and_tamper(self):
        value = copy.deepcopy(self.bundle)
        value["encrypted"]["runtime"], value["encrypted"]["tls"] = value["encrypted"]["tls"], value["encrypted"]["runtime"]
        with self.assertRaises(R.Error):
            self.verify(value)
        value = copy.deepcopy(self.bundle)
        cipher = value["encrypted"]["tls"]
        value["encrypted"]["tls"] = ("A" if cipher[0] != "A" else "B") + cipher[1:]
        with self.assertRaises(R.Error):
            self.verify(value)

    def test_report_claims_rechecked_not_trusted(self):
        for key, item in (("leafSha256", "0" * 64), ("authoritySha256", "0" * 64),
                          ("notAfterEpoch", 1.0), ("remoteVerified", True), ("validatedAtUtc", "2999-01-01T00:00:00+00:00")):
            value = copy.deepcopy(self.bundle)
            value["tlsReport"][key] = item
            with self.subTest(field=key), self.assertRaises(R.Error):
                self.verify(value)

    def test_authenticated_wrong_inner_id(self):
        value = copy.deepcopy(self.bundle)
        runtime = copy.deepcopy(self.private["runtime"])
        runtime["executionId"] = "b" * 32
        value["encrypted"]["runtime"] = R.S.run_command(
            ["/usr/bin/systemd-creds", "encrypt", "--with-key=host", "--name=runtime", "-", "-"],
            json.dumps(runtime).encode()).decode()
        with self.assertRaises(R.Error):
            self.verify(value)

    def test_install_modes_paths_and_no_overwrite(self):
        self.assertEqual(self.install()["status"], "installed-not-activated")
        directory = Path("/etc/ido-mobile-candidate-v1")
        for name in ("runtime", "tls"):
            path = directory / (name + ".cred")
            info = path.stat()
            self.assertEqual((info.st_mode & 0o777, info.st_uid, info.st_gid, info.st_nlink), (0o400, 0, 0, 1))
            self.assertEqual(path.read_text(), self.bundle["encrypted"][name])
        ca = Path("/etc/nginx/ido-mobile-candidate/authority.pem")
        self.assertEqual(ca.stat().st_mode & 0o777, 0o444)
        before = (directory.stat().st_ino, ca.stat().st_ino)
        with self.assertRaises(R.Error):
            self.install()
        self.assertEqual(before, (directory.stat().st_ino, ca.stat().st_ino))

    def test_existing_empty_directory_and_symlink_refused(self):
        path = Path("/etc/ido-mobile-candidate-v1")
        path.mkdir()
        with self.assertRaises(R.Error):
            self.install()
        path.rmdir()
        path.symlink_to("/etc/nginx", target_is_directory=True)
        with self.assertRaises(R.Error):
            self.install()
        self.assertTrue(path.is_symlink())

    def test_unsafe_ancestor(self):
        os.chmod("/etc/nginx", 0o777)
        try:
            with self.assertRaises(R.Error):
                self.install()
        finally:
            os.chmod("/etc/nginx", 0o755)

    def test_second_publication_failure_rolls_back_only_owned_paths(self):
        original = R.rename_new
        def fail_second(parent, source, destination):
            if destination == R.CREDENTIAL_DIRECTORY:
                raise R.Error("SYNTHETIC_RENAME_FAILURE")
            original(parent, source, destination)
        with mock.patch.object(R, "rename_new", side_effect=fail_second), self.assertRaises(R.Error):
            self.install()
        self.assertFalse(Path("/etc/nginx/ido-mobile-candidate").exists())
        self.assertFalse(Path("/etc/ido-mobile-candidate-v1").exists())

    def test_write_failure_leaves_no_partial_install(self):
        original = os.write
        attempted = []
        def fail_file(fd, data):
            if os.readlink("/proc/self/fd/" + str(fd)).endswith("/authority.pem"):
                attempted.append(True)
                raise OSError("synthetic")
            return original(fd, data)
        with mock.patch.object(R.os, "write", side_effect=fail_file), self.assertRaises(Exception):
            self.install()
        self.assertEqual(attempted, [True])
        self.assertFalse(Path("/etc/ido-mobile-candidate-v1").exists())

    def test_fsync_failure_after_commit_keeps_complete_pair(self):
        fsync = os.fsync
        def fail_commit(fd):
            if Path("/etc/ido-mobile-candidate-v1").exists():
                raise OSError("synthetic durability error")
            return fsync(fd)
        with mock.patch.object(R.os, "fsync", side_effect=fail_commit), self.assertRaises(OSError):
            self.install()
        self.assertEqual(set(os.listdir("/etc/ido-mobile-candidate-v1")), {"runtime.cred", "tls.cred", "receipt.json"})
        self.assertTrue(Path("/etc/nginx/ido-mobile-candidate/authority.pem").is_file())

    def test_rename_cannot_replace_racing_empty_destination(self):
        original = R.rename_new
        def race(parent, source, destination):
            if destination == R.CREDENTIAL_DIRECTORY:
                os.mkdir(destination, 0o700, dir_fd=parent)
            return original(parent, source, destination)
        with mock.patch.object(R, "rename_new", side_effect=race), self.assertRaises(R.Error):
            self.install()
        self.assertEqual(os.listdir("/etc/ido-mobile-candidate-v1"), [])


if __name__ == "__main__":
    unittest.main()
