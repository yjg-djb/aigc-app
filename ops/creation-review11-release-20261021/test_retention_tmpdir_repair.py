"""Offline fixtures only: no Docker transport, database, model, installation or server call."""

import base64
import copy
import errno
import importlib.util
import io
import json
import os
import stat
import sys
import tempfile
import types
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location(
    "retention_tmpdir_repair", HERE / "prepare-retention-tmpdir-repair.py"
)
repair = importlib.util.module_from_spec(spec)
spec.loader.exec_module(repair)
SOURCE = "a" * 40


class RetentionTmpdirRepairTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Public archived bytes are themselves checked against the fixed committed archive digest.
        cls.packed = (repair.ROOT / repair.PARENT_ARCHIVE).read_bytes()
        cls.original = repair.unpack_parent(cls.packed)
        cls.candidate, cls.manifest = repair.transform(cls.original, SOURCE)

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)

    def reseal(self, payload):
        raw = repair.canonical(payload)
        return repair.replace_literals(self.original, {
            "BUNDLE": base64.b85encode(repair.stable_gzip(raw)).decode("ascii"),
            "BUNDLE_SHA": repair.sha(raw),
        })

    def common(self, raw):
        _, _, files = repair.unseal(raw)
        module = types.ModuleType("synthetic_common")
        exec(compile(files[repair.COMMON], "<verified-public-common>", "exec"), module.__dict__)
        return module

    def test_only_common_line_pin_bundle_and_source_commit_change(self):
        before_values, before, before_files = repair.unseal(self.original)
        after_values, after, after_files = repair.unseal(self.candidate)
        self.assertEqual(before_values["SOURCE_COMMIT"], repair.PARENT_SOURCE_COMMIT)
        self.assertEqual(after_values["SOURCE_COMMIT"], SOURCE)
        self.assertEqual(len(after_files), 23)
        self.assertEqual(set(after_files), set(before_files))
        for name, raw in before_files.items():
            expected = (
                raw.replace(repair.OLD_LINE, repair.NEW_LINE) if name == repair.COMMON else raw
            )
            self.assertEqual(after_files[name], expected, name)
        # This includes exact retention SQL, unit policy, runtime and image proof definitions.
        self.assertEqual(before_files["database.py"], after_files["database.py"])
        self.assertEqual(before_files["retention.py"], after_files["retention.py"])
        expected_payload = copy.deepcopy(before)
        expected_payload["files"][repair.COMMON] = after["files"][repair.COMMON]
        expected_payload["pins"][repair.COMMON] = after["pins"][repair.COMMON]
        self.assertEqual(after, expected_payload)
        placeholders = {name: "same-literal" for name in repair.CONSTANTS}
        self.assertEqual(
            repair.replace_literals(self.original, placeholders),
            repair.replace_literals(self.candidate, placeholders),
        )
        self.assertNotIn(b"\r\n", self.candidate)

    def test_manifest_is_public_preparation_only_and_matches_candidate(self):
        self.assertEqual(self.manifest["sourceCommit"], SOURCE)
        self.assertEqual(self.manifest["parentSourceCommit"], repair.PARENT_SOURCE_COMMIT)
        self.assertEqual(self.manifest["maintenanceSha256"], repair.sha(self.candidate))
        self.assertEqual(self.manifest["maintenanceBytes"], len(self.candidate))
        self.assertEqual(self.manifest["changedBundleFiles"], [repair.COMMON])
        for key in (
            "installed", "rolloutReady", "unitChanged", "permissionsChanged", "sqlChanged",
            "servicesChanged", "retentionSqlExecuted",
        ):
            self.assertIs(self.manifest[key], False, key)
        self.assertEqual(self.manifest["databaseWrites"], 0)
        self.assertEqual(self.manifest["paidCalls"], 0)

    def test_transform_and_embedded_gzip_are_deterministic(self):
        self.assertEqual(repair.transform(self.original, SOURCE), (self.candidate, self.manifest))
        values, _, _ = repair.unseal(self.candidate)
        packed = base64.b85decode(values["BUNDLE"])
        self.assertEqual(packed[4:8], b"\0" * 4)
        self.assertEqual(packed[9], 255)
        self.assertEqual(repair.stable_gzip(b"synthetic"), repair.stable_gzip(b"synthetic"))

    def test_changed_archive_or_original_is_refused(self):
        with self.assertRaisesRegex(repair.RepairError, "PARENT_ARCHIVE_CHANGED"):
            repair.unpack_parent(self.packed + b"changed")
        for raw in (self.original + b"\n", self.candidate, b"not a maintenance entry"):
            with self.subTest(raw_sha=repair.sha(raw)):
                with self.assertRaisesRegex(repair.RepairError, "PARENT_SOURCE_CHANGED"):
                    repair.transform(raw, SOURCE)

    def test_source_commit_must_be_a_full_lowercase_sha(self):
        for value in (None, "HEAD", "a" * 39, "A" * 40, "b" * 41):
            with self.subTest(value=value):
                with self.assertRaisesRegex(repair.RepairError, "SOURCE_COMMIT"):
                    repair.transform(self.original, value)

    def test_all_file_pins_are_verified(self):
        _, payload, _ = repair.unseal(self.original)
        for name in payload["files"]:
            damaged = copy.deepcopy(payload)
            damaged["pins"][name] = "0" * 64
            with self.subTest(name=name):
                with self.assertRaisesRegex(repair.RepairError, "FILE_HASH"):
                    repair.unseal(self.reseal(damaged))

    def test_unknown_or_missing_bundle_keys_or_pins_are_refused(self):
        _, payload, _ = repair.unseal(self.original)
        cases = []
        extra = copy.deepcopy(payload)
        extra["extra"] = True
        cases.append(extra)
        missing = copy.deepcopy(payload)
        missing["pins"].pop(repair.COMMON)
        cases.append(missing)
        added = copy.deepcopy(payload)
        added["pins"]["unexpected"] = "0" * 64
        cases.append(added)
        for value in cases:
            with self.assertRaisesRegex(repair.RepairError, "BUNDLE_SCOPE"):
                repair.unseal(self.reseal(value))

    def test_duplicate_json_keys_and_changed_bundle_hash_are_refused(self):
        with self.assertRaisesRegex(repair.RepairError, "DUPLICATE_KEY"):
            repair.unique_object([("files", {}), ("files", {})])
        altered = repair.replace_literals(self.original, {"BUNDLE_SHA": "0" * 64})
        with self.assertRaisesRegex(repair.RepairError, "BUNDLE_HASH"):
            repair.unseal(altered)

    def test_literals_are_extracted_without_executing_entry(self):
        marker = b"\nraise RuntimeError('MUST_NEVER_EXECUTE_ENTRY')\n"
        values, _, _ = repair.unseal(self.original + marker)
        self.assertEqual(values["SOURCE_COMMIT"], repair.PARENT_SOURCE_COMMIT)
        with self.assertRaisesRegex(repair.RepairError, "LITERAL_STRUCTURE"):
            repair.unseal(self.original + b"\nSOURCE_COMMIT = 'duplicate'\n")

    def test_other_common_or_entry_changes_are_rejected(self):
        _, _, before_files = repair.unseal(self.original)
        _, _, after_files = repair.unseal(self.candidate)
        with self.assertRaisesRegex(repair.RepairError, "COMMON_DELTA"):
            repair.verify_common_delta(
                before_files[repair.COMMON], after_files[repair.COMMON] + b"\n"
            )
        with self.assertRaisesRegex(repair.RepairError, "ENTRY_DELTA"):
            repair.verify_delta(self.original, self.candidate + b"\n", SOURCE)

    def test_other_payload_file_changes_are_rejected(self):
        _, payload, files = repair.unseal(self.candidate)
        payload["files"]["database.py"] = base64.b64encode(files["database.py"] + b"\n").decode()
        payload["pins"]["database.py"] = repair.sha(files["database.py"] + b"\n")
        changed = repair.replace_literals(self.reseal(payload), {"SOURCE_COMMIT": SOURCE})
        with self.assertRaisesRegex(repair.RepairError, "OTHER_FILE_CHANGED"):
            repair.verify_delta(self.original, changed, SOURCE)

    @unittest.skipUnless(
        sys.platform == "linux" and Path("/.dockerenv").exists()
        and bool(os.statvfs("/run").f_flag & os.ST_RDONLY),
        "requires a disposable Docker container with a read-only /run",
    )
    def test_original_helper_really_fails_erofs_before_stub_transport(self):
        common = self.common(self.original)
        common.command = lambda *args, **kwargs: self.fail("transport must not be reached")
        with self.assertRaises(OSError) as failure:
            common.docker(["image", "inspect", "synthetic-only"])
        self.assertEqual(failure.exception.errno, errno.EROFS)
        self.assertIs(type(failure.exception), OSError)

    @unittest.skipUnless(sys.platform == "linux", "Linux permission evidence")
    def test_repaired_helper_uses_private_0700_temp_directory_and_cleans_it(self):
        common = self.common(self.candidate)
        common.PRIVATE = self.root / "private"
        common.PRIVATE.mkdir(mode=0o700)
        captured = []

        def transport(args, raw, timeout, limit):
            self.assertEqual(args[:2], ["/usr/bin/docker", "--config"])
            folder = Path(args[2])
            self.assertEqual(folder.parent, common.PRIVATE)
            self.assertTrue(folder.is_dir())
            self.assertEqual(stat.S_IMODE(folder.stat().st_mode), 0o700)
            self.assertEqual(list(folder.iterdir()), [])
            self.assertEqual(args[3:5], ["--host", "unix:///var/run/docker.sock"])
            self.assertEqual(args[5:], ["image", "inspect", "synthetic-only"])
            self.assertIsNone(raw)
            self.assertEqual((timeout, limit), (60, 65536))
            captured.append(folder)
            return b"synthetic-transport-only"

        common.command = transport
        self.assertEqual(
            common.docker(["image", "inspect", "synthetic-only"]),
            b"synthetic-transport-only",
        )
        self.assertEqual(len(captured), 1)
        self.assertFalse(captured[0].exists())
        self.assertEqual(list(common.PRIVATE.iterdir()), [])

    def test_repaired_helper_cleans_private_temp_on_transport_failure(self):
        common = self.common(self.candidate)
        common.PRIVATE = self.root / "private"
        common.PRIVATE.mkdir(mode=0o700)
        folders = []

        def failure(args, *unused):
            folders.append(Path(args[2]))
            raise OSError("synthetic transport failure")

        common.command = failure
        with self.assertRaisesRegex(OSError, "synthetic transport failure"):
            common.docker(["image", "inspect", "synthetic-only"])
        self.assertEqual(len(folders), 1)
        self.assertFalse(folders[0].exists())
        self.assertEqual(list(common.PRIVATE.iterdir()), [])

    def test_export_is_idempotent_and_refuses_different_existing_bytes(self):
        output = self.root / "candidate"
        repair.write_outputs(output, self.candidate, self.manifest)
        repair.write_outputs(output, self.candidate, self.manifest)
        self.assertEqual(set(path.name for path in output.iterdir()),
                         {"maintenance.py", "repair-manifest.json"})
        self.assertEqual((output / "maintenance.py").read_bytes(), self.candidate)
        (output / "repair-manifest.json").write_bytes(b"preserve this")
        with self.assertRaisesRegex(repair.RepairError, "OUTPUT_OCCUPIED"):
            repair.write_outputs(output, self.candidate, self.manifest)
        self.assertEqual((output / "repair-manifest.json").read_bytes(), b"preserve this")

    def test_export_checks_both_destinations_before_writing(self):
        output = self.root / "candidate"
        output.mkdir()
        (output / "repair-manifest.json").write_bytes(b"existing")
        with self.assertRaisesRegex(repair.RepairError, "OUTPUT_OCCUPIED"):
            repair.write_outputs(output, self.candidate, self.manifest)
        self.assertFalse((output / "maintenance.py").exists())

    @unittest.skipUnless(sys.platform == "linux", "Linux symlink fixture")
    def test_export_refuses_output_symlinks_including_broken_links(self):
        output = self.root / "candidate"
        output.mkdir()
        (output / "maintenance.py").symlink_to(self.root / "missing")
        with self.assertRaisesRegex(repair.RepairError, "OUTPUT_LINK"):
            repair.write_outputs(output, self.candidate, self.manifest)

    def test_prepare_reads_only_exact_committed_inputs(self):
        source = Path(repair.__file__).read_bytes()

        def blob(source_commit, name):
            self.assertEqual(source_commit, SOURCE)
            self.assertIn(name, (repair.SELF, repair.PARENT_ARCHIVE))
            return source if name == repair.SELF else self.packed

        with patch.object(repair, "read_blob", side_effect=blob) as called:
            result = repair.prepare(SOURCE, self.root / "candidate")
        self.assertEqual([call.args[1] for call in called.call_args_list],
                         [repair.SELF, repair.PARENT_ARCHIVE])
        self.assertEqual(result, self.manifest)

    def test_prepare_refuses_source_commit_without_exact_preparer(self):
        with patch.object(repair, "read_blob", return_value=b"older or uncommitted preparer"):
            with self.assertRaisesRegex(repair.RepairError, "PREPARER_NOT_COMMITTED"):
                repair.prepare(SOURCE, self.root / "candidate")
        self.assertFalse((self.root / "candidate").exists())

    def test_cli_outputs_only_preparation_evidence(self):
        with patch.object(repair, "prepare", return_value=self.manifest):
            with redirect_stdout(io.StringIO()) as out, redirect_stderr(io.StringIO()) as err:
                self.assertEqual(repair.main(["--commit", SOURCE, "--output", "synthetic"]), 0)
        value = json.loads(out.getvalue())
        self.assertFalse(value["installed"])
        self.assertFalse(value["rolloutReady"])
        self.assertEqual(err.getvalue(), "")

    def test_cli_does_not_leak_unexpected_error_text(self):
        with patch.object(repair, "prepare", side_effect=OSError("PRIVATE_FIXTURE_ONLY")):
            with redirect_stdout(io.StringIO()) as out, redirect_stderr(io.StringIO()) as err:
                self.assertEqual(repair.main(["--commit", SOURCE, "--output", "synthetic"]), 1)
        self.assertEqual(out.getvalue(), "")
        self.assertEqual(
            json.loads(err.getvalue())["code"], "RETENTION_REPAIR_PREPARATION_FAILED"
        )
        self.assertNotIn("PRIVATE_FIXTURE_ONLY", err.getvalue())


if __name__ == "__main__":
    unittest.main(verbosity=2)
