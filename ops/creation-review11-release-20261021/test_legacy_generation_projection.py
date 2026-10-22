"""Fixed historical producer blobs and real old/new composition contracts.

Only synthetic rows are used; these tests perform no database or network access.
"""
import ast
import copy
import hashlib
import importlib.util
import itertools
import json
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
OPS = Path(os.environ.get("REVIEW11_OPS", "C:/Users/pp/Documents/Codex/ido-claude-full-20261013/ops/creation-review11-release-20261021"))
FIXTURES = Path(os.environ.get("REVIEW11_COMPAT_FIXTURES", str(HERE.parent / "release11-database/composition-fixtures")))
os.environ["REVIEW11_COMPAT_FIXTURES"] = str(FIXTURES)
V1_SHA = "5f1dd927b13afa290b03988eb51e8332cda3467916fed0927f234e87f0f8ad1a"
V2_SHA = "d0722f53634e0bef53bfea8ee24d1637bdd3621868ee911fd1ddbb7fa5610518"
BASE = ("template", "attributes", "design", "command")
ROOTS = (BASE, BASE + ("referenceCatalog",), BASE + ("referenceCatalog", "referenceMaterialIds"))
HISTORY = (
    ("legacy4", "579b7bbadc733c5f7602111e58d57b3f843f8ea9", "97c65e44176310b5a1092c4b01c0259f4441cfab", 18149, "8ad28b78a657c56e49490530f97db94c0a7bd6542c549e8476f227d03a2dfc92", 182),
    ("legacy5", "3a521f3a49aec76f208cc9a3505dc152221c37f2", "8bd925f930e97be6e85d78ce22e5a7846a14de79", 25033, "85c6c78cff083003cf0e7b27d5ffe62c1e2fccfbc2a73d628ae96639ac7e9fed", 251),
    ("modern6", "ed324e6d6ce15d7b6bf6e0983278e0a9b42d8805", "0dc71c783aa52553c213861f00ab5eb1065f59de", 27123, "0ed73a0aba8914537beca1cc791a5bea5657df76da84cc8e5e6c8f649601a99c", 273),
)


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


old = load("legacy_original_projector", OPS / "compatibility-composition-paths.py")
new = load("legacy_candidate_projector", HERE / "compatibility-composition-paths-v2.py")
original_tests = load("legacy_original_path_tests", OPS / "test_compatibility_composition_paths.py")
contracts = load("legacy_real_contracts", OPS / "test_rollback_composition.py")


def row(variant=2, process="数码直喷", present=True):
    command = {
        "id": "synthetic-generation", "agent": "creative", "projectId": "synthetic-project",
        "expectedPriceVersion": "v1", "fingerprint": "a" * 64,
        "input": {"creative_agent": {
            "project_id": "synthetic-project", "idempotency_key": "synthetic-idempotency",
            "creative": {"text": "SYNTHETIC_PRIVATE_BRIEF"}, "skip_presentation": True,
            "image": {"composition": contracts.command(process)} if present else {},
        }},
    }
    snap = {"template": {}, "attributes": {}, "design": {}, "command": command}
    if variant >= 1:
        snap["referenceCatalog"] = None
    if variant >= 2:
        snap["referenceMaterialIds"] = []
    return {"snapshot": snap}


class LegacyGenerationProjectionTests(original_tests.CompositionPathsTests):
    """Run all 14 existing projector regressions against the unchanged v1 API."""
    def setUp(self):
        self.projector_patch = patch.object(original_tests, "M", new)
        self.projector_patch.start()

    def tearDown(self):
        self.projector_patch.stop()

    def test_fixed_source_hashes_and_only_designer_function_changed(self):
        v1 = (OPS / "compatibility-composition-paths.py").read_bytes()
        v2 = (HERE / "compatibility-composition-paths-v2.py").read_bytes()
        self.assertEqual((len(v1), hashlib.sha256(v1).hexdigest()), (10014, V1_SHA))
        self.assertEqual((len(v2), hashlib.sha256(v2).hexdigest()), (10237, V2_SHA))
        self.assertTrue(v2.endswith(b"\n") and not v2.endswith(b"\n\n"))
        left, right = ast.parse(v1), ast.parse(v2)
        old_designer = next(node for node in left.body if isinstance(node, ast.FunctionDef) and node.name == "designer")
        new_designer = next(node for node in right.body if isinstance(node, ast.FunctionDef) and node.name == "designer")
        self.assertEqual([ast.dump(node) for node in old_designer.body[-4:]], [ast.dump(node) for node in new_designer.body[-4:]])
        left.body.remove(old_designer)
        right.body.remove(new_designer)
        self.assertEqual(ast.dump(left), ast.dump(right))

    def test_exact_historical_producer_commits_blobs_and_root_keysets(self):
        evidence = HERE / "source-evidence"
        manifest = json.loads((evidence / "manifest.json").read_bytes())
        for variant, (label, commit, blob, size, digest, line) in enumerate(HISTORY):
            with self.subTest(producer=label):
                entry = next(item for item in manifest["files"] if item["label"] == label)
                raw = (evidence / (label + ".ts")).read_bytes()
                self.assertEqual(entry["commit"], commit)
                self.assertEqual(entry["path"], "server/storage/postgres/designer-session-repository.ts")
                self.assertEqual((len(raw), hashlib.sha256(raw).hexdigest()), (size, digest))
                self.assertEqual(hashlib.sha1(b"blob " + str(len(raw)).encode() + b"\0" + raw).hexdigest(), blob)
                self.assertEqual(entry["gitBlob"], blob)
                code = raw.decode().splitlines()[line - 1]
                self.assertEqual(code.strip(), entry["evidence"][0]["text"])
                self.assertIn("receipt.id,user,id,row.version,fingerprint", code)
                body = code.split("JSON.stringify({", 1)[1].split("})", 1)[0]
                names = tuple(item.split(":", 1)[0].strip() for item in body.split(","))
                self.assertEqual(names, ROOTS[variant])
                self.assertEqual(set(row(variant)["snapshot"]), set(names))

    def test_original_rejection_is_reproduced_for_both_historical_variants(self):
        for variant in (0, 1):
            value = row(variant)
            self.assertEqual(old.project_compositions("ai_designer_generations", value), {
                "status": "unknown", "reason": "ROOT_SHAPE", "compositions": [],
            })
            result = new.project_compositions("ai_designer_generations", value)
            self.assertEqual(result["status"], "present")
            self.assertEqual(result["compositions"], [contracts.command()])

    def test_all_three_historical_variants_preserve_inputs_and_detach_composition(self):
        for variant in range(3):
            value = row(variant)
            before = copy.deepcopy(value)
            result = new.project_compositions("ai_designer_generations", value)
            self.assertEqual(value, before)
            self.assertEqual(set(value["snapshot"]), set(ROOTS[variant]))
            self.assertEqual(result["compositions"], [contracts.command()])
            result["compositions"][0]["zone"]["processes"].append("changed")
            self.assertEqual(value, before)
            serialized = json.dumps(result)
            self.assertNotIn("SYNTHETIC_PRIVATE_BRIEF", serialized)
            for forbidden in ("referenceIntegrityVerified", "snapshot", "command", "referenceMaterialIds", "referenceCatalog"):
                self.assertNotIn(forbidden, result)

    def test_exactly_three_of_all_root_key_subsets_are_accepted(self):
        modern = row()["snapshot"]
        all_keys = ROOTS[2]
        accepted = []
        for bits in itertools.product((False, True), repeat=6):
            selected = {key: copy.deepcopy(modern[key]) for key, keep in zip(all_keys, bits) if keep}
            result = new.project_compositions("ai_designer_generations", {"snapshot": selected})
            if result["status"] == "present":
                accepted.append(frozenset(selected))
            else:
                self.assertEqual(result, {"status": "unknown", "reason": "ROOT_SHAPE", "compositions": []})
        self.assertEqual(set(accepted), {frozenset(keys) for keys in ROOTS})

    def test_optional_reference_types_validate_when_present_without_inventing_defaults(self):
        for variant in (1, 2):
            for catalog in (None, {}, {"synthetic-private-key": "synthetic-private-value"}):
                value = row(variant)
                value["snapshot"]["referenceCatalog"] = catalog
                if variant == 2:
                    value["snapshot"]["referenceMaterialIds"] = ["synthetic-private-id"]
                before = copy.deepcopy(value)
                result = new.project_compositions("ai_designer_generations", value)
                self.assertEqual(result["status"], "present")
                self.assertEqual(value, before)
                self.assertNotIn("synthetic-private", json.dumps(result))
        for key, invalid in (("referenceCatalog", []), ("referenceCatalog", "private"),
                             ("referenceCatalog", False), ("referenceMaterialIds", None),
                             ("referenceMaterialIds", {}), ("referenceMaterialIds", "private")):
            value = row()
            value["snapshot"][key] = invalid
            self.assertEqual(new.project_compositions("ai_designer_generations", value)["status"], "unknown")

    def test_required_objects_and_extra_root_keys_remain_unknown_for_all_versions(self):
        for variant in range(3):
            for key in BASE:
                for invalid in (None, [], "private", 1, False):
                    value = row(variant)
                    value["snapshot"][key] = invalid
                    self.assertEqual(new.project_compositions("ai_designer_generations", value), {
                        "status": "unknown", "reason": "ROOT_SHAPE", "compositions": [],
                    })
            value = row(variant)
            value["snapshot"]["synthetic-secret-unknown-field"] = "synthetic-secret-value"
            result = new.project_compositions("ai_designer_generations", value)
            self.assertEqual(result["status"], "unknown")
            self.assertNotIn("synthetic-secret", json.dumps(result))

    def test_underlying_command_agent_and_image_guards_preserved_for_legacy_rows(self):
        for variant in range(3):
            mutations = (
                lambda s: s["command"].pop("fingerprint"),
                lambda s: s["command"].update(unreviewed="private"),
                lambda s: s["command"].update(agent="display"),
                lambda s: s["command"].update(input={}),
                lambda s: s["command"]["input"]["creative_agent"].update(image=[]),
                lambda s: s["command"]["input"]["creative_agent"].update(image={"composition": []}),
            )
            for mutate in mutations:
                value = row(variant)
                mutate(value["snapshot"])
                result = new.project_compositions("ai_designer_generations", value)
                self.assertEqual(result["status"], "unknown")
                self.assertEqual(result["compositions"], [])
                self.assertNotIn("private", json.dumps(result))

    def test_known_no_composition_is_absent_in_every_historical_shape(self):
        for variant in range(3):
            self.assertEqual(new.project_compositions("ai_designer_generations", row(variant, present=False)), {
                "status": "absent", "reason": "KNOWN_INPUT_WITHOUT_COMPOSITION", "compositions": [],
            })

    def test_real_old_new_contracts_classify_every_historical_variant(self):
        for variant in range(3):
            for process in sorted(contracts.m.OLD_AREA):
                projected = new.project_compositions("ai_designer_generations", row(variant, process))
                self.assertEqual(projected["status"], "present")
                self.assertEqual(contracts.check(projected["compositions"][0]), {
                    "compatible": 1, "incompatible": 0, "unknown": 0,
                    "reason": "OLD_SCHEMA_AND_PROCESS_PRESERVED",
                })
            for process in contracts.NEW_PROCESSES:
                projected = new.project_compositions("ai_designer_generations", row(variant, process))
                classified = contracts.check(projected["compositions"][0])
                self.assertEqual((classified["compatible"], classified["incompatible"], classified["unknown"]), (0, 1, 0))
            for corrupt in ("unknown-process", "extra-composition-field", "invalid-geometry"):
                value = row(variant)
                composition = value["snapshot"]["command"]["input"]["creative_agent"]["image"]["composition"]
                if corrupt == "unknown-process":
                    composition["process"] = "private-unknown-process"
                elif corrupt == "extra-composition-field":
                    composition["private-unknown-field"] = "private-value"
                else:
                    composition["zone"]["px_per_cm"] = 0
                projected = new.project_compositions("ai_designer_generations", value)
                self.assertEqual(projected["status"], "present")
                classified = contracts.check(projected["compositions"][0])
                self.assertEqual((classified["compatible"], classified["incompatible"], classified["unknown"]), (0, 0, 1))
                self.assertNotIn("private", json.dumps(classified))


def pin(path):
    raw = path.read_bytes()
    return {"bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}


if __name__ == "__main__":
    import PIL
    import pydantic
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(LegacyGenerationProjectionTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    report = {
        "status": "passed" if result.wasSuccessful() else "failed", "testsRun": result.testsRun,
        "inheritedProjectorTests": 14, "failures": len(result.failures), "errors": len(result.errors),
        "scope": "local-synthetic-historical-roots-and-real-pinned-old-new-contracts",
        "serverOperations": 0, "databaseWrites": 0, "paidCalls": 0,
        "referenceIntegrityVerified": False, "fullSnapshotCompatibilityVerified": False,
        "versions": {"python": sys.version.split()[0], "pydantic": pydantic.__version__, "Pillow": PIL.__version__},
        "projector": pin(HERE / "compatibility-composition-paths-v2.py"),
        "tests": pin(Path(__file__)),
        "originalProjector": pin(OPS / "compatibility-composition-paths.py"),
        "originalProjectorTests": pin(OPS / "test_compatibility_composition_paths.py"),
        "contractsManifest": pin(FIXTURES / "manifest.json"),
        "sourceEvidence": [dict(label=label, commit=commit, gitBlob=blob, bytes=size, sha256=digest, line=line)
                           for label, commit, blob, size, digest, line in HISTORY],
    }
    (HERE / "legacy-generation-projection-validation.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8", newline="\n")
    raise SystemExit(0 if result.wasSuccessful() else 1)
