"""Tool sealing, fail-before-effects and simulated host composition checks."""
import base64
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]


def load(name):
    spec = importlib.util.spec_from_file_location("loader_test_" + name, Path(__file__).with_name(name + ".py"))
    result = importlib.util.module_from_spec(spec); spec.loader.exec_module(result)
    return result


L, P, F = load("loader"), load("prepare"), load("test_lifecycle")


def read(path):
    return (ROOT / path).read_bytes()


def raw(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":")).encode()


class Loader(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.raw = P.seal("a" * 40, read, L)
        cls.loader = read(L.SOURCES["loader"])

    def bundle(self):
        return L.Bundle(self.raw, L.sha(self.raw), self.loader)

    def test_deterministic_bundle_and_fresh_modules(self):
        self.assertEqual(self.raw, P.seal("a" * 40, read, L))
        bundle = self.bundle(); a, b = bundle.modules(), bundle.modules()
        self.assertIsNot(a["stage_controller"], b["stage_controller"])
        a["stage_controller"].OLD = None
        self.assertIsNotNone(b["stage_controller"].OLD)
        self.assertTrue(bundle.verify(L.sha(self.raw)))

    def test_whole_bundle_and_bootstrap_pins_checked(self):
        with self.assertRaisesRegex(ValueError, "DIGEST_CHANGED"):
            L.Bundle(self.raw + b" ", L.sha(self.raw), self.loader)
        with self.assertRaisesRegex(ValueError, "LOADER_CHANGED"):
            L.Bundle(self.raw, L.sha(self.raw), self.loader + b" ")
        with self.assertRaisesRegex(ValueError, "PLAN_TOOLS_CHANGED"):
            self.bundle().verify("b" * 64)

    def test_repeated_verification_keeps_all_pins_without_recompiling(self):
        bundle = self.bundle()
        with patch.object(L, "compile", side_effect=AssertionError("UNNECESSARY_RECOMPILE"), create=True):
            self.assertTrue(bundle.verify(bundle.digest))
            bundle._files["drain"] += b" "
            with self.assertRaises(ValueError): bundle.verify(bundle.digest)

    def test_missing_extra_renamed_or_changed_payload_rejected(self):
        for mutation in ("missing", "extra", "path", "bytes", "data"):
            with self.subTest(mutation=mutation):
                value = json.loads(self.raw)
                if mutation == "missing": del value["files"]["drain_sql"]
                if mutation == "extra": value["files"]["unexpected"] = value["files"]["drain"]
                if mutation == "path": value["files"]["drain"]["path"] = "../drain.py"
                if mutation == "bytes": value["files"]["drain"]["bytes"] = True
                if mutation == "data": value["files"]["drain"]["data"] = base64.b64encode(b"changed").decode()
                data = raw(value)
                with self.assertRaises(ValueError): L.Bundle(data, L.sha(data), self.loader)

    def test_duplicate_keys_and_nonfinite_json_refused(self):
        for data in (self.raw.replace(b'"format":', b'"format":"duplicate","format":', 1),
                     self.raw.replace(b'"sourceCommit":', b'"sourceCommit":NaN,"ignored":', 1)):
            with self.assertRaises(ValueError): L.Bundle(data, L.sha(data), self.loader)

    def test_all_sources_validated_before_execution(self):
        value = json.loads(self.raw)
        content = b"this is not valid python !"
        value["files"]["snapshot"].update(data=base64.b64encode(content).decode(), bytes=len(content), sha256=L.sha(content))
        data = raw(value)
        with self.assertRaises(SyntaxError): L.Bundle(data, L.sha(data), self.loader)

    def test_wrong_consent_never_enters_host_loader(self):
        bundle = self.bundle()
        plan = {"host": {"tools_sha256": bundle.digest}, "runtime": {
            side: {"agent_image": "sha256:" + "a" * 64, "manifest_sha256": "b" * 64,
                   "policy_version": str(version)} for side, version in (("before", 3), ("after", 4))},
                "before_version": 3, "after_version": 4}
        own = bundle.modules()
        with patch.object(bundle, "modules", return_value=own), patch.object(own["host_loader"], "run") as run:
            with self.assertRaisesRegex(ValueError, "AUTHORIZATION_REQUIRED"):
                bundle.run("apply", plan, "wrong")
            run.assert_not_called()

    def test_installed_bootstrap_drift_prevents_loading(self):
        own = self.bundle().modules()
        with patch.object(own["stage_support"], "safe_read", return_value=b"changed"), patch.object(
                own["stage_controller"], "module") as module:
            with self.assertRaisesRegex(ValueError, "INSTALLED_TOOL_CHANGED"):
                own["host_loader"].installed_runtime(own, own["delivery"], {})
            module.assert_not_called()

    def test_stage_rechecks_actual_proof_against_candidate(self):
        own = self.bundle().modules(); host = own["host_loader"]
        value = load("test_delivery").candidate()
        derive = own["delivery"].Derivation(value, "review-policy-synthetic")
        plan = {"host": {"tools_sha256": "a" * 64}, "candidate": value,
                "before_version": 3, "after_version": 4, "runtime": {
                    side: {"agent_image": "sha256:" + "b" * 64, "manifest_sha256": "c" * 64,
                           "policy_version": str(version)} for side, version in (("before", 3), ("after", 4))}}
        controller = own["stage_controller"]
        for changed in (False, True):
            with self.subTest(changed=changed):
                def stage(_helper, bound, _files, changed=changed):
                    proof = {**value["proofs"]["agent"]}
                    if changed: proof["files"] += 1
                    controller.verify_image_proof(bound, "agent", proof)
                    return {"status": "synthetic-stage", "databaseWrites": 0}
                with patch.object(host.sys, "platform", "linux"), patch.object(host.os, "geteuid", return_value=0, create=True), patch.object(
                        host.socket, "gethostname", return_value="ido-staging-app-01"), patch.object(
                        host, "candidate", return_value=(derive, {})), patch.object(controller, "stage", side_effect=stage):
                    if changed:
                        with self.assertRaisesRegex(ValueError, "STAGE_PROOF_CHANGED"):
                            host.run("stage", own, plan, own["switch"].digest(plan), lambda _s: True, "SQL")
                    else:
                        result = host.run("stage", own, plan, own["switch"].digest(plan), lambda _s: True, "SQL")
                        self.assertEqual(result["status"], "review-policy-staged-not-active")
                        self.assertFalse(result["aiPolicyMigrated"])

    def test_sealed_loader_dispatches_both_reverse_entry_modes(self):
        recovery = load("test_recovery")
        for entry, mode in (("healthy", "check"), ("stopped", "check"), ("stopped", "apply")):
            with self.subTest(entry=entry, mode=mode), tempfile.TemporaryDirectory() as folder:
                fixture = recovery.fixture(Path(folder), entry)
                bundle = self.bundle(); own = bundle.modules()
                own["database"] = fixture.life.modules["database"]
                fixture.plan["host"]["tools_sha256"] = bundle.digest
                host = own["host_loader"]
                with patch.object(bundle, "modules", return_value=own), patch.object(host.sys, "platform", "linux"), patch.object(
                        host.os, "geteuid", return_value=0, create=True), patch.object(host.socket, "gethostname", return_value="ido-staging-app-01"), patch.object(
                        host, "candidate", return_value=(None, {})), patch.object(host, "installed_runtime", return_value=fixture.runtime), patch.object(
                        own["switch"], "_drain_validator", side_effect=AssertionError("ADJACENT_IMPORT")):
                    result = bundle.run(mode, fixture.plan, own["switch"].digest(fixture.plan))
                expected = ("switched" if mode == "apply" else "review-policy-stopped-entry-verified"
                            if entry == "stopped" else "review-policy-reverse-preflight-passed")
                self.assertEqual(result["status"], expected)
                self.assertEqual(fixture.events[-1], "close")
                if mode == "check":
                    self.assertNotIn("migrate", fixture.events); self.assertNotIn("takeover", fixture.events)
                else:
                    self.assertEqual(fixture.events.count("migrate"), 1)
                    self.assertFalse(fixture.policy["settings"]["enabled"])

    def compose(self, mode, failing_constructor=False):
        with tempfile.TemporaryDirectory() as folder:
            fixture = F.Fixture(Path(folder))
            bundle = self.bundle(); own = bundle.modules()
            # Keep the fixture's frozen synthetic plan. This isolates the real
            # sealed switch/host wrapper with a simulated existing owner.
            host = own["host_loader"]
            with patch.object(host.sys, "platform", "linux"), patch.object(host.os, "geteuid", return_value=0, create=True), patch.object(
                    host.socket, "gethostname", return_value="ido-staging-app-01"), patch.object(
                    host, "candidate", return_value=(None, {})), patch.object(host, "installed_runtime", return_value=fixture.runtime), patch.object(
                    own["lifecycle"], "Lifecycle", side_effect=ValueError("CONSTRUCTOR_FAILED") if failing_constructor else None,
                    return_value=fixture.life), patch.object(own["switch"], "_drain_validator", side_effect=AssertionError("ADJACENT_IMPORT")):
                if failing_constructor:
                    with self.assertRaisesRegex(ValueError, "CONSTRUCTOR_FAILED"):
                        host.run(mode, own, fixture.plan, F.DB.digest(fixture.plan), lambda _s: True, "synthetic SQL")
                else:
                    result = host.run(mode, own, fixture.plan, F.DB.digest(fixture.plan), lambda _s: True, "synthetic SQL")
                    self.assertIn(result["status"], ("switched", "review-policy-preflight-passed"))
            self.assertEqual(fixture.events[-1], "close")
            if mode == "check" or failing_constructor:
                self.assertNotIn("systemctl-stop", fixture.events)
                self.assertFalse((Path(folder) / "review-policy-rehearsal").exists())
            else:
                self.assertIn("migrate", fixture.events)

    def test_sealed_switch_uses_verified_in_memory_drain(self):
        self.compose("apply")

    def test_preflight_has_no_claim_or_service_stop(self):
        self.compose("check")

    def test_constructor_failure_closes_original_runtime(self):
        self.compose("apply", failing_constructor=True)


    def test_inspection_consent_and_tools_fail_before_host(self):
        fixture_module = load("test_inspection")
        with tempfile.TemporaryDirectory() as folder:
            fixture = fixture_module.Fixture(Path(folder))
            bundle = self.bundle(); own = bundle.modules()
            fixture.request["tools_sha256"] = bundle.digest
            with patch.object(bundle, "modules", return_value=own), patch.object(own["host_loader"], "inspect") as host:
                with self.assertRaisesRegex(ValueError, "AUTHORIZATION_REQUIRED"):
                    bundle.inspect(fixture.request, "wrong")
                fixture.request["tools_sha256"] = "0" * 64
                with self.assertRaisesRegex(ValueError, "PLAN_TOOLS_CHANGED"):
                    bundle.inspect(fixture.request, own["database"].digest(fixture.request))
                host.assert_not_called()

    def inspection(self, fail=False):
        fixture_module = load("test_inspection")
        with tempfile.TemporaryDirectory() as folder:
            fixture = fixture_module.Fixture(Path(folder))
            bundle = self.bundle(); own = bundle.modules(); host = own["host_loader"]
            fixture.request["tools_sha256"] = bundle.digest
            original_tools = fixture.request["prior_plan"]["host"]["tools_sha256"]
            if fail: fixture.base.open = True
            with patch.object(bundle, "modules", return_value=own), patch.object(host.sys, "platform", "linux"), patch.object(
                    host.os, "geteuid", return_value=0, create=True), patch.object(host.socket, "gethostname", return_value="ido-staging-app-01"), patch.object(
                    host, "candidate", return_value=(None, {})), patch.object(host, "installed_runtime", return_value=fixture.runtime), patch.object(
                    own["inspection"], "ROOT", fixture.units_root):
                if fail:
                    with self.assertRaisesRegex(ValueError, "ADMISSION_OPEN"):
                        bundle.inspect(fixture.request, own["database"].digest(fixture.request))
                else:
                    result = bundle.inspect(fixture.request, own["database"].digest(fixture.request))
                    self.assertEqual(result["report"]["database"]["commit"], "unverified")
                    self.assertFalse(result["report"]["containersChanged"])
            self.assertEqual(fixture.base.events[-1], "close")
            self.assertEqual(fixture.request["prior_plan"]["host"]["tools_sha256"], original_tools)
            self.assertNotEqual(original_tools, bundle.digest)
            self.assertNotIn("systemctl-stop", fixture.base.events)

    def test_sealed_inspection_accepts_immutable_historical_plan_and_closes(self):
        self.inspection()

    def test_sealed_inspection_failure_closes_runtime_without_cleanup_actions(self):
        self.inspection(fail=True)


    def test_cleanup_consent_and_bundle_checked_before_host(self):
        fixtures = load("test_cleanup")
        with tempfile.TemporaryDirectory() as folder:
            fixture = fixtures.Fixture(Path(folder))
            bundle = self.bundle(); own = bundle.modules()
            plan = fixture.plan_cleanup; plan["tools_sha256"] = bundle.digest
            with patch.object(bundle, "modules", return_value=own), patch.object(own["host_loader"], "cleanup") as host:
                with self.assertRaisesRegex(ValueError, "AUTHORIZATION_REQUIRED"):
                    bundle.cleanup("apply", plan, "wrong")
                plan["tools_sha256"] = "0" * 64
                with self.assertRaisesRegex(ValueError, "PLAN_TOOLS_CHANGED"):
                    bundle.cleanup("apply", plan, own["database"].digest(plan))
                host.assert_not_called()

    def cleanup(self, mode, fail=False):
        fixtures = load("test_cleanup")
        with tempfile.TemporaryDirectory() as folder:
            fixture = fixtures.Fixture(Path(folder))
            bundle = self.bundle(); own = bundle.modules(); host = own["host_loader"]
            fixture.request["tools_sha256"] = bundle.digest
            fixture.inspector.request["tools_sha256"] = bundle.digest
            fixture.bind_plan()
            if fail: fixture.containers["a" * 64]["State"]["ExitCode"] = 137
            with patch.object(bundle, "modules", return_value=own), patch.object(host.sys, "platform", "linux"), patch.object(
                    host.os, "geteuid", return_value=0, create=True), patch.object(host.socket, "gethostname", return_value="ido-staging-app-01"), patch.object(
                    host, "candidate", return_value=(None, {})), patch.object(host, "installed_runtime", return_value=fixture.runtime), patch.object(
                    own["inspection"], "ROOT", fixture.units_root):
                if fail:
                    with self.assertRaises(ValueError):
                        bundle.cleanup(mode, fixture.plan_cleanup, own["database"].digest(fixture.plan_cleanup))
                else:
                    result = bundle.cleanup(mode, fixture.plan_cleanup, own["database"].digest(fixture.plan_cleanup))
                    self.assertEqual(result["containersRemoved"], 2 if mode == "apply" else 0)
                    self.assertFalse(result["databaseVerified"])
            self.assertEqual(fixture.base.events[-1], "close")
            self.assertEqual(len(fixture.actions), 2 if mode == "apply" and not fail else 0)
            self.assertFalse((fixture.folder / "databases-released.json").exists())
            self.assertNotIn("database-read", fixture.commands)

    def test_sealed_cleanup_check_and_apply_close_runtime(self):
        self.cleanup("check")
        self.cleanup("apply")

    def test_sealed_cleanup_failure_closes_runtime_without_extra_actions(self):
        self.cleanup("apply", fail=True)


if __name__ == "__main__":
    unittest.main()
