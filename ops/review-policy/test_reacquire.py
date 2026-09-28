"""Real owner/inspection/quiescence code with simulated host effects."""
import builtins
import copy
import tempfile
import unittest
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace as NS
from unittest.mock import patch

import test_cleanup as F

R, Q, P = (F.F.load(name) for name in ("reacquire", "quiesce", "poststop"))
DB = F.F.F.DB


class Fixture(F.Fixture):
    def __init__(self, root):
        super().__init__(root)
        self.prototypes = copy.deepcopy(self.containers)
        self.execute()
        self.old_actions = self.actions[:]; self.actions.clear()
        self.own.update(cleanup=F.M, quiesce=Q, reacquire=R, poststop=P, resolution=F.F.load("resolution"))
        read_state = self.runtime.reader.read
        self.runtime.reader.read = lambda: {**read_state(),
            "runtimeTemplateSha256": self.plan["runtime"][self.base.selected]["template_sha256"]}
        self.on_query = self.on_start = self.on_signal = self.on_create = None
        self.credential_reads, self.frames, self.closed, self.queries = 0, [], [], 0
        self.C.DeployError = RuntimeError
        self.C.credentials = self.credentials
        self.C.write_new = self.write_operation
        outer = self
        class Attachment:
            def __init__(self, cid): self.cid = cid
            def send(self, frame, role, execution):
                assert execution == outer.C.ID
                outer.frames.append(frame)
                outer.containers[self.cid]["State"].update(Status="running", Running=True)
                outer.actions.append(["start", self.cid])
                if outer.on_start: outer.on_start(role)
            def close(self): outer.closed.append(self.cid)
        self.runtime.entry.module = lambda *_args: NS(Attachment=Attachment)
        self.runtime.db_module = NS(IDLE_KEYS={"pendingPayments", "refunds", "personal"}, IDLE_SQL="synthetic-idle")
        self.evidence["global_idle"] = dict.fromkeys(self.runtime.db_module.IDLE_KEYS, 0)
        class Policy:
            def __init__(self, _common, source, guard, expected, *_args, **_kwargs):
                self.source, self.guard, self.expected_identity = source, guard, expected
            def binding(self):
                self.guard(); source = self.source()
                return source, outer.containers[source["containerId"]]["RestartCount"]
            def verify_identity(self): self.binding(); return True
            def transition_evidence(self, _plan, *, idle_module=None):
                self.binding(); outer.queries += 1
                if outer.on_query: outer.on_query()
                result = copy.deepcopy(outer.evidence)
                result["drain"]["observed_at"] = datetime.now(UTC).isoformat()
                return result
        self.own["database"].PolicyDatabase = Policy
        self.rebind()

    def rebind(self):
        self.inspector = F.F.I.Inspector(self.runtime, self.request, DB.digest(self.request), self.own,
                                        lambda s: s == self.request["tools_sha256"], "fixed-sql")
        with patch.object(F.F.I, "ROOT", self.units_root): report = self.inspector.observe_helpers()["report"]
        folder = self.C.PRIVATE / self.plan_cleanup["operation"]
        self.plan_readback = {"format": R.FORMAT, "operation": "review-policy-readback-fixture",
            "tools_sha256": self.request["tools_sha256"], "window_seconds": 600,
            "inspection": copy.deepcopy(self.request), "evidence": report,
            "release": {"operation": self.plan_cleanup["operation"],
                "intent_sha256": F.F.F.L.sha((folder / "intent.json").read_bytes()),
                "receipt_sha256": F.F.F.L.sha((folder / "complete.json").read_bytes())}}
        self.bind_action()

    def bind_action(self):
        self.reacquisition = R.reacquisition_class(F.M.Cleanup)(self.runtime, self.plan_readback,
            DB.digest(self.plan_readback), self.own, lambda s: s == self.request["tools_sha256"], "fixed-sql")

    def write_operation(self, path, raw, mode):
        assert mode == 0o400 and path.parent.parent == self.C.PRIVATE
        assert path.parent.name.startswith(("review-policy-readback-", "review-policy-quiesce-readback-", "review-policy-cleanup-readback-"))
        with path.open("xb") as stream: stream.write(raw)
        if self.on_record: self.on_record(path)

    def credentials(self):
        self.credential_reads += 1
        return NS(execution_id=self.C.ID, frame=lambda _role: bytearray(b"synthetic-frame"),
                  close=lambda: self.closed.append("secret"))

    def inspect(self, kind, name):
        result = super().inspect(kind, name)
        if kind == "image": result["Config"]["StopSignal"] = "SIGINT"
        return result

    def docker(self, args, *a, **kw):
        if args[:2] == ["container", "create"]:
            role = args[-1]
            spec = {"name": args[args.index("--name") + 1],
                "environment": [args[i+1] for i, value in enumerate(args) if value == "--env"],
                "containerLabels": dict(args[i+1].split("=", 1) for i, value in enumerate(args) if value == "--label")}
            cid = ("c" if role == "app-db" else "d") * 64
            value = copy.deepcopy(self.prototypes[("a" if role == "app-db" else "b") * 64])
            value.update(Id=cid, Name="/" + spec["name"])
            value["Config"].update(Env=spec["environment"], Labels=spec["containerLabels"])
            value["State"].update(Status="created", Running=False)
            self.containers[cid] = value; self.actions.append(["create", cid])
            if self.on_create: self.on_create(role)
            return cid.encode()
        if args[:3] == ["container", "kill", "--signal=SIGINT"]:
            cid = args[-1]; self.actions.append(copy.deepcopy(args))
            self.containers[cid]["State"].update(Status="exited", Running=False)
            if self.on_signal: self.on_signal(cid)
            return cid.encode()
        if args[:1] == ["exec"]:
            if args[-2:] == ["/bin/cat", "/proc/1/comm"]: return b"postgres\n"
            if "pg_isready" in args: return b"ready"
            if "psql" in args:
                assert a[0] == b"BEGIN READ ONLY; SET LOCAL statement_timeout='3s'; SELECT 1; ROLLBACK;"
                return b"1"
            raise AssertionError("UNEXPECTED_EXEC")
        return super().docker(args, *a, **kw)

    def execute_readback(self, mode="apply"):
        with patch.object(F.F.I, "ROOT", self.units_root):
            return self.reacquisition.preflight() if mode == "check" else self.reacquisition.apply()

    def observe_new(self):
        request = self.reacquisition.request()
        inspector = F.F.I.Inspector(self.runtime, request, DB.digest(request), self.own,
                                    lambda s: s == request["tools_sha256"], "fixed-sql")
        with patch.object(F.F.I, "ROOT", self.units_root): return inspector.observe_helpers()


class Reacquisition(unittest.TestCase):
    def fixture(self):
        folder = tempfile.TemporaryDirectory(); self.addCleanup(folder.cleanup)
        return Fixture(Path(folder.name))

    def test_check_has_no_credentials_claims_or_sql(self):
        f = self.fixture(); result = f.execute_readback("check")
        self.assertFalse(result["databaseVerified"]); self.assertEqual(f.actions, [])
        self.assertEqual(f.credential_reads, 0); self.assertFalse(f.reacquisition.folder.exists())

    def test_new_scope_reads_once_then_releases_exact_new_ids_and_preserves_original(self):
        f = self.fixture(); original = {p: p.read_bytes() for p in f.folder.iterdir()}
        volumes, units = copy.deepcopy(f.volumes), copy.deepcopy(f.unit_values)
        result = f.execute_readback(); report = result["report"]
        self.assertEqual(report["evidence"]["commit"], "unproven"); self.assertTrue(report["helpersReleased"])
        self.assertFalse(report["resumeAuthorized"]); self.assertEqual(f.queries, 1)
        self.assertEqual(f.credential_reads, 1); self.assertTrue(all(not any(frame) for frame in f.frames))
        self.assertEqual(f.containers, {}); self.assertEqual(volumes, f.volumes); self.assertEqual(units, f.unit_values)
        self.assertEqual(original, {p: p.read_bytes() for p in f.folder.iterdir()})
        self.assertNotEqual(f.owner.scope_sha, f.reacquisition.resources.scope_sha)
        self.assertEqual([a[-1] for a in f.actions if a[:2] == ["container", "rm"]], ["c" * 64, "d" * 64])
        with self.assertRaisesRegex(ValueError, "ALREADY_CLAIMED"): f.execute_readback()

    def test_commit_classification_and_later_usage_are_not_recovery_authority(self):
        for state in ("committed", "conflict"):
            f = self.fixture(); f.evidence["audit_state"] = state; f.evidence["policy"]["allowance"]["image_used"] = 7
            result = f.execute_readback()
            self.assertEqual(result["report"]["evidence"]["commit"], state)
            self.assertEqual(result["privatePolicySnapshot"]["allowance"]["image_used"], 7)
            self.assertFalse(result["report"]["resumeAuthorized"])

    def test_query_failure_releases_new_helpers_and_reraises_without_replay(self):
        f = self.fixture()
        def fail(): raise TimeoutError("READBACK_ACK_LOST")
        f.on_query = fail
        with self.assertRaisesRegex(TimeoutError, "READBACK_ACK_LOST"): f.execute_readback()
        self.assertEqual(f.containers, {}); self.assertEqual(f.queries, 1)
        self.assertTrue((f.reacquisition.folder / "failed-released.json").exists())
        self.assertFalse((f.reacquisition.folder / "complete.json").exists())

    def test_create_or_start_ack_loss_is_not_redispatched_and_remaining_owner_is_released(self):
        for phase in ("create", "start"):
            f = self.fixture()
            def lost(_role): raise TimeoutError("ACK_LOST")
            setattr(f, "on_" + phase, lost)
            with self.assertRaises(TimeoutError): f.execute_readback()
            self.assertEqual(sum(a[0] == phase for a in f.actions), 1)
            self.assertEqual(f.containers, {}); self.assertEqual(f.queries, 0)
            self.assertFalse((f.folder / "databases-released.json").exists())

    def test_signal_ack_loss_keeps_second_running_and_allows_expired_owner_observation(self):
        f = self.fixture()
        def lost(_cid): raise TimeoutError("SIGNAL_ACK_LOST")
        f.on_signal = lost
        with self.assertRaisesRegex(TimeoutError, "SIGNAL_ACK_LOST"): f.execute_readback()
        self.assertTrue(f.containers["d" * 64]["State"]["Running"])
        f.now += 700
        report = f.observe_new()["report"]
        self.assertTrue(report["windowExpired"]); self.assertEqual(report["helpers"]["app-db"]["status"], "exited")
        self.assertEqual(report["helpers"]["identity-db"]["status"], "running")
        self.assertEqual(report["operation"], DB.digest(f.plan_readback)); self.assertFalse(report["database"]["verified"])
        self.assertEqual(sum(a[:3] == ["container", "kill", "--signal=SIGINT"] for a in f.actions), 1)

    def test_remove_ack_loss_never_repeats_retirement_and_owner_remains_observable(self):
        f = self.fixture()
        def lost(cid): del f.containers[cid]; raise TimeoutError("REMOVE_ACK_LOST")
        f.on_remove = lost
        with self.assertRaisesRegex(TimeoutError, "REMOVE_ACK_LOST"): f.execute_readback()
        report = f.observe_new()["report"]
        self.assertEqual(report["helpers"]["app-db"]["status"], "bound-missing")
        self.assertEqual(report["helpers"]["identity-db"]["status"], "exited")
        self.assertEqual(sum(a[:2] == ["container", "rm"] for a in f.actions), 1)

    def test_release_missing_changed_or_wrong_reference_refuses_before_create(self):
        for kind in ("receipt", "intent", "claim", "hash"):
            f = self.fixture(); folder = f.C.PRIVATE / f.plan_cleanup["operation"]
            if kind == "receipt": (folder / "complete.json").unlink()
            if kind == "intent": (folder / "intent.json").write_bytes(b"{}")
            if kind == "claim": (folder / "app-db-remove-claim.json").write_bytes(b"{}")
            if kind == "hash": f.plan_readback["release"]["receipt_sha256"] = "0" * 64; f.bind_action()
            with self.assertRaises((ValueError, TypeError)): f.execute_readback()
            self.assertEqual(f.actions, []); self.assertEqual(f.credential_reads, 0)

    def test_original_record_or_foreign_volume_peer_drift_refuses_before_create(self):
        for mutation in ("journal", "peer", "units", "admission"):
            f = self.fixture()
            if mutation == "journal": f.write("sql-claim", {"changed": True})
            if mutation == "peer": f.peers[f.owner.specs["app-db"]["volume"]] = ["f" * 64]
            if mutation == "units": f.set_unit(f.runtime.units.MAIN, disk="after", reload=True)
            if mutation == "admission": f.base.open = True
            with self.assertRaises(ValueError): f.execute_readback()
            self.assertEqual(f.actions, [])

    def test_expiry_never_extends_window_to_cleanup_and_keeps_both_failures(self):
        f = self.fixture()
        def expire(): f.now += 700; raise TimeoutError("READ_TIMEOUT")
        f.on_query = expire
        with self.assertRaises(builtins.BaseExceptionGroup) as caught: f.execute_readback()
        self.assertIsInstance(caught.exception.exceptions[0], TimeoutError)
        self.assertEqual(len(f.containers), 2)
        self.assertTrue(f.observe_new()["report"]["windowExpired"])
        self.assertFalse(any(a[0] == "container" for a in f.actions))

    def test_reacquisition_inspection_cannot_substitute_prior_plan_or_recurse(self):
        f = self.fixture(); f.execute_readback(); request = f.reacquisition.request()
        request["prior_plan"]["before_version"] = 9
        with self.assertRaises(ValueError): F.F.I.validate(request, DB.digest(request), f.own)
        changed = copy.deepcopy(f.plan_readback); changed["inspection"] = f.reacquisition.request()
        with self.assertRaises(ValueError): R.validate(changed, DB.digest(changed), f.own)
    def test_expired_interrupted_owner_can_be_separately_quiesced_and_released(self):
        f = self.fixture()
        def lost(_cid): raise TimeoutError("SIGNAL_ACK_LOST")
        f.on_signal = lost
        with self.assertRaises(TimeoutError): f.execute_readback()
        f.on_signal = None; f.now += 700
        request = f.reacquisition.request(); report = f.observe_new()["report"]
        plan = {"format": "ido-review-policy-helper-quiesce-v1", "operation": "review-policy-quiesce-separate",
            "tools_sha256": request["tools_sha256"], "window_seconds": 600, "inspection": request,
            "evidence": report, "signal": "SIGINT", "exit_timeout_seconds": 30}
        old_write = f.C.write_new
        def write(path, raw, mode):
            if path.parent.name in ("review-policy-quiesce-separate", "review-policy-cleanup-separate"):
                with path.open("xb") as stream: stream.write(raw)
            else: old_write(path, raw, mode)
        f.C.write_new = write
        with patch.object(F.F.I, "ROOT", f.units_root):
            q = Q.quiesce_class(F.M.Cleanup)(f.runtime, plan, DB.digest(plan), f.own, lambda _s: True, "fixed-sql")
            self.assertEqual(q.apply()["containersSignaled"], 1)
            inspector = F.F.I.Inspector(f.runtime, request, DB.digest(request), f.own, lambda _s: True, "fixed-sql")
            plan = {"format": "ido-review-policy-stopped-helper-cleanup-v1", "operation": "review-policy-cleanup-separate",
                "tools_sha256": request["tools_sha256"], "window_seconds": 600, "inspection": request,
                "evidence": inspector.inspect(read_database=False)["report"]}
            cleanup = F.M.Cleanup(f.runtime, plan, DB.digest(plan), f.own, lambda _s: True, "fixed-sql")
            self.assertEqual(cleanup.apply()["containersRemoved"], 2)
        self.assertEqual(f.containers, {}); self.assertEqual(f.queries, 1)
        self.assertEqual(sum(a[:3] == ["container", "kill", "--signal=SIGINT"] for a in f.actions), 2)

    def test_credential_failure_releases_created_helpers_without_start_or_sql(self):
        f = self.fixture()
        def fail(): raise ValueError("SYNTHETIC_CREDENTIAL_FAILURE")
        f.C.credentials = fail
        with self.assertRaisesRegex(ValueError, "CREDENTIAL_FAILURE"): f.execute_readback()
        self.assertEqual(f.containers, {}); self.assertEqual(f.queries, 0)
        self.assertFalse(any(a[0] == "start" for a in f.actions))

    def test_sealed_entry_rejects_wrong_consent_before_host(self):
        loader = F.F.load("test_loader")
        raw = loader.P.seal("a" * 40, loader.read, loader.L)
        bundle = loader.L.Bundle(raw, loader.L.sha(raw), loader.read(loader.L.SOURCES["loader"]))
        f = self.fixture(); f.plan_readback["tools_sha256"] = bundle.digest
        own = bundle.modules()
        with patch.object(bundle, "modules", return_value=own), patch.object(own["host_loader"], "reacquire") as entry:
            with self.assertRaisesRegex(ValueError, "AUTHORIZATION_REQUIRED"):
                bundle.reacquire("apply", f.plan_readback, "wrong")
            entry.assert_not_called()

    def test_sealed_host_entry_dispatch_and_runtime_close(self):
        loader = F.F.load("test_loader")
        raw = loader.P.seal("a" * 40, loader.read, loader.L)
        bundle = loader.L.Bundle(raw, loader.L.sha(raw), loader.read(loader.L.SOURCES["loader"]))
        for mode in ("check", "apply"):
            f = self.fixture(); f.request["tools_sha256"] = bundle.digest; f.rebind()
            own = {**bundle.modules(), **f.own}; host = own["host_loader"]
            with patch.object(bundle, "modules", return_value=own), patch.object(host.sys, "platform", "linux"), patch.object(
                    host.os, "geteuid", return_value=0, create=True), patch.object(host.socket, "gethostname", return_value="ido-staging-app-01"), patch.object(
                    host, "candidate", return_value=(None, {})), patch.object(host, "installed_runtime", return_value=f.runtime), patch.object(F.F.I, "ROOT", f.units_root):
                result = bundle.reacquire(mode, f.plan_readback, DB.digest(f.plan_readback))
            self.assertEqual(f.base.events[-1], "close")
            self.assertEqual(result.get("status", result.get("report", {}).get("status")),
                "review-policy-reacquisition-preflight-passed" if mode == "check" else "review-policy-reacquired-evidence-released")
