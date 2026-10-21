"""Targeted exporter tests: fixed Git blobs plus held new tools, no server execution."""

import ast
import base64
import contextlib
import copy
import hashlib
import importlib.util
import io
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
MOCK_TOOL = "c" * 40


def load(name):
    path = HERE / name
    spec = importlib.util.spec_from_file_location(name.replace("-", "_").replace(".", "_"), path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def entry_functions(raw):
    # Execute only these actual pure AST function bodies, not platform/main/container code.
    tree = ast.parse(raw)
    functions = [
        node
        for node in tree.body
        if isinstance(node, ast.FunctionDef) and node.name in ("require", "held_sources")
    ]
    assert len(functions) == 2
    namespace = {"base64": base64, "hashlib": hashlib}
    exec(
        compile(ast.Module(body=functions, type_ignores=[]), "entry-pure-functions", "exec"),
        namespace,
    )
    return namespace


class PrepareProcessTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.exporter = load("prepare-process-observation.py")
        m = cls.exporter
        cls.held = {m.HERE + name: (HERE / name).read_bytes() for name in (*m.OWN, "compatibility-process-scan.py")}
        cls.held[m.HERE + "prepare-process-observation.py"] = (
            HERE / "prepare-process-observation.py"
        ).read_bytes()
        cls.fixed = {(m.BASE_COMMIT, m.BASE_PATH): m.blob(m.BASE_COMMIT, m.BASE_PATH)}
        for name in ("release-database-gates.py", "rollback-zone-compatibility.mjs", *m.COMPONENTS):
            cls.fixed[m.COMPONENT, m.HERE + name] = m.blob(m.COMPONENT, m.HERE + name)
        for commit in (m.OLD, m.NEW):
            for name in (
                "app/composition/zones.py",
                "app/composition/render.py",
                "app/schemas/composition.py",
            ):
                path = "ido-ai-engine/backend/" + name
                cls.fixed[commit, path] = m.blob(commit, path)
        cls.script, cls.manifest, cls.pack = m.assemble(MOCK_TOOL, cls.reader)

    @classmethod
    def reader(cls, commit, path):
        if commit == MOCK_TOOL and path in cls.held:
            return cls.held[path]
        if (commit, path) in cls.fixed:
            return cls.fixed[commit, path]
        raise AssertionError("TEST_READER_OUTSIDE_FIXED_PUBLIC_SCOPE")

    def test_repeatable_assembly_all_pins_match_actual_held_or_fixed_blobs(self):
        m = self.exporter
        second = m.assemble(MOCK_TOOL, self.reader)
        self.assertEqual(second, (self.script, self.manifest, self.pack))
        self.assertEqual(len(self.pack["files"]), 18)
        self.assertEqual(len(self.pack["workerPaths"]), 13)
        self.assertEqual(self.manifest["script"], {"filename": m.FILENAME, **m.pin(self.script)})
        self.assertEqual(self.manifest["sourceCommit"], m.NEW)
        self.assertFalse(self.manifest["rolloutReady"])
        self.assertFalse(self.manifest["serverExecuted"])
        for key, item in self.pack["files"].items():
            commit, path = item["source"].split(":", 1)
            raw = self.reader(commit, path)
            self.assertEqual(base64.b64decode(item["data"], validate=True), raw)
            self.assertEqual(m.pin(raw), {k: item[k] for k in ("bytes", "sha256")})
            self.assertEqual(
                self.manifest["sources"][key], {k: v for k, v in item.items() if k != "data"}
            )
        self.assertEqual(len(self.fixed[m.BASE_COMMIT, m.BASE_PATH]), 75683)
        self.assertEqual(sha(self.fixed[m.BASE_COMMIT, m.BASE_PATH]), m.BASE_SHA)

    def test_ast_literal_exact_pack_and_marker_rejections_with_escape_roundtrip(self):
        m = self.exporter
        tree = ast.parse(self.script)
        values = [
            ast.literal_eval(n.value)
            for n in tree.body
            if isinstance(n, ast.Assign)
            and any(isinstance(t, ast.Name) and t.id == "PACK" for t in n.targets)
        ]
        self.assertEqual(values, [self.pack])
        escaped = {"path": r"C:\\public\\fixture", "literal": "quote'\\nline\nactual"}
        sealed = m.seal(b"PACK = None\r\n", escaped)
        self.assertEqual(ast.literal_eval(ast.parse(sealed).body[0].value), escaped)
        for raw in (b"NOT_PACK = None\n", b"PACK = None\nPACK = None\n", b"PACK = {}\n"):
            with self.assertRaisesRegex(ValueError, "REVIEW11_PROCESS_EXPORT_ENTRY_MARKER"):
                m.seal(raw, self.pack)

    def test_actual_entry_held_source_hash_size_and_scope_guards(self):
        m = self.exporter
        entry = entry_functions(self.held[m.HERE + "process-observation-entry.py"])
        actual = entry["held_sources"](self.pack)
        self.assertEqual(len(actual), 18)
        for mutation in ("hash", "size", "missing", "extra", "format"):
            pack = copy.deepcopy(self.pack)
            if mutation == "hash":
                item = pack["files"]["base-v2.py"]
                raw = base64.b64decode(item["data"])
                item["data"] = base64.b64encode(raw[:-1] + b" ").decode()
            elif mutation == "size":
                pack["files"]["base-v2.py"]["bytes"] += 1
            elif mutation == "missing":
                del pack["files"]["base-v2.py"]
            elif mutation == "extra":
                pack["files"]["extra.py"] = pack["files"]["base-v2.py"]
            else:
                pack["format"] = "unknown-package"
            with (
                self.subTest(mutation=mutation),
                self.assertRaisesRegex(ValueError, "REVIEW11_PROCESS_PACKAGE_CHANGED"),
            ):
                entry["held_sources"](pack)

    def test_changed_fixed_base_and_nonstable_second_tool_read_are_refused(self):
        m = self.exporter

        def bad_base(commit, path):
            raw = self.reader(commit, path)
            return raw[:-1] + b" " if (commit, path) == (m.BASE_COMMIT, m.BASE_PATH) else raw

        with self.assertRaisesRegex(ValueError, "REVIEW11_PROCESS_EXPORT_BASE"):
            m.assemble(MOCK_TOOL, bad_base)
        seen = 0

        def changed_tool(commit, path):
            nonlocal seen
            raw = self.reader(commit, path)
            if commit == MOCK_TOOL and path == m.HERE + "process-snapshot-query.py":
                seen += 1
                if seen == 2:
                    return raw + b"\n"
            return raw

        with self.assertRaisesRegex(ValueError, "REVIEW11_PROCESS_EXPORT_SOURCE_STABLE"):
            m.assemble(MOCK_TOOL, changed_tool)
        self.assertEqual(seen, 2)

    def test_actual_transport_constructor_accepts_only_thirteen_correct_pinned_paths(self):
        t = load("process-worker-transport.py")
        bundle = {
            path: base64.b64decode(self.pack["files"][key]["data"])
            for path, key in self.pack["workerPaths"].items()
        }
        self.assertEqual(set(bundle), t.PYTHON_PATHS | t.NODE_PATHS)
        self.assertIsNone(t.SOURCE_PINS)
        t.SOURCE_PINS = {
            path: {"bytes": len(raw), "sha256": sha(raw)} for path, raw in bundle.items()
        }
        worker = t.WorkerTransport({}, object(), bundle)
        self.assertEqual(worker.sources, bundle)
        changed = dict(bundle)
        path = next(iter(changed))
        changed[path] += b"\n"
        with self.assertRaisesRegex(ValueError, "REVIEW11_PROCESS_TRANSPORT_SOURCE_HASH"):
            t.WorkerTransport({}, object(), changed)
        changed = dict(bundle)
        changed["/proof/outside.py"] = changed.pop(path)
        with self.assertRaisesRegex(ValueError, "REVIEW11_PROCESS_TRANSPORT_SOURCE_SCOPE"):
            t.WorkerTransport({}, object(), changed)

    def test_invalid_tool_commit_rejected_before_any_reader_and_source_allowlist_exact(self):
        m = self.exporter
        for commit in ("", "main", "c" * 39, "c" * 41, "C" * 40, "../outside"):
            with self.subTest(commit=commit), patch.object(self, "reader") as reader:
                with self.assertRaisesRegex(ValueError, "REVIEW11_PROCESS_EXPORT_COMMIT"):
                    m.assemble(commit, reader)
                reader.assert_not_called()
        self.assertEqual(len(self.fixed), 13)
        self.assertEqual(
            {commit for commit, _ in self.fixed}, {m.BASE_COMMIT, m.COMPONENT, m.OLD, m.NEW}
        )
        self.assertFalse(
            any(path.endswith(".env") or "live-runtime" in path for _, path in self.fixed)
        )
        self.assertEqual(
            set(self.pack["workerPaths"]),
            {
                "/proof/process-scan-worker.py",
                "/proof/process-zone-worker.mjs",
                "/proof/rollback-zone-compatibility.mjs",
                *("/proof/process-components/" + name for name in m.COMPONENTS),
                *(
                    f"/proof/composition-fixtures/{commit}/{name}"
                    for commit in (m.OLD, m.NEW)
                    for name in (
                        "app/composition/zones.py",
                        "app/composition/render.py",
                        "app/schemas/composition.py",
                    )
                ),
            },
        )

    def test_launcher_checks_exact_bytes_and_hash_before_exec_of_same_held_bytes(self):
        m = self.exporter
        command = m.command(self.script).decode()
        body = command.split("\n", 2)[2].rsplit("IDO_REVIEW11_PROCESS_CHECK", 1)[0]
        self.assertIn(f"info.st_size!={len(self.script)}", body)
        self.assertIn(f"raw=stream.read({len(self.script) + 1})", body)
        self.assertIn(sha(self.script), body)
        expected_path = "/home/ecs-user/" + m.FILENAME
        real_open = os.open
        with tempfile.TemporaryDirectory(prefix="review11-launcher-test-") as folder:
            source = Path(folder) / "public-script.py"
            events = []

            def open_source(path, flags):
                self.assertEqual(path, expected_path)
                return real_open(source, flags)

            def capture_exec(code, namespace):
                self.assertEqual(code.co_filename, "sealed-process-check")
                self.assertEqual(namespace, {"__name__": "__main__"})
                events.append(code)

            for content, expected_error in (
                (self.script, None),
                (self.script[:-1] + b" ", "PROCESS_CHECK_UPLOAD_CHANGED"),
                (self.script + b" ", "PROCESS_CHECK_UPLOAD_FILE"),
            ):
                source.write_bytes(content)
                with (
                    patch.object(os, "open", side_effect=open_source),
                    patch.object(os, "O_NOFOLLOW", getattr(os, "O_NOFOLLOW", 0), create=True),
                    patch.object(os, "O_NONBLOCK", getattr(os, "O_NONBLOCK", 0), create=True),
                    patch.object(os, "O_CLOEXEC", getattr(os, "O_CLOEXEC", 0), create=True),
                ):
                    if expected_error:
                        with self.assertRaisesRegex(SystemExit, expected_error):
                            exec(compile(body, "launcher-fixture", "exec"), {"exec": capture_exec})
                    else:
                        exec(compile(body, "launcher-fixture", "exec"), {"exec": capture_exec})
            self.assertEqual(len(events), 1)  # Main and subprocesses were never executed.

    def test_main_export_new_directory_and_refuses_overwrite_without_changing_files(self):
        m = self.exporter
        actual_assemble = m.assemble
        with tempfile.TemporaryDirectory(prefix="review11-export-test-") as folder:
            output = Path(folder) / "new-delivery"
            args = ["prepare-process-observation.py", MOCK_TOOL, str(output)]
            with (
                patch.object(sys, "argv", args),
                patch.object(m, "blob", side_effect=self.reader),
                patch.object(
                    m, "assemble", side_effect=lambda tool: actual_assemble(tool, self.reader)
                ),
                contextlib.redirect_stdout(io.StringIO()),
            ):
                m.main()
                names = {p.name for p in output.iterdir()}
                self.assertEqual(
                    names,
                    {
                        m.FILENAME,
                        "01检查现有设计.txt",
                        "manifest.json",
                        ".gitattributes",
                        "README.md",
                    },
                )
                before = {p.name: p.read_bytes() for p in output.iterdir()}
                manifest = json.loads(before["manifest.json"])
                self.assertEqual(manifest["script"]["sha256"], sha(before[m.FILENAME]))
                self.assertEqual(manifest["command"]["sha256"], sha(before["01检查现有设计.txt"]))
                self.assertEqual(before[".gitattributes"], b"* -text\n")
                with self.assertRaisesRegex(ValueError, "REVIEW11_PROCESS_EXPORT_OUTPUT_EXISTS"):
                    m.main()
                self.assertEqual({p.name: p.read_bytes() for p in output.iterdir()}, before)


def main():
    report_path = HERE / "local-prepare-process-observation-validation.json"
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(PrepareProcessTests)
    result = unittest.TextTestRunner(stream=io.StringIO(), verbosity=2).run(suite)
    held = getattr(PrepareProcessTests, "held", {})
    fixed = getattr(PrepareProcessTests, "fixed", {})
    report = {
        "format": "ido-review11-local-prepare-process-observation-validation-v1",
        "status": "passed" if result.wasSuccessful() else "failed",
        "testsRun": result.testsRun,
        "failures": len(result.failures),
        "errors": len(result.errors),
        "skipped": len(result.skipped),
        "failedTests": [test.id().split(".")[-1] for test, _ in result.failures + result.errors],
        "testSource": {
            "bytes": Path(__file__).stat().st_size,
            "sha256": sha(Path(__file__).read_bytes()),
        },
        "heldToolSources": {
            path: {"bytes": len(raw), "sha256": sha(raw)} for path, raw in held.items()
        },
        "fixedGitSources": [
            {"commit": commit, "path": path, "bytes": len(raw), "sha256": sha(raw)}
            for (commit, path), raw in sorted(fixed.items())
        ],
        "testToolCommitIsSyntheticHeldReaderKey": True,
        "realCommittedExportPerformed": False,
        "actualFixedBaseSha256Verified": True,
        "entryMainExecuted": False,
        "serverAccessed": False,
        "databaseAccessed": False,
        "networkAccessed": False,
        "containerCreated": False,
        "businessRowsRead": False,
        "rolloutReady": False,
    }
    if "--report" in sys.argv:
        with report_path.open("xb") as stream:
            stream.write((json.dumps(report, sort_keys=True, indent=2) + "\n").encode())
    print(
        json.dumps(
            {
                k: report[k]
                for k in ("status", "testsRun", "failures", "errors", "skipped", "failedTests")
            },
            indent=2,
        )
    )
    return 0 if result.wasSuccessful() else 1


if __name__ == "__main__":
    raise SystemExit(main())
