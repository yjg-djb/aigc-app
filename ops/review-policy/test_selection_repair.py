"""Selection repair orchestration with simulated host effects; Linux writer tested separately."""
import copy
import tempfile
import unittest
from contextlib import ExitStack
from pathlib import Path
from types import SimpleNamespace as NS
from unittest.mock import patch

import test_inspection as F

M, R, DB = F.load("cleanup"), F.load("selection_repair"), F.F.DB


class Fixture(F.Fixture):
    def __init__(self, root, target="before"):
        super().__init__(root)
        self.now, self.actions, self.on_record, self.on_write, self.on_reload = 1802, [], None, None, None
        self.active = "inactive"
        self.runtime.window = NS(clock=lambda: self.now, elapsed=lambda a, b: b - a)
        self.own.update(inspection=F.I, cleanup=M, selection_repair=R)
        self.C.write_new = self.record
        self.base.selected = target
        self.baseline = {u: {"unit": ("fixed-unit-" + u).encode(), "theme": b"fixed-theme"} for u in R.UNITS}
        for u in R.UNITS:
            (self.units_root / u).write_bytes(self.baseline[u]["unit"])
            self.set_unit(u, disk="after" if target == "before" else "before", start=target, reload=True)
        self.runtime.binding.baseline_units = lambda: copy.deepcopy(self.baseline)
        self.runtime.binding.verify_effective_units = lambda side: F.I.selection(self.runtime, self.plan) == {
            "runtime": side, "alignment": "aligned",
            "units": {u: {"disk": side, "start": side, "stop": side if u == R.UNITS[0] else None,
                          "reloadPending": False} for u in R.UNITS}}
        self.bind_plan()

    def observe(self):
        with patch.object(F.I, "ROOT", self.units_root): return self.inspector.observe_helpers()["report"]

    def bind_plan(self, operation="review-policy-align-fixture"):
        self.inspector = F.I.Inspector(self.runtime, self.request, DB.digest(self.request), self.own,
            lambda value: value == self.request["tools_sha256"], "fixed-sql")
        self.plan_align = {"format": "ido-review-policy-selection-repair-v1", "operation": operation,
            "tools_sha256": self.request["tools_sha256"], "window_seconds": 600,
            "inspection": copy.deepcopy(self.request), "evidence": self.observe(), "target": self.base.selected}
        self.repair = R.repair_class(M.Cleanup)(self.runtime, self.plan_align, DB.digest(self.plan_align), self.own,
            lambda value: value == self.request["tools_sha256"], "fixed-sql")

    def record(self, path, raw, mode):
        if path.parent != self.C.PRIVATE / self.plan_align["operation"] or mode != 0o400:
            raise AssertionError("UNEXPECTED_JOURNAL_WRITE")
        with path.open("xb") as stream: stream.write(raw)
        if self.on_record: self.on_record(path)

    def command(self, args, **kw):
        if args == ["/usr/bin/systemctl", "daemon-reload"]:
            self.actions.append("reload")
            if self.on_reload: return self.on_reload()
            self.load_disk()
            return b""
        if args[:2] == ["/usr/bin/systemctl", "show"] and args[3:] == ["--property=ActiveState", "--value"]:
            return self.active.encode()
        return super().command(args, **kw)

    def load_disk(self):
        U = self.runtime.units
        for u in R.UNITS:
            raw = (self.units_root / (u + ".d") / U.DROPIN).read_bytes()
            side = next(s for s in ("before", "after") if raw == U.dropins(self.plan["runtime"][s]["directory"])[u])
            self.set_unit(u, disk=side, start=side)

    def replace(self, selector, unit, expected, content, pending):
        selector.check()
        path = self.units_root / (unit + ".d") / self.runtime.units.DROPIN
        if path.read_bytes() != expected: raise ValueError("CAS_MISMATCH")
        path.write_bytes(content)
        self.actions.append(unit); self.unit_values[unit]["NeedDaemonReload"] = "yes"
        if self.on_write: self.on_write(unit)

    def patches(self):
        stack = ExitStack()
        stack.enter_context(patch.object(F.I, "ROOT", self.units_root))
        stack.enter_context(patch.object(self.runtime.units, "ROOT", self.units_root))
        stack.enter_context(patch.object(R, "atomic_replace",
            lambda selector, _units, u, old, new, pending: self.replace(selector, u, old, new, pending)))
        return stack

    def execute(self, mode="apply"):
        with self.patches(): return self.repair.preflight() if mode == "check" else self.repair.apply()


class SelectionRepair(unittest.TestCase):
    def fixture(self, **kw):
        temp = tempfile.TemporaryDirectory(); self.addCleanup(temp.cleanup)
        return Fixture(Path(temp.name), **kw)

    def test_both_targets_preserve_runtime_business_and_original_journal(self):
        for target in ("before", "after"):
            f = self.fixture(target=target)
            original = {p: p.read_bytes() for p in f.folder.iterdir()}
            state, volumes = copy.deepcopy(f.runtime.reader.read()), copy.deepcopy(f.volumes)
            result = f.execute()
            self.assertEqual(f.actions, [*R.UNITS, "reload"])
            self.assertEqual(result["selection"]["alignment"], "aligned")
            self.assertEqual(result["target"], target); self.assertEqual(result["unitFilesChanged"], 2)
            self.assertEqual(state, f.runtime.reader.read()); self.assertEqual(volumes, f.volumes)
            self.assertEqual(original, {p: p.read_bytes() for p in f.folder.iterdir()})
            for key in ("runtimeStateChanged", "databaseVerified", "containersChanged", "admissionOpened",
                        "automaticRetry", "resumeAuthorized", "deploymentAuthorized"): self.assertFalse(result[key])
            self.assertFalse(f.base.open); self.assertTrue(f.base.stopped); self.assertFalse(f.containers)
            self.assertNotIn("database-read", f.commands)
            self.assertTrue((f.repair.folder / "complete.json").is_file())

    def test_check_readonly_and_only_changed_file_written(self):
        f = self.fixture(); f.set_unit(R.UNITS[1]); f.bind_plan()
        self.assertEqual(f.execute("check")["status"], "review-policy-selection-repair-preflight-passed")
        self.assertEqual(f.actions, []); self.assertFalse(f.repair.folder.exists())
        self.assertEqual(f.execute()["unitFilesChanged"], 1)
        self.assertEqual(f.actions, [R.UNITS[0], "reload"])

    def test_reload_only_loaded_start_stop_and_pending(self):
        for mismatch in ("start", "stop", "pending"):
            f = self.fixture()
            for u in R.UNITS: f.set_unit(u)
            f.set_unit(R.UNITS[0], start="after" if mismatch == "start" else "before",
                       stop="after" if mismatch == "stop" else "before", reload=mismatch == "pending")
            f.bind_plan()
            self.assertEqual(f.execute()["unitFilesChanged"], 0); self.assertEqual(f.actions, ["reload"])

    def test_cannot_choose_other_runtime_or_repair_aligned_state(self):
        f = self.fixture(); plan = copy.deepcopy(f.plan_align); plan["target"] = "after"
        with self.assertRaisesRegex(ValueError, "CANNOT_CHANGE_RUNTIME"): R.validate(plan, DB.digest(plan), f.own)
        for u in R.UNITS: f.set_unit(u)
        with self.assertRaises(ValueError): f.bind_plan()

    def test_helpers_and_foreign_peers_block_before_claim(self):
        for kind in ("created", "exited", "running", "foreign"):
            f = self.fixture()
            if kind == "foreign": f.peers[f.owner.specs["identity-db"]["volume"]] = ["f" * 64]
            else: f.helper(state=kind, binding=kind != "created", start=kind != "created")
            with self.assertRaises(ValueError): f.execute()
            self.assertEqual(f.actions, []); self.assertFalse(f.repair.folder.exists())
            self.assertNotIn("database-read", f.commands)

    def test_unknown_baseline_dropin_or_loaded_command_blocks(self):
        for kind in ("unit", "theme", "extra", "disk", "loaded"):
            f = self.fixture(); unit = R.UNITS[0]; folder = f.units_root / (unit + ".d")
            if kind == "unit": (f.units_root / unit).write_bytes(b"changed")
            if kind == "theme": (folder / f.runtime.units.THEME).write_bytes(b"changed")
            if kind == "extra": (folder / "unapproved.conf").write_bytes(b"changed")
            if kind == "disk": (folder / f.runtime.units.DROPIN).write_bytes(b"changed")
            if kind == "loaded": f.unit_values[unit]["ExecStart"] = "unknown"
            with self.assertRaises(ValueError): f.execute()
            self.assertEqual(f.actions, []); self.assertFalse(f.repair.folder.exists())

    def test_state_journal_lease_gate_active_and_tool_drift_block(self):
        for kind in ("state", "journal", "lease", "gate", "active", "tools"):
            f = self.fixture()
            if kind == "state": f.runtime.reader.read = lambda f=f: {**f.base.state(), "revision": 2}
            if kind == "journal": f.write("sql-claim", {"changed": True})
            if kind == "lease": f.runtime.lease = lambda: False
            if kind == "gate": f.base.open = True
            if kind == "active": f.active = "activating"
            if kind == "tools": f.repair.verify = lambda _s: False
            with self.assertRaises(ValueError): f.execute()
            self.assertEqual(f.actions, []); self.assertFalse(f.repair.folder.exists())

    def test_claim_tamper_and_expiry_block_first_write(self):
        for kind in ("claim", "intent", "state", "expiry", "journal"):
            f = self.fixture()
            def change(path, kind=kind, f=f):
                if path.name != "unit-0-write-claim.json": return
                if kind == "claim": path.write_bytes(b"changed")
                if kind == "intent": (path.parent / "intent.json").write_bytes(b"changed")
                if kind == "state": f.runtime.reader.read = lambda f=f: {**f.base.state(), "revision": 2}
                if kind == "expiry": f.now += 600
                if kind == "journal": f.write("sql-claim", {"changed": True})
            f.on_record = change
            with self.assertRaises(ValueError): f.execute()
            self.assertEqual(f.actions, []); self.assertFalse((f.repair.folder / "complete.json").exists())

    def test_write_ack_loss_requires_fresh_plan_to_finish_partial(self):
        f = self.fixture()
        def lost(_u): raise OSError("WRITE_ACK_LOST")
        f.on_write = lost
        with self.assertRaisesRegex(OSError, "WRITE_ACK_LOST"): f.execute()
        self.assertEqual(f.actions, [R.UNITS[0]])
        self.assertFalse((f.repair.folder / "complete.json").exists())
        with self.assertRaisesRegex(ValueError, "ALREADY_CLAIMED"): f.execute()
        self.assertEqual(f.observe()["selection"]["alignment"], "incomplete")
        f.on_write = None; f.bind_plan("review-policy-align-fresh")
        self.assertEqual(f.execute()["unitFilesChanged"], 1)
        self.assertEqual(f.actions, [*R.UNITS, "reload"])

    def test_reload_ack_loss_never_replays_or_reports_success(self):
        f = self.fixture()
        def lost(): f.load_disk(); raise TimeoutError("RELOAD_ACK_LOST")
        f.on_reload = lost
        with self.assertRaisesRegex(TimeoutError, "RELOAD_ACK_LOST"): f.execute()
        self.assertEqual(f.actions, [*R.UNITS, "reload"])
        self.assertTrue((f.repair.folder / "reload-claim.json").is_file())
        self.assertFalse((f.repair.folder / "complete.json").exists())
        with self.assertRaisesRegex(ValueError, "ALREADY_CLAIMED"): f.execute()
        self.assertEqual(f.observe()["selection"]["alignment"], "aligned")
        with self.assertRaises(ValueError): f.bind_plan("review-policy-align-unnecessary")

    def test_loaded_drift_blocks_second_write_and_reload(self):
        f = self.fixture()
        def change(_u): f.set_unit(R.UNITS[1], disk="after", start="after", reload=True)
        f.on_write = change
        with self.assertRaisesRegex(ValueError, "LOADED_CHANGED"): f.execute()
        self.assertEqual(f.actions, [R.UNITS[0]])

    def test_reload_without_effect_and_reused_operation_fail(self):
        f = self.fixture(); f.on_reload = lambda: b""
        with self.assertRaises(ValueError): f.execute()
        self.assertEqual(f.actions.count("reload"), 1)
        self.assertFalse((f.repair.folder / "complete.json").exists())
        for mode in ("check", "apply"):
            with self.assertRaisesRegex(ValueError, "ALREADY_CLAIMED"): f.execute(mode)

    def test_completed_and_partial_directory_cannot_replay(self):
        for completed in (False, True):
            f = self.fixture()
            if completed: f.execute()
            else: f.repair.folder.mkdir()
            count = len(f.actions)
            with self.assertRaisesRegex(ValueError, "ALREADY_CLAIMED"): f.execute()
            self.assertEqual(count, len(f.actions))

    def test_sealed_wrong_consent_never_dispatches_host(self):
        L = F.load("test_loader"); raw = L.P.seal("a" * 40, L.read, L.L)
        bundle = L.L.Bundle(raw, L.L.sha(raw), L.read(L.L.SOURCES["loader"]))
        f = self.fixture(); f.plan_align["tools_sha256"] = bundle.digest; own = bundle.modules()
        with patch.object(bundle, "modules", return_value=own), patch.object(own["host_loader"], "align_selection") as entry:
            with self.assertRaisesRegex(ValueError, "AUTHORIZATION_REQUIRED"):
                bundle.align_selection("apply", f.plan_align, "wrong")
            entry.assert_not_called()

    def test_sealed_host_closes_on_check_apply_and_failure(self):
        L = F.load("test_loader"); raw = L.P.seal("a" * 40, L.read, L.L)
        bundle = L.L.Bundle(raw, L.L.sha(raw), L.read(L.L.SOURCES["loader"]))
        for mode, fail in (("check", False), ("apply", False), ("apply", True)):
            f = self.fixture(); f.request["tools_sha256"] = bundle.digest; f.bind_plan()
            own = {**bundle.modules(), **f.own}; host = own["host_loader"]
            def lost(_u): raise OSError("WRITE_ACK_LOST")
            if fail: f.on_write = lost
            with patch.object(bundle, "modules", return_value=own), patch.object(host.sys, "platform", "linux"), patch.object(
                    host.os, "geteuid", return_value=0, create=True), patch.object(host.socket, "gethostname", return_value="ido-staging-app-01"), patch.object(
                    host, "candidate", return_value=(None, {})), patch.object(host, "installed_runtime", return_value=f.runtime), f.patches():
                if fail:
                    with self.assertRaises(OSError): bundle.align_selection(mode, f.plan_align, DB.digest(f.plan_align))
                else:
                    result = bundle.align_selection(mode, f.plan_align, DB.digest(f.plan_align))
                    self.assertEqual(result["status"], "review-policy-selection-repair-preflight-passed" if mode == "check"
                                     else "review-policy-selection-aligned-stopped")
            self.assertEqual(f.base.events[-1], "close")
