"""Credential contract plus real Linux file boundaries in an isolated /run tmpfs."""
import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import stat
import struct
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("credentials", ROOT / "ops/mobile-candidate/linux-credentials.py")
CREDS = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(CREDS)
IDENTIFIER = "a" * 32
PASSWORDS = [character * 64 for character in "bcde"]


def fixture():
    return {"format": "ido-linux-runtime-credentials-v1", "executionId": IDENTIFIER,
            "secrets": dict(zip(CREDS.NAMES, PASSWORDS))}


class ContractTests(unittest.TestCase):
    def parse(self, data=None):
        return CREDS.parse_credentials(json.dumps(fixture() if data is None else data).encode(), IDENTIFIER)

    def test_all_existing_launcher_frames_and_explicit_close(self):
        credential = self.parse()
        try:
            expected = {"app-db": [0], "api": [0], "identity-db": [1], "identity": [1, 2, 3]}
            for role, indexes in expected.items():
                frame = credential.frame(role)
                self.assertIsInstance(frame, bytearray)
                self.assertEqual(frame, ("\n".join(PASSWORDS[i] for i in indexes) + "\n").encode())
                frame[:] = b"\0" * len(frame)
            self.assertNotIn(PASSWORDS[0], repr(credential))
        finally:
            credential.close()
        self.assertTrue(all(all(byte == 0 for byte in secret) for secret in credential._values))
        with self.assertRaisesRegex(CREDS.CredentialError, "ALREADY_CLOSED"):
            credential.frame("api")

    def test_unknown_role_has_no_fallback(self):
        credential = self.parse()
        try:
            for role in ["edge", "postgres", "", "api;printenv", None, []]:
                with self.assertRaisesRegex(CREDS.CredentialError, "ROLE_INVALID"):
                    credential.frame(role)
        finally:
            credential.close()

    def test_execution_binding_precedes_file_access(self):
        with patch.object(CREDS.os, "open", side_effect=AssertionError("file read")):
            for identifier in ["", "../runtime", "A" * 32, None]:
                with self.assertRaisesRegex(CREDS.CredentialError, "EXECUTION_ID_INVALID"):
                    CREDS.read_credentials(identifier)
        data = fixture()
        data["executionId"] = "f" * 32
        with self.assertRaisesRegex(CREDS.CredentialError, "BINDING_MISMATCH"):
            self.parse(data)

    def test_schema_rejects_unknown_missing_and_tls_fields(self):
        for data in [[], {**fixture(), "tlsKey": "PRIVATE_MARKER"}, {"format": "ido-linux-runtime-credentials-v1"}]:
            with self.assertRaisesRegex(CREDS.CredentialError, "SCHEMA_INVALID"):
                self.parse(data)
        for modification in ["missing", "extra"]:
            data = fixture()
            if modification == "missing":
                data["secrets"].pop(CREDS.NAMES[0])
            else:
                data["secrets"]["EXTRA"] = "PRIVATE_MARKER"
            with self.assertRaisesRegex(CREDS.CredentialError, "SCHEMA_INVALID"):
                self.parse(data)

    def test_rejects_invalid_password_and_cross_account_reuse(self):
        for password in ["bad\nframe", "B" * 64, "a" * 65, None, 123]:
            data = fixture()
            data["secrets"][CREDS.NAMES[0]] = password
            with self.assertRaisesRegex(CREDS.CredentialError, "PASSWORD_INVALID"):
                self.parse(data)
        data = fixture()
        data["secrets"][CREDS.NAMES[3]] = PASSWORDS[2]
        with self.assertRaisesRegex(CREDS.CredentialError, "PASSWORD_REUSE"):
            self.parse(data)

    def test_nested_and_top_level_duplicates_are_rejected(self):
        raw = json.dumps(fixture())
        for duplicate in [raw.replace('"format":', '"format":"duplicate", "format":', 1),
                          raw.replace('"secrets": {', '"secrets": {"CANDIDATE_APP_DB_PASSWORD":"duplicate",', 1)]:
            with self.assertRaisesRegex(CREDS.CredentialError, "DUPLICATE_KEY"):
                CREDS.parse_credentials(duplicate.encode(), IDENTIFIER)

    def test_limits_and_parse_errors_never_include_plaintext(self):
        for raw in [b"", b"x" * 4097, b'PRIVATE_MARKER', b'\xff', b'[' * 1500]:
            with self.assertRaises(CREDS.CredentialError) as failure:
                CREDS.parse_credentials(raw, IDENTIFIER)
            self.assertNotIn("PRIVATE_MARKER", str(failure.exception))

    def test_metadata_rejects_wrong_owner_mode_kind_and_links(self):
        base = {"st_mode": stat.S_IFREG | 0o400, "st_uid": 1000, "st_nlink": 1, "st_size": 512}
        CREDS.check_metadata(SimpleNamespace(**base), 1000)
        for change in [{"st_mode": stat.S_IFREG | 0o644}, {"st_mode": stat.S_IFLNK | 0o777},
                       {"st_mode": stat.S_IFIFO | 0o600}, {"st_uid": 1001}, {"st_nlink": 2}, {"st_size": 4097}]:
            with self.assertRaises(CREDS.CredentialError):
                CREDS.check_metadata(SimpleNamespace(**{**base, **change}), 1000)
        for mode in [0o777, 0o775, 0o757]:
            with self.assertRaisesRegex(CREDS.CredentialError, "DIRECTORY_UNSAFE"):
                CREDS.check_metadata(SimpleNamespace(st_mode=stat.S_IFDIR | mode, st_uid=0), 1000, directory=True)

    def test_preview_and_target_refusal_never_read_credentials(self):
        with patch.object(CREDS, "read_credentials", side_effect=AssertionError("credential access")), patch.object(CREDS, "target_matches", return_value=False):
            output = io.StringIO()
            with contextlib.redirect_stdout(output):
                self.assertEqual(CREDS.main([]), 0)
            self.assertFalse(json.loads(output.getvalue())["credentialsRead"])
            with self.assertRaisesRegex(CREDS.CredentialError, "TARGET_MISMATCH"):
                CREDS.main(["--check", IDENTIFIER])

    def test_acl_grants_only_named_service_user_and_root_read(self):
        metadata = SimpleNamespace(st_mode=stat.S_IFREG | 0o440, st_uid=0, st_nlink=1, st_size=512)
        entries = [(1, 4, 0xffffffff), (2, 4, 1000), (4, 0, 0xffffffff), (16, 4, 0xffffffff), (32, 0, 0xffffffff)]
        def packed(values):
            return struct.pack("<I", 2) + b"".join(struct.pack("<HHI", *value) for value in values)
        CREDS.check_metadata(metadata, 1000, acl=packed(entries))
        invalid = [None, b"", packed(entries)[:-1], packed(entries).replace(b"\x02\x00\x00\x00", b"\x03\x00\x00\x00", 1)]
        for index, replacement in [(0, (1, 6, 0xffffffff)), (1, (2, 4, 1001)), (1, (2, 6, 1000)),
                                   (2, (4, 4, 0xffffffff)), (3, (16, 6, 0xffffffff)), (4, (32, 4, 0xffffffff))]:
            changed = list(entries); changed[index] = replacement; invalid.append(packed(changed))
        invalid.append(packed(entries[:2] + [(2, 4, 1001)] + entries[2:]))
        for acl in invalid:
            with self.subTest(acl=acl), self.assertRaisesRegex(CREDS.CredentialError, "FILE_UNSAFE"):
                CREDS.check_metadata(metadata, 1000, acl=acl)
        with self.assertRaisesRegex(CREDS.CredentialError, "FILE_UNSAFE"):
            CREDS.check_metadata(metadata, 0, acl=packed(entries))


@unittest.skipUnless(sys.platform == "linux" and os.geteuid() == 0, "isolated Linux root with credential tmpfs required")
class LinuxFileTests(unittest.TestCase):
    def setUp(self):
        # This class is deliberately limited to the disposable test container's tmpfs.
        self.directory = Path(CREDS.CREDENTIAL_DIRECTORY)
        if os.environ.get("IDO_CREDENTIAL_TMPFS_TEST") != "1":
            self.skipTest("not an explicitly isolated credential test")
        self.assertFalse(self.directory.exists())
        self.directory.mkdir(mode=0o700)
        self.path = self.directory / "runtime"
        self.path.write_bytes(json.dumps(fixture()).encode())
        self.path.chmod(0o400)

    def tearDown(self):
        if not hasattr(self, "path"):
            return
        # Only names created by this test; no recursive removal or external path traversal.
        if self.directory.is_symlink():
            self.directory.unlink()
            (self.directory.parent / "moved-test-credential").rename(self.directory)
        for name in ["runtime", "alias"]:
            entry = self.directory / name
            if entry.exists() or entry.is_symlink():
                entry.unlink()
        self.directory.rmdir()

    def test_actual_fixed_path_read_and_frames(self):
        value = CREDS.read_credentials(IDENTIFIER)
        try:
            self.assertEqual(value.frame("identity"), ("\n".join(PASSWORDS[1:]) + "\n").encode())
        finally:
            value.close()

    def test_actual_world_readable_file_rejected(self):
        self.path.chmod(0o644)
        with self.assertRaisesRegex(CREDS.CredentialError, "FILE_UNSAFE"):
            CREDS.read_credentials(IDENTIFIER)

    def test_actual_group_writable_directory_rejected(self):
        self.directory.chmod(0o770)
        with self.assertRaisesRegex(CREDS.CredentialError, "DIRECTORY_UNSAFE"):
            CREDS.read_credentials(IDENTIFIER)

    def test_actual_symlink_file_rejected(self):
        self.path.rename(self.directory / "alias")
        self.path.symlink_to(self.directory / "alias")
        with self.assertRaisesRegex(CREDS.CredentialError, "READ_FAILED"):
            CREDS.read_credentials(IDENTIFIER)

    def test_actual_symlink_directory_rejected(self):
        moved = self.directory.parent / "moved-test-credential"
        self.directory.rename(moved)
        self.directory.symlink_to(moved, target_is_directory=True)
        with self.assertRaisesRegex(CREDS.CredentialError, "READ_FAILED"):
            CREDS.read_credentials(IDENTIFIER)

    def test_actual_hardlink_rejected(self):
        os.link(self.path, self.directory / "alias")
        with self.assertRaisesRegex(CREDS.CredentialError, "FILE_UNSAFE"):
            CREDS.read_credentials(IDENTIFIER)

    def test_actual_fifo_does_not_block(self):
        self.path.unlink()
        os.mkfifo(self.path, mode=0o600)
        with self.assertRaisesRegex(CREDS.CredentialError, "FILE_UNSAFE"):
            CREDS.read_credentials(IDENTIFIER)

    def test_actual_oversize_file_rejected(self):
        self.path.chmod(0o600)
        self.path.write_bytes(b"x" * 4097)
        with self.assertRaisesRegex(CREDS.CredentialError, "FILE_UNSAFE"):
            CREDS.read_credentials(IDENTIFIER)

    def test_mutation_during_read_rejected(self):
        original_read = CREDS.os.read
        changed = False
        def mutate(handle, count):
            nonlocal changed
            data = original_read(handle, count)
            if data and not changed:
                changed = True
                self.path.chmod(0o600)
                self.path.write_bytes(b"changed")
            return data
        with patch.object(CREDS.os, "read", side_effect=mutate):
            with self.assertRaisesRegex(CREDS.CredentialError, "CHANGED_DURING_READ"):
                CREDS.read_credentials(IDENTIFIER)

    def test_actual_root_acl_file_read_for_nonroot_identity_and_acl_change_rejected(self):
        os.setxattr(self.path, "system.posix_acl_access", CREDS.systemd_user_acl(1000))
        self.assertEqual(stat.S_IMODE(self.path.stat().st_mode), 0o440)
        with patch.object(CREDS.os, "geteuid", return_value=1000):
            credential = CREDS.read_credentials(IDENTIFIER)
            credential.close()
        os.setxattr(self.path, "system.posix_acl_access", CREDS.systemd_user_acl(1001))
        with patch.object(CREDS.os, "geteuid", return_value=1000):
            with self.assertRaisesRegex(CREDS.CredentialError, "FILE_UNSAFE"):
                CREDS.read_credentials(IDENTIFIER)

    def test_actual_group_read_permission_without_acl_is_rejected(self):
        self.path.chmod(0o440)
        with patch.object(CREDS.os, "geteuid", return_value=1000):
            with self.assertRaises(CREDS.CredentialError):
                CREDS.read_credentials(IDENTIFIER)


if __name__ == "__main__":
    unittest.main()
