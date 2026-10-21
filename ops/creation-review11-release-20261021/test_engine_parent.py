"""Synthetic filesystem/metadata tests; no parent-image, model or deployment claim."""

import hashlib
import importlib.util
import io
import json
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location(
    "review11_engine_parent", HERE / "engine-parent-probe.py"
)
probe = importlib.util.module_from_spec(spec)
spec.loader.exec_module(probe)
VERSIONS = {"python": "3.12.8", "Pillow": "12.3.0", "pydantic": "2.12.3"}
COMMIT = "a" * 40


class EngineParentProbeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name) / "app-root"
        self.root.mkdir()
        self.source = {}
        self.files = {}
        for name in probe.REPLACED:
            content = (
                "# synthetic reviewed parent: " + name + "\nVALUE = 1\n"
            ).encode()
            self.source[name] = content
            self.files[name] = {
                "parent": [
                    hashlib.sha256(content).hexdigest(),
                    hashlib.sha256(content.replace(b"\n", b"\r\n")).hexdigest(),
                ]
            }
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(content)
        self.files[probe.ADDED[0]] = {"parent": None}
        for patcher in (
            patch.object(probe, "SOURCE_COMMIT", COMMIT),
            patch.object(probe, "FILES", self.files),
            patch.object(probe, "dependency_versions", return_value=dict(VERSIONS)),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)

    def test_parent_proof_contains_only_scoped_observed_metadata(self):
        result = probe.check_parent(self.root)
        self.assertEqual(
            result,
            {
                "status": "creation-review11-engine-parent-ready",
                "sourceCommit": COMMIT,
                "parentSourceCommit": probe.PARENT_SOURCE_COMMIT,
                "files": 7,
                "replacedFiles": 6,
                "addedFilesAbsent": 1,
                "dependencyVersions": VERSIONS,
                "paidCalls": 0,
                "databaseWrites": 0,
            },
        )

    def test_each_replaced_parent_accepts_its_reviewed_crlf_variant(self):
        for name, raw in self.source.items():
            (self.root / name).write_bytes(raw.replace(b"\n", b"\r\n"))
        self.assertEqual(probe.check_parent(self.root)["replacedFiles"], 6)

    def test_changed_and_missing_parent_files_refuse(self):
        for missing in (False, True):
            with self.subTest(missing=missing):
                path = self.root / probe.REPLACED[0]
                if missing:
                    path.unlink()
                else:
                    path.write_bytes(b"changed")
                code = "FILE_TYPE" if missing else "PARENT_CHANGED"
                with self.assertRaisesRegex(
                    probe.ProbeError, "CREATION_REVIEW11_AGENT_" + code
                ):
                    probe.check_parent(self.root)
                path.write_bytes(self.source[probe.REPLACED[0]])

    def test_added_module_must_not_already_exist_as_a_file_or_directory(self):
        path = self.root / probe.ADDED[0]
        path.write_bytes(b"already installed")
        with self.assertRaisesRegex(probe.ProbeError, "ADDED_PRESENT"):
            probe.check_parent(self.root)
        path.unlink()
        path.mkdir()
        with self.assertRaisesRegex(probe.ProbeError, "ADDED_PRESENT"):
            probe.check_parent(self.root)

    def test_added_broken_symlink_is_not_mistaken_for_absence(self):
        path = self.root / probe.ADDED[0]
        path.symlink_to(self.root / "does-not-exist.py")
        self.assertFalse(path.exists())
        with self.assertRaisesRegex(probe.ProbeError, "FILE_TYPE"):
            probe.check_parent(self.root)

    def test_replaced_file_symlink_is_refused_even_with_matching_bytes(self):
        path = self.root / probe.REPLACED[0]
        target = self.root / "outside-reviewed-layout.py"
        target.write_bytes(path.read_bytes())
        path.unlink()
        path.symlink_to(target)
        with self.assertRaisesRegex(probe.ProbeError, "FILE_TYPE"):
            probe.check_parent(self.root)

    def test_symlinked_parent_directory_is_refused(self):
        original_is_symlink = Path.is_symlink
        directory = self.root / "app" / "agents"
        with (
            patch.object(
                Path,
                "is_symlink",
                lambda path: path == directory or original_is_symlink(path),
            ),
            self.assertRaisesRegex(probe.ProbeError, "FILE_TYPE"),
        ):
            probe.check_parent(self.root)

    def test_unsealed_or_non_commit_source_is_refused(self):
        for value in (None, "HEAD", "b" * 39, "B" * 40):
            with self.subTest(value=value), patch.object(probe, "SOURCE_COMMIT", value):
                with self.assertRaisesRegex(probe.ProbeError, "UNSEALED"):
                    probe.check_parent(self.root)

    def test_file_scope_cannot_be_reduced_or_extended(self):
        for files in (
            {
                name: pins
                for name, pins in self.files.items()
                if name != probe.REPLACED[0]
            },
            {**self.files, "../unrelated": {"parent": None}},
        ):
            with patch.object(probe, "FILES", files):
                with self.assertRaisesRegex(probe.ProbeError, "FILE_SCOPE"):
                    probe.check_parent(self.root)

    def test_unreviewed_or_malformed_hash_pins_refuse(self):
        for bad in (
            {},
            {"parent": []},
            {"parent": ["x"]},
            {"parent": ["a" * 64] * 2},
            {"parent": None},
            {"parent": ["a" * 64], "successor": "b" * 64},
        ):
            files = {**self.files, probe.REPLACED[0]: bad}
            with self.subTest(bad=bad), patch.object(probe, "FILES", files):
                with self.assertRaisesRegex(probe.ProbeError, "PIN_FORMAT"):
                    probe.check_parent(self.root)

    def test_added_file_cannot_be_reclassified_as_replaced(self):
        files = {**self.files, probe.ADDED[0]: {"parent": ["a" * 64]}}
        with patch.object(probe, "FILES", files):
            with self.assertRaisesRegex(probe.ProbeError, "PIN_FORMAT"):
                probe.check_parent(self.root)

    def test_approved_stable_dependency_ranges(self):
        for python, pydantic in (
            ("3.11.0", "2.9.0"),
            ("3.12.8", "2.12.3"),
            ("3.13.1", "2.99.0"),
        ):
            versions = {**VERSIONS, "python": python, "pydantic": pydantic}
            self.assertEqual(probe.approved_dependencies(versions), versions)

    def test_out_of_range_missing_or_nonversion_dependency_refuses(self):
        for package, version in (
            ("python", "3.10.9"),
            ("python", "4.0.0"),
            ("Pillow", "12.2.0"),
            ("Pillow", "12.3.1"),
            ("Pillow", "12.3.0rc1"),
            ("pydantic", "2.8.9"),
            ("pydantic", "3.0.0"),
            ("pydantic", None),
        ):
            with self.subTest(package=package, version=version):
                with self.assertRaisesRegex(probe.ProbeError, "DEPENDENCY_VERSION"):
                    probe.approved_dependencies({**VERSIONS, package: version})
        with self.assertRaisesRegex(probe.ProbeError, "DEPENDENCY_VERSION"):
            probe.approved_dependencies({"python": "3.12.8"})

    def test_cli_rejects_extra_arguments_before_any_probe(self):
        with patch.object(probe.sys, "argv", ["probe.py", "--root", "/other"]):
            with (
                patch.object(probe, "check_parent") as called,
                redirect_stderr(io.StringIO()) as err,
            ):
                self.assertEqual(probe.main(), 1)
            called.assert_not_called()
        self.assertEqual(
            json.loads(err.getvalue())["code"], "CREATION_REVIEW11_AGENT_ARGUMENTS"
        )

    def test_unexpected_failure_does_not_print_raw_error_or_traceback(self):
        with patch.object(probe.sys, "argv", ["probe.py"]):
            with patch.object(
                probe, "check_parent", side_effect=OSError("SECRET_FIXTURE_VALUE")
            ):
                with (
                    redirect_stderr(io.StringIO()) as err,
                    redirect_stdout(io.StringIO()) as out,
                ):
                    self.assertEqual(probe.main(), 1)
        self.assertEqual(out.getvalue(), "")
        value = json.loads(err.getvalue())
        self.assertEqual(value["code"], "CREATION_REVIEW11_AGENT_PROBE_FAILED")
        self.assertNotIn("SECRET_FIXTURE_VALUE", err.getvalue())
        self.assertNotIn("Traceback", err.getvalue())

    def test_cli_success_outputs_one_json_proof(self):
        result = probe.check_parent(self.root)
        with patch.object(probe.sys, "argv", ["probe.py"]):
            with patch.object(probe, "check_parent", return_value=result):
                with (
                    redirect_stdout(io.StringIO()) as out,
                    redirect_stderr(io.StringIO()) as err,
                ):
                    self.assertEqual(probe.main(), 0)
        self.assertEqual(json.loads(out.getvalue()), result)
        self.assertEqual(err.getvalue(), "")


if __name__ == "__main__":
    unittest.main(verbosity=2)
