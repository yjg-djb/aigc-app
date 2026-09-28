"""Offline derivation with synthetic image IDs; never produces deployable proof."""
import ast
import copy
import importlib.util
import json
import unittest
from pathlib import Path
from unittest.mock import patch


def load(name):
    spec = importlib.util.spec_from_file_location("test_" + name, Path(__file__).with_name(name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


D = load("delivery")


def candidate():
    proofs = {role: {"status": "offline-image-verified", "role": role, "sourceCommit": D.SOURCE,
                     "files": 10, "paidCalls": 0, "runtimeStarted": False} for role in ("api", "agent")}
    proofs["api"].update(schemaChecksum=D.SCHEMA, databaseWrites=0)
    return {"directory": "/srv/ido-mobile-candidate-v1/review-policy-synthetic",
            "images": {"api": "sha256:" + "a" * 64, "agent": "sha256:" + "b" * 64}, "proofs": proofs}


def fixture():
    launchers = {"service-start.sh": b"fixed-service", "agent-start.py": b"pass\n",
                 "ido-login.css": b"fixed-theme"}
    template = {"releaseDirectory": D.BEFORE + "/release/" + D.ID,
        "compose": {"services": {role: {"image": image, "environment": {}} for role, image in D.OLD_IMAGES.items()}},
        "launchers": [{"name": name, **D.pin(raw)} for name, raw in launchers.items()]}
    template["compose"]["services"]["agent"]["environment"] = {
        "DIRECT_ARK_ALLOWANCE_ID": "scope", "DIRECT_ARK_VISION_MAX_OUTPUT_TOKENS": "4000"}
    template["compose"]["services"]["app-db"] = {"image": "database-unchanged", "volumes": ["business"]}
    raw = D.canonical(template)
    files = {"runtime/linux-runtime-template.json": raw,
             "runtime/linux-runtime.py": ("TEMPLATE = " + repr(D.sha(raw))).encode(),
             "runtime/linux-release.py": ("ROOT_PARTS = " + repr(("srv", "ido-mobile-candidate-v1",
                    "native-admission-20260927-v1", "release"))).encode(),
             "runtime/linux-admission.py": ("DIRECTORY = " + repr(D.BEFORE)).encode(),
             "management-web/index.html": D.BEFORE.encode(),
             "operations/model-allowance.json": b'{"id":"historical-expired-do-not-apply"}',
             **{"release/" + D.ID + "/" + name: content for name, content in launchers.items()}}
    parent = {"destination": D.BEFORE, "newTemplateSha256": D.sha(raw),
              "files": {name: D.pin(content) for name, content in files.items()}}
    files["ai-deployment-manifest.json"] = D.canonical(parent)
    return files


class Delivery(unittest.TestCase):
    def setUp(self):
        self.files = fixture()
        for name, value in (("PARENT", D.sha(self.files["ai-deployment-manifest.json"])),
                            ("OLD_TEMPLATE", D.sha(self.files["runtime/linux-runtime-template.json"]))):
            context = patch.object(D, name, value); context.start(); self.addCleanup(context.stop)
        self.derive = D.Derivation(candidate(), "review-policy-synthetic")

    def test_only_images_version_and_runtime_paths_change(self):
        out = self.derive.derive(self.files.__getitem__)
        before = json.loads(self.files["runtime/linux-runtime-template.json"])
        after = json.loads(out["runtime/linux-runtime-template.json"])
        self.assertEqual(after["compose"]["services"]["agent"]["environment"]["DIRECT_ARK_POLICY_VERSION"], "4")
        for role, image in D.OLD_IMAGES.items():
            after["compose"]["services"][role]["image"] = image
        del after["compose"]["services"]["agent"]["environment"]["DIRECT_ARK_POLICY_VERSION"]
        after["releaseDirectory"] = before["releaseDirectory"]
        self.assertEqual(after, before)
        for name in self.files:
            if name.startswith(("management-web/", "release/", "operations/")):
                self.assertEqual(out[name], self.files[name])
        self.assertEqual(self.derive.derive(self.files.__getitem__), out)

    def test_relocated_segmented_root_and_all_pins_are_valid(self):
        out = self.derive.derive(self.files.__getitem__)
        manifest = json.loads(out["ai-deployment-manifest.json"])
        for name, pin in manifest["files"].items():
            self.assertEqual(D.pin(out[name]), pin)
        root = ast.literal_eval(ast.parse(out["runtime/linux-release.py"]).body[0].value)
        self.assertEqual(root, ("srv", "ido-mobile-candidate-v1", "review-policy-synthetic", "release"))
        spec = self.derive.runtime(out)
        self.assertEqual(spec["after"]["manifest_sha256"], D.sha(out["ai-deployment-manifest.json"]))
        self.assertEqual(out["runtime/linux-runtime.py"].count(spec["after"]["template_sha256"].encode()), 1)
        self.assertFalse(manifest["reviewProtocolTransition"]["liveVerified"])

    def test_parent_manifest_and_payload_drift_refused(self):
        for name in ("ai-deployment-manifest.json", "management-web/index.html", "runtime/linux-runtime.py"):
            with self.subTest(name=name):
                files = {**self.files, name: self.files[name] + b" "}
                with self.assertRaisesRegex(ValueError, "REVIEW_PARENT_"):
                    self.derive.derive(files.__getitem__)

    def test_historical_or_unproven_images_refused(self):
        for change in ("old-image", "old-source", "missing-proof", "paid", "started", "role", "schema", "bool-files"):
            with self.subTest(change=change):
                value = candidate()
                if change == "old-image": value["images"]["agent"] = D.OLD_IMAGES["agent"]
                if change == "old-source": value["proofs"]["agent"]["sourceCommit"] = "e" * 40
                if change == "missing-proof": del value["proofs"]["agent"]
                if change == "paid": value["proofs"]["agent"]["paidCalls"] = 1
                if change == "started": value["proofs"]["agent"]["runtimeStarted"] = True
                if change == "role": value["proofs"]["agent"]["role"] = "api"
                if change == "schema": value["proofs"]["api"]["schemaChecksum"] = "f" * 64
                if change == "bool-files": value["proofs"]["agent"]["files"] = True
                with self.assertRaises(ValueError): D.Derivation(value, "review-policy-synthetic")

    def test_destination_and_unapproved_configuration_refused(self):
        for directory in (D.BEFORE, "/tmp/review-policy-test", "/srv/ido-mobile-candidate-v1/review-policy-a/../b"):
            with self.assertRaises(ValueError):
                D.Derivation({**candidate(), "directory": directory}, "review-policy-synthetic")
        with self.assertRaises(ValueError):
            D.Derivation({**candidate(), "environment": {"DIRECT_ARK_ENABLED": "false"}}, "review-policy-synthetic")

    def test_plan_runtime_mismatch_and_reverse_delivery_refused(self):
        host = load("host_loader")
        out = self.derive.derive(self.files.__getitem__)
        plan = {"before_version": 3, "after_version": 4, "candidate": candidate(),
                "host": {"operation": "review-policy-synthetic"}, "runtime": self.derive.runtime(out)}
        host.candidate({"delivery": D}, plan, self.files.__getitem__)
        changed = copy.deepcopy(plan); changed["runtime"]["after"]["policy_version"] = "3"
        with self.assertRaisesRegex(ValueError, "PLAN_RUNTIME_CHANGED"):
            host.candidate({"delivery": D}, changed, self.files.__getitem__)
        plan.update(before_version=4, after_version=3)
        with self.assertRaisesRegex(ValueError, "REVERSE_CONTEXT_REQUIRED"):
            host.candidate({"delivery": D}, plan, self.files.__getitem__)


if __name__ == "__main__":
    unittest.main()
