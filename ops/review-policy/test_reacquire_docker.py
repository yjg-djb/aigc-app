"""Actual owned Docker create/start/readback/SIGINT/release; host and secrets are fixtures."""
import copy
import hashlib
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace as NS
from unittest.mock import patch

import test_cleanup_docker as D
import test_reacquire as U
import test_transition as T

R, I, DB = U.R, D.F.F.I, D.F.F.F.DB


class ReacquisitionDocker(unittest.TestCase):
    @classmethod
    def setUpClass(cls): D.DockerCleanup.setUpClass()

    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="review-reacquire-", dir=D.ROOT / ".tmp")
        self.addCleanup(temporary.cleanup)
        self.f = f = D.Fixture(Path(temporary.name))
        self.addCleanup(f.dispose)
        # The inherited owner probes loopback TCP; the cleanup-only fixture used
        # Unix sockets exclusively. Enable loopback inside network-none only.
        f.launcher_file.write_bytes(f.launcher_file.read_bytes().replace(b"listen_addresses=''", b"listen_addresses='127.0.0.1'"))
        f.configure(); print("fixture: isolated volumes ready", flush=True)
        self.original_owner = I.Inspector.owner
        def mapped(inspector, intent):
            owner = self.original_owner(inspector, intent)
            for spec in owner.specs.values(): spec["launcher"] = f.linux_launcher
            return owner
        context = patch.object(I.Inspector, "owner", mapped); context.start(); self.addCleanup(context.stop)
        def sql(cid, database, command):
            return D.docker(["exec", "-i", cid, "psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", database], command.encode()).decode()
        seed = {role: f.create_helper(role, original=False) for role in f.volume_names}
        for role, cid in seed.items(): f.start(role, cid, original=False)
        def execute(command, check=True):
            return NS(stdout=sql(seed["app-db"], "synthetic", command), returncode=0)
        with patch.object(T, "db", execute), patch.object(T, "SCOPE", "scope"):
            fixture = T.Transition(); fixture.setUp()
            execute("UPDATE agent_model_invocations SET receipt='{}',receipt_sha256=repeat('f',64),completed_at=clock_timestamp()")
            transition = fixture.plan()
            execute(transition["sql"])
            execute("UPDATE agent_model_allowances SET image_used=image_used+2")
            self.current_policy = copy.deepcopy(transition["after"])
            self.current_policy["allowance"]["image_used"] += 2
        execute("""CREATE TABLE ai_credit_reservations(status text); CREATE TABLE ai_generation_jobs(id uuid,status text);
CREATE TABLE ai_agent_submissions(state text); CREATE TABLE ai_display_agent_submissions(state text);
CREATE TABLE ai_designer_turns(state text); CREATE SCHEMA designer_generation;
CREATE TABLE designer_generation.intents(state text); CREATE TABLE ai_private_publications(generation_id uuid);
CREATE TABLE ai_display_publications(state text); CREATE TABLE ai_agent_app_tasks(generation_id uuid,agent text);
CREATE TABLE ai_confirmed_design_sources(generation_id uuid); CREATE TABLE ai_personal_try_on_media(state text);
CREATE TABLE payments(status text); CREATE TABLE payment_query_jobs(status text);
CREATE TABLE payment_refunds(status text); CREATE TABLE payment_refund_commands(status text);""")
        identities = {role: hashlib.sha256(json.dumps(json.loads(sql(cid, "synthetic" if role == "app-db" else "identity", DB.IDENTITY)),
            separators=(",", ":")).encode()).hexdigest() for role, cid in seed.items()}
        for cid in seed.values():
            D.docker(["container", "kill", "--signal=SIGINT", cid]); D.docker(["container", "wait", cid])
            D.docker(["container", "rm", cid])
        f.plan.update(transition)
        f.plan["host"].update(database_identity=identities["app-db"], identity_database_identity=identities["identity-db"])
        f.runtime.entry.IDENTITIES.update(databaseIdentity=identities["app-db"], identityDatabaseIdentity=identities["identity-db"])
        intent = {"operation": DB.digest(f.plan), "started": 1, "plan": f.plan}
        f.write("intent", intent)
        f.request.update(prior_plan=copy.deepcopy(f.plan), prior_intent_sha256=D.F.F.F.L.sha(f.C.canonical(intent)))
        f.inspector = I.Inspector(f.runtime, f.request, DB.digest(f.request), f.own, lambda _s: True, "SQL")
        f.owner = mapped(f.inspector, intent)
        # Actual original owners, stopped without start: release proof has real IDs.
        for role in f.volume_names: f.create_helper(role)
        f.bind_plan(); f.execute(); f.actions.clear(); print("fixture: original helpers released", flush=True)
        f.own.update(inspection=I, cleanup=D.F.M, quiesce=U.Q, reacquire=R, poststop=U.P,
                     database=DB, queries=D.F.F.load("queries"), resolution=D.F.F.load("resolution"))
        read_state = f.runtime.reader.read
        f.runtime.reader.read = lambda: {**read_state(),
            "runtimeTemplateSha256": f.plan["runtime"][f.base.selected]["template_sha256"]}
        f.runtime.db_module = D.F.F.load("idle", D.ROOT / "ops/mobile-candidate/session-review-database.py")
        f.C.DeployError = subprocess.CalledProcessError
        self.frames, self.closed, self.calls = [], [], []
        def docker(args, data=None, **kw):
            if args[:2] == ["container", "create"]:
                role = args[-1]
                assert role in f.volume_names and args[args.index("--name") + 1] == f.owner.specs[role]["name"]
                raw = D.docker(args, data, **kw); f.helper_ids[role] = raw.decode().strip()
                self.calls.append(["create", f.helper_ids[role]]); print("reacquisition: created " + role, flush=True); return raw
            if args[:1] == ["exec"]:
                if data is not None:
                    assert b"BEGIN READ ONLY" in data or data.startswith(DB.PREFIX.encode())
                    self.calls.append(["read-only-sql", data])
                return D.docker(args, data, **kw)
            if args[:3] == ["container", "kill", "--signal=SIGINT"] or args[:2] == ["container", "rm"]:
                assert args[-1] in f.helper_ids.values()
                self.calls.append(copy.deepcopy(args)); return D.docker(args, data, **kw)
            assert args[:4] == ["container", "ls", "-aq", "--no-trunc"]
            return D.docker(args, data, **kw)
        f.C.docker = docker
        outer = self
        class Attachment:
            def __init__(self, cid): self.cid = cid
            def send(self, frame, role, execution):
                assert self.cid == f.helper_ids[role] and execution == f.C.ID
                outer.frames.append(frame); outer.calls.append(["start", self.cid])
                D.docker(["container", "start", self.cid]); print("reacquisition: started " + role, flush=True)
            def close(self): outer.closed.append(self.cid)
        f.runtime.entry.module = lambda *_args: NS(Attachment=Attachment)
        f.C.credentials = lambda: NS(execution_id=f.C.ID, frame=lambda _role: bytearray(b"synthetic-no-secret"),
                                     close=lambda: self.closed.append("secret"))
        def write(path, raw, mode):
            assert path.parent.parent == f.C.PRIVATE and mode == 0o400
            assert path.parent.name.startswith(("review-policy-readback-", "review-policy-quiesce-readback-", "review-policy-cleanup-readback-"))
            with path.open("xb") as stream: stream.write(raw)
        f.C.write_new = write
        inspector = I.Inspector(f.runtime, f.request, DB.digest(f.request), f.own, lambda _s: True, "SQL")
        with patch.object(I, "ROOT", f.units_root): report = inspector.observe_helpers()["report"]
        folder = f.C.PRIVATE / f.plan_cleanup["operation"]
        self.plan = {"format": R.FORMAT, "operation": "review-policy-readback-docker", "window_seconds": 600,
            "tools_sha256": f.request["tools_sha256"], "inspection": f.request, "evidence": report,
            "release": {"operation": f.plan_cleanup["operation"],
                "intent_sha256": D.F.F.F.L.sha((folder / "intent.json").read_bytes()),
                "receipt_sha256": D.F.F.F.L.sha((folder / "complete.json").read_bytes())}}
        self.operation = R.reacquisition_class(D.F.M.Cleanup)(f.runtime, self.plan, DB.digest(self.plan), f.own,
            lambda s: s == f.request["tools_sha256"], (D.ROOT / "ops/review-policy/drain.sql").read_text())

    def test_actual_reacquisition_verifies_both_existing_databases_then_releases(self):
        f = self.f
        volumes = {name: D.inspect("volume", name) for name in f.volume_names.values()}
        original = {p: p.read_bytes() for p in f.folder.iterdir()}
        with patch.object(I, "ROOT", f.units_root): result = self.operation.apply()
        print("reacquisition: real evidence and helper release complete", flush=True)
        self.assertEqual(result["report"]["evidence"]["commit"], "committed")
        self.assertEqual(result["privatePolicySnapshot"], self.current_policy)
        decision = result["report"]["resolution"]
        self.assertEqual(decision["policyCompatibleRuntime"], "after")
        self.assertEqual(decision["policyChange"], "usage-only")
        self.assertEqual(decision["disposition"], "prepare-stopped-runtime-transition")
        self.assertFalse(decision["runtimeTransitionAuthorized"])
        self.assertIn("allowance-expired", decision["aiReopenBlockers"])
        self.assertEqual(decision["runtimeStateSha256"], DB.digest(f.runtime.reader.read()))
        self.assertTrue(result["report"]["helpersReleased"]); self.assertFalse(result["report"]["resumeAuthorized"])
        self.assertEqual(sum(v[0] == "create" for v in self.calls), 2)
        self.assertEqual(sum(v[0] == "start" for v in self.calls), 2)
        self.assertEqual(sum(v[:3] == ["container", "kill", "--signal=SIGINT"] for v in self.calls), 2)
        self.assertEqual(sum(v[:2] == ["container", "rm"] for v in self.calls), 2)
        self.assertTrue(all(not any(frame) for frame in self.frames)); self.assertEqual(len(self.closed), 3)
        self.assertEqual(volumes, {name: D.inspect("volume", name) for name in f.volume_names.values()})
        self.assertEqual(original, {p: p.read_bytes() for p in f.folder.iterdir()})
        for name in f.volume_names.values(): self.assertFalse(D.docker(["container", "ls", "-aq", "--filter", "volume=" + name]).strip())
