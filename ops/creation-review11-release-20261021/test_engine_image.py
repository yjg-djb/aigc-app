"""Offline synthetic tree and real-code fake-provider checks; never a production image proof."""

import asyncio
import copy
import hashlib
import importlib.util
import io
import json
import os
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch


def load():
    path = Path(__file__).with_name("verify-engine-image.py")
    spec = importlib.util.spec_from_file_location("engine_image_proof", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


m = load()


def pin(raw):
    return {"bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}


def pins(raw):
    result = [pin(raw)]
    alternate = pin(raw.replace(b"\n", b"\r\n"))
    return result if alternate in result else result + [alternate]


class TreeFixture(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.old = {name: b"old = 1\n" for name in m.REPLACED}
        self.new = {name: b"new = 2\n" for name in m.REPLACED | {m.ADDED}}
        for index in range(155):
            name = f"app/inherited/module_{index}.py"
            self.old[name] = self.new[name] = b"inherited = 3\n"
        for name in m.SOURCE_POLICY["inheritedSourceOverrides"]:
            self.old[name] = self.new[name] = b"historical_source = 277\n"
        self.json = m.SOURCE_POLICY["lfOrCrlfTextExceptions"][0]
        self.old[self.json] = self.new[self.json] = b'{\n  "manifest_version": 1\n}\n'
        self.binary = "app/composition/fonts/synthetic.ttf"
        self.old[self.binary] = self.new[self.binary] = b"\0\x01\r\nsynthetic binary"
        files = {}
        for name, raw in self.new.items():
            overlay = name in m.REPLACED or name == m.ADDED
            text = name.endswith(".py") or name == self.json
            files[name] = {
                "parent": None if name == m.ADDED else pins(self.old[name]) if text else [pin(raw)],
                "successor": [pin(raw)] if overlay or not text else pins(raw),
                "lineEnding": "exact" if overlay or not text else "lf-or-crlf",
            }
        self.manifest = dict(
            format=m.FORMAT,
            sourceCommit=m.SOURCE,
            parentSourceCommit=m.PARENT_SOURCE,
            parentImage=m.PARENT_IMAGE,
            sourcePolicy=copy.deepcopy(m.SOURCE_POLICY),
            files=files,
        )
        self.patcher = patch.object(m, "MANIFEST", self.manifest)
        self.patcher.start()
        self.addCleanup(self.patcher.stop)

    def materialize(self, mode, crlf=False):
        for name, raw in (self.old if mode == "parent" else self.new).items():
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            text = name.endswith(".py") or name == self.json
            path.write_bytes(raw.replace(b"\n", b"\r\n") if crlf and text else raw)

    def test_parent_all_files_allow_only_declared_line_endings(self):
        self.materialize("parent", crlf=True)
        self.assertEqual(m.check_tree("parent", self.root), 165)
        (self.root / "app/inherited/module_154.py").write_bytes(b"inherited = 9\r\n")
        with self.assertRaisesRegex(m.ProofError, "FILE_CHANGED"):
            m.check_tree("parent", self.root)

    def test_successor_exact_overlay_and_inherited_variants(self):
        self.materialize("successor")
        path = self.root / "app/inherited/module_0.py"
        path.write_bytes(self.new["app/inherited/module_0.py"].replace(b"\n", b"\r\n"))
        self.assertEqual(m.check_tree("successor", self.root), 166)
        name = next(iter(m.REPLACED))
        (self.root / name).write_bytes(self.old[name])
        with self.assertRaisesRegex(m.ProofError, "FILE_CHANGED"):
            m.check_tree("successor", self.root)

    def test_new_overlay_cannot_be_crlf_even_if_sealed_pin_requests_it(self):
        self.materialize("successor")
        raw = self.new[m.ADDED].replace(b"\n", b"\r\n")
        (self.root / m.ADDED).write_bytes(raw)
        self.manifest["files"][m.ADDED]["successor"] = [pin(raw)]
        with self.assertRaisesRegex(m.ProofError, "OVERLAY_EOL"):
            m.check_tree("successor", self.root)

    def test_parent_new_module_and_unknown_bytecode_are_rejected_with_only_counts(self):
        self.materialize("parent")
        for name in (m.ADDED, "app/__pycache__/secret-name.cpython-312.pyc"):
            with self.subTest(name=name):
                path = self.root / name
                path.parent.mkdir(exist_ok=True, parents=True)
                path.write_bytes(b"PRIVATE-CONTENT")
                with self.assertRaises(m.ProofError) as caught:
                    m.check_tree("parent", self.root)
                self.assertEqual(str(caught.exception), "CREATION_REVIEW11_ENGINE_TREE_MEMBERSHIP")
                self.assertEqual(
                    caught.exception.counts,
                    dict(observedFiles=166, expectedFiles=165, unknownFiles=1, missingFiles=0),
                )
                self.assertNotIn("PRIVATE", str(caught.exception))
                path.unlink()

    def test_missing_inherited_and_binary_bytes_refused(self):
        self.materialize("successor")
        path = self.root / self.binary
        path.write_bytes(self.new[self.binary].replace(b"\r\n", b"\n"))
        with self.assertRaisesRegex(m.ProofError, "FILE_CHANGED"):
            m.check_tree("successor", self.root)
        path.unlink()
        with self.assertRaises(m.ProofError) as caught:
            m.check_tree("successor", self.root)
        self.assertEqual(caught.exception.counts["missingFiles"], 1)

    def test_symlink_broken_link_and_hardlink_refused(self):
        self.materialize("parent")
        path = self.root / m.ADDED
        os.symlink(self.root / "absent", path)
        with self.assertRaisesRegex(m.ProofError, "FILE_TYPE"):
            m.check_tree("parent", self.root)
        path.unlink()
        inherited = self.root / "app/inherited/module_0.py"
        os.link(inherited, self.root / "hardlink")
        with self.assertRaisesRegex(m.ProofError, "FILE_TYPE"):
            m.check_tree("parent", self.root)

    def test_root_and_parent_directory_symlinks_refused(self):
        self.materialize("parent")
        link = self.root / "root-link"
        os.symlink(self.root, link, target_is_directory=True)
        with self.assertRaisesRegex(m.ProofError, "ROOT"):
            m.check_tree("parent", link)
        path = self.root / "app/inherited"
        moved = self.root / "outside"
        path.rename(moved)
        os.symlink(moved, path, target_is_directory=True)
        with self.assertRaisesRegex(m.ProofError, "FILE_TYPE"):
            m.check_tree("parent", self.root)

    def test_manifest_identity_scope_path_types_and_inheritance_are_closed(self):
        original = copy.deepcopy(self.manifest)
        variants = []
        value = copy.deepcopy(original)
        value["sourceCommit"] = "a" * 40
        variants.append(value)
        value = copy.deepcopy(original)
        value["files"].pop(m.ADDED)
        variants.append(value)
        value = copy.deepcopy(original)
        value["files"]["app/../escape.py"] = value["files"].pop(m.ADDED)
        variants.append(value)
        value = copy.deepcopy(original)
        value["files"][self.binary]["lineEnding"] = "lf-or-crlf"
        variants.append(value)
        value = copy.deepcopy(original)
        value["files"]["app/inherited/module_0.py"]["successor"] = [pin(b"drift")]
        variants.append(value)
        value = copy.deepcopy(original)
        value["files"][m.ADDED]["parent"] = [pin(b"present")]
        variants.append(value)
        value = copy.deepcopy(original)
        value["files"][m.ADDED]["successor"][0]["bytes"] = True
        variants.append(value)
        for value in variants:
            with (
                self.subTest(value=list(value)),
                patch.object(m, "MANIFEST", value),
                self.assertRaises(m.ProofError),
            ):
                m.sealed_files()

    def test_source_policy_is_exact_and_cannot_enable_unreleased_media(self):
        variants = []
        for key, value in (
            ("kind", "git-tree"),
            ("expectedAbsentBoth", []),
            ("inheritedSourceOverrides", {"app/main.py": m.SOURCE}),
            ("lfOrCrlfTextExceptions", [self.json, "app/other.json"]),
            ("extra", True),
        ):
            policy = copy.deepcopy(m.SOURCE_POLICY)
            policy[key] = value
            variants.append(policy)
        variants.extend([None, []])
        for policy in variants:
            with self.subTest(policy=policy), patch.dict(self.manifest, sourcePolicy=policy):
                with self.assertRaisesRegex(m.ProofError, "SOURCE_POLICY"):
                    m.sealed_files()
        for name in m.SOURCE_POLICY["expectedAbsentBoth"]:
            value = copy.deepcopy(self.manifest)
            value["files"][name] = value["files"].pop("app/inherited/module_0.py")
            with patch.object(m, "MANIFEST", value):
                with self.assertRaisesRegex(m.ProofError, "DEFERRED_SCOPE"):
                    m.sealed_files()

    def test_deferred_media_presence_refused_in_both_modes(self):
        for mode in ("parent", "successor"):
            self.materialize(mode)
            for name in m.SOURCE_POLICY["expectedAbsentBoth"]:
                path = self.root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(b"not_authorized = True\n")
                with self.subTest(mode=mode, name=name), self.assertRaises(m.ProofError) as caught:
                    m.check_tree(mode, self.root)
                self.assertEqual(caught.exception.counts["unknownFiles"], 1)
                self.assertEqual(caught.exception.counts["missingFiles"], 0)
                path.unlink()

    def test_historical_overrides_are_required_and_cannot_be_updated(self):
        self.materialize("successor")
        for name in m.SOURCE_POLICY["inheritedSourceOverrides"]:
            with self.subTest(name=name):
                path = self.root / name
                path.write_bytes(b"candidate_media_source = 631\n")
                with self.assertRaisesRegex(m.ProofError, "FILE_CHANGED"):
                    m.check_tree("successor", self.root)
                path.write_bytes(self.new[name])
                value = copy.deepcopy(self.manifest)
                value["files"][name]["successor"] = [pin(b"candidate_media_source = 631\n")]
                with patch.object(m, "MANIFEST", value):
                    with self.assertRaisesRegex(m.ProofError, "INHERITED_PIN"):
                        m.sealed_files()
                value = copy.deepcopy(self.manifest)
                value["files"]["app/unreviewed.py"] = value["files"].pop(name)
                with patch.object(m, "MANIFEST", value):
                    with self.assertRaisesRegex(m.ProofError, "FILE_SCOPE"):
                        m.sealed_files()

    def test_only_fixed_json_path_can_allow_line_ending_variants(self):
        self.materialize("successor")
        path = self.root / self.json
        path.write_bytes(self.new[self.json].replace(b"\n", b"\r\n"))
        self.assertEqual(m.check_tree("successor", self.root), 166)
        path.write_bytes(b'{"manifest_version": 2}\r\n')
        with self.assertRaisesRegex(m.ProofError, "FILE_CHANGED"):
            m.check_tree("successor", self.root)
        value = copy.deepcopy(self.manifest)
        value["files"]["app/arbitrary.json"] = value["files"].pop("app/inherited/module_0.py")
        with patch.object(m, "MANIFEST", value):
            with self.assertRaisesRegex(m.ProofError, "TEXT_PIN"):
                m.sealed_files()
        value = copy.deepcopy(self.manifest)
        value["files"][self.json]["successor"] = [pin(b'{"manifest_version": 2}\n')]
        with patch.object(m, "MANIFEST", value):
            with self.assertRaisesRegex(m.ProofError, "INHERITED_PIN"):
                m.sealed_files()

    def test_expected_receipt_is_pure_and_copies_mutable_fields(self):
        with (
            patch.object(m, "dependency_versions", side_effect=AssertionError("metadata called")),
            patch.object(m, "check_tree", side_effect=AssertionError("filesystem called")),
            patch.object(m, "semantic_smoke", side_effect=AssertionError("app called")),
        ):
            parent = m.expected_receipt("parent")
            successor = m.expected_receipt("successor")
        self.assertEqual(parent["filesVerified"], 165)
        self.assertFalse(parent["semanticSmoke"])
        self.assertEqual(successor["filesVerified"], 166)
        self.assertTrue(successor["semanticSmoke"])
        self.assertFalse(successor["rolloutReady"])
        self.assertEqual(parent["inheritedFiles"], 159)
        self.assertEqual(parent["sourceScope"], "reviewed-overlay-on-historical-runtime")
        self.assertEqual(parent["sourcePolicy"], m.SOURCE_POLICY)
        successor["sourcePolicy"]["expectedAbsentBoth"].clear()
        successor["sourcePolicy"]["inheritedSourceOverrides"]["app/main.py"] = "bad"
        self.assertEqual(m.expected_receipt("successor")["sourcePolicy"], m.SOURCE_POLICY)
        successor["dependencyVersions"]["python"] = "bad"
        successor["smokeChecks"]["hardReviewGates"] = False
        self.assertEqual(m.expected_receipt("successor")["dependencyVersions"], m.DEPENDENCIES)
        self.assertTrue(m.expected_receipt("successor")["smokeChecks"]["hardReviewGates"])

    def test_bad_tree_never_reads_dependencies_or_runs_smoke(self):
        self.materialize("successor")
        (self.root / m.ADDED).unlink()
        with (
            patch.object(m, "dependency_versions") as deps,
            patch.object(m, "semantic_smoke") as smoke,
        ):
            with self.assertRaises(m.ProofError):
                m.verify("successor", self.root)
            deps.assert_not_called()
            smoke.assert_not_called()

    def test_actual_receipt_matches_interface_and_rechecks_after_smoke(self):
        self.materialize("successor")
        with (
            patch.object(m, "dependency_versions", return_value=dict(m.DEPENDENCIES)),
            patch.object(m, "semantic_smoke", return_value=dict(m.SMOKE_CHECKS)),
        ):
            self.assertEqual(m.verify("successor", self.root), m.expected_receipt("successor"))

        def dirty_smoke():
            (self.root / "app/inherited/module_0.py").write_bytes(b"changed")
            return dict(m.SMOKE_CHECKS)

        with (
            patch.object(m, "dependency_versions", return_value=dict(m.DEPENDENCIES)),
            patch.object(m, "semantic_smoke", side_effect=dirty_smoke),
            self.assertRaisesRegex(m.ProofError, "FILE_CHANGED"),
        ):
            m.verify("successor", self.root)


class RuntimeTests(unittest.TestCase):
    def test_dependency_pins_are_exact_and_missing_package_closed(self):
        for value in (
            dict(m.DEPENDENCIES),
            {**m.DEPENDENCIES, "Pillow": "12.2.0"},
            {**m.DEPENDENCIES, "python": "3.12.15"},
        ):
            with (
                self.subTest(value=value),
                patch.object(m.platform, "python_version", return_value=value["python"]),
                patch.object(
                    m.importlib.metadata,
                    "version",
                    side_effect=lambda name, values=value: values[name],
                ),
            ):
                if value == m.DEPENDENCIES:
                    self.assertEqual(m.dependency_versions(), value)
                else:
                    with self.assertRaisesRegex(m.ProofError, "DEPENDENCY_VERSION"):
                        m.dependency_versions()
        with (
            patch.object(
                m.importlib.metadata,
                "version",
                side_effect=m.importlib.metadata.PackageNotFoundError("private-package"),
            ),
            self.assertRaisesRegex(m.ProofError, "DEPENDENCY_MISSING"),
        ):
            m.dependency_versions()

    def test_cli_hides_all_raw_errors_and_model_prints(self):
        def failure(mode):
            print("PRIVATE-OUTPUT")
            raise PermissionError("PRIVATE-PATH")

        output = io.StringIO()
        with (
            patch.object(m.sys, "argv", ["-", "successor"]),
            patch.object(m, "verify", side_effect=failure),
            redirect_stdout(output),
        ):
            self.assertEqual(m.main(), 1)
        raw = output.getvalue()
        self.assertNotIn("PRIVATE", raw)
        self.assertEqual(json.loads(raw)["code"], "CREATION_REVIEW11_ENGINE_CHECK_FAILED")
        self.assertFalse(json.loads(raw)["rolloutReady"])

    def test_real_source_smoke_uses_synthetic_providers_and_no_network(self):
        # Docker mounts an independently exported fixed-Git 165/166-file fixture and uses
        # its successor on PYTHONPATH. This proves source behavior, not a production image.
        fixture = Path("/committed")
        manifest = json.loads((fixture / "manifest.json").read_bytes())
        self.assertEqual(manifest["sourceCommit"], m.SOURCE)
        with (
            patch.object(m, "MANIFEST", manifest),
            patch("socket.create_connection", side_effect=AssertionError("network")),
            patch("socket.getaddrinfo", side_effect=AssertionError("DNS")),
            patch(
                "httpx.AsyncHTTPTransport.handle_async_request",
                side_effect=AssertionError("real HTTP"),
            ),
            patch("httpx.HTTPTransport.handle_request", side_effect=AssertionError("real HTTP")),
        ):
            self.assertEqual(m.check_tree("parent", fixture / "parent"), 165)
            self.assertEqual(m.check_tree("successor", fixture / "successor"), 166)
            self.assertEqual(m.semantic_smoke(), m.SMOKE_CHECKS)
            self.assertEqual(m.check_tree("successor", fixture / "successor"), 166)

    def test_quality_smoke_detects_a_broken_real_context_hook(self):
        from app.agents import image

        original = image.design_quality_context

        def broken(*args, **kwargs):
            return {**original(*args, **kwargs), "category": "incorrect"}

        with (
            patch.object(image, "design_quality_context", side_effect=broken),
            self.assertRaisesRegex(m.ProofError, "SMOKE_QUALITY_CONTEXT"),
        ):
            asyncio.run(m.quality_smoke())

    def test_process_smoke_detects_silently_weakened_color_validation(self):
        # Load consumers before patching; an import-time `from` must not retain the test mock.
        importlib.import_module("app.agents.image_composition")
        with (
            patch("app.composition.render.validate_artwork_colors", return_value=1),
            self.assertRaisesRegex(m.ProofError, "SMOKE_EXPECTED_REFUSAL"),
        ):
            m.process_smoke()


if __name__ == "__main__":
    unittest.main()
