"""Public artifact transfer boundaries; no Docker, credential access or installation."""
import importlib.util
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("kit", ROOT / "ops/mobile-candidate/runtime-kit.py")
KIT = importlib.util.module_from_spec(SPEC); SPEC.loader.exec_module(KIT)
OPS = ROOT / "ops/mobile-candidate"
LAUNCHERS = OPS / "runtime-public"


def contents():
    value = KIT.trusted_support()
    for name in KIT.PINS:
        source = LAUNCHERS if name in ("remote-edge.mjs", "api-start.mjs", "service-start.sh") else OPS
        value[name] = KIT.public_text((source / name).read_bytes())
    value[KIT.MANIFEST_NAME] = KIT.manifest_bytes()
    return value


class PureBoundaries(unittest.TestCase):
    def test_preview_performs_no_file_read_or_write(self):
        with mock.patch.object(KIT, "read_file", side_effect=AssertionError("file access")), mock.patch("builtins.print") as output:
            self.assertEqual(KIT.main([]), 0)
            self.assertFalse(json.loads(output.call_args.args[0])["filesRead"])

    def test_invalid_pin_precedes_archive_read(self):
        for value in (None, "", "A" * 64, "a" * 63, "a" * 64 + "\n"):
            with self.subTest(value=value), mock.patch.object(KIT, "read_file", side_effect=AssertionError("file access")):
                with self.assertRaises(KIT.KitError): KIT.receive("missing", value, "unused")

    def test_manifest_is_bound_to_reviewed_source_and_exact_files(self):
        value = contents(); pin = KIT.digest(value["manifest.json"])
        self.assertEqual(KIT.verify_contents(value, pin)["fileCount"], 18)
        forged = json.loads(value["manifest.json"]); forged["sourceCommit"] = "a" * 40
        value["manifest.json"] = KIT.canonical(forged)
        with self.assertRaisesRegex(KIT.KitError, "MANIFEST_CONTENT_MISMATCH"):
            KIT.verify_contents(value, KIT.digest(value["manifest.json"]))

    def test_missing_extra_and_tampered_files_rejected(self):
        original = contents(); pin = KIT.digest(original["manifest.json"])
        for mutation in ("missing", "extra", "tampered", "wrong-pin"):
            value = dict(original)
            if mutation == "missing": value.pop("linux-runner.py")
            if mutation == "extra": value["private.key"] = b"not a credential"
            if mutation == "tampered": value["linux-runner.py"] += b"# modified"
            with self.subTest(mutation=mutation), self.assertRaises(KIT.KitError):
                KIT.verify_contents(value, "0" * 64 if mutation == "wrong-pin" else pin)


class ArchiveBoundaries(unittest.TestCase):
    def setUp(self):
        self.files = contents(); self.pin = KIT.digest(self.files["manifest.json"])

    def archive(self, change=None, duplicate=False, format=tarfile.USTAR_FORMAT):
        stream = io.BytesIO()
        with tarfile.open(fileobj=stream, mode="w", format=format) as archive:
            for index, (name, raw) in enumerate(sorted(self.files.items())):
                item = tarfile.TarInfo(name); item.mode = 0o644; item.size = len(raw)
                if index == 0 and change: change(item)
                archive.addfile(item, io.BytesIO(raw))
                if index == 0 and duplicate: archive.addfile(item, io.BytesIO(raw))
        return stream.getvalue()

    def test_canonical_round_trip_and_byte_limit(self):
        raw = KIT.archive_bytes(self.files)
        received, report = KIT.verify_archive(raw, self.pin)
        self.assertEqual(received, self.files); self.assertEqual(report["archiveSha256"], KIT.digest(raw))
        for bad in (b"", b"x" * (KIT.ARCHIVE_LIMIT + 1), bytearray(raw)):
            with self.assertRaises(KIT.KitError): KIT.verify_archive(bad, self.pin)

    def test_traversal_absolute_and_duplicate_names_rejected(self):
        for name in ("../escape", "/etc/passwd", "sub/file", "C:\\escape", "./OPERATIONS.md"):
            with self.subTest(name=name), self.assertRaises(KIT.KitError):
                KIT.verify_archive(self.archive(lambda item: setattr(item, "name", name)), self.pin)
        with self.assertRaises(KIT.KitError): KIT.verify_archive(self.archive(duplicate=True), self.pin)

    def test_links_devices_fifo_and_directory_entries_rejected(self):
        for kind in (tarfile.SYMTYPE, tarfile.LNKTYPE, tarfile.CHRTYPE, tarfile.FIFOTYPE, tarfile.DIRTYPE):
            def modify(item):
                item.type = kind; item.linkname = "target" if kind in (tarfile.SYMTYPE, tarfile.LNKTYPE) else ""
            with self.subTest(kind=kind), self.assertRaises(KIT.KitError):
                KIT.verify_archive(self.archive(modify), self.pin)

    def test_hidden_pax_and_noncanonical_metadata_rejected(self):
        def pax(item): item.pax_headers = {"comment": "extra"}
        with self.assertRaises(KIT.KitError): KIT.verify_archive(self.archive(pax, format=tarfile.PAX_FORMAT), self.pin)
        for field, value in (("uid", 1000), ("mode", 0o600), ("mtime", 1), ("uname", "other")):
            with self.subTest(field=field), self.assertRaisesRegex(KIT.KitError, "NONCANONICAL"):
                KIT.verify_archive(self.archive(lambda item: setattr(item, field, value)), self.pin)

    def test_truncation_bad_checksum_and_trailing_data_rejected(self):
        raw = KIT.archive_bytes(self.files)
        changed = bytearray(raw); changed[0] ^= 1
        for broken in (raw[:511], raw[:2048], bytes(changed), raw + b"extra", raw[:-512]):
            with self.subTest(size=len(broken)), self.assertRaises(Exception): KIT.verify_archive(broken, self.pin)


class FileBoundaries(unittest.TestCase):
    def setUp(self):
        self.base = ROOT / ".tmp/verification-6.3-DW" if os.name == "nt" else Path(tempfile.gettempdir())
        self.base.mkdir(exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(prefix="kit-test-", dir=self.base)
        self.directory = Path(self.temp.name)

    def tearDown(self):
        # Validate the exact owned workspace target before recursive test cleanup.
        self.assertEqual(self.directory.resolve().parent, self.base.resolve())
        self.assertTrue(self.directory.name.startswith("kit-test-")); self.assertFalse(self.directory.is_symlink())
        self.temp.cleanup()

    def test_assembly_receive_and_independent_standalone_verifier(self):
        destination = self.directory / "package"
        result = KIT.assemble(OPS, LAUNCHERS, destination)
        self.assertEqual(result["fileCount"], 18); self.assertFalse(result["installed"])
        received = self.directory / "received"
        KIT.receive(destination.with_name("package.tar"), result["manifestSha256"], received)
        self.assertEqual(KIT.digest((received / KIT.TOOL_NAME).read_bytes()), result["verifierSha256"])
        process = subprocess.run([sys.executable, "-I", "-B", str(received / KIT.TOOL_NAME), "--verify", str(received), result["manifestSha256"]],
                                 cwd=self.directory, stdin=subprocess.DEVNULL, capture_output=True, timeout=10)
        self.assertEqual(process.returncode, 0, process.stderr)
        self.assertEqual(json.loads(process.stdout)["status"], "public-kit-verified")
        second = KIT.assemble(OPS, LAUNCHERS, self.directory / "second")
        self.assertEqual(result, second)

    def test_source_drift_prevents_any_output(self):
        source = self.directory / "input"; source.mkdir()
        for name in KIT.PINS:
            if (OPS / name).exists(): shutil.copyfile(OPS / name, source / name)
        (source / "linux-runner.py").write_bytes(b"changed")
        destination = self.directory / "output"
        with self.assertRaisesRegex(KIT.KitError, "SOURCE_MISMATCH"): KIT.assemble(source, LAUNCHERS, destination)
        self.assertFalse(destination.exists()); self.assertFalse(destination.with_name("output.tar").exists())

    def test_crlf_source_produces_identical_lf_artifact(self):
        source = self.directory / "input"; source.mkdir()
        for name in KIT.PINS:
            original = LAUNCHERS if name in ("remote-edge.mjs", "api-start.mjs", "service-start.sh") else OPS
            (source / name).write_bytes(KIT.public_text((original / name).read_bytes()).replace(b"\n", b"\r\n"))
        one = KIT.assemble(source, source, self.directory / "from-crlf")
        two = KIT.assemble(OPS, LAUNCHERS, self.directory / "normal")
        self.assertEqual(one, two)
        with self.assertRaisesRegex(KIT.KitError, "LINE_ENDING_INVALID"): KIT.public_text(b"one\rtwo")

    def test_existing_destination_or_archive_is_not_replaced(self):
        destination = self.directory / "output"; destination.mkdir(); marker = destination / "keep"; marker.write_bytes(b"original")
        with self.assertRaisesRegex(KIT.KitError, "OUTPUT_EXISTS"): KIT.assemble(OPS, LAUNCHERS, destination)
        self.assertEqual(marker.read_bytes(), b"original")
        archive = self.directory / "another.tar"; archive.write_bytes(b"original archive")
        with self.assertRaisesRegex(KIT.KitError, "OUTPUT_EXISTS"): KIT.assemble(OPS, LAUNCHERS, self.directory / "another")
        self.assertEqual(archive.read_bytes(), b"original archive")

    def test_bad_archive_is_rejected_before_destination_creation(self):
        source = self.directory / "bad.tar"; source.write_bytes(b"bad archive")
        with self.assertRaises(Exception): KIT.receive(source, "a" * 64, self.directory / "output")
        self.assertFalse((self.directory / "output").exists())

    def test_extra_real_directory_entry_and_hardlink_are_rejected(self):
        destination = self.directory / "package"; report = KIT.assemble(OPS, LAUNCHERS, destination)
        alias = destination / "alias"; os.link(destination / "linux-runner.py", alias)
        with self.assertRaisesRegex(KIT.KitError, "FILE_SET_INVALID"): KIT.verify_directory(destination, report["manifestSha256"])
        with self.assertRaisesRegex(KIT.KitError, "FILE_INVALID"): KIT.read_file(destination / "linux-runner.py")

    def test_file_replacement_during_read_is_rejected(self):
        path = self.directory / "public"; path.write_bytes(b"original"); original_read = KIT.os.read; changed = False
        def replace(handle, amount):
            nonlocal changed
            raw = original_read(handle, amount)
            if not changed:
                changed = True; path.write_bytes(b"modified")
            return raw
        with mock.patch.object(KIT.os, "read", side_effect=replace):
            with self.assertRaisesRegex(KIT.KitError, "FILE_CHANGED"): KIT.read_file(path)

    def test_oversized_file_is_rejected_before_open(self):
        path = self.directory / "public"; path.write_bytes(b"x" * (KIT.FILE_LIMIT + 1))
        with mock.patch.object(KIT.os, "open", side_effect=AssertionError("file opened")):
            with self.assertRaisesRegex(KIT.KitError, "FILE_INVALID"): KIT.read_file(path)

    @unittest.skipUnless(sys.platform == "linux", "actual Linux symlink/FIFO boundary")
    def test_actual_symlink_fifo_and_parent_symlink_rejected(self):
        path = self.directory / "file"; path.write_bytes(b"public")
        link = self.directory / "link"; link.symlink_to(path)
        with self.assertRaisesRegex(KIT.KitError, "FILE_INVALID"): KIT.read_file(link)
        fifo = self.directory / "fifo"; os.mkfifo(fifo)
        with self.assertRaisesRegex(KIT.KitError, "FILE_INVALID"): KIT.read_file(fifo)
        parent = self.directory / "parent"; parent.symlink_to(self.directory, target_is_directory=True)
        with self.assertRaisesRegex(KIT.KitError, "OUTPUT_PARENT_INVALID"): KIT.new_directory(parent / "output", {"public": b"x"})


if __name__ == "__main__": unittest.main()
