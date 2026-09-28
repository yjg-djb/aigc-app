"""Read-only evidence for an interrupted forward operation. No resume authority.

Uses the original immutable intent and verified owner; never starts a database,
reads credentials, writes journals, retries SQL or renews the operation window.
"""
import copy
import re
import stat
from pathlib import Path
from types import SimpleNamespace

ROOT = Path("/etc/systemd/system")
JOURNALS = ("stop-claim", "database-identities-verified", "backup-verified", "migration-dispatch", "sql-claim",
            "database-retirement", "databases-released", "new-selected", "after-start-claim",
            "healthy-before-reopen", "open-claim", "complete", "failure-cleanup")


def require(value, code="REVIEW_INSPECTION_REFUSED"):
    if value is not True:
        raise ValueError(code)


def validate(request, authorization, own):
    if type(request) is dict and request.get("format") == "ido-review-policy-reacquisition-inspection-v1":
        require(set(request) == {"format", "tools_sha256", "prior_plan", "prior_intent_sha256", "reacquisition_plan"})
        require(authorization == own["database"].digest(request), "REVIEW_INSPECTION_AUTHORIZATION_REQUIRED")
        plan = request["reacquisition_plan"]
        own["reacquire"].validate(plan, own["database"].digest(plan), own)
        require(request["prior_plan"] == plan["inspection"]["prior_plan"])
        require(all(type(request[k]) is str and re.fullmatch(r"[a-f0-9]{64}", request[k]) is not None
                    for k in ("tools_sha256", "prior_intent_sha256")))
        return copy.deepcopy(request)
    require(type(request) is dict and set(request) == {
        "format", "tools_sha256", "prior_plan", "prior_intent_sha256"})
    require(request["format"] == "ido-review-policy-inspection-v1")
    require(all(type(request[k]) is str and re.fullmatch(r"[a-f0-9]{64}", request[k]) is not None
                for k in ("tools_sha256", "prior_intent_sha256")))
    require(authorization == own["database"].digest(request), "REVIEW_INSPECTION_AUTHORIZATION_REQUIRED")
    plan = request["prior_plan"]
    require((plan["before_version"], plan["after_version"]) == (3, 4) and "recovery" not in plan)
    host = plan["host"]
    require(set(host) == {"operation", "window_seconds", "paused_only", "database_identity",
                          "identity_database_identity", "tools_sha256"})
    require(type(host["operation"]) is str and
            re.fullmatch(r"review-policy-[a-z0-9-]{1,80}", host["operation"]) is not None)
    require(type(host["window_seconds"]) is int and host["window_seconds"] == 1800 and host["paused_only"] is True)
    require(all(type(host[k]) is str and re.fullmatch(r"[a-f0-9]{64}", host[k]) is not None
                for k in ("tools_sha256", "database_identity", "identity_database_identity")))
    require(all(plan[side]["settings"]["enabled"] is False for side in ("before", "after")))
    own["switch"].authorization_digest(plan)
    return copy.deepcopy(request)


def subject(request, own):
    reacquisition = request.get("reacquisition_plan")
    return {"operation": own["database"].digest(reacquisition or request["prior_plan"]),
            "name": reacquisition["operation"] if reacquisition else request["prior_plan"]["host"]["operation"],
            "window": 600 if reacquisition else 1800}


def forbidden(*_args, **_kwargs):
    raise ValueError("REVIEW_INSPECTION_MUTATION_FORBIDDEN")


def command_side(value, expected):
    require(value.count("{") == value.count("}") == 1)
    require([s.strip() for s in re.findall(r"(?:^|[\s{])path=([^;]+);", value)] == ["/usr/bin/python3"])
    require(re.findall(r"ignore_errors=([^;\s]+)", value) == ["no"])
    commands = [s.strip() for s in re.findall(r"argv\[\]=([^;]+);", value)]
    matches = [side for side, command in expected.items() if commands == [command]]
    require(len(matches) == 1, "REVIEW_SELECTION_COMMAND_UNKNOWN")
    return matches[0]


def selection(runtime, plan, *, pending_file=None):
    C, U = runtime.C, runtime.units
    runtime.binding.baseline_units()
    dropins = {side: U.dropins(plan["runtime"][side]["directory"]) for side in ("before", "after")}
    result = {}
    if pending_file is not None:
        require(set(pending_file) == {"unit", "name", "identity", "content"})
        require(pending_file["unit"] in U.UNITS and
                re.fullmatch(r"\.review-unit-[a-f0-9]{32}", pending_file["name"]) is not None)
        require(type(pending_file["content"]) is bytes and
                pending_file["content"] in (dropins["before"][pending_file["unit"]], dropins["after"][pending_file["unit"]]))
    for unit in U.UNITS:
        folder = ROOT / (unit + ".d")
        C.directory(folder)
        allowed = {U.THEME, U.DROPIN}
        if pending_file is not None and pending_file["unit"] == unit:
            path = folder / pending_file["name"]
            value = path.lstat()
            require(stat.S_ISREG(value.st_mode) and value.st_uid == 0 and value.st_nlink == 1 and
                    stat.S_IMODE(value.st_mode) == 0o644 and
                    (value.st_dev, value.st_ino) == pending_file["identity"], "REVIEW_SELECTION_TEMP_CHANGED")
            require(C.read(path, mode=0o644) == pending_file["content"], "REVIEW_SELECTION_TEMP_CHANGED")
            allowed.add(pending_file["name"])
        require({p.name for p in folder.iterdir()} == allowed)
        raw = C.read(folder / U.DROPIN)
        disk = [side for side in dropins if dropins[side][unit] == raw]
        require(len(disk) == 1, "REVIEW_SELECTION_FILE_UNKNOWN")
        raw = C.command(["/usr/bin/systemctl", "show", unit,
            "--property=FragmentPath,DropInPaths,NeedDaemonReload,ExecStart,ExecStopPost", "--all"],
            timeout=15, limit=32768)
        rows = raw.decode("ascii").splitlines()
        fields = dict(row.split("=", 1) for row in rows)
        require(len(rows) == len(fields) and set(fields) in (
            {"FragmentPath", "DropInPaths", "NeedDaemonReload", "ExecStart", "ExecStopPost"},
            {"FragmentPath", "DropInPaths", "NeedDaemonReload", "ExecStart"}))
        require(fields["FragmentPath"] == str(ROOT / unit) and fields["DropInPaths"].split() ==
                [str(folder / U.THEME), str(folder / U.DROPIN)])
        require(fields["NeedDaemonReload"] in ("yes", "no"))
        commands = {side: "/usr/bin/python3 -I -B " + plan["runtime"][side]["directory"] +
                    "/runtime/linux-runner.py" for side in ("before", "after")}
        suffix = " " + U.ID + " " + U.AUTHORITY
        start = command_side(fields["ExecStart"], {side: cmd +
            (" --run" if unit == U.MAIN else " --recover") + suffix for side, cmd in commands.items()})
        stop = None
        if unit == U.MAIN:
            stop = command_side(fields.get("ExecStopPost", ""), {
                side: cmd + " --recover" + suffix for side, cmd in commands.items()})
        else:
            require(fields.get("ExecStopPost", "") == "")
        result[unit] = {"disk": disk[0], "start": start, "stop": stop,
                        "reloadPending": fields["NeedDaemonReload"] == "yes"}
    selected = runtime.selected()
    require(selected in ("before", "after"))
    aligned = all(v["disk"] == v["start"] == selected and v["stop"] in (None, selected)
                  and not v["reloadPending"] for v in result.values())
    return {"runtime": selected, "units": result, "alignment": "aligned" if aligned else "incomplete"}


class Inspector:
    def __init__(self, runtime, request, authorization, own, verify, drain_sql):
        self.request = validate(request, authorization, own)
        self.plan, self.r, self.C = self.request["prior_plan"], runtime, runtime.C
        self.own, self.verify, self.drain_sql = own, verify, drain_sql
        target = subject(self.request, own)
        self.operation = target["operation"]
        self.folder = self.C.PRIVATE / target["name"]
        self.files = {}
        require(self.plan["host"]["database_identity"] == runtime.entry.IDENTITIES["databaseIdentity"] and
                self.plan["host"]["identity_database_identity"] == runtime.entry.IDENTITIES["identityDatabaseIdentity"])

    def optional(self, path):
        # Do not turn permission failures, dangling symlinks or corrupt JSON into
        # an absent journal. The original common reader enforces owner/mode/link.
        try:
            path.lstat()
        except FileNotFoundError:
            raw = None
        else:
            raw = self.C.read(path, mode=0o400)
        if path in self.files:
            require(self.files[path] == raw, "REVIEW_INSPECTION_JOURNAL_CHANGED")
        self.files[path] = raw
        if raw is None:
            return None
        value = self.own["database"].rows(raw, 1)[0]
        require(value is not None, "REVIEW_INSPECTION_JOURNAL_INVALID")
        return value

    def verify_modules(self, expected):
        # The inspector is a separately pinned bundle; the historical plan and
        # its original bundle digest are never rewritten to authorize replay.
        require(expected == self.plan["host"]["tools_sha256"])
        return self.verify(self.request["tools_sha256"])

    def guard(self):
        require(self.r.lease() is True and self.verify(self.request["tools_sha256"]) is True)
        require(all(g.verify() is False for g in self.r.gates.values()), "REVIEW_INSPECTION_ADMISSION_OPEN")
        require(self.r.health.verify_all_stopped() is True, "REVIEW_INSPECTION_WRITERS_NOT_STOPPED")
        for path in list(self.files):
            self.optional(path)
        return True

    def owner(self, intent):
        common = SimpleNamespace(**{**{k: v for k, v in vars(self.C).items() if not k.startswith("__")},
                                   "PRIVATE": self.folder, "credentials": forbidden, "write_new": forbidden})
        root = Path(self.plan["runtime"]["before"]["directory"])
        launcher = root / "release" / self.C.ID / "service-start.sh"
        flow = self.r.loaded["flow"]
        scope = {"executionId": self.C.ID, **self.r.entry.IDENTITIES,
            "deliverySha256": self.plan["runtime"]["after"]["manifest_sha256"],
            "image": self.plan["runtime"]["after"]["api_image"],
            "stopIntentSha256": self.own["delivery"].sha(self.C.canonical(intent))}
        scope_sha = flow.B.digest({"format": "ido-designer-backup-scope-v1", **scope})
        return flow.D.DatabaseTakeover(common, SimpleNamespace(assert_lease=self.r.lease), self.guard,
            self.guard, self.r.runtimes["before"]["template"], launcher.as_posix(),
            self.own["delivery"].sha(self.C.read(launcher)), scope_sha, forbidden, forbidden)

    def helper(self, owner, role):
        self.guard()
        spec = owner.specs[role]
        create, binding, start = (self.optional(owner.path(role, suffix)) for suffix in ("create", "binding", "start"))
        if create is not None:
            require(create == {"format": "ido-designer-database-create-v1", "spec": spec})
        require(binding is None or create is not None)
        require(start is None or binding is not None)
        if binding is not None:
            require(set(binding) == {*spec, "containerId"} and
                    re.fullmatch(r"[a-f0-9]{64}", binding["containerId"]) is not None and
                    binding == {**spec, "containerId": binding["containerId"]})
        if start is not None:
            require(start == {"format": "ido-designer-database-start-v1", "binding": binding})
        cid = owner.find(role)
        if cid is None:
            owner.free(role)  # Read-only volume identity and absence of ALL peers.
            status = "bound-missing" if binding else "create-claimed-missing" if create else "uncreated"
            return {"status": status, "containerId": None, "databaseReadable": False}, None
        require(create is not None, "REVIEW_INSPECTION_HELPER_UNOWNED")
        require(binding is None or binding["containerId"] == cid, "REVIEW_INSPECTION_HELPER_REPLACED")
        source = self.r.loaded["flow"].D.DatabaseContainment(owner.C,
            SimpleNamespace(assert_lease=self.r.lease), self.guard, {**spec, "containerId": cid},
            scope_sha256=owner.scope_sha)
        instance = self.C.inspect("container", cid)
        state = instance["State"]
        status = state["Status"]
        require(instance["Config"]["OpenStdin"] is True and instance["Config"]["Tty"] is False
                and instance["HostConfig"]["AutoRemove"] is False)
        source.verify(allow_created=status == "created", allow_exited=status == "exited")
        readable = status == "running" and binding is not None and start is not None
        # A compatible container without its durable binding is only observed.
        # It is never adopted, started, attached to, queried or removed here.
        return {"status": status, "containerId": cid,
                "instanceSha256": self.own["database"].digest({"state": state, "restartCount": instance["RestartCount"]}),
                "bindingRecorded": binding is not None,
                "startRecorded": start is not None, "databaseReadable": readable}, source if readable else None

    def inspect(self, *, read_database=True):
        return self._inspect(read_database=read_database, helpers_only=False)

    def observe_helpers(self):
        return self._inspect(read_database=False, helpers_only=True)

    def _inspect(self, *, read_database, helpers_only):
        require(type(read_database) is bool and type(helpers_only) is bool)
        self.guard()
        self.own["lifecycle"].Lifecycle.verify_delivery(self, self.plan)
        intent = self.optional(self.folder / "intent.json")
        if "reacquisition_plan" in self.request:
            plan = self.request["reacquisition_plan"]
            require(type(intent) is dict and set(intent) == {"format", "operation", "started", "plan"} and
                    intent["format"] == self.own["reacquire"].INTENT and intent["operation"] == self.operation and
                    intent["plan"] == plan, "REVIEW_PRIOR_PLAN_CHANGED")
            self.own["reacquire"].verify_release(self, plan)
        else:
            require(type(intent) is dict and set(intent) == {"operation", "started", "plan"} and
                    intent["operation"] == self.operation and intent["plan"] == self.plan, "REVIEW_PRIOR_PLAN_CHANGED")
        require(self.own["delivery"].sha(self.files[self.folder / "intent.json"]) ==
                self.request["prior_intent_sha256"], "REVIEW_PRIOR_INTENT_CHANGED")
        # An expired execution can still be inspected. No claim or new deadline.
        elapsed = self.r.window.elapsed(intent["started"], self.r.window.clock())
        require(type(elapsed) in (int, float) and 0 <= elapsed < float("inf"))
        for name in (*JOURNALS, *(("database-evidence", "resolution", "failed-released") if "reacquisition_plan" in self.request else ())):
            self.optional(self.folder / (name + ".json"))
        state, selected = self.r.reader.read(), selection(self.r, self.plan)
        owner = self.owner(intent)
        observations = {role: self.helper(owner, role) for role in owner.ROLES}
        source = observations["app-db"][1]
        policy, database = None, {"verified": False, "commit": "unverified", "drain": None}
        if source is not None and not helpers_only:
            require(read_database, "REVIEW_INSPECTION_DATABASE_READ_FORBIDDEN")
            def running_source():
                source.verify()
                spec = self.r.runtimes["before"]["template"]["compose"]["services"]["app-db"]
                return {"containerId": source.binding["containerId"], "image": spec["image"],
                        "user": spec["environment"]["POSTGRES_USER"], "database": spec["environment"]["POSTGRES_DB"]}
            adapter = self.own["database"].PolicyDatabase(self.C, running_source, self.guard,
                self.plan["host"]["database_identity"], self.plan["before"]["allowance"]["id"],
                transition=self.own["queries"], drain=self.own["drain"], drain_sql=self.drain_sql)
            evidence = adapter.transition_evidence(self.plan)
            policy = evidence["policy"]
            require(evidence["audit_state"] in ("committed", "absent", "conflict"))
            database = {"verified": True, "commit": {"committed": "committed", "absent": "unproven",
                "conflict": "conflict"}[evidence["audit_state"]], "policySha256": self.own["database"].digest(policy),
                "policyMatch": "before" if policy == self.plan["before"] else "after" if policy == self.plan["after"] else "changed",
                "drain": copy.deepcopy(evidence["drain"])}
        # Bind the returned evidence to stable host observations; no retry when
        # units, ownership, journals or runtime selection move during inspection.
        require(self.r.reader.read() == state and selection(self.r, self.plan) == selected,
                "REVIEW_INSPECTION_RUNTIME_CHANGED")
        for role, (observed, _source) in observations.items():
            require(self.helper(owner, role)[0] == observed, "REVIEW_INSPECTION_HELPER_CHANGED")
        self.guard()
        self.own["lifecycle"].Lifecycle.verify_delivery(self, self.plan)
        if policy is not None:
            self.own["drain"].assess(database["drain"])
        report = {"status": "review-policy-failure-inspected", "operation": self.operation,
            "intentSha256": self.request["prior_intent_sha256"], "toolsSha256": self.request["tools_sha256"],
            "windowExpired": elapsed >= subject(self.request, self.own)["window"], "selection": selected,
            "runtimeStateSha256": self.own["database"].digest(state),
            "helpers": {role: value[0] for role, value in observations.items()}, "database": database,
            "journalSha256": {(path.name if path.parent == self.folder else
                              "dependency:" + self.own["delivery"].sha(str(path).encode())):
                              None if raw is None else self.own["delivery"].sha(raw)
                              for path, raw in self.files.items()},
            "automaticRetry": False, "resumeAuthorized": False, "deploymentAuthorized": False,
            "databaseWrites": 0, "credentialsRead": False, "containersChanged": False, "paidCalls": 0}
        if helpers_only:
            report["helpersOnly"] = True
        # Keep private policy separate from the diagnostic report. The caller
        # must protect it; it is NOT a ready-to-execute recovery plan.
        return {"report": report, "privatePolicySnapshot": copy.deepcopy(policy)}
