"""Real containment owner with simulated Docker/systemd; no Linux acceptance claim."""
import copy
import importlib.util
import json
import tempfile
import unittest
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace as NS
from unittest.mock import patch


def load(name, path=None):
    spec = importlib.util.spec_from_file_location("inspection_test_" + name,
        path or Path(__file__).with_name(name + ".py"))
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    return module


I, F = load("inspection"), load("test_lifecycle")
D = load("original_owner", Path(__file__).parents[1] / "designer-orders/maintenance-database.py")


class Fixture:
    def __init__(self, root):
        base = F.Fixture(root / "private")
        self.root, self.base = root, base
        self.C, self.runtime, self.plan = base.C, base.runtime, base.plan
        self.C.ID = "1" * 32
        self.C.write_new = self.C.credentials = I.forbidden
        self.C.command, self.C.docker, self.C.inspect = self.command, self.docker, self.inspect
        self.C.directory = lambda path: path.is_dir() or I.forbidden()
        self.commands, self.containers, self.volumes, self.peers = [], {}, {}, {}
        self.evidence_hook = None
        self.original_files = base.files
        for side in ("before", "after"):
            template = base.runtimes[side]["template"]
            services = template["compose"]["services"]
            services["identity-db"] = copy.deepcopy(services["app-db"])
            services["identity-db"]["environment"]["POSTGRES_DB"] = "identity"
            template["volumes"] = {role: {"name": role + "-volume", "labels": {"owned": "fixture"}}
                                   for role in ("app-db", "identity-db")}
            for role, spec in template["volumes"].items():
                self.volumes[spec["name"]] = {"Name": spec["name"], "Labels": spec["labels"],
                    "Driver": "local", "Scope": "local", "Options": {}, "Mountpoint": "/volumes/" + role}
            folder = Path(self.plan["runtime"][side]["directory"])
            raw = self.C.canonical(template)
            manifest = {"newTemplateSha256": F.L.sha(raw)}
            base.runtimes[side]["manifest"] = manifest
            base.files[folder / "runtime/linux-runtime-template.json"] = raw
            base.files[folder / "ai-deployment-manifest.json"] = self.C.canonical(manifest)
            base.files[folder / "release" / self.C.ID / "service-start.sh"] = b"launcher"
            self.plan["runtime"][side].update(template_sha256=F.L.sha(raw), manifest_sha256=F.L.sha(self.C.canonical(manifest)))
        self.runtime.loaded["flow"].D = D
        self.runtime.units = load("units", Path(__file__).parents[1] / "mobile-candidate/session-review-unit-switch.py")
        U = self.runtime.units
        U.BEFORE, U.AFTER = (self.plan["runtime"][side]["directory"] for side in ("before", "after"))
        self.runtime.binding.baseline_units = lambda: True
        self.units_root = root / "units"
        self.unit_values = {}
        for unit in U.UNITS:
            folder = self.units_root / (unit + ".d"); folder.mkdir(parents=True)
            (folder / U.THEME).write_bytes(b"fixed-theme")
            self.set_unit(unit)
        base.open, base.stopped, base.elapsed = False, True, 1801
        self.folder = self.C.PRIVATE / self.plan["host"]["operation"]
        self.folder.mkdir(parents=True)
        intent = {"operation": F.DB.digest(self.plan), "started": 1, "plan": self.plan}
        self.write("intent", intent)
        self.request = {"format": "ido-review-policy-inspection-v1", "tools_sha256": "9" * 64,
            "prior_plan": copy.deepcopy(self.plan), "prior_intent_sha256": F.L.sha(self.C.canonical(intent))}
        self.evidence = {"policy": copy.deepcopy(self.plan["before"]), "audit_state": "absent",
            "drain": {"protocol_version": 1, "observed_at": datetime.now(UTC).isoformat(),
                      "counters": dict.fromkeys(F.D.COUNTERS, 0)}}
        outer = self
        class Policy:
            def __init__(self, _common, source, guard, *_a, **_kw): self.source, self.guard = source, guard
            def transition_evidence(self, _plan):
                self.guard(); self.source(); outer.commands.append("database-read")
                if outer.evidence_hook: outer.evidence_hook()
                return copy.deepcopy(outer.evidence)
        self.own = {"database": NS(digest=F.DB.digest, rows=F.DB.rows, PolicyDatabase=Policy),
            "queries": object(), "drain": F.D, "delivery": NS(sha=F.L.sha), "switch": F.S, "lifecycle": F.L}
        self.inspector = I.Inspector(self.runtime, self.request, F.DB.digest(self.request), self.own,
                                     lambda s: s == self.request["tools_sha256"], "fixed-sql")
        self.owner = self.inspector.owner(intent)

    def write(self, name, value):
        (self.folder / (name + ".json")).write_bytes(self.C.canonical(value))

    def set_unit(self, unit, *, disk="before", start="before", stop=None, reload=False):
        U = self.runtime.units; folder = self.units_root / (unit + ".d")
        (folder / U.DROPIN).write_bytes(U.dropins(self.plan["runtime"][disk]["directory"])[unit])
        def command(side, verb):
            return "{ path=/usr/bin/python3 ; argv[]=/usr/bin/python3 -I -B " + self.plan["runtime"][side]["directory"] + "/runtime/linux-runner.py " + verb + " " + U.ID + " " + U.AUTHORITY + " ; ignore_errors=no ; }"
        self.unit_values[unit] = {"FragmentPath": str(self.units_root / unit),
            "DropInPaths": str(folder / U.THEME) + " " + str(folder / U.DROPIN),
            "NeedDaemonReload": "yes" if reload else "no",
            "ExecStart": command(start, "--run" if unit == U.MAIN else "--recover"),
            "ExecStopPost": command(stop or start, "--recover") if unit == U.MAIN else ""}

    def command(self, args, **_kw):
        if args[:2] != ["/usr/bin/systemctl", "show"]: raise AssertionError("SYSTEMD_MUTATION")
        self.commands.append("systemd-read")
        return ("\n".join(k + "=" + v for k, v in self.unit_values[args[2]].items()) + "\n").encode()

    def docker(self, args, *_a, **_kw):
        if args[:4] != ["container", "ls", "-aq", "--no-trunc"]: raise AssertionError("DOCKER_MUTATION")
        self.commands.append("docker-list")
        filter_ = args[-1]
        if filter_.startswith("name=^/"):
            name = filter_[7:-1]
            return "\n".join(cid for cid, value in self.containers.items() if value["Name"] == "/" + name).encode()
        volume = filter_.removeprefix("volume=")
        peers = [cid for cid, value in self.containers.items() if any(m.get("Name") == volume for m in value["Mounts"])]
        return "\n".join([*peers, *self.peers.get(volume, [])]).encode()

    def inspect(self, kind, name):
        self.commands.append("inspect-" + kind)
        if kind == "image": return {"Id": name, "Config": {"Env": ["PATH=/bin"], "Labels": {}}}
        return copy.deepcopy((self.containers if kind == "container" else self.volumes)[name])

    def helper(self, role="app-db", *, state="running", binding=True, start=True):
        spec = self.owner.specs[role]; cid = ("a" if role == "app-db" else "b") * 64
        self.write(self.owner.path(role, "create").stem, {"format": "ido-designer-database-create-v1", "spec": spec})
        bound = {**spec, "containerId": cid}
        if binding: self.write(self.owner.path(role, "binding").stem, bound)
        if start: self.write(self.owner.path(role, "start").stem, {"format": "ido-designer-database-start-v1", "binding": bound})
        self.containers[cid] = {"Id": cid, "Name": "/" + spec["name"], "Image": spec["image"], "RestartCount": 0,
            "Config": {"Env": spec["environment"], "Labels": spec["containerLabels"], "Entrypoint": ["/bin/bash"],
                       "Cmd": ["/candidate-start.sh", role], "User": "", "WorkingDir": "", "OpenStdin": True, "Tty": False},
            "State": {"Status": state, "Running": state == "running", "ExitCode": 0, "Paused": False,
                      "Restarting": False, "Dead": False, "OOMKilled": False, "Error": "", "StartedAt": "fixture-start"},
            "HostConfig": {"NetworkMode": "none", "PortBindings": {}, "PublishAllPorts": False, "Privileged": False,
                "AutoRemove": False, "IpcMode": "private", "SecurityOpt": ["no-new-privileges"], "RestartPolicy": {"Name": "no"},
                "LogConfig": {"Type": "none"}, "Memory": 512 * 1024 * 1024, "PidsLimit": 128},
            "NetworkSettings": {"Ports": {}, "Networks": {"none": {}}},
            "Mounts": [{"Destination": "/candidate-start.sh", "Type": "bind", "Source": spec["launcher"], "RW": False},
                {"Destination": "/var/lib/postgresql/data", "Type": "volume", "Name": spec["volume"], "RW": True,
                 "Source": self.volumes[spec["volume"]]["Mountpoint"]}]}
        return cid

    def run(self):
        with patch.object(I, "ROOT", self.units_root): return self.inspector.inspect()


class Inspection(unittest.TestCase):
    def fixture(self):
        folder = tempfile.TemporaryDirectory(); self.addCleanup(folder.cleanup)
        return Fixture(Path(folder.name))

    def test_no_helpers_means_unverified_database_even_after_window(self):
        f = self.fixture(); before = {p: p.read_bytes() for p in f.folder.iterdir()}
        result = f.run(); report = result["report"]
        self.assertTrue(report["windowExpired"])
        self.assertEqual(report["database"], {"verified": False, "commit": "unverified", "drain": None})
        self.assertEqual(report["helpers"]["app-db"]["status"], "uncreated")
        self.assertIsNone(result["privatePolicySnapshot"])
        self.assertFalse(report["resumeAuthorized"])
        self.assertNotIn("database-read", f.commands)
        self.assertEqual(before, {p: p.read_bytes() for p in f.folder.iterdir()})

    def test_created_exited_or_unbound_helpers_are_observed_without_query(self):
        for state, binding, start in (("created", False, False), ("created", True, False),
                                      ("running", True, False), ("exited", True, True)):
            with self.subTest(state=state, binding=binding, start=start):
                f = self.fixture(); f.helper(state=state, binding=binding, start=start)
                report = f.run()["report"]
                self.assertEqual(report["helpers"]["app-db"]["status"], state)
                self.assertFalse(report["database"]["verified"])
                self.assertNotIn("database-read", f.commands)

    def test_missing_bound_helper_is_not_assumed_retired(self):
        f = self.fixture(); cid = f.helper(); del f.containers[cid]
        report = f.run()["report"]
        self.assertEqual(report["helpers"]["app-db"]["status"], "bound-missing")
        self.assertIsNone(report["journalSha256"]["databases-released.json"])
        self.assertFalse(report["database"]["verified"])

    def test_audit_absence_is_unproven_and_private_snapshot_is_separate(self):
        f = self.fixture(); f.helper()
        result = f.run()
        self.assertEqual(result["report"]["database"]["commit"], "unproven")
        self.assertEqual(result["privatePolicySnapshot"], f.plan["before"])
        self.assertNotIn("allowance", json.dumps(result["report"]))
        self.assertEqual(f.commands.count("database-read"), 1)

    def test_commit_with_changed_usage_stays_committed_without_resume_authority(self):
        f = self.fixture(); f.helper()
        f.evidence.update(audit_state="committed", policy={**f.plan["after"], "used": 9})
        f.evidence["drain"]["counters"]["modelUnresolved"] = 1
        report = f.run()["report"]
        self.assertEqual(report["database"]["commit"], "committed")
        self.assertEqual(report["database"]["policyMatch"], "changed")
        self.assertEqual(report["database"]["drain"]["counters"]["modelUnresolved"], 1)
        self.assertFalse(report["resumeAuthorized"])

    def test_audit_conflict_never_becomes_success(self):
        f = self.fixture(); f.helper(); f.evidence["audit_state"] = "conflict"
        self.assertEqual(f.run()["report"]["database"]["commit"], "conflict")

    def test_mixed_files_loaded_units_and_state_remain_incomplete(self):
        f = self.fixture(); U = f.runtime.units
        f.set_unit(U.MAIN, disk="after", start="before", reload=True)
        f.set_unit(U.RECOVERY, disk="after", start="after")
        report = f.run()["report"]
        self.assertEqual(report["selection"]["alignment"], "incomplete")
        self.assertTrue(report["selection"]["units"][U.MAIN]["reloadPending"])
        self.assertEqual(report["selection"]["runtime"], "before")

    def test_effective_stop_command_mismatch_is_also_incomplete(self):
        f = self.fixture(); f.set_unit(f.runtime.units.MAIN, stop="after")
        self.assertEqual(f.run()["report"]["selection"]["alignment"], "incomplete")

    def test_unknown_unit_command_and_extra_dropin_refused(self):
        f = self.fixture(); U = f.runtime.units
        f.unit_values[U.MAIN]["ExecStart"] = "unrecognized"
        with self.assertRaises(ValueError): f.run()
        f.set_unit(U.MAIN)
        (f.units_root / (U.MAIN + ".d") / "unexpected.conf").write_bytes(b"x")
        with self.assertRaises(ValueError): f.run()

    def test_open_gate_or_active_writer_prevents_inspection(self):
        for attr, value in (("open", True), ("stopped", False)):
            f = self.fixture(); setattr(f.base, attr, value)
            with self.assertRaises(ValueError): f.run()
            self.assertNotIn("database-read", f.commands)

    def test_scope_labels_foreign_peer_and_replacement_refused_before_query(self):
        for mutation in ("label", "network", "peer", "binding", "auto-remove"):
            with self.subTest(mutation=mutation):
                f = self.fixture(); cid = f.helper()
                if mutation == "label": f.containers[cid]["Config"]["Labels"] = {}
                if mutation == "network": f.containers[cid]["HostConfig"]["NetworkMode"] = "bridge"
                if mutation == "auto-remove": f.containers[cid]["HostConfig"]["AutoRemove"] = True
                if mutation == "peer": f.peers[f.owner.specs["identity-db"]["volume"]] = ["f" * 64]
                if mutation == "binding":
                    path = f.owner.path("app-db", "binding")
                    value = json.loads(path.read_bytes()); value["containerId"] = "c" * 64
                    path.write_bytes(f.C.canonical(value))
                with self.assertRaises(ValueError): f.run()
                self.assertNotIn("database-read", f.commands)

    def test_unclaimed_helper_is_never_adopted(self):
        f = self.fixture(); f.helper(); f.owner.path("app-db", "create").unlink()
        with self.assertRaises(ValueError): f.run()
        self.assertNotIn("database-read", f.commands)

    def test_null_corrupt_and_changed_intent_refused(self):
        for raw in (b"null", b"{", b'{"operation":"changed"}'):
            f = self.fixture(); (f.folder / "intent.json").write_bytes(raw)
            with self.assertRaises(ValueError): f.run()
            self.assertNotIn("database-read", f.commands)

    def test_journal_permission_failure_is_not_absence(self):
        f = self.fixture(); read = f.C.read
        def denied(path, **kw):
            if path.name == "intent.json": raise PermissionError("fixture-denied")
            return read(path, **kw)
        f.C.read = denied
        with self.assertRaises(PermissionError): f.run()

    def test_late_journal_unit_and_helper_drift_discard_report(self):
        for mutation in ("journal", "unit", "helper"):
            with self.subTest(mutation=mutation):
                f = self.fixture(); cid = f.helper()
                def mutate(mutation=mutation, f=f, cid=cid):
                    if mutation == "journal": f.write("sql-claim", {"unexpected": True})
                    if mutation == "unit": f.set_unit(f.runtime.units.MAIN, disk="after", reload=True)
                    if mutation == "helper": f.containers[cid]["RestartCount"] += 1
                f.evidence_hook = mutate
                with self.assertRaisesRegex(ValueError, "CHANGED"): f.run()

    def test_database_error_does_not_return_unverified_or_zero_evidence(self):
        f = self.fixture(); f.helper()
        def timeout(): raise TimeoutError("read-failed")
        f.evidence_hook = timeout
        with self.assertRaises(TimeoutError): f.run()

    def test_bad_request_and_path_traversal_fail_before_host(self):
        f = self.fixture()
        with self.assertRaisesRegex(ValueError, "AUTHORIZATION_REQUIRED"):
            I.validate(f.request, "wrong", f.own)
        request = copy.deepcopy(f.request); request["prior_plan"]["host"]["operation"] = "../other"
        with self.assertRaises(ValueError): I.validate(request, F.DB.digest(request), f.own)
