"""Sealed observation/quiescence entry points and host lifetime ownership."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import test_loader as L
import test_quiesce as Q


class Loader(unittest.TestCase):
    def fixture(self):
        temporary = tempfile.TemporaryDirectory(); self.addCleanup(temporary.cleanup)
        f = Q.Fixture(Path(temporary.name))
        raw = L.P.seal("a" * 40, L.read, L.L)
        bundle = L.L.Bundle(raw, L.L.sha(raw), L.read(L.L.SOURCES["loader"]))
        f.request["tools_sha256"] = bundle.digest; f.bind_quiesce()
        return f, bundle, bundle.modules()

    def test_auth_and_tools_fail_before_host_access(self):
        f, bundle, own = self.fixture()
        with patch.object(bundle, "modules", return_value=own), patch.object(own["host_loader"], "quiesce") as host:
            with self.assertRaisesRegex(ValueError, "AUTHORIZATION_REQUIRED"):
                bundle.quiesce("apply", f.plan_quiesce, "wrong")
            f.plan_quiesce["tools_sha256"] = "0" * 64
            with self.assertRaisesRegex(ValueError, "PLAN_TOOLS_CHANGED"):
                bundle.quiesce("apply", f.plan_quiesce, "wrong")
            host.assert_not_called()
        with patch.object(bundle, "modules", return_value=own), patch.object(own["host_loader"], "inspect") as host:
            with self.assertRaisesRegex(ValueError, "AUTHORIZATION_REQUIRED"): bundle.observe_helpers(f.request, "wrong")
            host.assert_not_called()

    def compose(self, mode, fail=False):
        f, bundle, own = self.fixture(); host = own["host_loader"]
        if fail: f.comm = b"bash\n"
        with patch.object(bundle, "modules", return_value=own), patch.object(host.sys, "platform", "linux"), patch.object(
                host.os, "geteuid", return_value=0, create=True), patch.object(host.socket, "gethostname", return_value="ido-staging-app-01"), patch.object(
                host, "candidate", return_value=(None, {})), patch.object(host, "installed_runtime", return_value=f.runtime), patch.object(
                own["inspection"], "ROOT", f.units_root):
            if mode == "observe":
                result = bundle.observe_helpers(f.request, own["database"].digest(f.request))
                self.assertTrue(result["report"]["helpersOnly"]); self.assertIsNone(result["privatePolicySnapshot"])
            elif fail:
                with self.assertRaisesRegex(ValueError, "POSTMASTER_NOT_READY"):
                    bundle.quiesce(mode, f.plan_quiesce, own["database"].digest(f.plan_quiesce))
            else:
                result = bundle.quiesce(mode, f.plan_quiesce, own["database"].digest(f.plan_quiesce))
                self.assertEqual(result["containersSignaled"], 2 if mode == "apply" else 0)
        self.assertEqual(f.base.events[-1], "close")
        self.assertEqual(len(f.actions), 2 if mode == "apply" and not fail else 0)
        self.assertNotIn("database-read", f.commands)
        self.assertFalse((f.folder / "databases-released.json").exists())

    def test_observation_works_without_database_query(self): self.compose("observe")
    def test_check_closes_without_dispatch(self): self.compose("check")
    def test_apply_dispatches_once_and_closes(self): self.compose("apply")
    def test_failure_closes_without_dispatch(self): self.compose("apply", fail=True)
