"""Control-flow rehearsal. Systemd, backup engine and Docker effects are simulated."""
import copy
import importlib.util
import json
import tempfile
import unittest
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace as NS


def load(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name + ".py"))
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    return module


L, S, DB, H, D = (load(name) for name in ("lifecycle", "switch", "database", "host_database", "drain"))


class Fixture:
    def __init__(self, root, failure=None):
        self.events, self.failure, self.elapsed = [], failure, 1
        self.open, self.selected, self.stopped, self.helpers = True, "before", False, {}
        self.files, self.runtimes = {}, {}
        self.plan = {"before_version": 3, "after_version": 4, "event_key": "review-policy:synthetic",
            "fingerprint": "f" * 64, "sql": "synthetic-only", "before": {"settings": {"enabled": False}, "allowance": {"id": "scope"}},
            "after": {"settings": {"enabled": False}, "allowance": {"id": "scope"}, "version": 4},
            "host": {"operation": "review-policy-rehearsal", "window_seconds": 1800, "paused_only": True,
                     "database_identity": "d" * 64, "identity_database_identity": "e" * 64, "tools_sha256": "a" * 64}, "runtime": {}}
        self.policy = copy.deepcopy(self.plan["before"])
        for side, version in (("before", 3), ("after", 4)):
            folder = Path("/srv/ido-mobile-candidate-v1/" + side)
            env = {"DIRECT_ARK_POLICY_VERSION": str(version), "DIRECT_ARK_ALLOWANCE_ID": "scope"}
            template = {"compose": {"services": {"api": {"image": "sha256:" + "a" * 64, "environment": {}},
                "agent": {"image": "sha256:" + str(version) * 64, "environment": env},
                "app-db": {"image": "sha256:" + "b" * 64, "environment": {"POSTGRES_USER": "postgres", "POSTGRES_DB": "synthetic"}}}}}
            raw = json.dumps(template).encode(); template_sha = L.sha(raw)
            manifest = {"newTemplateSha256": template_sha}
            manifest_raw = json.dumps(manifest).encode()
            self.files[folder / "ai-deployment-manifest.json"] = manifest_raw
            self.files[folder / "runtime/linux-runtime-template.json"] = raw
            self.files[folder / "runtime/linux-start.py"] = b"verified-fixture"
            self.files[folder / "release" / "synthetic-id" / "service-start.sh"] = b"launcher"
            self.runtimes[side] = {"template": template, "manifest": manifest}
            self.plan["runtime"][side] = {"directory": folder.as_posix(), "manifest_sha256": L.sha(manifest_raw),
                "template_sha256": template_sha, "api_image": "sha256:" + "a" * 64,
                "agent_image": "sha256:" + str(version) * 64, "policy_version": str(version)}
        def write(path, raw, _mode):
            if path.name == "open.json": self.open = True
            path.parent.mkdir(parents=True, exist_ok=True)
            with path.open("xb") as stream: stream.write(raw)
            self.events.append(path.stem)
        def read(path, **_kw): return self.files[path] if path in self.files else path.read_bytes()
        self.C = NS(PRIVATE=root, ID="synthetic-id", read=read, write_new=write, canonical=lambda v: json.dumps(v).encode(),
            fsync_directory=lambda _p: None, credentials=lambda: self.event("credentials"), docker=self.docker, inspect=self.inspect)
        self.gates = {side: NS(verify=lambda side=side: self.open and self.selected == side,
                              DIRECTORY=root / side, RECORD=b'{}') for side in ("before", "after")}
        def health(side, opened):
            self.event("health-" + side)
            return self.selected == side and self.open is opened and not self.stopped
        def select(): self.event("select"); self.selected = "after"
        self.runtime = NS(C=self.C, entry=NS(IDENTITIES={"databaseIdentity": "d" * 64, "identityDatabaseIdentity": "e" * 64},
            module=lambda *_a: NS(Attachment=object)), runtimes=self.runtimes, verify_delivery=lambda: True,
            verify_release_inputs=lambda: True, lease=lambda: True, selected=lambda: self.selected,
            window=NS(clock=lambda: 1, elapsed=lambda *_a: self.elapsed), gates=self.gates,
            close_gates=self.close_gates, health=NS(verify_ready=health, verify_all_stopped=lambda: self.stopped and not self.open),
            live_database=lambda: self.event("global-idle"), systemctl=self.systemctl,
            reader=NS(read=self.state), db=NS(binding=lambda _s: ("live-db", "image", 0, "started")),
            units=NS(UNITS=("main", "recovery"), MAIN="main"), binding=NS(verify_effective_units=lambda _s: True),
            select=select, web_health=lambda _s: True, theme_health=lambda: True, close=lambda: self.event("close"),
            ctx={"backup": NS(fingerprint=lambda _s: None, restore=lambda: None)})
        outer = self
        class Owner:
            scope_sha = "s" * 64
            def __init__(self, common, *_args):
                outer.event("owner-created"); self.C = common; self.specs = {}; self.sources = {}
            def ensure(self):
                outer.event("takeover")
                for role in ("app-db", "identity-db"):
                    spec = {"role": role}; self.specs[role] = spec
                    binding = {**spec, "containerId": role}
                    self.C.write_new(self.path(role, "create"), self.C.canonical({"format": "ido-designer-database-create-v1", "spec": spec}), 0o400)
                    self.C.write_new(self.path(role, "binding"), self.C.canonical(binding), 0o400)
                    outer.helpers[role] = "running"
                    self.sources[role] = NS(binding=binding, verify=lambda **_kw: True)
                return NS(sources=self.sources, released_volume=lambda _r: True, verify_released=lambda: not outer.helpers)
            def source(self, role): outer.event("maintenance-source"); return {"containerId": "maintenance-" + role}
            def close(self): outer.event("owner-close")
            def find(self, role): return role if role in outer.helpers else None
            def path(self, role, suffix): return self.C.PRIVATE / (role + "-" + suffix + ".json")
        class Backup:
            def __init__(self, *_a): pass
            def ensure(self): outer.event("backup"); return self.verify()
            def verify(self, *_a): return {"backupAfterStop": True, "backupRestoreVerified": True, "backupSha256": "c" * 64}
        self.runtime.loaded = {"flow": NS(B=NS(digest=DB.digest, BackupEvidence=Backup),
            D=NS(DatabaseTakeover=Owner, DatabaseContainment=lambda *_a, **_k: NS(verify=lambda **_kw: True)),
            E=NS(BackupEngine=lambda *_a: NS(create_and_restore=lambda: None, verify_restore=lambda: True))),
            "host-key": NS(HostKey=lambda _c: object())}
        class Policy:
            def __init__(self, _c, source, guard, expected, *_a, **_kw):
                self.source, self.guard, self.expected_identity = source, guard, expected
            def binding(self):
                self.guard(); source = self.source()
                return source, (source["containerId"], "synthetic-image", 0, "synthetic-start")
            def verify_identity(self):
                self.guard(); outer.event("identity-" + self.expected_identity[0]); self.source(); return True
            def verify_snapshot(self, expected):
                outer.event("snapshot"); self.guard(); self.source()
                if expected != outer.policy: raise ValueError("STATE_CHANGED")
                return True
            def drain(self):
                self.guard(); self.source()
                return {"protocol_version": 1, "observed_at": datetime.now(UTC).isoformat(), "counters": dict.fromkeys(D.COUNTERS, 0)}
            def migrate(self, plan, _auth, stopped, claim):
                stopped(); claim(DB.digest(plan)); outer.event("migrate"); outer.policy = copy.deepcopy(plan["after"])
            def committed(self, plan): return outer.policy == plan["after"]
        modules = {"database": NS(digest=DB.digest, PolicyDatabase=Policy), "queries": object(), "drain": D, "snapshot": load("snapshot"), "poststop": load("poststop")}
        self.life = L.Lifecycle(self.runtime, self.plan, DB.digest(self.plan), modules, lambda _expected: True, "fixed SQL")
        self.host = H.DatabasePhaseHost(self.life, self.plan, DB.digest(self.plan), self.life.database)

    def event(self, name):
        self.events.append(name)
        if name == self.failure: raise ValueError("SYNTHETIC_" + name.upper())
        return True
    def close_gates(self): self.events.append("close-gates"); self.open = False
    def state(self):
        return {"resources": {"volume": {"app-db": "app-volume", "identity-db": "identity-volume"},
            "container": {} if self.stopped else {"api": "api", "agent": "agent", "app-db": "live-db"}}}
    def systemctl(self, *args, **_kw):
        self.event("systemctl-" + args[0])
        if args[0] == "stop": self.stopped = True
        if args[0] == "start": self.stopped = False
        return b"inactive"
    def docker(self, args, *_a, **_kw):
        self.events.append("docker-" + args[1])
        if args[1] == "ls": return b"peer" if self.helpers else b""
        if args[1] == "stop": self.helpers[args[-1]] = "exited"
        if args[1] == "rm": del self.helpers[args[-1]]
        return b""
    def inspect(self, _kind, cid):
        if cid in self.helpers: return {"State": {"Status": self.helpers[cid], "Running": self.helpers[cid] == "running"}}
        env = self.runtimes["after"]["template"]["compose"]["services"][cid]["environment"]
        return {"Config": {"Env": [k + "=" + v for k, v in env.items()]}}


class Lifecycle(unittest.TestCase):
    def fixture(self, failure=None):
        temp = tempfile.TemporaryDirectory(); self.addCleanup(temp.cleanup)
        return Fixture(Path(temp.name), failure)

    def test_full_core_orders_stop_backup_migration_release_start_and_reopen(self):
        f = self.fixture(); result = S.switch(f.host, f.plan, DB.digest(f.plan))
        self.assertEqual(result["status"], "switched")
        events = f.events
        for before, after in (("systemctl-stop", "takeover"), ("backup", "sql-claim"),
                              ("sql-claim", "migrate"), ("migrate", "databases-released"),
                              ("databases-released", "select"), ("select", "systemctl-start")):
            self.assertLess(events.index(before), events.index(after))
        self.assertTrue(f.open); self.assertFalse(f.stopped); self.assertEqual(f.helpers, {})
        self.assertEqual(events.count("systemctl-start"), 1)
        self.assertFalse(f.policy["settings"]["enabled"])
        self.assertIn("maintenance-source", events)
        with self.assertRaises(ValueError): S.switch(f.host, f.plan, DB.digest(f.plan))
        self.assertEqual(events.count("systemctl-start"), 1)

    def test_paused_state_is_required_before_operation_claim(self):
        f = self.fixture(); f.policy["settings"]["enabled"] = True
        with self.assertRaisesRegex(ValueError, "STATE_CHANGED"): S.switch(f.host, f.plan, DB.digest(f.plan))
        self.assertNotIn("systemctl-stop", f.events)
        self.assertFalse(f.life.folder.exists())

    def test_backup_failure_closes_and_stops_owned_helpers_without_start_or_volume_removal(self):
        f = self.fixture("backup")
        with self.assertRaises(ValueError): S.switch(f.host, f.plan, DB.digest(f.plan))
        self.assertFalse(f.open); self.assertTrue(f.stopped)
        self.assertTrue(all(state == "exited" for state in f.helpers.values()))
        self.assertNotIn("migrate", f.events); self.assertNotIn("systemctl-start", f.events)
        self.assertNotIn("docker-rm", f.events)
        self.assertIn("failure-cleanup", f.events)

    def test_start_failure_never_selects_or_starts_old_runtime(self):
        f = self.fixture("systemctl-start")
        with self.assertRaises(ValueError): S.switch(f.host, f.plan, DB.digest(f.plan))
        self.assertFalse(f.open); self.assertTrue(f.stopped); self.assertEqual(f.selected, "after")
        self.assertEqual(f.events.count("systemctl-start"), 1)
        self.assertEqual(f.policy, f.plan["after"])

    def test_foreign_volume_attachment_prevents_selection(self):
        f = self.fixture(); f.life.claim(f.life.operation); f.life.close_admission(); f.life.stop_workers()
        f.helpers["foreign"] = "running"
        with self.assertRaises(ValueError): f.life.prepare_database()
        self.assertNotIn("owner-created", f.events)

    def test_expired_window_cannot_start_but_can_stop_failed_execution(self):
        f = self.fixture(); f.life.claim(f.life.operation); f.elapsed = 1801
        with self.assertRaisesRegex(ValueError, "WINDOW_ELAPSED"): f.life.stop_workers()
        f.life.stop_failed_execution()
        self.assertFalse(f.open); self.assertTrue(f.stopped)
        with self.assertRaisesRegex(ValueError, "CLEANUP_CANNOT_START"): f.life.start_workers()

    def test_runtime_environment_drift_after_start_keeps_admission_closed(self):
        f = self.fixture()
        inspect = f.C.inspect
        def changed(kind, cid):
            value = inspect(kind, cid)
            if cid == "agent": value["Config"]["Env"] = ["DIRECT_ARK_POLICY_VERSION=3", "DIRECT_ARK_ALLOWANCE_ID=scope"]
            return value
        f.C.inspect = changed
        with self.assertRaisesRegex(ValueError, "RUNTIME_ENV_CHANGED"): S.switch(f.host, f.plan, DB.digest(f.plan))
        self.assertFalse(f.open); self.assertTrue(f.stopped)
        self.assertNotIn("open-claim", f.events)

    def test_manifest_drift_stops_before_closing_admission(self):
        f = self.fixture(); path = Path(f.plan["runtime"]["after"]["directory"]) / "ai-deployment-manifest.json"
        f.files[path] += b" "
        with self.assertRaises(ValueError): S.switch(f.host, f.plan, DB.digest(f.plan))
        self.assertTrue(f.open); self.assertNotIn("close-gates", f.events)


    def test_changed_tool_bundle_is_rejected_before_claim(self):
        f = self.fixture(); checked = []
        f.life.verify_modules = lambda expected: checked.append(expected) or False
        with self.assertRaises(ValueError): S.switch(f.host, f.plan, DB.digest(f.plan))
        self.assertEqual(checked, [f.plan["host"]["tools_sha256"]])
        self.assertFalse(f.life.folder.exists())
        self.assertTrue(f.open)
