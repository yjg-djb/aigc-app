"""Paused-policy host lifecycle over the existing verified Linux runtime owner.

The loader supplies a private runtime instance with fixed before/after delivery,
verified modules and explicit full-plan consent. No CLI, live discovery or defaults.
"""
import copy
import hashlib
import json
import re
from pathlib import Path
from types import SimpleNamespace


def require(value, code="REVIEW_HOST_LIFECYCLE_REFUSED"):
    if value is not True:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


class Lifecycle:
    def __init__(self, runtime, plan, authorization, modules, verify_modules, drain_sql):
        self.r, self.C = runtime, runtime.C
        self.plan = copy.deepcopy(plan)
        self.authorization, self.modules, self.verify_modules = authorization, modules, verify_modules
        self.drain_sql = drain_sql
        host = self.plan["host"]
        require(set(host) == {"operation", "window_seconds", "paused_only", "database_identity", "identity_database_identity", "tools_sha256"})
        require(type(host["operation"]) is str and re.fullmatch(r"review-policy-[a-z0-9-]{1,80}", host["operation"]) is not None)
        require(type(host["window_seconds"]) is int and host["window_seconds"] == 1800 and host["paused_only"] is True)
        require(type(host["tools_sha256"]) is str and re.fullmatch(r"[a-f0-9]{64}", host["tools_sha256"]) is not None)
        require(host["database_identity"] == runtime.entry.IDENTITIES["databaseIdentity"] and
                host["identity_database_identity"] == runtime.entry.IDENTITIES["identityDatabaseIdentity"])
        for side in ("before", "after"):
            require(self.plan[side]["settings"]["enabled"] is False, "REVIEW_AUDITED_PAUSE_REQUIRED")
            spec = self.plan["runtime"][side]
            require(spec["policy_version"] == str(self.plan[side + "_version"]) and spec["policy_version"] in ("3", "4"))
            require(re.fullmatch(r"/srv/ido-mobile-candidate-v1/[a-z0-9-]+", spec["directory"]) is not None)
            require(all(re.fullmatch(r"[a-f0-9]{64}", spec[key]) is not None for key in ("manifest_sha256", "template_sha256")))
            require(all(re.fullmatch(r"sha256:[a-f0-9]{64}", spec[key]) is not None for key in ("agent_image", "api_image")))
        self.operation = modules["database"].digest(self.plan)
        require(authorization == self.operation, "REVIEW_SWITCH_AUTHORIZATION_REQUIRED")
        self.folder = self.C.PRIVATE / host["operation"]
        self.intent = self.resources = self.handoff = self.backup = self.backup_sha = None
        self.maintenance = self.cleanup_mode = False
        # select() reuses the existing verified unit/worker implementation while
        # retaining this operation's journal, window and volume-release boundary.
        runtime.guard, runtime.record, runtime.stopped = self.guard, self.record, self.verify_stopped
        runtime.folder = self.folder

    def verify_delivery(self, plan):
        require(plan == self.plan and self.verify_modules(self.plan["host"]["tools_sha256"]) is True)
        require(self.r.verify_delivery() is True)
        for side in ("before", "after"):
            spec = self.plan["runtime"][side]
            root = Path(spec["directory"])
            manifest = self.C.read(root / "ai-deployment-manifest.json")
            template = self.C.read(root / "runtime/linux-runtime-template.json")
            require(sha(manifest) == spec["manifest_sha256"] and sha(template) == spec["template_sha256"])
            parsed = json.loads(template)
            require(parsed == self.r.runtimes[side]["template"] and
                    json.loads(manifest) == self.r.runtimes[side]["manifest"])
            require(json.loads(manifest)["newTemplateSha256"] == spec["template_sha256"])
            services = parsed["compose"]["services"]
            require(services["agent"]["image"] == spec["agent_image"] and services["api"]["image"] == spec["api_image"])
            env = services["agent"]["environment"]
            require(env.get("DIRECT_ARK_POLICY_VERSION", "3") == spec["policy_version"])
            if spec["policy_version"] == "4":
                require(env.get("DIRECT_ARK_POLICY_VERSION") == "4")
            require(env["DIRECT_ARK_ALLOWANCE_ID"] == self.plan[side]["allowance"]["id"])
        return True

    def boundary(self):
        require(self.r.lease() is True and self.authorization == self.operation)
        require(self.intent is not None and self.intent["operation"] == self.operation)
        require(json.loads(self.C.read(self.folder / "intent.json", mode=0o400)) == self.intent)
        require(self.verify_modules(self.plan["host"]["tools_sha256"]) is True)
        return True

    def guard(self, action="select"):
        self.boundary()
        if self.cleanup_mode:
            require(action == "cleanup", "REVIEW_CLEANUP_CANNOT_START")
        else:
            elapsed = self.r.window.elapsed(self.intent["started"], self.r.window.clock())
            require(0 <= elapsed < (1140 if action == "start" else 1800), "REVIEW_WINDOW_ELAPSED")
        return True

    def record(self, name, value):
        self.boundary()
        require(re.fullmatch(r"[a-z][a-z0-9-]{0,80}", name) is not None)
        self.C.write_new(self.folder / (name + ".json"), self.C.canonical(value), 0o400)

    def claim(self, operation):
        require(operation == self.operation and self.r.lease() is True)
        self.verify_delivery(self.plan)
        require(self.r.selected() == "before" and self.r.health.verify_ready("before", True) is True)
        require(self.r.verify_release_inputs() is True)
        self.r.live_database()  # Retain payment/refund/media and schema checks.
        require(self.database().verify_snapshot(self.plan["before"]) is True)
        require(not self.folder.exists() and not self.folder.is_symlink(), "REVIEW_OPERATION_ALREADY_CLAIMED")
        self.intent = {"operation": operation, "started": self.r.window.clock(), "plan": copy.deepcopy(self.plan)}
        self.folder.mkdir(mode=0o700)
        self.C.fsync_directory(self.folder.parent)
        self.C.write_new(self.folder / "intent.json", self.C.canonical(self.intent), 0o400)
        self.boundary()

    def close_admission(self):
        self.boundary()
        self.r.close_gates()
        require(all(g.verify() is False for g in self.r.gates.values()))

    def stop_workers(self):
        self.guard()
        require(self.r.health.verify_ready("before", False) is True)
        self.r.live_database()
        self.database().verify_snapshot(self.plan["before"])
        self.record("stop-claim", {"units": list(self.r.units.UNITS)})
        self.r.systemctl("stop", *self.r.units.UNITS, timeout=630)

    def stopped_writers(self):
        self.guard("cleanup" if self.cleanup_mode else "select")
        require(all(g.verify() is False for g in self.r.gates.values()))
        require(self.r.health.verify_all_stopped() is True)
        return True

    def verify_stopped(self):
        self.stopped_writers()
        for volume in self.r.reader.read()["resources"]["volume"].values():
            require(self.C.docker(["container", "ls", "-aq", "--filter", "volume=" + volume]).strip() == b"")
        return True

    def private_common(self):
        values = {k: v for k, v in vars(self.C).items() if not k.startswith("__")}
        return SimpleNamespace(**{**values, "PRIVATE": self.folder})

    def prepare_database(self):
        self.guard(); self.verify_stopped()
        require(self.resources is None, "REVIEW_DATABASE_ALREADY_PREPARED")
        C = self.private_common()
        root = Path(self.plan["runtime"]["before"]["directory"])
        launcher = root / "release" / self.C.ID / "service-start.sh"
        start = self.r.entry.module("review_private_start", self.C.read(root / "runtime/linux-start.py"), root / "runtime/linux-start.py")
        scope = {"executionId": self.C.ID, **self.r.entry.IDENTITIES,
                 "deliverySha256": self.plan["runtime"]["after"]["manifest_sha256"],
                 "image": self.plan["runtime"]["after"]["api_image"], "stopIntentSha256": sha(self.C.canonical(self.intent))}
        B, D, E = self.r.loaded["flow"].B, self.r.loaded["flow"].D, self.r.loaded["flow"].E
        scope_sha = B.digest({"format": "ido-designer-backup-scope-v1", **scope})
        self.resources = D.DatabaseTakeover(C, SimpleNamespace(assert_lease=self.r.lease), self.stopped_writers,
            self.stopped_writers, self.r.runtimes["before"]["template"], launcher, sha(C.read(launcher)),
            scope_sha, start.Attachment, self.C.credentials)
        self.handoff = self.resources.ensure()
        self.maintenance = True
        self.verify_maintenance_identities()
        self.record("database-identities-verified", {"operation": self.operation,
                    "identities": {role: db.expected_identity for role, db in self.maintenance_databases().items()}})
        backup_module = self.r.ctx["backup"]  # Private instance from the verified loader.
        self.modules["snapshot"].configure_backup_owner(backup_module)
        engine = E.BackupEngine(C, backup_module, scope, scope_sha,
            lambda observed: observed == scope and self.stopped_writers(), self.resources.source,
            self.r.loaded["host-key"].HostKey(self.C))
        self.backup = B.BackupEvidence(C, scope, lambda observed: observed == scope and self.stopped_writers(),
                                       engine.create_and_restore, engine.verify_restore)
        proof = self.backup.ensure()
        require(proof["backupAfterStop"] is True and proof["backupRestoreVerified"] is True)
        self.backup_sha = proof["backupSha256"]
        self.record("backup-verified", proof)

    def running_source(self):
        self.r.lease()
        state = self.r.reader.read()
        bound = self.r.db.binding(state)
        side = self.r.selected()
        spec = self.r.runtimes[side]["template"]["compose"]["services"]["app-db"]
        return {"containerId": bound[0], "image": spec["image"],
                "user": spec["environment"]["POSTGRES_USER"], "database": spec["environment"]["POSTGRES_DB"]}

    def database(self):
        source = (lambda: self.resources.source("app-db")) if self.maintenance else self.running_source
        guard = self.stopped_writers if self.maintenance else self.r.lease
        return self.modules["database"].PolicyDatabase(self.C, source, guard, self.plan["host"]["database_identity"],
            self.plan["before"]["allowance"]["id"], transition=self.modules["queries"],
            drain=self.modules["drain"], drain_sql=self.drain_sql)

    def maintenance_databases(self):
        require(self.maintenance and self.resources is not None, "REVIEW_MAINTENANCE_REQUIRED")
        keys = {"app-db": "database_identity", "identity-db": "identity_database_identity"}
        return {role: self.modules["database"].PolicyDatabase(self.C,
            lambda role=role: self.resources.source(role), self.stopped_writers, self.plan["host"][key],
            self.plan["before"]["allowance"]["id"], transition=self.modules["queries"],
            drain=self.modules["drain"], drain_sql=self.drain_sql) for role, key in keys.items()}

    def verify_maintenance_identities(self):
        return self.modules["poststop"].verify_identities(self.maintenance_databases(), self.stopped_writers)

    def poststop_evidence(self, prior):
        require(all(prior["host"][key] == self.plan["host"][key]
                    for key in ("database_identity", "identity_database_identity")))
        self.verify_delivery(self.plan)
        result = self.modules["poststop"].collect(self.maintenance_databases(), self.stopped_writers,
            prior, self.r.db_module, self.modules["drain"], self.modules["database"].digest)
        self.stopped_writers()
        return result

    def claim_migration(self, operation):
        self.stopped_writers()
        require(operation == self.operation and self.maintenance and self.backup is not None)
        proof = self.backup.verify(self.backup_sha)
        require(proof["backupRestoreVerified"] is True)
        self.verify_maintenance_identities()
        self.record("sql-claim", {"operation": operation, "backupSha256": self.backup_sha})
        return True

    def release_database(self):
        self.stopped_writers()
        require(self.maintenance and self.handoff is not None)
        self.record("database-retirement", {"operation": self.operation,
            "bindings": {role: source.binding for role, source in self.handoff.sources.items()}})
        for role, source in self.handoff.sources.items():
            self.stopped_writers()
            source.verify()
            cid = source.binding["containerId"]
            self.C.docker(["container", "stop", "--time", "30", cid])
            source.verify(allow_exited=True)
            self.C.docker(["container", "rm", cid])
            self.handoff.released_volume(role)
        require(self.handoff.verify_released() is True)
        self.record("databases-released", {"operation": self.operation, "volumesRemoved": False})
        self.resources.close()
        self.maintenance = False

    def select_verified_runtime(self, spec):
        self.guard(); self.verify_stopped()
        require(spec == self.plan["runtime"]["after"] and self.handoff.verify_released() is True)
        self.r.select()
        require(self.r.selected() == "after")

    def start_workers(self):
        self.guard("start"); self.verify_stopped()
        require(self.r.selected() == "after" and self.handoff.verify_released() is True)
        require(self.r.binding.verify_effective_units("after") is True)
        self.verify_delivery(self.plan)
        for unit in self.r.units.UNITS:
            if self.r.systemctl("show", unit, "--property=ActiveState", "--value").strip() == b"failed":
                self.r.systemctl("reset-failed", unit)
        self.record("after-start-claim", {"unit": self.r.units.MAIN, "operation": self.operation})
        self.r.systemctl("start", self.r.units.MAIN, timeout=630)

    def verify_health_and_policy(self, expected, spec):
        self.guard()
        require(expected == self.plan["after"] and spec == self.plan["runtime"]["after"])
        require(self.r.selected() == "after" and self.r.health.verify_ready("after", False) is True)
        state = self.r.reader.read()
        for role in ("api", "agent"):
            observed = self.C.inspect("container", state["resources"]["container"][role])
            environment = observed["Config"]["Env"]
            require(type(environment) is list and all(type(item) is str and "=" in item for item in environment))
            env = dict(item.split("=", 1) for item in environment)
            require(len(env) == len(environment), "REVIEW_RUNTIME_ENV_CHANGED")
            wanted = self.r.runtimes["after"]["template"]["compose"]["services"][role]["environment"]
            require(all(env.get(key) == value for key, value in wanted.items()), "REVIEW_RUNTIME_ENV_CHANGED")
        require(self.r.reader.read() == state)
        self.database().verify_snapshot(expected)
        self.r.live_database()
        require(self.r.web_health("after") is True and self.r.theme_health() is True)
        return True

    def reopen_admission(self):
        self.verify_health_and_policy(self.plan["after"], self.plan["runtime"]["after"])
        gate = self.r.gates["after"]
        self.record("open-claim", {"operation": self.operation, "aiOperationsEnabled": False})
        self.C.write_new(gate.DIRECTORY / "open.json", gate.RECORD, 0o444)
        require(self.r.health.verify_ready("after", True) is True)
        # AI remains audited-paused. An independent reviewed settings action is
        # required to resume it; opening ingress does not imply model acceptance.

    def stop_failed_execution(self):
        self.cleanup_mode = True
        self.boundary(); self.close_admission()
        self.r.systemctl("stop", *self.r.units.UNITS, timeout=630)
        self.stopped_writers()
        if self.resources is not None:
            D = self.r.loaded["flow"].D
            for role, spec in self.resources.specs.items():
                cid = self.resources.find(role)
                if cid is None:
                    continue
                require(json.loads(self.C.read(self.resources.path(role, "create"), mode=0o400)) ==
                        {"format": "ido-designer-database-create-v1", "spec": spec})
                binding = {**spec, "containerId": cid}
                if self.resources.path(role, "binding").exists():
                    require(json.loads(self.C.read(self.resources.path(role, "binding"), mode=0o400)) == binding)
                source = D.DatabaseContainment(self.private_common(), SimpleNamespace(assert_lease=self.r.lease),
                    self.stopped_writers, binding, scope_sha256=self.resources.scope_sha)
                state = self.C.inspect("container", cid)["State"]
                source.verify(allow_created=state["Status"] == "created", allow_exited=state["Status"] == "exited")
                if state["Running"]:
                    self.C.docker(["container", "stop", "--time", "30", cid])
                state = self.C.inspect("container", cid)["State"]
                source.verify(allow_created=state["Status"] == "created", allow_exited=state["Status"] == "exited")
        self.record("failure-cleanup", {"admissionOpen": False, "automaticRetry": False,
                                      "volumesRemoved": False, "databaseRestore": False})

    def close(self):
        if self.resources is not None:
            self.resources.close()
        self.r.close()
