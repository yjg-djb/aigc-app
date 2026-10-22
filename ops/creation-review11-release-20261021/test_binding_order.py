"""Pure local regressions using the original database binding and FakeDocker."""
import copy
import hashlib
import importlib.util
import json
import os
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
OPS = Path(os.environ.get("REVIEW11_OPS", "C:/Users/pp/Documents/Codex/ido-claude-full-20261013/ops/creation-review11-release-20261021"))


def load_file(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


helper = load_file("binding_order", HERE / "binding-order-observation.py")
fixtures = load_file("original_binding_fixtures", OPS / "test_database_observation.py")


class BindingOrderTests(unittest.TestCase):
    def make(self, install=True):
        module = fixtures.load()
        expected, state, template, snapshot, docker = fixtures.fixture(module)
        observations = []
        if install:
            helper.install(module.__dict__, observations)
        return module, expected, state, template, snapshot, docker, observations

    def value(self):
        module, _, state, template, _, docker, _ = self.make(False)
        return module.binding(docker, state["resources"], template)

    def test_normalize_preserves_all_fields_and_other_list_order_without_mutation(self):
        value = self.value()
        value["root-secret-key"] = {"nested": ["second", "first"]}
        value["container"]["private-extra"] = [3, 1, 2]
        value["container"]["mounts"][0]["private-mount-extra"] = ["z", "a"]
        value["container"]["networks"]["another-metadata-key"] = [9, 1]
        value["volume"]["private-volume-extra"] = {"value": "retained"}
        original = copy.deepcopy(value)
        normalized = helper.normalize(value)
        self.assertEqual(value, original)
        expected = copy.deepcopy(value)
        expected["container"]["mounts"].reverse()
        expected["container"]["configuredMounts"].reverse()
        self.assertEqual(normalized, expected)
        self.assertEqual(helper.normalize(normalized), normalized)
        normalized["container"]["private-extra"].append(4)
        self.assertEqual(value, original)

    def test_order_only_false_positive_reproduces_original_and_passes_normalized_collect(self):
        for keys in (("mounts",), ("configuredMounts",), ("mounts", "configuredMounts")):
            with self.subTest(keys=keys):
                def reorder(kind, value):
                    if kind == "container":
                        for key in keys:
                            value[key].reverse()
                original, e, _, _, snapshot, docker, _ = self.make(False)
                docker.after = reorder
                with self.assertRaisesRegex(ValueError, "REVIEW11_DATABASE_BINDING_CHANGED"):
                    original.collect(snapshot, docker, e)
                module, e, state, template, snapshot, docker, observations = self.make()
                initial = copy.deepcopy(docker.values)
                docker.after = reorder
                report = module.collect(snapshot, docker, e)
                self.assertEqual(len(docker.queries), 1)
                self.assertEqual(len(docker.reads), 6)
                self.assertEqual(report["databaseBindingSha256"], module.sha(module.canonical(helper.normalize(initial))))
                self.assertFalse(report["rolloutReady"])
                self.assertEqual(observations[1]["changedFields"], ["container." + key for key in keys])
                self.assertFalse(observations[1]["normalizedChanged"])
                self.assertEqual(observations[1]["normalizedChangedFields"], [])
                for key, _ in helper.LISTS:
                    self.assertEqual(observations[1]["listOrderOnly"][key], key in keys)
                third = module.binding(docker, state["resources"], template)
                self.assertEqual(module.sha(module.canonical(third)), report["databaseBindingSha256"])
                self.assertEqual(len(observations), 3)

    def test_stable_collect_receipt_only_changes_binding_hash(self):
        original, e, _, _, snapshot, docker, _ = self.make(False)
        prior = original.collect(snapshot, docker, e)
        module, e, _, _, snapshot, docker, observations = self.make()
        current = module.collect(snapshot, docker, e)
        self.assertNotEqual(prior.pop("databaseBindingSha256"), current.pop("databaseBindingSha256"))
        self.assertEqual(prior, current)
        self.assertEqual(observations[0], {
            "check": 1, "baselineCaptured": True,
            "orderNormalizationApplied": ["container.mounts", "container.configuredMounts"],
        })
        self.assertEqual(observations[1]["changedFields"], [])
        self.assertFalse(observations[1]["normalizedChanged"])

    def test_real_changes_remain_refused_with_safe_evidence(self):
        mutations = (
            ("container", "restartCount", 1, "container.restartCount", False),
            ("container", "started", "2026-10-22T00:00:00Z", "container.started", False),
            ("volume", "created", "2026-10-22T00:00:00Z", "volume.created", False),
            ("network", "secret-network-key", "secret-network-value", None, True),
            ("container", "secret-key", {"secret": [2, 1]}, None, True),
        )
        for group, field, value, label, unknown in mutations:
            with self.subTest(field=field):
                module, e, _, _, snapshot, docker, observations = self.make()
                def change(kind, data):
                    if kind == "container":
                        data["mounts"].reverse()
                    if kind == group:
                        data[field] = value
                docker.after = change
                with self.assertRaisesRegex(ValueError, "REVIEW11_DATABASE_BINDING_CHANGED"):
                    module.collect(snapshot, docker, e)
                self.assertEqual(len(observations), 2)
                self.assertTrue(observations[1]["normalizedChanged"])
                self.assertEqual(observations[1]["normalizedChangedFields"], [] if label is None else [label])
                self.assertEqual(observations[1]["normalizedUnknownFieldChanged"], unknown)
                serialized = json.dumps(observations)
                for secret in ("secret-network-key", "secret-network-value", "secret-key", "2026-10-22"):
                    self.assertNotIn(secret, serialized)

    def test_nested_mount_field_and_network_value_are_not_normalized_away(self):
        for field in ("mounts", "networks"):
            with self.subTest(field=field):
                module, e, _, _, snapshot, docker, observations = self.make()
                def change(kind, data):
                    if kind != "container":
                        return
                    if field == "mounts":
                        data[field][0]["private-metadata"] = "private-value"
                    else:
                        next(iter(data[field].values()))["IPAddress"] = "private-value"
                    data["mounts"].reverse()
                docker.after = change
                with self.assertRaisesRegex(ValueError, "REVIEW11_DATABASE_BINDING_CHANGED"):
                    module.collect(snapshot, docker, e)
                self.assertEqual(observations[1]["normalizedChangedFields"], ["container." + field])
                self.assertTrue(observations[1]["normalizedChanged"])
                self.assertNotIn("private", json.dumps(observations))

    def test_other_list_order_and_unknown_top_level_fields_are_significant(self):
        before = self.value()
        before["secret-root-key"] = [2, 1]
        before["container"]["secret-list-key"] = [2, 1]
        after = copy.deepcopy(before)
        after["secret-root-key"].reverse()
        after["container"]["secret-list-key"].reverse()
        result = helper.compare(before, after)
        self.assertTrue(result["normalizedChanged"])
        self.assertTrue(result["unknownFieldChanged"])
        self.assertTrue(result["normalizedUnknownFieldChanged"])
        self.assertEqual(result["changedFields"], [])
        self.assertNotIn("secret", json.dumps(result))

    def test_order_metadata_distinguishes_order_change_from_order_only(self):
        before = self.value()
        after = copy.deepcopy(before)
        after["container"]["mounts"][0]["extra-secret-key"] = "extra-secret-value"
        after["container"]["mounts"].reverse()
        result = helper.compare(before, after)
        self.assertTrue(result["rawOrderingChanged"]["mounts"])
        self.assertFalse(result["listOrderOnly"]["mounts"])
        self.assertTrue(result["normalizedChanged"])
        self.assertNotIn("secret", json.dumps(result))

    def test_shape_guard_exact_two_unique_expected_targets(self):
        changes = (
            lambda v: v.pop("container"),
            lambda v: v.update(volume=[]),
            lambda v: v["container"].update(mounts=()),
            lambda v: v["container"]["mounts"].pop(),
            lambda v: v["container"]["mounts"].append(copy.deepcopy(v["container"]["mounts"][0])),
            lambda v: v["container"]["mounts"][0].update(Destination="/candidate-start.sh"),
            lambda v: v["container"]["mounts"][0].update(Destination="private-unknown-target"),
            lambda v: v["container"]["mounts"].__setitem__(0, "private-not-dict"),
            lambda v: v["container"]["configuredMounts"][0].update(Target=None),
            lambda v: v["container"]["configuredMounts"][0].update(Target="/candidate-start.sh"),
            lambda v: v["container"].update(configuredMounts={}),
        )
        for change in changes:
            value = self.value()
            change(value)
            before = copy.deepcopy(value)
            with self.assertRaisesRegex(ValueError, "^REVIEW11_DATABASE_BINDING_NORMALIZATION_SHAPE$"):
                helper.normalize(value)
            self.assertEqual(value, before)

    def test_original_validator_still_rejects_invalid_mounts_before_query(self):
        changes = (
            lambda c: c["mounts"][0].update(Source="private-wrong-path"),
            lambda c: c["mounts"][0].update(RW=False),
            lambda c: c["mounts"][0].update(Destination="/candidate-start.sh"),
            lambda c: c["configuredMounts"][0].update(ReadOnly=True),
            lambda c: c["configuredMounts"][0].update(privateExtra="private-value"),
        )
        for change in changes:
            module, e, _, _, snapshot, docker, observations = self.make()
            change(docker.values["container"])
            with self.assertRaisesRegex(ValueError, "REVIEW11_DATABASE_MOUNTS"):
                module.collect(snapshot, docker, e)
            self.assertEqual(docker.queries, [])
            self.assertEqual(observations, [])

    def test_late_original_rejection_keeps_prior_evidence_and_error_identity(self):
        first = self.value()
        failure = ValueError("PRIVATE_ORIGINAL_EXCEPTION")
        calls = []
        def original(*args, **kwargs):
            calls.append((args, kwargs))
            if len(calls) == 2:
                raise failure
            return first
        namespace, observations = {"binding": original}, []
        helper.install(namespace, observations)
        namespace["binding"]("first", flag=True)
        with self.assertRaises(ValueError) as caught:
            namespace["binding"]("second", flag=False)
        self.assertIs(caught.exception, failure)
        self.assertEqual(calls, [(("first",), {"flag": True}), (("second",), {"flag": False})])
        self.assertEqual(len(observations), 1)
        self.assertNotIn("PRIVATE", json.dumps(observations))

    def test_wrapper_returns_detached_copy_and_keeps_detached_baseline(self):
        original_value = self.value()
        initial = copy.deepcopy(original_value)
        namespace, observations = {"binding": lambda: original_value}, []
        helper.install(namespace, observations)
        normalized = namespace["binding"]()
        normalized["container"]["restartCount"] = 99
        self.assertEqual(original_value, initial)
        original_value["container"]["restartCount"] = 1
        namespace["binding"]()
        self.assertTrue(observations[1]["normalizedChanged"])
        self.assertEqual(observations[1]["normalizedChangedFields"], ["container.restartCount"])


def pin(path):
    raw = path.read_bytes()
    return {"bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(BindingOrderTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    report = {
        "status": "passed" if result.wasSuccessful() else "failed",
        "testsRun": result.testsRun,
        "failures": len(result.failures), "errors": len(result.errors),
        "scope": "local-synthetic-original-binding-and-collect",
        "serverOperations": 0, "databaseWrites": 0, "realSqlQueries": 0,
        "helper": pin(HERE / "binding-order-observation.py"),
        "tests": pin(Path(__file__)),
        "originalBinding": pin(OPS / "database-observation.py"),
        "originalFixtures": pin(OPS / "test_database_observation.py"),
        "originalMetadataComparator": pin(OPS / "diagnose-classifier-and-binding.py"),
    }
    (HERE / "binding-order-validation.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8", newline="\n")
    raise SystemExit(0 if result.wasSuccessful() else 1)
