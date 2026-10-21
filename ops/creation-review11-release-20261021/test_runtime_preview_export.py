"""Offline synthetic exporter checks; no private runtime, Docker, database or services.

Fixture pins replace module constants only inside each fresh test module. Production
source checks remain unchanged; these tests do not claim a real committed export.
"""

import ast
import copy
import io
import json
import tarfile
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import patch

PATH = Path(__file__).with_name("prepare-runtime-preview.py")
SOURCE = PATH.read_bytes()
TOOL = "a" * 40


def load():
    module = types.ModuleType("runtime_preview_export_under_test")
    module.__file__ = str(PATH)
    exec(compile(SOURCE, str(PATH), "exec"), module.__dict__)
    return module


def packed(entries):
    stream = io.BytesIO()
    with tarfile.open(fileobj=stream, mode="w:gz") as archive:
        for name, raw, kind in entries:
            entry = tarfile.TarInfo(name)
            entry.type = kind
            entry.size = len(raw) if kind == tarfile.REGTYPE else 0
            if kind == tarfile.SYMTYPE:
                entry.linkname = "elsewhere"
            archive.addfile(entry, io.BytesIO(raw) if entry.isfile() else None)
    return stream.getvalue()


class Repo:
    def __init__(self):
        self.data = {}
        self.reads = []

    def blob(self, commit, name):
        self.reads.append((commit, name))
        return self.data[(commit, name)]

    def resolve(self, commit):
        if commit != TOOL:
            raise ValueError("synthetic commit refused")
        return commit


class Fixture:
    def __init__(self, module):
        self.m = module
        self.repo = Repo()
        self.inputs = {
            "sourceCommit": module.SOURCE,
            "toolCommit": module.IMAGE_TOOL,
            "api": {"successorProof": {"status": "synthetic-api-proof", "files": 586}},
            "agent": {
                "successorProof": {
                    "status": "synthetic-engine-proof",
                    "files": 166,
                    "sourcePolicy": {"kind": "synthetic-reviewed-policy"},
                },
                "parentProof": {"status": "synthetic-parent-proof", "files": 165},
            },
        }
        self.receipt = {
            "sourceCommit": module.SOURCE,
            "toolCommit": module.IMAGE_TOOL,
            "apiImage": module.API_IMAGE,
            "agentImage": module.AGENT_IMAGE,
            "apiProof": copy.deepcopy(self.inputs["api"]["successorProof"]),
            "agentProof": copy.deepcopy(self.inputs["agent"]["successorProof"]),
            "engineFullParentProof": copy.deepcopy(self.inputs["agent"]["parentProof"]),
            "status": "creation-review11-images-built-not-deployed",
            "imagesBuilt": 2,
            "servicesChanged": False,
            "rolloutReady": False,
        }
        self.web = b"synthetic fixed web archive bytes"
        self.repo.data[(TOOL, module.HERE + "prepare-runtime-preview.py")] = SOURCE
        self.repo.data[(TOOL, module.HERE + "derive-runtime.py")] = b"VALUE = 1\n"
        self.repo.data[(TOOL, module.HERE + "runtime-preview.py")] = (
            b"DERIVATION_SOURCE = None\nSPEC = None\nEXPECTED_RECEIPT = None\n"
        )
        self.repo.data[(module.WEB_DELIVERY, module.WEB_ARCHIVE)] = self.web
        module.WEB_PIN = module.pin(self.web)
        self.refresh()

    def refresh(self, members=None):
        m = self.m
        inputs_raw = m.canonical(self.inputs)
        m.INPUTS_SHA = m.pin(inputs_raw)["sha256"]
        archive = packed(members or [("context/inputs.json", inputs_raw, tarfile.REGTYPE)])
        m.IMAGE_PIN = m.pin(archive)
        self.repo.data[(m.IMAGE_DELIVERY, m.IMAGE_ARCHIVE)] = archive
        m.RECEIPT_SHA = m.pin(m.canonical(self.receipt))["sha256"]
        observation = {"receipt": self.receipt, "canonicalReceiptSha256": m.RECEIPT_SHA}
        raw = m.canonical(observation)
        m.OBSERVATION_PIN = m.pin(raw)
        self.repo.data[(m.OBSERVATION_COMMIT, m.HERE + "observed-image-receipt.json")] = raw


class PreviewExportTests(unittest.TestCase):
    def fixture(self):
        m = load()
        return m, Fixture(m)

    def test_evidence_binds_independent_source_tool_and_three_proofs(self):
        m, f = self.fixture()
        spec, receipt = m.evidence(f.repo)
        self.assertEqual(spec["sourceCommit"], m.SOURCE)
        self.assertEqual(spec["imageToolCommit"], m.IMAGE_TOOL)
        self.assertNotEqual(spec["sourceCommit"], TOOL)
        self.assertEqual(spec["imageInputsSha256"], m.INPUTS_SHA)
        self.assertEqual(spec["imageReceiptSha256"], m.RECEIPT_SHA)
        self.assertEqual(spec["engineSourcePolicy"], receipt["agentProof"]["sourcePolicy"])
        self.assertEqual(len(f.repo.reads), 2)

    def test_whole_observation_and_archive_bytes_are_pinned(self):
        for target in ("observation", "archive"):
            with self.subTest(target=target):
                m, f = self.fixture()
                key = (
                    (m.OBSERVATION_COMMIT, m.HERE + "observed-image-receipt.json")
                    if target == "observation"
                    else (m.IMAGE_DELIVERY, m.IMAGE_ARCHIVE)
                )
                f.repo.data[key] += b" "
                with self.assertRaisesRegex(ValueError, "RUNTIME_PREVIEW_SOURCE_CHANGED"):
                    m.evidence(f.repo)

    def test_canonical_receipt_digest_is_checked_after_observation_pin(self):
        m, f = self.fixture()
        key = (m.OBSERVATION_COMMIT, m.HERE + "observed-image-receipt.json")
        observation = json.loads(f.repo.data[key])
        observation["receipt"]["apiImage"] = "sha256:" + "0" * 64
        f.repo.data[key] = m.canonical(observation)
        m.OBSERVATION_PIN = m.pin(f.repo.data[key])
        with self.assertRaisesRegex(ValueError, "RUNTIME_PREVIEW_RECEIPT_CHANGED"):
            m.evidence(f.repo)

    def test_observation_declared_receipt_digest_cannot_drift(self):
        m, f = self.fixture()
        key = (m.OBSERVATION_COMMIT, m.HERE + "observed-image-receipt.json")
        observation = json.loads(f.repo.data[key])
        observation["canonicalReceiptSha256"] = "0" * 64
        f.repo.data[key] = m.canonical(observation)
        m.OBSERVATION_PIN = m.pin(f.repo.data[key])
        with self.assertRaisesRegex(ValueError, "RUNTIME_PREVIEW_RECEIPT_CHANGED"):
            m.evidence(f.repo)

    def test_all_three_proofs_require_exact_equal_input_contracts(self):
        for field in ("apiProof", "agentProof", "engineFullParentProof"):
            with self.subTest(field=field):
                m, f = self.fixture()
                f.receipt[field]["unreviewed"] = True
                f.refresh()
                with self.assertRaisesRegex(ValueError, "RUNTIME_PREVIEW_EVIDENCE_SCOPE"):
                    m.evidence(f.repo)

    def test_receipt_identity_images_and_not_deployed_scope_cannot_drift(self):
        mutations = {
            "sourceCommit": "b" * 40,
            "toolCommit": "b" * 40,
            "apiImage": "sha256:" + "0" * 64,
            "agentImage": "sha256:" + "0" * 64,
            "status": "creation-review11-deployed",
            "imagesBuilt": 1,
            "servicesChanged": 0,
            "rolloutReady": True,
        }
        for key, value in mutations.items():
            with self.subTest(key=key):
                m, f = self.fixture()
                f.receipt[key] = value
                f.refresh()
                with self.assertRaisesRegex(ValueError, "RUNTIME_PREVIEW_EVIDENCE_SCOPE"):
                    m.evidence(f.repo)

    def test_inputs_source_and_tool_cannot_drift(self):
        for key in ("sourceCommit", "toolCommit"):
            with self.subTest(key=key):
                m, f = self.fixture()
                f.inputs[key] = "b" * 40
                f.refresh()
                with self.assertRaisesRegex(ValueError, "RUNTIME_PREVIEW_EVIDENCE_SCOPE"):
                    m.evidence(f.repo)

    def test_inputs_member_is_unique_regular_and_exact_bytes(self):
        for kind in ("missing", "duplicate", "symlink", "changed"):
            with self.subTest(kind=kind):
                m, f = self.fixture()
                raw = m.canonical(f.inputs)
                members = [("context/inputs.json", raw, tarfile.REGTYPE)]
                if kind == "missing":
                    members = [("other.json", raw, tarfile.REGTYPE)]
                elif kind == "duplicate":
                    members *= 2
                elif kind == "symlink":
                    members = [("context/inputs.json", b"", tarfile.SYMTYPE)]
                else:
                    members = [("context/inputs.json", raw + b" ", tarfile.REGTYPE)]
                f.refresh(members)
                code = "INPUTS_CHANGED" if kind == "changed" else "INPUTS_MEMBER"
                with self.assertRaisesRegex(ValueError, "RUNTIME_PREVIEW_" + code):
                    m.evidence(f.repo)

    def test_seal_embeds_literals_without_executing_them(self):
        m = load()
        value = "'\nraise RuntimeError('must remain a string')\n#"
        result = m.seal(b"SPEC = None\n", {"SPEC": value})
        namespace = {}
        exec(compile(result, "synthetic-seal", "exec"), namespace)
        self.assertEqual(namespace["SPEC"], value)

    def test_seal_refuses_missing_repeated_shadowed_or_non_assignment_marker(self):
        examples = (
            (b"OTHER = None\n", "MARKER"),
            (b"SPEC = None\nSPEC = None\n", "MARKER"),
            (b"SPEC = None\nSPEC = {}\n", "VALUE"),
            (b"# SPEC = None\n", "MARKER"),
            (b"def hidden():\n    SPEC = None\n", "MARKER"),
        )
        m = load()
        for raw, code in examples:
            with self.subTest(raw=raw):
                with self.assertRaisesRegex(ValueError, "RUNTIME_PREVIEW_SEAL_" + code):
                    m.seal(raw, {"SPEC": {"synthetic": 1}})
        with self.assertRaises(SyntaxError):
            m.seal(b"SPEC = None\nif:\n", {"SPEC": {}})

    def test_assemble_is_reproducible_and_keeps_all_release_checks_false(self):
        m, f = self.fixture()
        first, report = m.assemble(f.repo, TOOL)
        second, second_report = m.assemble(f.repo, TOOL)
        self.assertEqual(first, second)
        self.assertEqual(report, second_report)
        self.assertEqual(
            set(first),
            {m.FILENAME, m.WEB_FILENAME, "01只读预览运行目录.txt", "runtime-preview-handoff.json"},
        )
        self.assertEqual(first[m.WEB_FILENAME], f.web)
        for key in (
            "completeDeploymentPreflight",
            "serverExecuted",
            "servicesChanged",
            "rolloutReady",
        ):
            self.assertIs(report[key], False)
        for key in ("databaseWrites", "mobileBuilds", "paidCalls"):
            self.assertEqual(report[key], 0)
        for name, expected in report["files"].items():
            self.assertEqual(m.pin(first[name]), expected)
        sealed = ast.parse(first[m.FILENAME])
        values = {n.targets[0].id: ast.literal_eval(n.value) for n in sealed.body}
        self.assertEqual(values["EXPECTED_RECEIPT"], f.receipt)
        self.assertEqual(values["SPEC"], report["spec"])
        self.assertEqual(values["DERIVATION_SOURCE"], "VALUE = 1\n")
        self.assertEqual(
            {c for c, _ in f.repo.reads},
            {
                TOOL,
                m.OBSERVATION_COMMIT,
                m.IMAGE_DELIVERY,
                m.WEB_DELIVERY,
            },
        )

    def test_actual_preview_and_deriver_compose_without_replacing_embedded_spec_marker(self):
        m, f = self.fixture()
        derive = PATH.with_name("derive-runtime.py").read_bytes()
        preview = PATH.with_name("runtime-preview.py").read_bytes()
        self.assertIn(b"\nSPEC = None\n", derive)
        self.assertIn(b"\nDERIVATION_SOURCE = None\n", preview)
        self.assertIn(b"\nSPEC = None\n", preview)
        self.assertIn(b"\nEXPECTED_RECEIPT = None\n", preview)
        f.repo.data[(TOOL, m.HERE + "derive-runtime.py")] = derive
        f.repo.data[(TOOL, m.HERE + "runtime-preview.py")] = preview
        files, report = m.assemble(f.repo, TOOL)
        tree = ast.parse(files[m.FILENAME])
        wanted = {"DERIVATION_SOURCE", "SPEC", "EXPECTED_RECEIPT"}
        assigned = {
            node.targets[0].id: ast.literal_eval(node.value)
            for node in tree.body
            if isinstance(node, ast.Assign)
            and len(node.targets) == 1
            and isinstance(node.targets[0], ast.Name)
            and node.targets[0].id in wanted
        }
        self.assertEqual(set(assigned), wanted)
        self.assertEqual(assigned["DERIVATION_SOURCE"], derive.decode("utf-8"))
        self.assertEqual(assigned["SPEC"], report["spec"])
        self.assertEqual(assigned["EXPECTED_RECEIPT"], f.receipt)
        self.assertIn("\nSPEC = None\n", assigned["DERIVATION_SOURCE"])
        self.assertIs(report["serverExecuted"], False)
        self.assertIs(report["rolloutReady"], False)
        # Parsing/compilation only: never execute the actual preview or deriver.
        compile(tree, "actual-composition-sealed-preview", "exec")

    def test_assemble_refuses_uncommitted_self_invalid_tool_and_web_drift(self):
        m, f = self.fixture()
        with self.assertRaisesRegex(ValueError, "RUNTIME_PREVIEW_COMMIT"):
            m.assemble(f.repo, "HEAD")
        self.assertEqual(f.repo.reads, [])
        f.repo.data[(TOOL, m.HERE + "prepare-runtime-preview.py")] += b"\n"
        with self.assertRaisesRegex(ValueError, "RUNTIME_PREVIEW_PREPARER_NOT_COMMITTED"):
            m.assemble(f.repo, TOOL)
        m, f = self.fixture()
        f.repo.data[(m.WEB_DELIVERY, m.WEB_ARCHIVE)] += b"altered"
        with self.assertRaisesRegex(ValueError, "RUNTIME_PREVIEW_SOURCE_CHANGED"):
            m.assemble(f.repo, TOOL)

    def test_assemble_refuses_invalid_deriver_before_emitting_files(self):
        m, f = self.fixture()
        f.repo.data[(TOOL, m.HERE + "derive-runtime.py")] = b"if:\n"
        with self.assertRaises(SyntaxError):
            m.assemble(f.repo, TOOL)

    def test_command_checks_descriptor_size_digest_then_compiles_same_raw(self):
        m = load()
        raw = b"SYNTHETIC = True\n"
        command = m.command(raw).decode()
        self.assertIn("sudo -n /usr/bin/python3 -I -B -", command)
        self.assertIn("os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC", command)
        self.assertIn("stat.S_ISREG(info.st_mode)", command)
        self.assertIn("info.st_nlink!=1", command)
        self.assertIn(f"info.st_size!={len(raw)}", command)
        self.assertIn(f"stream.read({len(raw) + 1})", command)
        self.assertIn(m.pin(raw)["sha256"], command)
        python = "\n".join(command.splitlines()[2:-1])
        tree = ast.parse(python)
        exec_calls = [
            n
            for n in ast.walk(tree)
            if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id == "exec"
        ]
        self.assertEqual(len(exec_calls), 1)
        compiled = exec_calls[0].args[0]
        self.assertEqual(compiled.func.id, "compile")
        self.assertEqual(compiled.args[0].id, "raw")
        self.assertGreater(command.index("exec(compile(raw"), command.index("hashlib.sha256(raw)"))
        for forbidden in ("docker ", "systemctl ", "curl ", "wget ", "pip ", "prune("):
            self.assertNotIn(forbidden, command)

    def test_export_new_directory_only_and_keeps_existing_output_unchanged(self):
        m, f = self.fixture()
        with (
            tempfile.TemporaryDirectory() as temporary,
            patch.object(m, "Repository", return_value=f.repo),
        ):
            destination = Path(temporary) / "new-output"
            report = m.export(TOOL, destination)
            self.assertFalse(report["rolloutReady"])
            before = {p.name: p.read_bytes() for p in destination.iterdir()}
            with self.assertRaisesRegex(ValueError, "RUNTIME_PREVIEW_OUTPUT_EXISTS"):
                m.export(TOOL, destination)
            self.assertEqual(before, {p.name: p.read_bytes() for p in destination.iterdir()})
            missing_parent = Path(temporary) / "missing" / "output"
            with self.assertRaisesRegex(ValueError, "RUNTIME_PREVIEW_OUTPUT_PARENT"):
                m.export(TOOL, missing_parent)
            self.assertFalse(missing_parent.exists())

    def test_export_refuses_symlink_destination_and_ancestor(self):
        m, f = self.fixture()
        with (
            tempfile.TemporaryDirectory() as temporary,
            patch.object(m, "Repository", return_value=f.repo),
        ):
            root = Path(temporary)
            target = root / "target"
            target.mkdir()
            link = root / "link"
            link.symlink_to(target, target_is_directory=True)
            with self.assertRaisesRegex(ValueError, "RUNTIME_PREVIEW_OUTPUT_EXISTS"):
                m.export(TOOL, link)
            with self.assertRaisesRegex(ValueError, "RUNTIME_PREVIEW_OUTPUT_PARENT"):
                m.export(TOOL, link / "output")
            self.assertEqual(list(target.iterdir()), [])
            dangling = root / "dangling"
            dangling.symlink_to(root / "nonexistent", target_is_directory=True)
            with self.assertRaisesRegex(ValueError, "RUNTIME_PREVIEW_OUTPUT_EXISTS"):
                m.export(TOOL, dangling)


if __name__ == "__main__":
    unittest.main()
