"""V2 provenance/bootstrap tests plus reused DW archive and filesystem boundaries."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
OPS = ROOT / "ops/mobile-candidate"


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


V2 = load("kit_v2", OPS / "runtime-kit-v2.py")
LEGACY_TESTS = load("legacy_boundaries_for_v2", ROOT / "tests/ops/test_mobile_candidate_runtime_kit.py")
LEGACY_TESTS.KIT = V2.engine()
KIT = LEGACY_TESTS.KIT


def git_command():
    # Windows-created worktrees record a drive path; WSL Git needs that same
    # metadata addressed via /mnt. This is a per-command path, no Git config edit.
    pointer = ROOT / ".git"
    if sys.platform == "linux" and pointer.is_file():
        value = pointer.read_text().strip().removeprefix("gitdir: ")
        if len(value) > 3 and value[1:3] == ":/":
            return ["git", "--git-dir=/mnt/" + value[0].lower() + value[2:], "--work-tree=" + str(ROOT)]
    return ["git"]


class ArchiveBoundariesV2(LEGACY_TESTS.ArchiveBoundaries):
    pass


class FileBoundariesV2(LEGACY_TESTS.FileBoundaries):
    def setUp(self):
        self.base = ROOT / ".tmp" if os.name == "nt" else Path(tempfile.gettempdir())
        self.base.mkdir(exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(prefix="kit-test-v2-", dir=self.base)
        self.directory = Path(self.temp.name)

    def test_file_replacement_during_read_is_rejected(self):
        if os.name != "nt":
            return super().test_file_replacement_during_read_is_rejected()
        path = self.directory / "public"
        path.write_bytes(b"original")
        initial = path.stat()
        # Fast same-length Windows writes can share a visible timestamp. Anchor
        # the fixture earlier so this test deterministically changes metadata.
        os.utime(path, ns=(initial.st_atime_ns, initial.st_mtime_ns - 2_000_000_000))
        original_read, changed = KIT.os.read, False

        def replace(handle, amount):
            nonlocal changed
            raw = original_read(handle, amount)
            if not changed:
                changed = True
                path.write_bytes(b"modified")
            return raw

        with mock.patch.object(KIT.os, "read", side_effect=replace):
            with self.assertRaisesRegex(KIT.KitError, "FILE_CHANGED"):
                KIT.read_file(path)

    def test_assembly_receive_and_independent_standalone_verifier(self):
        output = self.directory / "kit-v2"
        report = KIT.assemble(OPS, OPS / "runtime-public", output)
        self.assertEqual(report["fileCount"], 25)
        destination = self.directory / "received"
        KIT.receive(output.with_suffix(".tar"), report["manifestSha256"], destination)
        self.assertEqual(KIT.digest((destination / "runtime-kit-v2.py").read_bytes()), report["verifierSha256"])
        result = subprocess.run([sys.executable, "-I", "-B", str(destination / "runtime-kit-v2.py"),
                                 "--verify", str(destination), report["manifestSha256"]],
                                cwd=self.directory, stdin=subprocess.DEVNULL, capture_output=True, timeout=10)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)["sourceCommit"], V2.SOURCE_COMMIT)
        other = KIT.assemble(OPS, OPS / "runtime-public", self.directory / "another")
        self.assertEqual(report, other)

    def test_untrusted_engine_is_not_executed(self):
        (self.directory / V2.TOOL_NAME).write_bytes((OPS / V2.TOOL_NAME).read_bytes())
        (self.directory / "runtime-kit.py").write_bytes(b"print('UNTRUSTED_ENGINE_EXECUTED')\n")
        result = subprocess.run([sys.executable, "-I", "-B", str(self.directory / V2.TOOL_NAME),
                                 "--verify", str(self.directory), "a" * 64],
                                stdin=subprocess.DEVNULL, capture_output=True, timeout=10)
        self.assertEqual(result.returncode, 1)
        self.assertNotIn(b"UNTRUSTED_ENGINE_EXECUTED", result.stdout + result.stderr)


class ProvenanceTests(unittest.TestCase):
    def test_default_preview_never_loads_engine(self):
        with mock.patch.object(V2, "engine", side_effect=AssertionError("engine read")), mock.patch("builtins.print") as output:
            self.assertEqual(V2.main([]), 0)
            self.assertFalse(json.loads(output.call_args.args[0])["filesRead"])

    def test_invalid_arguments_precede_engine_access(self):
        with mock.patch.object(V2, "engine", side_effect=AssertionError("engine read")):
            for args in (["--install"], ["--receive", "x", "A" * 64, "y"], ["--verify", "x", "bad"]):
                with self.assertRaises(ValueError):
                    V2.main(args)

    def test_every_payload_pin_is_the_reviewed_git_blob(self):
        self.assertEqual(len(V2.PINS), 23)
        for name, pin in V2.PINS.items():
            with self.subTest(name=name):
                raw = subprocess.check_output([*git_command(), "show", V2.SOURCE_COMMIT + ":" + pin["sourcePath"]], cwd=ROOT)
                self.assertNotIn(b"\r", raw)
                self.assertEqual(len(raw), pin["bytes"])
                self.assertEqual(hashlib.sha256(raw).hexdigest(), pin["sha256"])
                self.assertEqual(hashlib.sha1(b"blob " + str(len(raw)).encode() + b"\0" + raw).hexdigest(), pin["gitBlob"])

    def test_manifest_rejects_forged_source_and_additional_credentials(self):
        original = LEGACY_TESTS.contents()
        for mutation in ("source", "blob", "extra", "missing", "cipher"):
            value = dict(original)
            manifest = json.loads(value["manifest.json"])
            if mutation == "source":
                manifest["sourceCommit"] = "0" * 40
            if mutation == "blob":
                manifest["files"][1]["gitBlob"] = "0" * 40
            if mutation == "extra":
                value[".env"] = b"synthetic forbidden input"
            if mutation == "missing":
                value.pop("linux-seal.py")
            if mutation == "cipher":
                value["runtime.cred"] = b"synthetic forbidden input"
            value["manifest.json"] = KIT.canonical(manifest)
            with self.subTest(mutation=mutation), self.assertRaises(KIT.KitError):
                KIT.verify_contents(value, KIT.digest(value["manifest.json"]))

    def test_nginx_payload_remains_explicit_example(self):
        for name in ("nginx-candidate.http.conf.example", "nginx-candidate.server.conf.example", "nginx-candidate.locations.conf.example"):
            self.assertIn(name, V2.PINS)
            self.assertTrue((OPS / name).read_text().startswith("# REVIEW DRAFT ONLY."))


if __name__ == "__main__":
    unittest.main()
