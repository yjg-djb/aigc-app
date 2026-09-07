"""Real file tests require the dedicated private /srv tmpfs wrapper, never the host release tree."""
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "ops/mobile-candidate/linux-release.py"
SPEC = importlib.util.spec_from_file_location("candidate_linux_release", SOURCE)
RELEASE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(RELEASE)
PROXY, PIN = "172.19.0.4", "b" * 64


class InvocationContract(unittest.TestCase):
    def test_preview_performs_no_template_or_filesystem_access(self):
        with mock.patch.object(RELEASE.RUNTIME, "build_runtime_plan", side_effect=AssertionError("template")), \
                mock.patch.object(RELEASE.os, "open", side_effect=AssertionError("open")), \
                mock.patch("sys.stdout", new_callable=io.StringIO) as output:
            self.assertEqual(RELEASE.main([]), 0)
            self.assertFalse(json.loads(output.getvalue())["filesRead"])

    def test_invocation_and_parameters_fail_before_template_or_filesystem(self):
        with mock.patch.object(RELEASE.RUNTIME, "build_runtime_plan", side_effect=AssertionError("template")), \
                mock.patch.object(RELEASE.os, "open", side_effect=AssertionError("open")):
            for args in [["--run"], ["--check", "wrong", PROXY, PIN], ["--check", "a" * 32, "127.0.0.1", PIN], ["--check", "a" * 32, PROXY, "bad"]]:
                with self.subTest(args=args), self.assertRaises((RELEASE.ReleaseError, RELEASE.RUNTIME.RuntimePlanError)):
                    RELEASE.main(args)

    def test_actual_cli_refuses_this_machine_and_sanitizes_output(self):
        result = subprocess.run([sys.executable, "-I", "-B", str(SOURCE), "--check", "a" * 32, PROXY, PIN], capture_output=True, timeout=10)
        self.assertEqual(result.returncode, 1)
        self.assertEqual(json.loads(result.stdout)["code"], "RELEASE_TARGET_MISMATCH")
        self.assertFalse(result.stderr)

    def test_unsupported_library_platform_refuses_before_template(self):
        with mock.patch.object(RELEASE.sys, "platform", "win32"), mock.patch.object(RELEASE.RUNTIME, "build_runtime_plan", side_effect=AssertionError("template")):
            with self.assertRaisesRegex(RELEASE.ReleaseError, "RELEASE_LINUX_REQUIRED"):
                RELEASE.verify_release("a" * 32, PROXY, PIN)


ISOLATED = sys.platform == "linux" and os.environ.get("IDO_RELEASE_TMPFS_TEST") == "1"


@unittest.skipUnless(ISOLATED, "requires dedicated private /srv tmpfs test namespace")
class LinuxReleaseFiles(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if os.geteuid() != 0:
            raise RuntimeError("RELEASE_TEST_REQUIRES_ISOLATED_ROOT")
        rows = Path("/proc/self/mountinfo").read_text().splitlines()
        if not any(" /srv " in row and " - tmpfs " in row for row in rows):
            raise RuntimeError("RELEASE_TEST_TMPFS_MISSING")
        if os.readlink("/proc/self/ns/mnt") == os.environ.get("IDO_PARENT_MOUNT_NAMESPACE"):
            raise RuntimeError("RELEASE_TEST_NAMESPACE_NOT_ISOLATED")

    def setUp(self):
        self.identifier = hashlib.sha256(self.id().encode()).hexdigest()[:32]
        self.directory = Path("/srv/ido/mobile-candidate-v1/release") / self.identifier
        self.directory.mkdir(parents=True)
        self.plan = RELEASE.RUNTIME.build_runtime_plan(self.identifier, PROXY, PIN)
        kit = ROOT / ".tmp/mobile-candidate-linux-runtime/dq-93e4714ad3dde90f"
        for item in self.plan["releaseFiles"]:
            data = (RELEASE.RUNTIME.canonical(self.plan["realm"]) + b"\n") if item["name"].endswith("-realm.json") else (kit / item["name"]).read_bytes()
            if hashlib.sha256(data).hexdigest() != item["sha256"]:
                raise RuntimeError("RELEASE_TEST_SOURCE_MISMATCH")
            (self.directory / item["name"]).write_bytes(data)
        self.file = self.directory / "remote-edge.mjs"

    def verify(self):
        return RELEASE.verify_release(self.identifier, PROXY, PIN)

    def test_bootstrap_files_verified_without_inventing_proxy_address(self):
        result = RELEASE.verify_release_inputs(self.identifier, PIN)
        try:
            self.assertEqual(result.recheck()["files"], self.plan["releaseFiles"])
            self.assertNotIn("proxyAddress", result.report)
        finally:
            result.close()

    def fd_count(self):
        return len(os.listdir("/proc/self/fd"))

    def test_real_four_file_success_recheck_and_close(self):
        before = self.fd_count()
        result = self.verify()
        try:
            self.assertEqual(result.recheck()["files"], self.plan["releaseFiles"])
            self.assertFalse(result.report["dockerMountedFilesVerified"])
            self.assertFalse(result.report["deploymentReady"])
        finally:
            result.close(); result.close()
        self.assertEqual(self.fd_count(), before)
        with self.assertRaisesRegex(RELEASE.ReleaseError, "RELEASE_ALREADY_CLOSED"):
            result.recheck()

    def test_wrong_content_same_size_is_rejected_and_fds_close(self):
        before = self.fd_count()
        data = self.file.read_bytes(); self.file.write_bytes(b"x" + data[1:])
        with self.assertRaisesRegex(RELEASE.ReleaseError, "RELEASE_DIGEST_MISMATCH"):
            self.verify()
        self.assertEqual(self.fd_count(), before)

    def test_missing_and_truncated_file_refused(self):
        data = self.file.read_bytes(); self.file.unlink()
        with self.assertRaises(RELEASE.ReleaseError): self.verify()
        self.file.write_bytes(data[:-1])
        with self.assertRaisesRegex(RELEASE.ReleaseError, "RELEASE_SIZE_MISMATCH"): self.verify()

    def test_file_symlink_refused(self):
        target = self.directory / "copy.mjs"; self.file.rename(target); self.file.symlink_to(target)
        with self.assertRaises(RELEASE.ReleaseError): self.verify()

    def test_file_hardlink_refused(self):
        os.link(self.file, self.directory / "second-name.mjs")
        with self.assertRaisesRegex(RELEASE.ReleaseError, "RELEASE_FILE_INVALID"): self.verify()

    def test_fifo_refused_without_waiting_for_writer(self):
        self.file.unlink(); os.mkfifo(self.file)
        with self.assertRaisesRegex(RELEASE.ReleaseError, "RELEASE_FILE_INVALID"): self.verify()

    def test_file_write_permissions_refused(self):
        for mode in [0o664, 0o646, 0o666]:
            self.file.chmod(mode)
            with self.subTest(mode=mode), self.assertRaisesRegex(RELEASE.ReleaseError, "RELEASE_OWNERSHIP_OR_MODE_INVALID"):
                self.verify()

    def test_other_owner_refused(self):
        os.chown(self.file, 65534, 65534)
        with self.assertRaisesRegex(RELEASE.ReleaseError, "RELEASE_OWNERSHIP_OR_MODE_INVALID"): self.verify()

    def test_parent_write_permissions_refused(self):
        parent = self.directory.parent; parent.chmod(0o775)
        try:
            with self.assertRaisesRegex(RELEASE.ReleaseError, "RELEASE_OWNERSHIP_OR_MODE_INVALID"): self.verify()
        finally:
            parent.chmod(0o755)

    def test_directory_symlink_refused(self):
        target = self.directory.with_name(self.directory.name + "-real")
        self.directory.rename(target); self.directory.symlink_to(target, target_is_directory=True)
        with self.assertRaises(RELEASE.ReleaseError): self.verify()

    def test_same_bytes_file_replacement_after_validation_refused(self):
        result = self.verify()
        try:
            data = self.file.read_bytes(); self.file.rename(self.directory / "old.mjs"); self.file.write_bytes(data)
            with self.assertRaisesRegex(RELEASE.ReleaseError, "RELEASE_FILE_CHANGED"): result.recheck()
        finally:
            result.close()

    def test_directory_replacement_after_validation_refused(self):
        result = self.verify()
        try:
            self.directory.rename(self.directory.with_name(self.directory.name + "-old")); self.directory.mkdir()
            with self.assertRaisesRegex(RELEASE.ReleaseError, "RELEASE_DIRECTORY_CHANGED"): result.recheck()
        finally:
            result.close()

    def test_mode_change_and_same_inode_write_after_validation_refused(self):
        result = self.verify()
        try:
            self.file.chmod(0o666)
            with self.assertRaises(RELEASE.ReleaseError): result.recheck()
            self.file.chmod(0o644)
            data = self.file.read_bytes(); self.file.write_bytes(data)
            with self.assertRaisesRegex(RELEASE.ReleaseError, "RELEASE_FILE_CHANGED"): result.recheck()
        finally:
            result.close()

    def test_replacement_during_read_refused(self):
        original = os.read
        replaced = False
        def read(handle, size):
            nonlocal replaced
            chunk = original(handle, size)
            if not replaced:
                replaced = True
                data = self.file.read_bytes(); self.file.rename(self.directory / "previous.mjs"); self.file.write_bytes(data)
            return chunk
        before = self.fd_count()
        with mock.patch.object(RELEASE.os, "read", side_effect=read):
            with self.assertRaisesRegex(RELEASE.ReleaseError, "RELEASE_FILE_CHANGED"): self.verify()
        self.assertEqual(self.fd_count(), before)

    def test_extra_files_not_opened_and_report_mutation_does_not_change_evidence(self):
        other = self.directory / "unrelated-private-file"; other.write_text("synthetic-do-not-read")
        calls = []
        original = os.open
        def open_file(name, *args, **kwargs):
            calls.append(str(name)); return original(name, *args, **kwargs)
        with mock.patch.object(RELEASE.os, "open", side_effect=open_file):
            result = self.verify()
        try:
            report = result.report; report["files"][0]["sha256"] = "0" * 64
            self.assertEqual(result.recheck()["files"], self.plan["releaseFiles"])
            self.assertNotIn(other.name, calls)
            self.assertNotIn("synthetic-do-not-read", json.dumps(result.report))
        finally:
            result.close()


if __name__ == "__main__":
    unittest.main()
