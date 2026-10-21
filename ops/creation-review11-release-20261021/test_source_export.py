"""Offline synthetic export fixtures: no build, network, image or runtime inspection."""

import copy
import gzip
import hashlib
import importlib.util
import io
import json
import os
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch


def load(name, filename):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(filename))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


m = load("source_export", "prepare-sources.py")
p = load("source_policy", "source-inventory.py")
TOOL = "a" * 40


def web_fixture():
    result = {
        "package.json": m.canonical(
            {
                "dependencies": {"vite": "fixed", "tailwindcss": "fixed"},
                "peerDependencies": {"react": "fixed"},
            }
        ),
        "pnpm-lock.yaml": b"fixed lock\n",
        "pnpm-workspace.yaml": b"fixed workspace policy\n",
        "management.html": b'<script type="module" src="/src/management.tsx"></script>',
        "vite.config.ts": b"import path from 'path'; import {defineConfig} from 'vite';\n"
        b"// envDir: false publicDir: false base: '/manage/'\n"
        b"// '@': path.resolve(__dirname, './src')\n",
        "postcss.config.mjs": b"/* import absent from 'not-a-real-package'; */ export default {};",
        m.BUILDER: b"import {join} from 'node:path';\n"
        b"// MANAGEMENT_WEB_BUILD: '1' mode: 'management-staging'\n"
        b"// process.chdir(source) configFile: join(source, 'vite.config.ts')\n"
        b"await import(pathToFileURL(join(source, 'scripts/verify-bundle-budget.mjs')).href);",
        "scripts/verify-bundle-budget.mjs": b"export const budget = 1;\n",
        "src/management.tsx": b"import React from 'react';\n"
        b"import './styles/tailwind.css';\n"
        b"export {Editor} from '@/app/features/merchant/DesignZoneEditor';\n"
        b"const lazy = import('./lazy');\n",
        "src/lazy.ts": b"export default 1;\n",
        "src/styles/tailwind.css": b"@import 'tailwindcss' source(none);\n"
        b"@source '../**/*.{js,ts,jsx,tsx}';\n"
        b"@import 'https://fonts.googleapis.com/css2?family=Inter';\n",
        "src/app/features/merchant/DesignZoneEditor.tsx": b"export const Editor = 'new';\n",
        "src/app/features/merchant/designZones.ts": b"export const zones = 'new';\n",
        "src/app/features/merchant/manufacturingPresets.ts": b"export const presets = 'new';\n",
        "src/tailwind-only.tsx": b"export const className = 'grid-cols-9';\n",
    }
    for name in (
        "tsconfig.json",
        "tsconfig.app.json",
        "tsconfig.node.json",
        "tsconfig.server.json",
    ):
        result[name] = b"{}\n"
    return result


def tree(files):
    return {
        name: {"mode": "100644", "kind": "blob", "gitObject": hashlib.sha1(raw).hexdigest()}
        for name, raw in files.items()
    }


class SyntheticRepository:
    """Small synthetic web, real domain counts; no real Git or working-tree source reads."""

    policy = p
    policy_raw = b"reviewed synthetic policy\n"

    def __init__(self):
        current = web_fixture()
        current.update({name: b"new API\n" for name in p.API_FILES})
        current.update({f"server/unchanged/{n}.ts": b"unchanged\n" for n in range(584)})
        current.update({name: b"new engine\n" for name in p.ENGINE_FILES})
        current.update({m.ENGINE + f"app/unchanged/{n}.py": b"inherited\n" for n in range(161)})
        current.update({name: b"fixed toolchain\n" for name in m.ENGINE_REQUIRED_TOOLCHAIN})
        before = copy.deepcopy(current)
        for changes in (p.API_FILES, p.ENGINE_FILES, p.WEB_FILES):
            for name, status in changes.items():
                if status == "added":
                    del before[name]
                else:
                    before[name] = b"old\n"
        self.snapshots = {
            m.SOURCE: current,
            TOOL: {
                m.HERE + "prepare-sources.py": Path(m.__file__).read_bytes(),
                m.HERE + "source-inventory.py": self.policy_raw,
            },
        }
        for parent in (p.API_PARENT_COMMIT, p.ENGINE_PARENT_COMMIT, p.WEB_PARENT_COMMIT):
            self.snapshots[parent] = copy.deepcopy(before)
        self.observed = {
            "format": "ido-review11-observed-parent-baseline-v1",
            "rolloutReady": False,
            "observed": {
                "status": "creation-review11-parent-baseline-confirmed",
                "candidateCommit": m.SOURCE,
                "runtimeAndCodeVerified": True,
                "apiParentProofMatched": True,
                "agentParentProofMatched": True,
                "images": {"api": {"image": m.API_IMAGE}, "agent": {"image": m.ENGINE_IMAGE}},
                "retention": {"maintenanceScriptContentVerified": True},
                "rolloutReady": False,
                "collectedAt": "synthetic-time",
                "baselineScope": "synthetic-observation",
                "runtime": {"servedWebManifestSha256": "b" * 64},
            },
        }
        self.inventory = {
            "sourceCommit": m.SOURCE,
            "currentLiveVerified": False,
            "databaseSchemaChanges": 0,
            "dependencyChanges": 0,
            "paymentChanges": 0,
            "api": {"parentCommit": p.API_PARENT_COMMIT, "fileCount": 586},
            "engine": {"parentCommit": p.ENGINE_PARENT_COMMIT, "fileCount": 168},
            "web": {"baseline": {"manifestSha256": "b" * 64}},
        }
        self.refresh_evidence()

    def refresh_evidence(self):
        self.snapshots[m.OBSERVATION_COMMIT] = {m.OBSERVATION_PATH: m.canonical(self.observed)}
        self.snapshots[m.INVENTORY_COMMIT] = {m.INVENTORY_PATH: m.canonical(self.inventory)}

    def resolve(self, value):
        if value not in self.snapshots:
            raise ValueError("synthetic commit missing")
        return value

    def tree(self, commit):
        return tree(self.snapshots[commit])

    def files(self, commit, paths):
        return m.select(self.snapshots[commit], paths)

    def blob(self, commit, name):
        return self.snapshots[commit][name]


class ExportTests(unittest.TestCase):
    def setUp(self):
        self.repo = SyntheticRepository()
        self.repin()

    def repin(self):
        self.repo.refresh_evidence()
        for name, commit, path in (
            ("OBSERVATION_PIN", m.OBSERVATION_COMMIT, m.OBSERVATION_PATH),
            ("INVENTORY_PIN", m.INVENTORY_COMMIT, m.INVENTORY_PATH),
        ):
            patcher = patch.object(m, name, m.pin(self.repo.blob(commit, path)))
            patcher.start()
            self.addCleanup(patcher.stop)

    def assemble(self):
        return m.assemble(self.repo, TOOL)

    def test_full_export_has_exact_payload_and_evidence_boundaries(self):
        contents, manifest = self.assemble()
        self.assertEqual(manifest["sourceCounts"], {"api": 586, "engine": 168, "web": 19})
        self.assertEqual(manifest["payloadCounts"], {"api": 2, "engine": 7})
        self.assertEqual(manifest["newImages"], {"api": None, "engine": None})
        self.assertFalse(manifest["rolloutReady"])
        self.assertFalse(manifest["newImageProofsVerified"])
        self.assertFalse(manifest["webBuilt"])
        self.assertEqual(manifest["imagesBuilt"], 0)
        self.assertEqual(manifest["databaseOperations"], 0)
        self.assertEqual(
            manifest["engineToolchain"]["files"], {"pyproject.toml": m.pin(b"fixed toolchain\n")}
        )
        self.assertEqual(
            manifest["engineToolchain"]["absentInCandidateAndParent"], ["uv.lock", "Dockerfile"]
        )
        self.assertFalse(manifest["engineToolchain"]["dependencyInstallationVerified"])
        self.assertFalse(manifest["engineToolchain"]["imageBuildRecipeVerified"])
        self.assertEqual(
            [name for name in contents if name.startswith("engine/toolchain/")],
            ["engine/toolchain/pyproject.toml"],
        )
        self.assertEqual(
            contents["evidence/source-inventory.original.json"],
            self.repo.blob(m.INVENTORY_COMMIT, m.INVENTORY_PATH),
        )
        self.assertFalse(
            json.loads(contents["evidence/source-inventory.original.json"])["currentLiveVerified"]
        )
        self.assertEqual(
            manifest["files"],
            {n: m.pin(raw) for n, raw in contents.items() if n != "source-bundle-manifest.json"},
        )
        self.assertIn("web/source/src/tailwind-only.tsx", contents)
        self.assertIn("web/source/postcss.config.mjs", contents)
        self.assertIn("web/source/pnpm-workspace.yaml", contents)
        self.assertNotIn("api/payload/server/unchanged/0.ts", contents)

    def test_engine_added_absent_parent_variants_and_inheritance_limits(self):
        contents, _ = self.assemble()
        engine = json.loads(contents["engine/source-manifest.json"])
        self.assertEqual(
            (engine["parentFileCount"], engine["fileCount"], engine["inheritedFiles"]),
            (167, 168, 161),
        )
        for flag in (
            "fullParentEngineTreeVerified",
            "newEngineTreeVerified",
            "imageCoverageVerified",
        ):
            self.assertIs(engine[flag], False)
        self.assertIs(engine["inheritedImageBytesPendingProof"], True)
        for item in engine["payload"]:
            if item["status"] == "added":
                self.assertTrue(item["parentMustBeAbsent"])
                self.assertIsNone(item["parentPins"])
            else:
                self.assertFalse(item["parentMustBeAbsent"])
                self.assertEqual(item["parentPins"], [m.pin(b"old\n"), m.pin(b"old\r\n")])
            self.assertEqual(item["successor"], m.pin(contents["engine/payload/" + item["path"]]))

    def test_engine_cr_in_parent_or_successor_refused(self):
        name = m.ENGINE + "app/agents/image.py"
        for commit in (m.SOURCE, p.ENGINE_PARENT_COMMIT):
            with self.subTest(commit=commit):
                old = self.repo.snapshots[commit][name]
                self.repo.snapshots[commit][name] = b"unreviewed CR\r\n"
                with self.assertRaisesRegex(ValueError, "SOURCE_EXPORT_ENGINE_EOL"):
                    self.assemble()
                self.repo.snapshots[commit][name] = old

    def test_extra_domain_change_and_deletion_refused(self):
        for prefix in ("server/", m.ENGINE + "app/"):
            with self.subTest(prefix=prefix):
                name = prefix + "unreviewed.py"
                self.repo.snapshots[m.SOURCE][name] = b"extra"
                with self.assertRaisesRegex(ValueError, "SOURCE_EXPORT_DOMAIN_SCOPE"):
                    self.assemble()
                del self.repo.snapshots[m.SOURCE][name]
        del self.repo.snapshots[m.SOURCE]["server/unchanged/0.ts"]
        with self.assertRaisesRegex(ValueError, "SOURCE_EXPORT_DOMAIN_SCOPE"):
            self.assemble()

    def test_engine_dependency_change_refused(self):
        self.repo.snapshots[m.SOURCE][m.ENGINE + "pyproject.toml"] = b"changed dependency"
        with self.assertRaisesRegex(ValueError, "SOURCE_EXPORT_ENGINE_DEPENDENCY_CHANGED"):
            self.assemble()

    def test_engine_expected_absent_paths_cannot_appear_at_either_commit(self):
        for commit in (m.SOURCE, p.ENGINE_PARENT_COMMIT):
            for name in m.ENGINE_ABSENT_TOOLCHAIN:
                for path in (name, name + "/child"):
                    with self.subTest(commit=commit, path=path):
                        self.repo.snapshots[commit][path] = b"unexpected toolchain input"
                        with self.assertRaisesRegex(
                            ValueError, "SOURCE_EXPORT_ENGINE_TOOLCHAIN_ABSENT"
                        ):
                            self.assemble()
                        del self.repo.snapshots[commit][path]

    def test_engine_required_pyproject_cannot_be_missing(self):
        name = m.ENGINE + "pyproject.toml"
        for commit in (m.SOURCE, p.ENGINE_PARENT_COMMIT):
            with self.subTest(commit=commit):
                old = self.repo.snapshots[commit].pop(name)
                with self.assertRaisesRegex(ValueError, "SOURCE_EXPORT_ENGINE_DEPENDENCY_CHANGED"):
                    self.assemble()
                self.repo.snapshots[commit][name] = old

    def test_web_closure_added_file_and_config_change_refused(self):
        for name in ("src/new.ts", "postcss.config.mjs", "pnpm-workspace.yaml"):
            with self.subTest(name=name):
                prior = self.repo.snapshots[m.SOURCE].get(name)
                self.repo.snapshots[m.SOURCE][name] = b"unreviewed"
                with self.assertRaisesRegex(ValueError, "SOURCE_EXPORT_DOMAIN_SCOPE"):
                    self.assemble()
                if prior is None:
                    del self.repo.snapshots[m.SOURCE][name]
                else:
                    self.repo.snapshots[m.SOURCE][name] = prior

    def test_alternative_source_requires_complete_equal_domains(self):
        equivalent = "e" * 40
        self.repo.snapshots[equivalent] = copy.deepcopy(self.repo.snapshots[m.SOURCE])
        self.repo.snapshots[equivalent]["docs/unrelated.md"] = b"harmless source outside inputs"
        contents, manifest = m.assemble(self.repo, TOOL, equivalent)
        self.assertEqual(manifest["businessSourceCommit"], equivalent)
        self.assertIn("source-bundle-manifest.json", contents)
        self.repo.snapshots[equivalent]["server/unchanged/0.ts"] = b"drift"
        with self.assertRaisesRegex(ValueError, "SOURCE_EXPORT_CANDIDATE_DRIFT"):
            m.assemble(self.repo, TOOL, equivalent)

    def test_uncommitted_tool_or_changed_policy_refused(self):
        for name, code in (
            ("prepare-sources.py", "SOURCE_EXPORT_TOOL_NOT_COMMITTED"),
            ("source-inventory.py", "SOURCE_EXPORT_POLICY_CHANGED"),
        ):
            with self.subTest(name=name):
                key = m.HERE + name
                prior = self.repo.snapshots[TOOL][key]
                self.repo.snapshots[TOOL][key] = b"uncommitted tool"
                with self.assertRaisesRegex(ValueError, code):
                    self.assemble()
                self.repo.snapshots[TOOL][key] = prior

    def test_evidence_pin_and_rollout_schema_boundaries(self):
        self.repo.snapshots[m.OBSERVATION_COMMIT][m.OBSERVATION_PATH] += b" "
        with self.assertRaisesRegex(ValueError, "SOURCE_EXPORT_EVIDENCE_PIN"):
            self.assemble()
        self.repo.observed["rolloutReady"] = True
        self.repin()
        with self.assertRaisesRegex(ValueError, "SOURCE_EXPORT_EVIDENCE_SCOPE"):
            self.assemble()
        self.repo.observed["rolloutReady"] = False
        self.repo.inventory["databaseSchemaChanges"] = 1
        self.repin()
        with self.assertRaisesRegex(ValueError, "SOURCE_EXPORT_EVIDENCE_SCOPE"):
            self.assemble()

    def test_point_in_time_web_parent_binding_required(self):
        self.repo.inventory["web"]["baseline"]["manifestSha256"] = "c" * 64
        self.repin()
        with self.assertRaisesRegex(ValueError, "SOURCE_EXPORT_WEB_PARENT"):
            self.assemble()

    def test_dirty_worktree_never_becomes_source(self):
        before, _ = self.assemble()
        with tempfile.TemporaryDirectory() as temporary:
            dirty = Path(temporary) / "server" / "context"
            dirty.mkdir(parents=True)
            (dirty / "design-zones.ts").write_bytes(b"PAYMENT-WIP-SENTINEL")
            (Path(temporary) / ".env").write_bytes(b"PRIVATE-SENTINEL")
            after, _ = self.assemble()
        self.assertEqual(before, after)
        self.assertNotIn(b"PAYMENT-WIP-SENTINEL", m.archive_bytes(after))


class ClosureTests(unittest.TestCase):
    def test_peer_builtin_comments_alias_dynamic_tailwind_and_external_css(self):
        result = m.web_closure(web_fixture())
        self.assertIn("src/lazy.ts", result["reachableFiles"])
        self.assertIn(m.BUILDER, result["reachableFiles"])
        self.assertEqual(
            result["externalCssReferences"], ["https://fonts.googleapis.com/css2?family=Inter"]
        )
        self.assertFalse(result["externalAssetsDownloaded"])
        self.assertFalse(result["actualViteBuildVerified"])
        self.assertIn("not a general JS parser", result["dependencyAnalysis"])

    def test_unresolved_import_and_computed_import_and_glob_refused(self):
        for statement, code in (
            ("import './missing';", "WEB_IMPORT_MISSING"),
            ("import(name)", "WEB_COMPUTED_IMPORT"),
            ("import.meta.glob('./**')", "WEB_IMPORT_GLOB"),
            ("import x from 'undeclared'", "WEB_PACKAGE"),
        ):
            with self.subTest(statement=statement):
                files = web_fixture()
                files["src/management.tsx"] += statement.encode()
                with self.assertRaisesRegex(ValueError, "SOURCE_EXPORT_" + code):
                    m.web_closure(files)

    def test_local_asset_included_or_missing_refused(self):
        files = web_fixture()
        files["src/styles/tailwind.css"] += b".icon { background: url('./icon.png'); }"
        with self.assertRaisesRegex(ValueError, "SOURCE_EXPORT_WEB_IMPORT_MISSING"):
            m.web_closure(files)
        files["src/styles/icon.png"] = b"synthetic image"
        self.assertIn("src/styles/icon.png", m.web_closure(files)["reachableFiles"])

    def test_public_or_entry_or_builder_expansion_refused(self):
        for name, old, new, code in (
            ("vite.config.ts", b"publicDir: false", b"publicDir: true", "WEB_BUILD_MODE"),
            ("management.html", b"/src/management.tsx", b"/src/other.tsx", "WEB_ENTRY"),
            (m.BUILDER, b"await import", b"spawn(); await import", "WEB_BUILDER_COMMAND"),
        ):
            with self.subTest(name=name):
                files = web_fixture()
                files[name] = files[name].replace(old, new)
                with self.assertRaisesRegex(ValueError, "SOURCE_EXPORT_" + code):
                    m.web_closure(files)


class GitObjectTests(unittest.TestCase):
    def repository(self, entries, response):
        repo = object.__new__(m.Repository)
        repo.trees = {m.SOURCE: entries}
        repo.contents = {}
        repo.git = lambda *args, **kwargs: response
        return repo

    def test_paths_and_modes_are_closed(self):
        for name in (
            "../secret",
            "/absolute",
            "a/../b",
            "a//b",
            "a\\b",
            "a:b",
            ".env",
            "x/.env.local",
            "x\n",
        ):
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, "SOURCE_EXPORT_PATH"):
                m.safe(name)
        for mode, kind in (("120000", "blob"), ("160000", "commit"), ("040000", "tree")):
            entries = {"server/link": {"mode": mode, "kind": kind, "gitObject": "a" * 40}}
            with (
                self.subTest(mode=mode),
                self.assertRaisesRegex(ValueError, "SOURCE_EXPORT_FILE_MODE"),
            ):
                self.repository(entries, b"").files(m.SOURCE, ("server/",))

    def test_batch_exact_objects_size_framing_and_missing(self):
        oid = "a" * 40
        entries = {"server/one": {"mode": "100644", "kind": "blob", "gitObject": oid}}
        good = (oid + " blob 3\n").encode() + b"one\n"
        self.assertEqual(self.repository(entries, good).blob(m.SOURCE, "server/one"), b"one")
        for response, code in (
            (good.replace(oid.encode(), b"b" * 40), "BLOB_HEADER"),
            (good[:-2], "BLOB_TRUNCATED"),
            (good + b"extra", "BLOB_EXTRA"),
            ((oid + " blob 99999999\n").encode(), "BLOB_LIMIT"),
        ):
            with (
                self.subTest(code=code),
                self.assertRaisesRegex(ValueError, "SOURCE_EXPORT_" + code),
            ):
                self.repository(entries, response).files(m.SOURCE, ("server/",))
        with self.assertRaisesRegex(ValueError, "SOURCE_EXPORT_BLOB_MISSING"):
            self.repository(entries, good).blob(m.SOURCE, "server/missing")


class ArchiveTests(unittest.TestCase):
    def contents(self):
        manifest = {"format": "synthetic", "rolloutReady": False}
        return {
            "z/source.txt": b"last\n",
            "a/source.txt": b"first\n",
            "source-bundle-manifest.json": m.canonical(manifest),
        }, manifest

    def test_cross_host_header_sorted_members_modes_and_reproducibility(self):
        contents, _ = self.contents()
        first = m.archive_bytes(contents)
        self.assertEqual(first, m.archive_bytes(dict(reversed(list(contents.items())))))
        self.assertEqual(first[4:8], b"\x00" * 4)
        self.assertEqual(first[9], 255)
        with tarfile.open(fileobj=io.BytesIO(gzip.decompress(first)), mode="r:") as archive:
            self.assertEqual(archive.getnames(), sorted(contents))
            for member in archive.getmembers():
                self.assertTrue(member.isfile())
                self.assertEqual(
                    (member.mode, member.uid, member.gid, member.mtime), (0o644, 0, 0, 0)
                )
                self.assertEqual((member.uname, member.gname), ("", ""))
                self.assertEqual(archive.extractfile(member).read(), contents[member.name])

    def test_bad_archive_path_and_limits_refused(self):
        with self.assertRaisesRegex(ValueError, "SOURCE_EXPORT_PATH"):
            m.archive_bytes({"../escape": b"x"})
        with self.assertRaisesRegex(ValueError, "SOURCE_EXPORT_ARCHIVE_LIMIT"):
            m.archive_bytes({str(n): b"" for n in range(2001)})

    def test_output_repeat_same_bytes_and_no_overwrite(self):
        contents, manifest = self.contents()
        with tempfile.TemporaryDirectory() as temporary:
            destination = Path(temporary) / "export"
            first = m.write_export(contents, manifest, destination)
            self.assertEqual(first, m.write_export(contents, manifest, destination))
            (destination / m.ARCHIVE).write_bytes(b"existing artifact")
            with self.assertRaisesRegex(ValueError, "SOURCE_EXPORT_OUTPUT_CHANGED"):
                m.write_export(contents, manifest, destination)
            self.assertEqual((destination / m.ARCHIVE).read_bytes(), b"existing artifact")

    def test_extra_file_and_existing_empty_directory_refused(self):
        contents, manifest = self.contents()
        with tempfile.TemporaryDirectory() as temporary:
            destination = Path(temporary) / "export"
            destination.mkdir()
            with self.assertRaisesRegex(ValueError, "SOURCE_EXPORT_OUTPUT_MEMBERSHIP"):
                m.write_export(contents, manifest, destination)
            (destination / "unrelated").write_bytes(b"preserve")
            with self.assertRaisesRegex(ValueError, "SOURCE_EXPORT_OUTPUT_MEMBERSHIP"):
                m.write_export(contents, manifest, destination)
            self.assertEqual((destination / "unrelated").read_bytes(), b"preserve")

    def test_output_and_ancestor_and_member_symlinks_refused(self):
        contents, manifest = self.contents()
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            real = root / "real"
            real.mkdir()
            link = root / "linked"
            os.symlink(real, link, target_is_directory=True)
            for destination, code in ((link, "OUTPUT_LINK"), (link / "child", "PARENT_LINK")):
                with (
                    self.subTest(destination=destination),
                    self.assertRaisesRegex(ValueError, "SOURCE_EXPORT_" + code),
                ):
                    m.write_export(contents, manifest, destination)
            destination = root / "export"
            m.write_export(contents, manifest, destination)
            (destination / m.ARCHIVE).unlink()
            os.symlink(real / "absent", destination / m.ARCHIVE)
            with self.assertRaisesRegex(ValueError, "SOURCE_EXPORT_OUTPUT_CHANGED"):
                m.write_export(contents, manifest, destination)


if __name__ == "__main__":
    unittest.main()
