"""One-use quiescence, exact owner boundaries and failure-after-dispatch evidence."""
import copy
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import test_cleanup as F

Q = F.F.load("quiesce")


class Fixture(F.Fixture):
    def __init__(self, root):
        self.on_signal = self.on_comm = None
        self.comm, self.stop_signal = b"postgres\n", "SIGINT"
        super().__init__(root, helpers=False)
        self.own["cleanup"] = F.M
        self.helper("app-db"); self.helper("identity-db")
        self.bind_quiesce()

    def inspect(self, kind, name):
        value = super().inspect(kind, name)
        if kind == "image": value["Config"]["StopSignal"] = self.stop_signal
        return value

    def observe(self):
        with patch.object(F.F.I, "ROOT", self.units_root): return self.inspector.observe_helpers()

    def bind_quiesce(self):
        self.inspector = F.F.I.Inspector(self.runtime, self.request, F.F.F.DB.digest(self.request), self.own,
            lambda value: value == self.request["tools_sha256"], "fixed-sql")
        self.plan_quiesce = {"format": "ido-review-policy-helper-quiesce-v1", "operation": "review-policy-quiesce-fixture",
            "tools_sha256": self.request["tools_sha256"], "window_seconds": 600, "exit_timeout_seconds": 30,
            "signal": "SIGINT", "inspection": copy.deepcopy(self.request), "evidence": self.observe()["report"]}
        self.plan_cleanup = self.plan_quiesce  # Fixture's writer enforces only this new operation directory.
        self.quiesce = Q.quiesce_class(F.M.Cleanup)(self.runtime, self.plan_quiesce, F.F.F.DB.digest(self.plan_quiesce),
            self.own, lambda value: value == self.request["tools_sha256"], "fixed-sql")

    def docker(self, args, *a, **kw):
        if args[:1] == ["exec"]:
            if len(args) != 4 or args[2:] != ["/bin/cat", "/proc/1/comm"] or args[1] not in self.containers:
                raise AssertionError("UNEXPECTED_EXEC")
            if self.on_comm: self.on_comm(args[1])
            return self.comm
        if args[:3] == ["container", "kill", "--signal=SIGINT"]:
            if len(args) != 4 or args[3] not in self.containers: raise AssertionError("UNBOUND_SIGNAL")
            self.actions.append(copy.deepcopy(args))
            if self.on_signal: return self.on_signal(args[3])
            self.exit(args[3]); return args[3].encode()
        if args[:2] == ["container", "rm"]: raise AssertionError("QUIESCE_MUST_NOT_REMOVE")
        return super().docker(args, *a, **kw)

    def exit(self, cid):
        self.containers[cid]["State"].update(Status="exited", Running=False, ExitCode=0, FinishedAt="fixture-exit")

    def execute_quiesce(self, mode="apply"):
        with patch.object(F.F.I, "ROOT", self.units_root):
            return self.quiesce.preflight() if mode == "check" else self.quiesce.apply()


class Quiesce(unittest.TestCase):
    def fixture(self):
        folder = tempfile.TemporaryDirectory(); self.addCleanup(folder.cleanup)
        return Fixture(Path(folder.name))

    def test_observation_never_queries_database_or_weakens_normal_inspection(self):
        f = self.fixture(); f.evidence_hook = lambda: (_ for _ in ()).throw(AssertionError("SQL"))
        report = f.observe()
        self.assertTrue(report["report"]["helpersOnly"]); self.assertIsNone(report["privatePolicySnapshot"])
        self.assertEqual(report["report"]["database"]["commit"], "unverified")
        self.assertNotIn("database-read", f.commands)
        with patch.object(F.F.I, "ROOT", f.units_root), self.assertRaisesRegex(ValueError, "DATABASE_READ_FORBIDDEN"):
            f.inspector.inspect(read_database=False)

    def test_exact_one_signal_per_running_helper_preserves_containers_volumes_and_original_records(self):
        f = self.fixture(); original = {p: p.read_bytes() for p in f.folder.iterdir()}
        volumes, units = copy.deepcopy(f.volumes), copy.deepcopy(f.unit_values)
        result = f.execute_quiesce()
        self.assertEqual(f.actions, [["container", "kill", "--signal=SIGINT", cid] for cid in ("a" * 64, "b" * 64)])
        self.assertEqual(len(f.containers), 2); self.assertEqual(volumes, f.volumes); self.assertEqual(units, f.unit_values)
        self.assertEqual(original, {p: p.read_bytes() for p in f.folder.iterdir()})
        self.assertFalse(result["databaseVerified"]); self.assertFalse(result["resumeAuthorized"])
        self.assertEqual(result["containersRemoved"], 0); self.assertEqual(result["containersSignaled"], 2)
        self.assertNotIn("database-read", f.commands)
        self.assertTrue((f.quiesce.folder / "complete.json").exists())
        self.assertFalse((f.folder / "databases-released.json").exists())
        with self.assertRaisesRegex(ValueError, "ALREADY_CLAIMED"): f.execute_quiesce()

    def test_check_is_readonly_and_has_no_intent(self):
        f = self.fixture(); result = f.execute_quiesce("check")
        self.assertEqual(result["containersSignaled"], 0); self.assertEqual(f.actions, [])
        self.assertFalse(f.quiesce.folder.exists())

    def test_untouched_created_exited_and_missing_peer_need_no_signal(self):
        for status in ("created", "exited", "missing"):
            with self.subTest(status=status):
                f = self.fixture()
                if status == "missing": del f.containers["b" * 64]
                if status == "exited": f.exit("b" * 64)
                if status == "created":
                    f.containers["b" * 64]["State"].update(Status="created", Running=False)
                    f.owner.path("identity-db", "start").unlink()
                f.bind_quiesce(); result = f.execute_quiesce()
                self.assertEqual(result["containersSignaled"], 1)
                self.assertEqual(f.actions[0][-1], "a" * 64)

    def test_missing_owner_records_foreign_peer_and_abnormal_state_refused(self):
        for mutation in ("binding", "start", "peer", "oom", "paused", "exit", "label"):
            with self.subTest(mutation=mutation):
                f = self.fixture()
                if mutation in ("binding", "start"): f.owner.path("app-db", mutation).unlink()
                if mutation == "peer": f.peers[f.owner.specs["app-db"]["volume"]] = ["f" * 64]
                if mutation == "oom": f.containers["a" * 64]["State"]["OOMKilled"] = True
                if mutation == "paused": f.containers["a" * 64]["State"]["Paused"] = True
                if mutation == "exit": f.exit("a" * 64); f.containers["a" * 64]["State"]["ExitCode"] = 137
                if mutation == "label": f.containers["a" * 64]["Config"]["Labels"] = {}
                with self.assertRaises(ValueError): f.execute_quiesce()
                self.assertFalse(f.quiesce.folder.exists()); self.assertEqual(f.actions, [])

    def test_non_postgres_pid_one_or_unexpected_image_signal_refused_before_claim(self):
        for mutation in ("comm", "signal"):
            f = self.fixture()
            if mutation == "comm": f.comm = b"bash\n"
            if mutation == "signal": f.stop_signal = "SIGTERM"
            with self.assertRaisesRegex(ValueError, "POSTMASTER_NOT_READY|STOP_SIGNAL_CHANGED"): f.execute_quiesce()
            self.assertFalse(f.quiesce.folder.exists()); self.assertEqual(f.actions, [])

    def test_ack_loss_preserves_signal_claim_and_does_not_touch_second_helper(self):
        f = self.fixture()
        def lost(cid): f.exit(cid); raise TimeoutError("SIGNAL_ACK_LOST")
        f.on_signal = lost
        with self.assertRaises(TimeoutError): f.execute_quiesce()
        self.assertTrue((f.quiesce.folder / "app-db-signal-claim.json").exists())
        self.assertFalse((f.quiesce.folder / "complete.json").exists())
        self.assertTrue(f.containers["b" * 64]["State"]["Running"])
        with self.assertRaisesRegex(ValueError, "ALREADY_CLAIMED"): f.execute_quiesce()
        self.assertEqual(len(f.actions), 1)

    def test_exit_timeout_never_escalates_or_signals_second_helper(self):
        f = self.fixture(); f.on_signal = lambda cid: cid.encode()
        with patch.object(Q.time, "monotonic", side_effect=(0, 31)), self.assertRaisesRegex(ValueError, "EXIT_TIMEOUT"):
            f.execute_quiesce()
        self.assertEqual(len(f.actions), 1)
        self.assertTrue(f.containers["a" * 64]["State"]["Running"])
        self.assertFalse((f.quiesce.folder / "complete.json").exists())

    def test_restart_abnormal_exit_or_foreign_peer_after_signal_stops_further_work(self):
        for mutation in ("restart", "started", "exit", "peer", "missing"):
            with self.subTest(mutation=mutation):
                f = self.fixture()
                def change(cid, f=f, mutation=mutation):
                    f.exit(cid)
                    if mutation == "restart": f.containers[cid]["RestartCount"] += 1
                    if mutation == "started": f.containers[cid]["State"]["StartedAt"] = "new-instance"
                    if mutation == "exit": f.containers[cid]["State"]["ExitCode"] = 137
                    if mutation == "peer": f.peers[f.owner.specs["identity-db"]["volume"]] = ["f" * 64]
                    if mutation == "missing": del f.containers[cid]
                    return cid.encode()
                f.on_signal = change
                with self.assertRaises((ValueError, KeyError)): f.execute_quiesce()
                self.assertEqual(len(f.actions), 1); self.assertFalse((f.quiesce.folder / "complete.json").exists())

    def test_claim_journal_unit_window_and_record_drift_prevent_dispatch(self):
        for mutation in ("claim", "intent", "original", "unit", "window"):
            with self.subTest(mutation=mutation):
                f = self.fixture()
                def change(path, f=f, mutation=mutation):
                    if path.name != "app-db-signal-claim.json": return
                    if mutation == "claim": path.write_bytes(b"changed")
                    if mutation == "intent": (f.quiesce.folder / "intent.json").write_bytes(b"changed")
                    if mutation == "original": f.write("sql-claim", {"changed": True})
                    if mutation == "unit": f.set_unit(f.runtime.units.MAIN, disk="after", reload=True)
                    if mutation == "window": f.now += 600
                f.on_record = change
                with self.assertRaises(ValueError): f.execute_quiesce()
                self.assertEqual(f.actions, []); self.assertFalse((f.quiesce.folder / "complete.json").exists())

    def test_completion_failure_cannot_return_success_or_replay(self):
        f = self.fixture(); write = f.C.write_new
        def fail(path, raw, mode):
            if path.name == "complete.json": raise OSError("WRITE_FAILED")
            write(path, raw, mode)
        f.C.write_new = fail
        with self.assertRaises(OSError): f.execute_quiesce()
        self.assertEqual(len(f.actions), 2); self.assertFalse((f.quiesce.folder / "complete.json").exists())
        with self.assertRaisesRegex(ValueError, "ALREADY_CLAIMED"): f.execute_quiesce()

    def test_wrong_authorization_signal_timeout_and_path_fail_closed(self):
        f = self.fixture()
        with self.assertRaisesRegex(ValueError, "AUTHORIZATION_REQUIRED"): Q.validate(f.plan_quiesce, "wrong", f.own)
        for key, value in (("signal", "SIGKILL"), ("exit_timeout_seconds", 31), ("operation", "../other")):
            plan = copy.deepcopy(f.plan_quiesce); plan[key] = value
            with self.assertRaises(ValueError): Q.validate(plan, F.F.F.DB.digest(plan), f.own)
