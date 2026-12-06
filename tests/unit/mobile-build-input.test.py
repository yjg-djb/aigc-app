"""Run: python -I -B tests/unit/mobile-build-input.test.py (stdlib only)."""
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
import zipfile
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("build_input", ROOT / "scripts/mobile-build-input.py")
KIT = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(KIT)


class BuildInputTest(unittest.TestCase):
    def test_shared_client_imports_are_relocated_from_pinned_git_blobs(self):
        data = b'import { check } from "../../../../../clients/phone-registration/contract.ts";\n'
        blob = b'export const check = true;\n'
        def fake_git(repo, *args):
            if args[0] == 'ls-tree':
                return ('100644 blob ' + 'a' * 40 + '\t' + args[-1]).encode()
            self.assertEqual(args, ('cat-file', 'blob', 'a' * 40))
            return blob
        files = {'src/platform/auth/phoneRegistration.ts': (data, 0o100644)}
        with patch.object(KIT, 'git', side_effect=fake_git):
            result = KIT.include_shared_clients('repo', 'a'*40, files)
        self.assertIn(b'../../../shared-clients/phone-registration/contract.ts', result['src/platform/auth/phoneRegistration.ts'][0])
        self.assertEqual(result['shared-clients/phone-registration/contract.ts'][0], blob)
        self.assertEqual(files['src/platform/auth/phoneRegistration.ts'][0], data)

    def test_after_sale_family_is_complete_without_unrelated_client_files(self):
        data = b'import { createAfterSaleClient } from "../../../../../clients/after-sales/client.ts";\n'
        reads = []
        def fake_git(repo, *args):
            reads.append(args)
            if args[0] == 'ls-tree':
                return ('100644 blob ' + 'a'*40 + '\t' + args[-1]).encode()
            return b'export const fixture = true;\n'
        files = {'src/shared/afterSales/afterSalesRepository.ts': (data, 0o100644)}
        with patch.object(KIT, 'git', side_effect=fake_git):
            result = KIT.include_shared_clients('repo', 'b'*40, files)
        self.assertIn(b'../../../shared-clients/after-sales/client.ts', result['src/shared/afterSales/afterSalesRepository.ts'][0])
        self.assertEqual(set(result) - set(files), {'shared-clients/after-sales/'+name for name in ('contract.ts','client.ts','controller.ts')})
        self.assertTrue(all(call[1] == 'b'*40 for call in reads if call[0] == 'ls-tree'))
        self.assertEqual(files['src/shared/afterSales/afterSalesRepository.ts'][0], data)

    def test_ai_experience_policy_type_import_is_relocated(self):
        data = b'  readonly experience?: import("../../../../../shared/ai-experience-policy.ts").ExperienceAvailability;\n'
        blob = b'export interface ExperienceAvailability { remaining: number }\n'
        def fake_git(repo, *args):
            if args[0] == 'ls-tree':
                return ('100644 blob ' + 'c'*40 + '\t' + args[-1]).encode()
            return blob
        files = {'src/shared/ai/aiTypes.ts': (data, 0o100644)}
        with patch.object(KIT, 'git', side_effect=fake_git):
            result = KIT.include_shared_clients('repo', 'c'*40, files)
        self.assertIn(b'import("../../../shared-clients/ai-experience/ai-experience-policy.ts")', result['src/shared/ai/aiTypes.ts'][0])
        self.assertEqual(set(result) - set(files), {'shared-clients/ai-experience/ai-experience-policy.ts'})
        self.assertEqual(result['shared-clients/ai-experience/ai-experience-policy.ts'][0], blob)

    def test_shared_client_symlink_or_missing_source_is_rejected(self):
        files={'src/platform/auth/phoneRegistration.ts':(b'export * from "../../../../../clients/phone-registration/contract.ts";',0o100644)}
        for entry in (b'',b'120000 blob abc\tclients/phone-registration/contract.ts'):
            with patch.object(KIT, 'git', return_value=entry), self.assertRaisesRegex(ValueError, 'non-regular shared client'):
                KIT.include_shared_clients('repo','a'*40,files)

    @classmethod
    def setUpClass(cls):
        cls.temporary = tempfile.TemporaryDirectory(prefix="mobile-build-input-tests-")
        cls.repo = Path(cls.temporary.name) / "repo"
        mobile = cls.repo / "apps/mobile"
        mobile.mkdir(parents=True)
        # Use committed build configuration, never mutable checkout bytes or credentials.
        for name in KIT.REQUIRED:
            data = subprocess.check_output(["git", "show", "456b878a3f924ed148e0527ecf7537b43efbb750:apps/mobile/" + name], cwd=ROOT)
            if name == "eas.json":
                # The pinned fixture predates the Android internal profile; add it exactly as the main App declares it.
                eas = json.loads(data)
                android = json.loads(json.dumps(eas["build"]["internal-release"]))
                android["env"].update({"EAS_BUILD_PROFILE": "internal-video-android", "EAS_BUILD_PLATFORM": "android"})
                eas["build"]["internal-video-android"] = android
                # This historical fixture also predates the required runtime environment mirror.
                for profile in eas["build"].values():
                    profile["env"]["EXPO_PUBLIC_MOBILE_ENV"] = profile["env"]["MOBILE_ENV"]
                data = json.dumps(eas, indent=2).encode()
            (mobile / name).write_bytes(data if name != "App.tsx" else b"export default function App() { return null; }\r\n")
        for name, data in {"assets/icon.png": b"asset", "src/main.ts": b"export const app = true;\r\n",
                           "plugins/withOwned.cjs": b"module.exports = config => config;",
                           "modules/owned/expo-module.config.json": b'{"platforms":["ios","android"]}',
                           "modules/owned/ios/Owned.swift": b"// native module input",
                           "README.md": b"excluded committed documentation",
                           "tests/non-utf8.test.tsx": bytes([0xff, 0xb2]),
                           ".env": b"EXAMPLE=synthetic-not-a-real-credential",
                           "spikes/auth/App.tsx": b"throw new Error('not the main app')"}.items():
            destination = mobile / name
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_bytes(data)
        cls.run_git("init", "-q")
        cls.run_git("add", "--", "apps/mobile")
        cls.run_git("-c", "user.name=Build input test", "-c", "user.email=build-input@example.invalid",
                    "-c", "commit.gpgSign=false", "commit", "-qm", "fixture")
        cls.commit = cls.run_git("rev-parse", "HEAD").decode().strip()
        # Dirty and untracked build inputs must never be packaged.
        (mobile / "src/main.ts").write_bytes(b"working tree poison")
        (mobile / "src/untracked.ts").write_bytes(b"untracked poison")
        cls.archive = Path(cls.temporary.name) / "input.zip"
        cls.result = KIT.pack(cls.repo, cls.commit, cls.archive)
        cls.data = cls.archive.read_bytes()

    @classmethod
    def run_git(cls, *args, **kwargs):
        return subprocess.check_output(["git", "-c", "core.autocrlf=false", *args], cwd=cls.repo, **kwargs)

    @classmethod
    def tearDownClass(cls):
        cls.temporary.cleanup()

    def test_original_commit_and_cng_files_survive_independent_extract(self):
        target = Path(self.temporary.name) / "independent"
        result = KIT.verify(self.archive, self.result["sha256"], target, self.repo)
        self.assertTrue(result["gitBlobsVerified"])
        self.assertEqual((target / "src/main.ts").read_bytes(), b"export const app = true;\r\n")
        for path in ("plugins/withOwned.cjs", "modules/owned/ios/Owned.swift", "modules/owned/expo-module.config.json"):
            self.assertTrue((target / path).is_file())
        for path in ("README.md", ".env", "spikes", "tests", "src/untracked.ts"):
            self.assertFalse((target / path).exists())
        with self.assertRaises(FileExistsError):
            KIT.verify(self.archive, self.result["sha256"], target)

    def test_reproducible_bytes_and_no_overwrite(self):
        second = Path(self.temporary.name) / "second.zip"
        self.assertEqual(KIT.pack(self.repo, self.commit, second)["sha256"], self.result["sha256"])
        with self.assertRaises(FileExistsError):
            KIT.pack(self.repo, self.commit, second)

    def test_requires_full_commit_and_trusted_digest(self):
        with self.assertRaisesRegex(ValueError, "full commit"):
            KIT.source(self.repo, "HEAD")
        with self.assertRaisesRegex(ValueError, "digest mismatch"):
            KIT.verify_bytes(self.data, "0" * 64)

    def test_git_replace_refs_cannot_change_claimed_commit_bytes(self):
        original, excluded = KIT.source(self.repo, self.commit)
        blob = self.run_git("rev-parse", self.commit + ":apps/mobile/src/main.ts").decode().strip()
        poison = b"replacement object poison\n"
        replacement_blob = self.run_git("hash-object", "-w", "--stdin", input=poison).decode().strip()
        self.run_git("update-index", "--cacheinfo", "100644," + replacement_blob + ",apps/mobile/src/main.ts")
        replacement_tree = self.run_git("write-tree").decode().strip()
        replacement_commit = self.run_git("-c", "user.name=Build input test", "-c", "user.email=build-input@example.invalid",
                                           "commit-tree", replacement_tree, "-m", "replacement fixture").decode().strip()
        for label, replaced, replacement in (("blob", blob, replacement_blob),
                                              ("commit", self.commit, replacement_commit)):
            with self.subTest(kind=label):
                self.run_git("replace", replaced, replacement)
                try:
                    # Prove this is an active replacement, not an empty-ref test.
                    self.assertEqual(self.run_git("show", self.commit + ":apps/mobile/src/main.ts"), poison)
                    self.assertEqual(KIT.source(self.repo, self.commit), (original, excluded))
                    archive = Path(self.temporary.name) / ("with-replace-" + label + ".zip")
                    result = KIT.pack(self.repo, self.commit, archive)
                    self.assertEqual(result["sha256"], self.result["sha256"])
                    self.assertTrue(KIT.verify(archive, result["sha256"], repo=self.repo)["gitBlobsVerified"])
                finally:
                    self.run_git("replace", "--delete", replaced)

    def mutated(self, extra=None, changed=None):
        buffer = io.BytesIO()
        with zipfile.ZipFile(io.BytesIO(self.data)) as original, zipfile.ZipFile(buffer, "w") as target:
            for entry in original.infolist():
                target.writestr(entry, changed[1] if changed and entry.filename == changed[0] else original.read(entry))
            if extra:
                target.writestr(*extra)
        return buffer.getvalue()

    def test_content_tampering_fails_even_with_new_outer_digest(self):
        data = self.mutated(changed=("mobile/App.tsx", b"different app"))
        with self.assertRaisesRegex(ValueError, "source digest"):
            KIT.verify_bytes(data, KIT.digest(data))

    def test_zip_slip_is_rejected_before_extraction(self):
        entry = zipfile.ZipInfo("../outside")
        entry.create_system = 3
        entry.external_attr = 0o100644 << 16
        data = self.mutated(extra=(entry, b"bad"))
        with self.assertRaisesRegex(ValueError, "unsafe path"):
            KIT.verify_bytes(data, KIT.digest(data))

    def test_symlink_and_case_alias_archive_entries_rejected(self):
        for name, mode, error in (("mobile/link", 0o120777, "ordinary file"),
                                   ("mobile/app.TSX", 0o100644, "case alias")):
            with self.subTest(name=name):
                entry = zipfile.ZipInfo(name)
                entry.create_system = 3
                entry.external_attr = mode << 16
                data = self.mutated(extra=(entry, b"target"))
                with self.assertRaisesRegex(ValueError, error):
                    KIT.verify_bytes(data, KIT.digest(data))

    def test_lock_drift_and_external_workspace_dependencies_fail(self):
        _, files = KIT.verify_bytes(self.data, self.result["sha256"])
        package = json.loads(files["package.json"][0])
        for value, error in (("file:../../external", "exact registry"), ("99.0.0", "lock importer")):
            with self.subTest(value=value):
                package["dependencies"]["expo"] = value
                changed = {**files, "package.json": (json.dumps(package).encode(), 0o100644)}
                with self.assertRaisesRegex(ValueError, error):
                    KIT.validate_project(changed)

    def test_all_profiles_require_matching_public_environment_and_reject_extra_overrides(self):
        _, files = KIT.verify_bytes(self.data, self.result["sha256"])
        for profile in ("development", "internal-release", "internal-video-android"):
            for change, error in (("missing", "unexpected profile environment"),
                                  ("production", "public mobile environment mismatch"),
                                  ("extra", "unexpected profile environment"),
                                  ("both-production", "unexpected App public identity")):
                with self.subTest(profile=profile, change=change):
                    eas = json.loads(files["eas.json"][0])
                    env = eas["build"][profile]["env"]
                    if change == "missing":
                        del env["EXPO_PUBLIC_MOBILE_ENV"]
                    elif change == "extra":
                        env["EXTRA_OVERRIDE"] = "forbidden"
                    else:
                        env["EXPO_PUBLIC_MOBILE_ENV"] = "production"
                        if change == "both-production":
                            env["MOBILE_ENV"] = "production"
                    changed = {**files, "eas.json": (json.dumps(eas).encode(), 0o100644)}
                    with self.assertRaisesRegex(ValueError, error):
                        KIT.validate_project(changed)

    def test_missing_asset_and_excluded_runtime_import_fail(self):
        _, files = KIT.verify_bytes(self.data, self.result["sha256"])
        for ref in ("./assets/missing.png", "./spikes/auth/App", "./tests/non-utf8.test.tsx", "../external"):
            with self.subTest(ref=ref):
                changed = {**files, "App.tsx": (("require('" + ref + "');").encode(), 0o100644)}
                with self.assertRaisesRegex(ValueError, "(?:missing relative|external relative) build input"):
                    KIT.validate_project(changed)

    def test_selected_git_symlink_rejected(self):
        oid = self.run_git("rev-parse", self.commit + ":apps/mobile/App.tsx").decode().strip()
        self.run_git("update-index", "--add", "--cacheinfo", "120000," + oid + ",apps/mobile/src/link")
        tree = self.run_git("write-tree").decode().strip()
        commit = self.run_git("-c", "user.name=Build input test", "-c", "user.email=build-input@example.invalid",
                              "commit-tree", tree, "-p", self.commit, "-m", "symlink fixture").decode().strip()
        with self.assertRaisesRegex(ValueError, "symlink/submodule"):
            KIT.source(self.repo, commit)

    def test_alipay_candidate_is_exact_ios_internal_profile_only(self):
        _, files = KIT.verify_bytes(self.data, self.result["sha256"])
        candidate = {"id": "alipay-ios-internal-20261206-v1", "status": "accepted-internal-candidate-only",
                     "productionEligible": False, "bundleId": "com.fcztcx.mobile", "platform": "ios",
                     "environment": "staging", "profile": "internal-release", "distribution": "internal"}
        eas = json.loads(files["eas.json"][0])
        env = eas["build"]["internal-release"]["env"]
        env.update({"IDO_ALIPAY_MAIN_CANDIDATE": candidate["id"], "EAS_BUILD_PROFILE": "internal-release", "EAS_BUILD_PLATFORM": "ios"})

        def input_files():
            return {**files, "eas.json": (json.dumps(eas).encode(), 0o100644),
                    "config/alipay-main-candidate.json": (json.dumps(candidate).encode(), 0o100644)}

        KIT.validate_project(input_files())
        for key, bad in (("EAS_BUILD_PLATFORM", "android"), ("EAS_BUILD_PROFILE", "development"),
                         ("IDO_ALIPAY_MAIN_CANDIDATE", "different")):
            old = env[key]
            env[key] = bad
            with self.assertRaisesRegex(ValueError, "candidate profile"):
                KIT.validate_project(input_files())
            env[key] = old
        candidate["productionEligible"] = True
        with self.assertRaisesRegex(ValueError, "unaccepted"):
            KIT.validate_project(input_files())
        candidate["productionEligible"] = False
        env["EXTRA_OVERRIDE"] = "not-allowed"
        with self.assertRaisesRegex(ValueError, "unexpected profile environment"):
            KIT.validate_project(input_files())

    def test_alipay_android_candidate_is_exact_android_internal_profile_only(self):
        _, files = KIT.verify_bytes(self.data, self.result["sha256"])
        candidate = {"id": "alipay-android-internal-20261206-v1", "status": "accepted-internal-candidate-only",
                     "productionEligible": False, "applicationId": "com.fcztcx.mobile", "platform": "android",
                     "environment": "staging", "profile": "internal-video-android", "distribution": "internal"}
        eas = json.loads(files["eas.json"][0])
        env = eas["build"]["internal-video-android"]["env"]
        env["IDO_ALIPAY_ANDROID_CANDIDATE"] = candidate["id"]

        def input_files():
            return {**files, "eas.json": (json.dumps(eas).encode(), 0o100644),
                    "config/alipay-android-candidate.json": (json.dumps(candidate).encode(), 0o100644)}

        KIT.validate_project(input_files())
        env["IDO_ALIPAY_ANDROID_CANDIDATE"] = "different"
        with self.assertRaisesRegex(ValueError, "Android candidate profile"):
            KIT.validate_project(input_files())
        env["IDO_ALIPAY_ANDROID_CANDIDATE"] = candidate["id"]
        env["EAS_BUILD_PLATFORM"] = "ios"
        with self.assertRaisesRegex(ValueError, "Android internal profile"):
            KIT.validate_project(input_files())
        env["EAS_BUILD_PLATFORM"] = "android"
        env["IDO_ALIPAY_MAIN_CANDIDATE"] = "alipay-ios-internal-20261206-v1"  # Never both candidates in one build.
        with self.assertRaisesRegex(ValueError, "internal candidate profile|Android internal profile"):
            KIT.validate_project(input_files())
        del env["IDO_ALIPAY_MAIN_CANDIDATE"]
        for key, bad in (("productionEligible", True), ("platform", "ios"), ("profile", "internal-release")):
            old = candidate[key]; candidate[key] = bad
            with self.assertRaisesRegex(ValueError, "unaccepted Alipay Android"):
                KIT.validate_project(input_files())
            candidate[key] = old
        ios = eas["build"]["internal-release"]["env"]
        ios["IDO_ALIPAY_ANDROID_CANDIDATE"] = candidate["id"]  # Not admitted on the iOS profile.
        with self.assertRaisesRegex(ValueError, "Android candidate profile"):
            KIT.validate_project(input_files())


if __name__ == "__main__":
    unittest.main(verbosity=2)
