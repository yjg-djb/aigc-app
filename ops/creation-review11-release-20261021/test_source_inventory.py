"""Local Git/public-static fixtures; no model, network, image build or server access."""

import contextlib
import importlib.util
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location(
    "review11_source_inventory", Path(__file__).with_name("source-inventory.py")
)
M = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(M)


def git(folder, *args):
    result = subprocess.run(["git", *args], cwd=folder, capture_output=True, check=True)
    return result.stdout.decode().strip()


def commit(folder, message):
    git(folder, "add", ".")
    git(
        folder,
        "-c",
        "user.name=Offline fixture",
        "-c",
        "user.email=fixture@example.invalid",
        "commit",
        "-qm",
        message,
    )
    return git(folder, "rev-parse", "HEAD")


def write(folder, name, text):
    path = folder / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8", newline="\n")


class SourceInventoryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="ido-review11-inventory-test-")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.repo = self.root / "repository"
        self.repo.mkdir()
        git(self.repo, "init", "-q")
        git(self.repo, "config", "core.autocrlf", "false")
        for name, status in {**M.API_FILES, **M.ENGINE_FILES, **M.WEB_FILES}.items():
            if status != "added":
                write(self.repo, name, "original fixture source\n")
        write(self.repo, "package.json", '{"private":true}\n')
        write(
            self.repo,
            "ido-ai-engine/backend/pyproject.toml",
            '[project]\nname="fixture"\n',
        )
        self.base = commit(self.repo, "baseline")
        for name in {**M.API_FILES, **M.ENGINE_FILES, **M.WEB_FILES}:
            write(self.repo, name, "reviewed successor: " + name + "\n")
        self.target = commit(self.repo, "allowed round-11 changes")
        self.patches = contextlib.ExitStack()
        self.addCleanup(self.patches.close)
        for name in (
            "API_PARENT_COMMIT",
            "ENGINE_PARENT_COMMIT",
            "WEB_PARENT_COMMIT",
            "SOURCE_SCOPE_BASE",
        ):
            self.patches.enter_context(patch.object(M, name, self.base))
        self.web = self.root / "public-management-web"
        self.web.mkdir()
        files = []
        for name, text in {
            "index.html": "<html>public fixture</html>",
            "assets/app.js": "export const fixture=true;",
        }.items():
            write(self.web, name, text)
            files.append({"path": name, **M.pin((self.web / name).read_bytes())})
        manifest = {
            "format": "ido-management-web-v1",
            "basePath": "/manage/",
            "sourceCommits": {"baseline": self.base, "pricing": self.base},
            "sourceManifestSha256": M.WEB_SOURCE_MANIFEST_SHA256,
            "files": files,
            "environment": {"fixture": "PUBLIC_ENVIRONMENT_NOT_EMITTED"},
        }
        raw = M.canonical(manifest)
        (self.web / "management-web-manifest.json").write_bytes(raw)
        self.patches.enter_context(patch.object(M, "WEB_MANIFEST_SHA256", M.sha(raw)))

    def inventory(self, commit_id=None, web=None):
        return M.inventory(
            commit_id or self.target, repo=self.repo, web_directory=web or self.web
        )

    def test_pins_the_committed_deltas_and_verified_historical_web(self):
        value = self.inventory()
        self.assertEqual(value["sourceCommit"], self.target)
        self.assertEqual(value["api"]["modifiedFiles"], 2)
        self.assertEqual(value["engine"]["modifiedFiles"], 6)
        self.assertEqual(value["engine"]["addedFiles"], 1)
        self.assertEqual(value["web"]["committedChanges"]["modifiedFiles"], 3)
        entry = next(
            item for item in value["engine"]["files"] if item["status"] == "added"
        )
        self.assertIsNone(entry["before"])
        self.assertEqual(
            entry["after"], M.pin((self.repo / entry["path"]).read_bytes())
        )
        self.assertEqual(value["web"]["baseline"]["verifiedFiles"], 2)
        self.assertFalse(value["web"]["baseline"]["currentLiveVerified"])
        self.assertFalse(value["deploymentReady"])
        self.assertNotIn("PUBLIC_ENVIRONMENT_NOT_EMITTED", json.dumps(value))

    def test_dirty_tracked_and_untracked_payment_files_cannot_enter_the_inventory(self):
        before = self.inventory()
        write(
            self.repo,
            "server/context/design-styles.ts",
            "PRIVATE_DIRTY_CONTENT_MUST_NOT_APPEAR",
        )
        write(
            self.repo,
            "server/integrations/wechatpay-untracked.ts",
            "PRIVATE_PAYMENT_WIP_MUST_NOT_APPEAR",
        )
        write(self.repo, ".env", "PRIVATE_ENV_CONTENT_MUST_NOT_APPEAR")
        after = self.inventory()
        self.assertTrue(after["worktree"]["dirty"])
        self.assertTrue(after["worktree"]["excludedFromInventory"])
        for key in ("api", "engine", "web"):
            self.assertEqual(after[key], before[key])
        self.assertNotIn("PRIVATE_", json.dumps(after))

    def test_missing_public_web_evidence_is_explicitly_unverified(self):
        value = self.inventory(web=self.root / "absent-web")
        self.assertEqual(value["web"]["baseline"]["status"], "unverified")
        self.assertIsNone(value["web"]["committedChanges"])
        self.assertEqual(set(value["web"]["candidateFiles"]), set(M.WEB_FILES))
        self.assertFalse(value["deploymentReady"])

    def test_corrupt_public_asset_refuses_the_source_mapping(self):
        write(self.web, "assets/app.js", "tampered")
        with self.assertRaisesRegex(ValueError, "WEB_EVIDENCE_FILE_CHANGED"):
            self.inventory()

    def test_corrupt_manifest_is_not_silently_treated_as_unverified(self):
        write(self.web, "management-web-manifest.json", "{}")
        with self.assertRaisesRegex(ValueError, "WEB_EVIDENCE_MANIFEST_CHANGED"):
            self.inventory()

    def test_committed_schema_payment_dependency_and_other_runtime_changes_are_refused(
        self,
    ):
        cases = [
            "server/storage/postgres/new-schema.ts",
            "server/integrations/wechatpay-new.ts",
            "server/context/unreviewed.ts",
            "ido-ai-engine/backend/app/schemas/image_generation.py",
            "apps/mobile/app.config.mjs",
            "src/app/components/Unreviewed.tsx",
            "tests/unit/package.json",
        ]
        for name in cases:
            with self.subTest(path=name):
                write(self.repo, name, "out of scope")
                invalid = commit(self.repo, "invalid fixture " + name)
                with self.assertRaisesRegex(
                    ValueError, "SOURCE_.*(?:SCOPE|PATH).*CHANGED"
                ):
                    self.inventory(invalid)
                (self.repo / name).unlink()
                commit(self.repo, "remove only fixture file")

    def test_existing_dependency_change_is_refused(self):
        write(
            self.repo, "package.json", '{"private":true,"dependencies":{"new":"1.0.0"}}'
        )
        invalid = commit(self.repo, "dependency change")
        with self.assertRaisesRegex(ValueError, "SOURCE_.*CHANGED"):
            self.inventory(invalid)

    def test_allowed_runtime_file_deletion_is_refused(self):
        (self.repo / "server/context/design-styles.ts").unlink()
        invalid = commit(self.repo, "delete expected runtime file")
        with self.assertRaisesRegex(ValueError, "SOURCE_DOMAIN_SCOPE_CHANGED"):
            self.inventory(invalid)

    def test_added_file_cannot_be_relabelled_as_modified(self):
        invalid_allowlist = {
            **M.ENGINE_FILES,
            "ido-ai-engine/backend/app/agents/design_quality_review.py": "modified",
        }
        with patch.object(M, "ENGINE_FILES", invalid_allowlist):
            with self.assertRaisesRegex(ValueError, "SOURCE_DOMAIN_SCOPE_CHANGED"):
                self.inventory()

    def test_revision_option_injection_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "SOURCE_COMMIT_ARGUMENT"):
            self.inventory("--all")


if __name__ == "__main__":
    unittest.main()
