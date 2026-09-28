"""Stopped-helper cleanup with real containment checks and simulated Docker effects."""
import copy
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace as NS
from unittest.mock import patch

import test_inspection as F

M = F.load("cleanup")


class Fixture(F.Fixture):
    def __init__(self, root, *, helpers=True):
        super().__init__(root)
        self.now, self.actions, self.on_remove, self.on_record = 1802, [], None, None
        self.runtime.window = NS(clock=lambda: self.now, elapsed=lambda before, after: after - before)
        self.own["inspection"] = F.I
        self.C.write_new = self.record
        if helpers:
            self.helper("app-db", state="exited")
            self.helper("identity-db", state="created", binding=False, start=False)
        self.plan_cleanup = None
        self.bind_plan()

    def bind_plan(self):
        self.plan_cleanup = {"format": "ido-review-policy-stopped-helper-cleanup-v1",
            "operation": "review-policy-cleanup-fixture", "tools_sha256": self.request["tools_sha256"],
            "window_seconds": 600, "inspection": copy.deepcopy(self.request), "evidence": self.run()["report"]}
        self.cleanup = M.Cleanup(self.runtime, self.plan_cleanup, F.F.DB.digest(self.plan_cleanup), self.own,
                                 lambda value: value == self.request["tools_sha256"], "fixed-sql")

    def record(self, path, raw, mode):
        expected = self.C.PRIVATE / self.plan_cleanup["operation"]
        if path.parent != expected or mode != 0o400: raise AssertionError("ORIGINAL_JOURNAL_WRITE")
        with path.open("xb") as stream: stream.write(raw)
        if self.on_record: self.on_record(path)

    def docker(self, args, *a, **kw):
        if args[:2] == ["container", "rm"]:
            if len(args) != 3 or args[2] not in self.containers: raise AssertionError("UNBOUND_DELETE")
            cid = args[2]
            if self.containers[cid]["State"]["Running"]: raise AssertionError("RUNNING_DELETE")
            self.actions.append(copy.deepcopy(args))
            if self.on_remove: return self.on_remove(cid)
            del self.containers[cid]
            return cid.encode()
        return super().docker(args, *a, **kw)

    def execute(self, mode="apply"):
        with patch.object(F.I, "ROOT", self.units_root):
            return self.cleanup.preflight() if mode == "check" else self.cleanup.apply()


class Cleanup(unittest.TestCase):
    def fixture(self, **kw):
        temp = tempfile.TemporaryDirectory(); self.addCleanup(temp.cleanup)
        return Fixture(Path(temp.name), **kw)

    def test_only_exact_stopped_ids_removed_and_original_records_volumes_unchanged(self):
        f = self.fixture()
        original = {p: p.read_bytes() for p in f.folder.iterdir()}
        volumes, state, units = copy.deepcopy(f.volumes), f.runtime.reader.read(), copy.deepcopy(f.unit_values)
        result = f.execute()
        self.assertEqual(result["containersRemoved"], 2)
        self.assertEqual(f.actions, [["container", "rm", "a" * 64], ["container", "rm", "b" * 64]])
        self.assertEqual(volumes, f.volumes); self.assertEqual(state, f.runtime.reader.read())
        self.assertEqual(units, f.unit_values)
        self.assertEqual(original, {p: p.read_bytes() for p in f.folder.iterdir()})
        self.assertFalse(result["volumesRemoved"]); self.assertFalse(result["resumeAuthorized"])
        self.assertFalse(result["databaseVerified"]); self.assertEqual(result["commit"], "unverified")
        self.assertFalse((f.folder / "databases-released.json").exists())
        self.assertTrue((f.cleanup.folder / "complete.json").is_file())
        self.assertNotIn("database-read", f.commands)

    def test_check_writes_no_claim_and_removes_nothing(self):
        f = self.fixture(); result = f.execute("check")
        self.assertEqual(result["status"], "review-policy-helper-cleanup-preflight-passed")
        self.assertFalse(f.cleanup.folder.exists()); self.assertEqual(f.actions, [])

    def test_no_remaining_helpers_can_only_record_unverified_release(self):
        f = self.fixture(helpers=False); result = f.execute()
        self.assertEqual(result["containersRemoved"], 0)
        self.assertFalse(result["databaseVerified"]); self.assertEqual(f.actions, [])

    def test_same_plan_cannot_replay_after_success(self):
        f = self.fixture(); f.execute()
        for mode in ("check", "apply"):
            with self.assertRaisesRegex(ValueError, "ALREADY_CLAIMED"): f.execute(mode)
        self.assertEqual(len(f.actions), 2)

    def test_partial_claim_directory_cannot_be_reused(self):
        f = self.fixture(); f.cleanup.folder.mkdir()
        with self.assertRaisesRegex(ValueError, "ALREADY_CLAIMED"): f.execute()
        self.assertEqual(f.actions, [])

    def test_running_or_created_with_start_claim_are_ineligible(self):
        for status in ("running", "created-with-start"):
            f = self.fixture()
            report = copy.deepcopy(f.plan_cleanup)
            h = report["evidence"]["helpers"]["app-db"]
            h["status"] = "running" if status == "running" else "created"
            with self.assertRaises(ValueError): M.validate(report, F.F.DB.digest(report), f.own)
            self.assertEqual(f.actions, [])

    def test_unbound_exited_container_is_not_releasable(self):
        f = self.fixture(); report = copy.deepcopy(f.plan_cleanup)
        report["evidence"]["helpers"]["app-db"]["bindingRecorded"] = False
        with self.assertRaisesRegex(ValueError, "OWNER_INCOMPLETE"):
            M.validate(report, F.F.DB.digest(report), f.own)

    def test_nonzero_exit_foreign_peer_and_owner_drift_refuse_before_claim(self):
        for mutation in ("exit", "peer", "label", "id", "start"):
            with self.subTest(mutation=mutation):
                f = self.fixture(); value = f.containers["a" * 64]
                if mutation == "exit": value["State"]["ExitCode"] = 137
                if mutation == "peer": f.peers[f.owner.specs["identity-db"]["volume"]] = ["f" * 64]
                if mutation == "label": value["Config"]["Labels"] = {}
                if mutation == "id": value["Id"] = "c" * 64
                if mutation == "start": value["State"].update(Status="running", Running=True)
                with self.assertRaises(ValueError): f.execute()
                self.assertEqual(f.actions, []); self.assertFalse(f.cleanup.folder.exists())
                self.assertNotIn("database-read", f.commands)

    def test_original_journal_or_unit_drift_blocks_before_claim(self):
        for mutation in ("journal", "unit", "gate"):
            f = self.fixture()
            if mutation == "journal": f.write("sql-claim", {"changed": True})
            if mutation == "unit": f.set_unit(f.runtime.units.MAIN, disk="after", reload=True)
            if mutation == "gate": f.base.open = True
            with self.assertRaises(ValueError): f.execute()
            self.assertEqual(f.actions, []); self.assertFalse(f.cleanup.folder.exists())

    def test_known_partial_selection_can_release_helpers_without_repairing_units(self):
        f = self.fixture(); f.set_unit(f.runtime.units.MAIN, disk="after", reload=True); f.bind_plan()
        units = copy.deepcopy(f.unit_values)
        result = f.execute()
        self.assertFalse(result["runtimeChanged"]); self.assertEqual(units, f.unit_values)
        self.assertEqual(f.plan_cleanup["evidence"]["selection"]["alignment"], "incomplete")

    def test_remove_ack_loss_preserves_claim_and_never_retries(self):
        f = self.fixture()
        def lost(cid):
            del f.containers[cid]
            raise TimeoutError("remove-ack-lost")
        f.on_remove = lost
        with self.assertRaises(TimeoutError): f.execute()
        self.assertEqual(len(f.actions), 1)
        self.assertTrue((f.cleanup.folder / "app-db-remove-claim.json").is_file())
        self.assertFalse((f.cleanup.folder / "complete.json").exists())
        self.assertIn("b" * 64, f.containers)
        with self.assertRaisesRegex(ValueError, "ALREADY_CLAIMED"): f.execute()
        self.assertEqual(len(f.actions), 1)

    def test_drift_after_first_removal_blocks_second_without_compensation(self):
        f = self.fixture()
        def change_peer(cid):
            del f.containers[cid]
            f.peers[f.owner.specs["identity-db"]["volume"]] = ["f" * 64]
            return cid.encode()
        f.on_remove = change_peer
        with self.assertRaises(ValueError): f.execute()
        self.assertEqual(len(f.actions), 1); self.assertIn("b" * 64, f.containers)
        self.assertFalse((f.cleanup.folder / "complete.json").exists())

    def test_window_expiry_and_claim_tampering_block_before_remove(self):
        for mutation in ("expired", "claim", "original", "unit", "remove-claim"):
            with self.subTest(mutation=mutation):
                f = self.fixture()
                def change(path, mutation=mutation, f=f):
                    if path.name != "app-db-remove-claim.json": return
                    if mutation == "expired": f.now += 600
                    if mutation == "claim": (f.cleanup.folder / "intent.json").write_bytes(b"changed")
                    if mutation == "remove-claim": path.write_bytes(b"changed")
                    if mutation == "original": f.write("sql-claim", {"changed": True})
                    if mutation == "unit": f.set_unit(f.runtime.units.MAIN, disk="after", reload=True)
                f.on_record = change
                with self.assertRaises(ValueError): f.execute()
                self.assertEqual(f.actions, [])
                self.assertTrue((f.cleanup.folder / "app-db-remove-claim.json").exists())

    def test_completion_record_failure_leaves_no_false_success_or_replay(self):
        f = self.fixture()
        write = f.C.write_new
        def fail(path, raw, mode):
            if path.name == "complete.json": raise OSError("journal-write-failed")
            write(path, raw, mode)
        f.C.write_new = fail
        with self.assertRaises(OSError): f.execute()
        self.assertEqual(len(f.actions), 2); self.assertFalse(f.containers)
        self.assertFalse((f.cleanup.folder / "complete.json").exists())
        with self.assertRaisesRegex(ValueError, "ALREADY_CLAIMED"): f.execute()

    def test_wrong_digest_changed_report_or_unsafe_path_rejected(self):
        f = self.fixture()
        with self.assertRaisesRegex(ValueError, "AUTHORIZATION_REQUIRED"):
            M.validate(f.plan_cleanup, "wrong", f.own)
        plan = copy.deepcopy(f.plan_cleanup); plan["operation"] = "../other"
        with self.assertRaises(ValueError): M.validate(plan, F.F.DB.digest(plan), f.own)
        plan = copy.deepcopy(f.plan_cleanup); plan["evidence"]["database"] = {"verified": True}
        with self.assertRaises(ValueError): M.validate(plan, F.F.DB.digest(plan), f.own)
