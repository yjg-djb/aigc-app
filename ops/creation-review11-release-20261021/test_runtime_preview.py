"""Local synthetic tests only; no live/private runtime, Docker, services or network reads."""

import contextlib
import copy
import io
import json
import stat
import types
import unittest
from pathlib import Path, PurePosixPath
from unittest.mock import patch

HERE = Path(__file__).parent
SOURCE = (HERE / "runtime-preview.py").read_bytes()


def load_file(name):
    module = types.ModuleType("test_" + name.replace("-", "_"))
    module.__file__ = str(HERE / name)
    exec(compile((HERE / name).read_bytes(), name, "exec"), module.__dict__)
    return module


def load():
    return load_file("runtime-preview.py")


def info(mode=stat.S_IFREG | 0o444, uid=0, size=3, inode=1, links=1):
    return types.SimpleNamespace(
        st_dev=1,
        st_ino=inode,
        st_mode=mode,
        st_uid=uid,
        st_gid=0,
        st_nlink=links,
        st_size=size,
        st_mtime_ns=1,
        st_ctime_ns=1,
    )


class FakeFS:
    O_RDONLY = 0
    O_DIRECTORY = 1
    O_NOFOLLOW = 2
    O_NONBLOCK = 4
    O_CLOEXEC = 8
    SEEK_SET = 0

    def __init__(self, m, path=None, raw=b"abc", kind="runtime"):
        self.nodes = {}
        self.fds = {}
        self.next_fd = 3
        self.closed = []
        self.calls = []
        self.on_read = None
        self.add_directory("/")
        self.path = path or m.BEFORE + "/runtime/test.json"
        self.add_file(self.path, raw, 0o600 if kind == "receipt" else 0o444)

    def add_directory(self, path):
        if path in self.nodes:
            return
        if path != "/":
            self.add_directory(str(PurePosixPath(path).parent))
        mode = 0o1777 if path == "/var/tmp" else 0o755
        if path.startswith("/var/tmp/ido-creation-review11-images-"):
            mode = 0o700
        self.nodes[path] = {
            "meta": info(stat.S_IFDIR | mode, inode=len(self.nodes) + 1),
            "data": b"",
        }

    def add_file(self, path, raw, mode=0o444):
        self.add_directory(str(PurePosixPath(path).parent))
        self.nodes[path] = {
            "meta": info(stat.S_IFREG | mode, size=len(raw), inode=len(self.nodes) + 1),
            "data": raw,
        }

    def resolve(self, path, dir_fd=None):
        return path if path.startswith("/") else self.fds[dir_fd]["path"].rstrip("/") + "/" + path

    def open(self, path, flags, dir_fd=None):
        self.calls.append(("open", path, flags))
        assert flags & self.O_NOFOLLOW and flags & self.O_CLOEXEC
        resolved = self.resolve(path, dir_fd)
        node = self.nodes[resolved]
        if stat.S_ISLNK(node["meta"].st_mode):
            raise OSError("synthetic link refused")
        if flags & self.O_DIRECTORY and not stat.S_ISDIR(node["meta"].st_mode):
            raise OSError("synthetic non-directory")
        fd = self.next_fd
        self.next_fd += 1
        self.fds[fd] = {"path": resolved, "node": node, "offset": 0}
        return fd

    def fstat(self, fd):
        return copy.copy(self.fds[fd]["node"]["meta"])

    def stat(self, path, dir_fd=None, follow_symlinks=True):
        assert follow_symlinks is False
        return copy.copy(self.nodes[self.resolve(path, dir_fd)]["meta"])

    def lseek(self, fd, offset, origin):
        assert origin == 0
        self.fds[fd]["offset"] = offset

    def read(self, fd, count):
        row = self.fds[fd]
        out = row["node"]["data"][row["offset"] : row["offset"] + count]
        row["offset"] += len(out)
        if self.on_read:
            self.on_read(fd)
        return out

    def close(self, fd):
        self.closed.append(fd)


class InputPolicyTests(unittest.TestCase):
    def setUp(self):
        self.m = load()

    def test_strict_json_rejects_duplicate_keys_at_any_depth(self):
        for raw in (b'{"x":1,"x":2}', b'{"x":{"y":1,"y":2}}'):
            with self.subTest(raw=raw), self.assertRaisesRegex(ValueError, "REVIEW11_PREVIEW_JSON"):
                self.m.strict_json(raw)

    def test_strict_json_rejects_constants_non_object_and_bad_encoding(self):
        for raw in (b'{"x":NaN}', b'{"x":Infinity}', b'{"x":-Infinity}', b"[]", b"\xff"):
            with self.subTest(raw=raw), self.assertRaisesRegex(ValueError, "REVIEW11_PREVIEW_JSON"):
                self.m.strict_json(raw)

    def test_relative_path_rejects_escape_alias_and_control_characters(self):
        for name in ("", ".", "/a", "../a", "a/../b", "a//b", "a\\b", "a:b", "a\nb", "a\x7fb"):
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.m.relative(name)

    def test_shared_tmp_is_the_only_sticky_writable_root_exception(self):
        self.m.directory_policy("/var/tmp", info(stat.S_IFDIR | 0o1777), 1000)
        for path, mode, uid in (
            ("/var/tmp", 0o777, 0),
            ("/var", 0o1777, 0),
            ("/srv", 0o755, 1000),
        ):
            with self.subTest(path=path), self.assertRaises(ValueError):
                self.m.directory_policy(path, info(stat.S_IFDIR | mode, uid=uid), 1000)

    def test_upload_home_can_be_owned_by_exact_upload_user(self):
        self.m.directory_policy("/home/ecs-user", info(stat.S_IFDIR | 0o750, uid=1000), 1000)
        for uid, mode in ((1001, 0o750), (1000, 0o777)):
            with self.subTest(uid=uid), self.assertRaises(ValueError):
                self.m.directory_policy("/home/ecs-user", info(stat.S_IFDIR | mode, uid=uid), 1000)

    def test_receipt_requires_private_job_directory_and_exact_0600_file(self):
        self.m.file_policy("receipt", info(stat.S_IFREG | 0o600), 1000, 32768)
        with self.assertRaisesRegex(ValueError, "RECEIPT_DIRECTORY"):
            self.m.directory_policy(
                str(PurePosixPath(self.m.RECEIPT).parent), info(stat.S_IFDIR | 0o755), 1000
            )
        for mode, uid in ((0o644, 0), (0o600, 1000)):
            with self.subTest(mode=mode), self.assertRaises(ValueError):
                self.m.file_policy("receipt", info(stat.S_IFREG | mode, uid=uid), 1000, 32768)

    def test_file_policy_rejects_hardlinks_fifo_writable_foreign_and_oversize(self):
        cases = [
            info(links=2),
            info(stat.S_IFIFO | 0o444),
            info(stat.S_IFREG | 0o664),
            info(uid=1000),
            info(size=100),
        ]
        for meta in cases:
            with self.subTest(meta=meta), self.assertRaises(ValueError):
                self.m.file_policy("runtime", meta, 1000, 10)

    def test_fd_reads_and_rechecks_same_bytes_without_writes(self):
        fs = FakeFS(self.m)
        with patch.object(self.m, "os", fs), self.m.Snapshot(1000) as snapshot:
            self.assertEqual(snapshot.read(fs.path, "runtime"), b"abc")
            snapshot.verify()
        self.assertEqual(set(fs.fds), set(fs.closed))
        self.assertTrue(all(call[0] == "open" for call in fs.calls))

    def test_fd_refuses_linked_file_and_directory(self):
        for link_path in ("file", "parent"):
            fs = FakeFS(self.m)
            path = fs.path if link_path == "file" else str(PurePosixPath(fs.path).parent)
            fs.nodes[path]["meta"].st_mode = stat.S_IFLNK | 0o777
            with self.subTest(kind=link_path), patch.object(self.m, "os", fs):
                with self.m.Snapshot(1000) as snapshot, self.assertRaises(OSError):
                    snapshot.read(fs.path, "runtime")
            self.assertEqual(set(fs.fds), set(fs.closed))

    def test_fd_refuses_named_file_replaced_while_reading(self):
        fs = FakeFS(self.m)

        def swap(fd):
            if fs.fds[fd]["path"] == fs.path:
                fs.on_read = None
                fs.nodes[fs.path] = copy.deepcopy(fs.nodes[fs.path])
                fs.nodes[fs.path]["meta"].st_ino += 200

        fs.on_read = swap
        with patch.object(self.m, "os", fs), self.m.Snapshot(1000) as snapshot:
            with self.assertRaisesRegex(ValueError, "FILE_CHANGED"):
                snapshot.read(fs.path, "runtime")

    def test_fd_refuses_directory_rebinding_while_reading(self):
        fs = FakeFS(self.m)
        parent = str(PurePosixPath(fs.path).parent)

        def swap(fd):
            if fs.fds[fd]["path"] == fs.path:
                fs.on_read = None
                fs.nodes[parent] = copy.deepcopy(fs.nodes[parent])
                fs.nodes[parent]["meta"].st_ino += 200

        fs.on_read = swap
        with patch.object(self.m, "os", fs), self.m.Snapshot(1000) as snapshot:
            with self.assertRaisesRegex(ValueError, "DIRECTORY_CHANGED"):
                snapshot.read(fs.path, "runtime")

    def test_fd_final_recheck_detects_same_size_content_change_even_without_metadata_change(self):
        fs = FakeFS(self.m)
        with patch.object(self.m, "os", fs), self.m.Snapshot(1000) as snapshot:
            snapshot.read(fs.path, "runtime")
            fs.nodes[fs.path]["data"] = b"XYZ"
            with self.assertRaisesRegex(ValueError, "INPUT_CHANGED"):
                snapshot.verify()

    def test_fd_initial_read_refuses_size_growth(self):
        fs = FakeFS(self.m)
        fs.nodes[fs.path]["meta"].st_size = 2
        with patch.object(self.m, "os", fs), self.m.Snapshot(1000) as snapshot:
            with self.assertRaisesRegex(ValueError, "FILE_CHANGED"):
                snapshot.read(fs.path, "runtime")

    def test_fd_recheck_refuses_receipt_mode_or_timestamp_change(self):
        for field, value in (("st_mode", stat.S_IFREG | 0o644), ("st_ctime_ns", 2)):
            fs = FakeFS(self.m, path=self.m.RECEIPT, kind="receipt")
            with (
                self.subTest(field=field),
                patch.object(self.m, "os", fs),
                self.m.Snapshot(1000) as snapshot,
            ):
                snapshot.read(fs.path, "receipt")
                setattr(fs.nodes[fs.path]["meta"], field, value)
                with self.assertRaisesRegex(ValueError, "INPUT_CHANGED"):
                    snapshot.verify()

    def test_fd_cannot_read_unscoped_file_or_parent_escape(self):
        for path, kind in (
            ("/etc/shadow", "runtime"),
            (self.m.BEFORE + "/../x", "runtime"),
            (self.m.WEB, "receipt"),
        ):
            with (
                self.subTest(path=path),
                self.m.Snapshot(1000) as snapshot,
                self.assertRaises(ValueError),
            ):
                snapshot.read(path, kind)

    def test_main_wrong_host_outputs_one_sanitized_refusal(self):
        with (
            patch.object(self.m.sys, "platform", "win32"),
            contextlib.redirect_stdout(io.StringIO()) as stdout,
        ):
            self.assertEqual(self.m.main(), 1)
        result = json.loads(stdout.getvalue())
        self.assertEqual(result["code"], "REVIEW11_PREVIEW_WRONG_HOST")
        self.assertFalse(result["rolloutReady"])
        self.assertFalse(result["candidateRuntimeWritten"])


class MemorySnapshot:
    def __init__(self, files):
        self.files = files
        self.calls = []
        self.verified = False
        self.fail_verify = False

    def read(self, path, kind, limit=None):
        self.calls.append((path, kind))
        return self.files[path]

    def verify(self):
        if self.fail_verify:
            raise ValueError("REVIEW11_PREVIEW_INPUT_CHANGED")
        self.verified = True


class ActualDerivationPreviewTests(unittest.TestCase):
    """Execute the real pure derive against public synthetic data, not an imitation."""

    def setUp(self):
        self.m = load()
        fixture = load_file("test_runtime_derivation.py")
        self.d = fixture.load()
        self.parent = fixture.make_parent(self.d)
        self.web = fixture.make_web(self.d)
        self.spec = fixture.make_spec(self.d)
        self.receipt = {
            "status": "creation-review11-images-built-not-deployed",
            "sourceCommit": self.spec["sourceCommit"],
            "toolCommit": self.spec["imageToolCommit"],
            "apiImage": self.spec["apiImage"],
            "agentImage": self.spec["agentImage"],
            "servicesChanged": False,
            "rolloutReady": False,
            "imagesBuilt": 2,
        }
        self.receipt_raw = self.m.canonical(self.receipt)
        self.spec["imageReceiptSha256"] = self.m.sha(self.receipt_raw)
        self.archive = fixture.archive(self.web)
        self.d.WEB_ARCHIVE = self.d.pin(self.archive)
        files = {self.m.BEFORE + "/" + n: raw for n, raw in self.parent.items()}
        files.update({self.m.RECEIPT: self.receipt_raw, self.m.WEB: self.archive})
        self.snapshot = MemorySnapshot(files)
        self.source = (HERE / "derive-runtime.py").read_text(encoding="utf-8")
        self.patchers = [
            patch.object(self.m, "load_derivation", return_value=self.d),
            patch.multiple(
                self.m,
                PARENT_SHA=self.d.PARENT,
                INPUTS_SHA=self.spec["imageInputsSha256"],
                RECEIPT_SHA=self.spec["imageReceiptSha256"],
                WEB_SHA=self.m.sha(self.archive),
                WEB_BYTES=len(self.archive),
            ),
        ]
        for p in self.patchers:
            p.start()
            self.addCleanup(p.stop)

    def collect(self):
        return self.m.collect(self.snapshot, self.source, self.spec, self.receipt)

    def test_actual_derivation_all_101_parent_reads_and_variable_new_membership(self):
        result = self.collect()
        self.assertTrue(self.snapshot.verified)
        self.assertEqual(
            result["counts"],
            {
                "parentManifestFiles": 100,
                "parentFilesRead": 101,
                "candidateManifestFiles": 101,
                "candidateFiles": 102,
                "webFilesIncludingManifest": 52,
            },
        )
        self.assertEqual(result["candidate"]["apiImage"], self.spec["apiImage"])
        self.assertEqual(
            result["candidate"]["servedWebManifestSha256"], self.d.WEB_SERVED["sha256"]
        )
        self.assertEqual(result["inspectionScope"], "manifest-listed-files")
        self.assertTrue(result["runtimeConfigurationRead"])
        self.assertFalse(result["rawRuntimeConfigurationEmitted"])
        self.assertFalse(result["candidateRuntimeWritten"])
        self.assertFalse(result["rolloutReady"])
        self.assertFalse(result["formalPreflightPassed"])
        self.assertGreater(len(result["pendingChecks"]), 4)
        serialized = json.dumps(result)
        for private_marker in (
            "keep-exactly",
            "synthetic-public-fixture",
            "operations/retained-",
            "SYNTHETIC_IDENTITY",
        ):
            self.assertNotIn(private_marker, serialized)
        self.assertEqual(result["filesWritten"], 0)
        self.assertEqual(result["databaseWrites"], 0)

    def test_final_change_refuses_instead_of_falling_back_to_preview(self):
        self.snapshot.fail_verify = True
        with self.assertRaisesRegex(ValueError, "INPUT_CHANGED"):
            self.collect()

    def test_changed_web_refuses_before_runtime_reads(self):
        self.snapshot.files[self.m.WEB] = b"x" * len(self.archive)
        with self.assertRaisesRegex(ValueError, "WEB_CHANGED"):
            self.collect()
        self.assertFalse(any(kind == "runtime" for _, kind in self.snapshot.calls))

    def test_changed_receipt_refuses_before_web_or_runtime_reads(self):
        altered = dict(self.receipt, apiImage="sha256:" + "c" * 64)
        self.snapshot.files[self.m.RECEIPT] = self.m.canonical(altered)
        with self.assertRaisesRegex(ValueError, "RECEIPT_CHANGED"):
            self.collect()
        self.assertEqual(self.snapshot.calls, [(self.m.RECEIPT, "receipt")])

    def test_receipt_boolean_is_not_equal_to_integer(self):
        altered = dict(self.receipt, servicesChanged=0)
        self.snapshot.files[self.m.RECEIPT] = self.m.canonical(altered)
        with self.assertRaisesRegex(ValueError, "RECEIPT_CHANGED"):
            self.collect()

    def test_extra_receipt_field_cannot_enter_output(self):
        altered = dict(self.receipt, unsafe="SYNTHETIC-SECRET-CONTENT")
        self.snapshot.files[self.m.RECEIPT] = self.m.canonical(altered)
        with self.assertRaisesRegex(ValueError, "RECEIPT_CHANGED"):
            self.collect()

    def test_one_parent_file_change_refuses_real_derivation(self):
        key = self.m.BEFORE + "/operations/retained-4.txt"
        self.snapshot.files[key] = b"changed-synthetic-content"
        with self.assertRaisesRegex(ValueError, "PARENT_FILE_CHANGED"):
            self.collect()

    def test_parent_manifest_change_refuses_before_member_reads(self):
        self.snapshot.files[self.m.BEFORE + "/" + self.m.MANIFEST] += b"\n"
        with self.assertRaisesRegex(ValueError, "PARENT_CHANGED"):
            self.collect()
        self.assertEqual(sum(kind == "runtime" for _, kind in self.snapshot.calls), 1)

    def test_refusal_exception_does_not_include_private_content(self):
        self.snapshot.files[self.m.BEFORE + "/operations/retained-4.txt"] = (
            b"SYNTHETIC-SECRET-CONTENT"
        )
        with self.assertRaises(ValueError) as error:
            self.collect()
        self.assertNotIn("SYNTHETIC-SECRET-CONTENT", str(error.exception))


class CommittedInputTests(unittest.TestCase):
    def test_observed_receipt_matches_fixed_canonical_pin_and_source(self):
        m = load()
        observation = json.loads((HERE / "observed-image-receipt.json").read_text(encoding="utf-8"))
        receipt = observation["receipt"]
        self.assertEqual(m.sha(m.canonical(receipt)), m.RECEIPT_SHA)
        self.assertEqual(observation["executedArtifact"]["inputsSha256"], m.INPUTS_SHA)
        self.assertEqual(observation["executedArtifact"]["receiptPath"], m.RECEIPT)

    def test_unsealed_derivation_is_refused_and_real_source_loads_without_runtime_io(self):
        m = load()
        with self.assertRaisesRegex(ValueError, "UNSEALED"):
            m.load_derivation(None)
        source = (HERE / "derive-runtime.py").read_text(encoding="utf-8")
        d = m.load_derivation(source)
        self.assertEqual(d.BEFORE, m.BEFORE)
        self.assertEqual(d.PARENT, m.PARENT_SHA)


if __name__ == "__main__":
    unittest.main()
