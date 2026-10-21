"""Offline artifact and harmless loader fixtures; no real baseline or host commands execute."""

import ast
import builtins
import importlib.util
import io
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).parent


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), HERE / (name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


F = load("prepare-inspect-fix")
P = load("prepare-readiness")
SEALED = (HERE.parents[1] / F.SEALED_PATH).read_bytes()
COMMIT = "f" * 40


def literals(raw):
    return {
        n.targets[0].id: ast.literal_eval(n.value)
        for n in ast.parse(raw).body
        if isinstance(n, ast.Assign)
        and isinstance(n.targets[0], ast.Name)
        and n.targets[0].id in ("EXPECTED", "ENGINE_PROBE")
    }


class ArtifactTests(unittest.TestCase):
    def setUp(self):
        updated = (HERE / "host-probe.py").read_bytes()
        self.values = {
            (COMMIT, F.HERE + "host-probe.py"): updated,
            (F.PARENT_SOURCE, F.HERE + "host-probe.py"): updated.replace(F.AFTER, F.BEFORE),
            (COMMIT, F.HERE + "prepare-readiness.py"): (HERE / "prepare-readiness.py").read_bytes(),
            (F.PARENT_ARTIFACT, F.SEALED_PATH): SEALED,
        }
        self.values[F.PARENT_SOURCE, F.HERE + "prepare-readiness.py"] = self.values[
            COMMIT, F.HERE + "prepare-readiness.py"
        ]

    def assemble(self):
        with (
            patch.object(F, "git", return_value=(COMMIT + "\n").encode()),
            patch.object(F, "blob", side_effect=lambda commit, name: self.values[commit, name]),
        ):
            return F.assemble(COMMIT)

    def test_real_sealed_repair_is_exactly_one_byte_and_keeps_all_pins(self):
        fixed = F.transform(SEALED)
        self.assertEqual(len(fixed), 33459)
        self.assertEqual(F.sha(fixed), F.AFTER_SHA)
        self.assertEqual(sum(a != b for a, b in zip(SEALED, fixed, strict=True)), 1)
        self.assertEqual(literals(SEALED), literals(fixed))
        self.assertEqual(literals(fixed)["EXPECTED"]["candidateCommit"], F.PARENT_SOURCE)
        self.assertEqual(SEALED.count(F.BEFORE), 1)
        self.assertEqual(fixed.count(F.BEFORE), 0)

    def test_parent_bytes_and_after_pin_cannot_drift(self):
        for raw in (SEALED + b"\n", SEALED.replace(b"Docker", b"docker", 1)):
            with self.subTest(length=len(raw)), self.assertRaisesRegex(ValueError, "PARENT_PROBE"):
                F.transform(raw)
        with patch.object(F, "AFTER_SHA", "0" * 64):
            with self.assertRaisesRegex(ValueError, "OUTPUT_PROBE"):
                F.transform(SEALED)

    def test_replacement_requires_one_unique_marker(self):
        for raw in (b"missing", F.BEFORE + F.BEFORE):
            with self.assertRaisesRegex(ValueError, "MARKER"):
                F.replace_one(raw, F.BEFORE, F.AFTER)

    def test_committed_source_scope_and_parent_loader_are_checked(self):
        for name, code in (
            ("host-probe.py", "SOURCE_SCOPE"),
            ("prepare-readiness.py", "LOADER_SCOPE"),
        ):
            with self.subTest(name=name):
                original = self.values[COMMIT, F.HERE + name]
                self.values[COMMIT, F.HERE + name] = original + b"\n"
                with self.assertRaisesRegex(ValueError, code):
                    self.assemble()
                self.values[COMMIT, F.HERE + name] = original

    def test_invalid_commit_is_refused_before_blob_reads(self):
        with patch.object(F, "git", return_value=b"not-a-commit"), patch.object(F, "blob") as blob:
            with self.assertRaisesRegex(ValueError, "SOURCE_COMMIT"):
                F.assemble("bad")
            blob.assert_not_called()

    def test_manifest_separates_repair_source_and_business_baseline(self):
        files, manifest = self.assemble()
        self.assertEqual(manifest["sourceCommit"], COMMIT)
        self.assertEqual(manifest["parentProbeCommit"], F.PARENT_SOURCE)
        self.assertEqual(manifest["baselineCandidateCommit"], F.PARENT_SOURCE)
        self.assertNotEqual(manifest["sourceCommit"], manifest["baselineCandidateCommit"])
        self.assertFalse(manifest["userUploadRequired"])
        self.assertFalse(manifest["uploadedFileChanged"])
        self.assertFalse(manifest["rolloutReady"])
        self.assertEqual(manifest["serverFileWrites"], 0)
        self.assertEqual(files[F.NEW_NAME], F.transform(SEALED))
        self.assertEqual(json.loads(files["inspect-fix-manifest.json"]), manifest)
        command = files["01内存修正并只读核对.txt"]
        self.assertIn(F.UPLOAD.encode(), command)
        self.assertIn(F.BEFORE_SHA.encode(), command)
        self.assertIn(F.AFTER_SHA.encode(), command)
        self.assertNotIn(b"$HOME", command)
        self.assertNotIn(b"base64", command)
        for name, pin in manifest["files"].items():
            self.assertEqual(pin, dict(bytes=len(files[name]), sha256=F.sha(files[name])))

    def test_exports_are_repeatable_and_refuse_different_files_before_any_write(self):
        files, manifest = self.assemble()
        with (
            tempfile.TemporaryDirectory() as folder,
            patch.object(F, "assemble", return_value=(files, manifest)),
        ):
            self.assertEqual(F.export(COMMIT, folder), F.export(COMMIT, folder))
            self.assertEqual((Path(folder) / F.NEW_NAME).read_bytes(), F.transform(SEALED))
        with (
            tempfile.TemporaryDirectory() as folder,
            patch.object(F, "assemble", return_value=(files, manifest)),
        ):
            target = Path(folder) / "inspect-fix-manifest.json"
            target.write_bytes(b"existing")
            with self.assertRaisesRegex(ValueError, "EXPORT_EXISTS"):
                F.export(COMMIT, folder)
            self.assertEqual(target.read_bytes(), b"existing")
            self.assertFalse((Path(folder) / F.NEW_NAME).exists())


class HeldByteLoaderTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.path = Path(self.folder.name) / F.OLD_NAME
        self.original = b"template = " + repr(F.BEFORE.decode()).encode() + b"\nprint(template)\n"
        self.fixed = self.original.replace(F.BEFORE, F.AFTER)
        self.path.write_bytes(self.original)

    def program(self, original=None, fixed=None):
        wrapper = F.launch(P.launch_command, original or self.original, fixed or self.fixed)
        lines = wrapper.decode().splitlines()
        self.assertEqual(
            lines[1],
            'sudo -n /usr/bin/python3 -I -B - "' + F.UPLOAD + "\" <<'IDO_REVIEW11_BASELINE'",
        )
        return compile("\n".join(lines[2:-1]), "harmless-loader-fixture", "exec")

    def execute(self, code):
        with patch.object(sys, "argv", ["fixture", str(self.path)]):
            exec(code, {"__name__": "fixture_wrapper"})

    def test_same_verified_bytes_execute_and_uploaded_file_is_unchanged(self):
        program = self.program()
        compiled = []
        original_compile = builtins.compile

        def capture(raw, *args, **kwargs):
            compiled.append(raw)
            return original_compile(raw, *args, **kwargs)

        info = self.path.stat()
        with (
            patch.object(builtins, "compile", side_effect=capture),
            patch.object(os, "open", wraps=os.open) as opened,
            patch("sys.stdout", new_callable=io.StringIO) as output,
        ):
            self.execute(program)
        self.assertEqual(compiled, [self.fixed])
        self.assertEqual(opened.call_count, 1)
        self.assertEqual(output.getvalue(), F.AFTER.decode() + "\n")
        self.assertEqual(self.path.read_bytes(), self.original)
        self.assertEqual(self.path.stat().st_mtime_ns, info.st_mtime_ns)
        self.assertEqual(self.path.stat().st_ino, info.st_ino)

    def test_same_size_tamper_and_size_change_never_compile(self):
        program = self.program()
        for raw, code in (
            (self.original.replace(b"template", b"tampered"), "FILE_MISMATCH"),
            (b"PRIVATE", "FILE_SIZE_MISMATCH"),
        ):
            with self.subTest(code=code):
                self.path.write_bytes(raw)
                with (
                    patch.object(builtins, "compile") as compiled,
                    self.assertRaisesRegex(SystemExit, code),
                ):
                    self.execute(program)
                compiled.assert_not_called()

    def test_fixed_after_hash_is_checked_before_compile(self):
        program = self.program(fixed=self.fixed + b"\n")
        with (
            patch.object(builtins, "compile") as compiled,
            self.assertRaisesRegex(SystemExit, "INSPECT_FIX_OUTPUT_PROBE"),
        ):
            self.execute(program)
        compiled.assert_not_called()
        self.assertEqual(self.path.read_bytes(), self.original)

    def test_runtime_unique_marker_is_checked_after_old_hash(self):
        original = self.original + b"# " + F.BEFORE + b"\n"
        self.path.write_bytes(original)
        program = self.program(original, original.replace(F.BEFORE, F.AFTER))
        with self.assertRaisesRegex(SystemExit, "INSPECT_FIX_MARKER"):
            self.execute(program)
        self.assertEqual(self.path.read_bytes(), original)

    def test_missing_symlink_and_hardlink_are_refused(self):
        program = self.program()
        link = self.path.parent / "copy"
        os.link(self.path, link)
        with self.assertRaisesRegex(SystemExit, "FILE_UNSAFE"):
            self.execute(program)
        link.unlink()
        self.path.unlink()
        self.path.symlink_to(link)
        with self.assertRaisesRegex(SystemExit, "FILE_UNSAFE"):
            self.execute(program)
        self.path.unlink()
        with self.assertRaisesRegex(SystemExit, "FILE_MISSING"):
            self.execute(program)

    def test_unreviewed_launcher_shape_is_refused(self):
        with self.assertRaisesRegex(ValueError, "MARKER"):
            F.launch(lambda raw: b"different launcher", self.original, self.fixed)


if __name__ == "__main__":
    unittest.main()
