"""Cross-check immutable publisher records at the export-only stop boundary."""
import json
import os
import re
import copy
import stat
from pathlib import Path, PurePosixPath
from uuid import UUID

import execution_bundle as E
import maintenance_journal as M
import retained_0148 as R


BINDING = "stopped-predecessor.json"
FORMAT = "ido-0149-stopped-predecessor-v1"
ROLES = {"app-db", "identity-db"}


def require(ok, code):
    if not ok:
        raise ValueError("STOPPED_PREDECESSOR_" + code)


def binding(raw):
    value = json.loads(raw)
    keys = {"format", "operationId", "capsuleSha256", "bundleSha256",
            "exportSha256", "executionId", "stateRevision"}
    require(type(value) is dict and set(value) == keys and raw == E.canonical(value)
            and value["format"] == FORMAT, "BINDING")
    op = value["operationId"]
    require(type(op) is str and str(UUID(op)) == op, "OPERATION")
    require(all(type(value[k]) is str and re.fullmatch("[a-f0-9]{64}", value[k])
                for k in ("capsuleSha256", "bundleSha256", "exportSha256")), "DIGEST")
    require(type(value["executionId"]) is str and re.fullmatch("[0-9a-f]{32}", value["executionId"])
            and type(value["stateRevision"]) is int and 0 < value["stateRevision"] < 2147483647, "STATE")
    return value


def previous_handoff(raw, retained, *, read_bundle):
    """Resolve the second stop from the two content-addressed releases that actually ran."""
    current = binding(raw)
    restored = R.Handoff(retained)
    if current["stateRevision"] != 6083:
        return StoppedHandoff(raw, restored)
    sealed = read_bundle(current["bundleSha256"])
    require(sealed.get(R.BINDING) == retained and BINDING in sealed, "COLD_PARENT_SOURCE")
    earlier_raw = sealed[BINDING]
    earlier = binding(earlier_raw)
    require(earlier["stateRevision"] == 6069 and earlier["executionId"] == current["executionId"]
            and earlier["bundleSha256"] != current["bundleSha256"], "COLD_PARENT_REVISION")
    old = read_bundle(earlier["bundleSha256"])
    require(old.get(R.BINDING) == retained and BINDING not in old, "COLD_PARENT_SOURCE")
    return StoppedHandoff(raw, StoppedHandoff(earlier_raw, restored))


def check_succession_preimage(bound, previous, *, plan, events, succession, prefix, phase):
    """Read the committed cold handoff and return the state claimed by the stopped owner."""
    op = bound["operationId"]
    require(plan["format"] == M.COLD_PLAN and plan["operationId"] == op
            and previous["operationId"] == plan["predecessorOperationId"] != op
            and previous["executionId"] == plan["executionId"] == bound["executionId"]
            and previous["capsuleSha256"] == plan["predecessorCapsuleSha256"]
            and previous["stateRevision"] == plan["predecessorRevision"] < bound["stateRevision"],
            "SUCCESSION_PARENT")
    handoff = dict(status="handoff-confirmed", kind="adopt-stopped-manifest", stateRevision=previous["stateRevision"],
                   previousOperationId=previous["operationId"], operationId=op, stateWritten=False)
    require(prefix["status"] == "old-runtime-stopped-and-template-handed-off"
            and prefix["handoff"] == handoff and prefix["handoff"]["stateWritten"] is False
            and prefix["maintenance"]["status"] == "old-owner-stopped-awaiting-quiescence-and-handoff",
            "SUCCESSION_PREFIX")
    state = prefix["maintenance"]["stopped"]["state"]
    state_pin = M.sha(M.canonical(state))
    require(state["executionId"] == bound["executionId"] and state["status"] == "stopped"
            and state["pending"] is None and state["authoritySha256"] == plan["authoritySha256"]
            and state["revision"] == previous["stateRevision"] and state_pin == plan["predecessorStateSha256"]
            and state["runtimeTemplateSha256"] == plan["fromTemplateSha256"] == plan["toTemplateSha256"]
            and plan["fromManifestSha256"] != plan["toManifestSha256"], "SUCCESSION_STATE")
    expected = dict(format="ido-0149-stopped-manifest-succession-v1", operationId=op,
                    fromOperation=previous["operationId"], predecessorCapsuleSha256=previous["capsuleSha256"],
                    fromStateSha256=state_pin, revision=state["revision"], fromManifestSha256=plan["fromManifestSha256"],
                    toManifestSha256=plan["toManifestSha256"], runtimeTemplateSha256=state["runtimeTemplateSha256"],
                    volumeNames=state["resources"]["volume"])
    require(succession == M.canonical(expected) and M.sha(succession) == plan["handoffBindingSha256"],
            "SUCCESSION_RECEIPT")
    M.validate_events(events, plan)
    require(any(row["action"] == "handoff-template" and row["phase"] == "confirmed"
                and row["evidenceSha256"] == M.sha(succession) for row in events["events"]),
            "SUCCESSION_UNCONFIRMED")
    require(phase["operationId"] == op and phase["runtimeTemplateSha256"] == state["runtimeTemplateSha256"]
            and phase["startClaim"] == dict(stateRevision=state["revision"], stateSha256=state_pin),
            "SUCCESSION_START_CLAIM")
    return state


def check_records(bound, *, capsule, scope, arm, stop, guardian_stop, plan, events,
                  state, phase, database_ready, continuation, export, packet,
                  intent=None, previous=None, succession=None, prefix=None):
    """Describe stored facts. A new lease and live resource checks belong to the controller."""
    op = bound["operationId"]
    dep = bound["executionId"]
    cap = json.loads(capsule)
    work = "/var/lib/ido-launch0149-execution-" + UUID(op).hex
    require(E.sha(capsule) == bound["capsuleSha256"] and cap["operationId"] == op
            and cap["stateDirectory"] == work and cap["bundleSha256"] == bound["bundleSha256"]
            and cap["bundlePath"] == "/srv/ido-launch0149-execution-" + bound["bundleSha256"], "CAPSULE")
    require(scope["operationId"] == arm["operationId"] == op
            and scope["capsuleSha256"] == arm["capsuleSha256"] == bound["capsuleSha256"]
            and scope["lockIdentity"] == arm["lockIdentity"]
            and scope["bootId"] == arm["bootId"]
            and scope["invocationId"] == arm["guardianInvocationId"]
            and scope["ownerUnit"] == arm["ownerUnit"] == "ido-mobile-candidate-v1.service", "ARM")
    require(stop == guardian_stop and stop["status"] == "closed-revoked-owner-unit-stopped"
            and all(stop[k] is True for k in ("grantRevoked", "admissionClosed", "ownerUnitStopped"))
            and stop["automaticReplay"] is False, "STOP")
    if plan["format"] == M.COLD_PLAN:
        require(intent is None and previous is not None and succession is not None and prefix is not None,
                "COLD_HANDOFF_RECORDS")
        staged = check_succession_preimage(bound, previous, plan=plan, events=events, succession=succession,
                                           prefix=prefix, phase=phase)
    else:
        M.validate_events(events, plan)
        require(intent is not None and previous is None and succession is None and prefix is None,
                "WARM_HANDOFF_RECORDS")
        before = intent["fromState"]
        require(intent["binding"]["operationId"] == op and intent["binding"]["executionId"] == dep
                and intent["fromStateSha256"] == E.sha(E.canonical(before))
                and before["status"] == "stopped" and before["pending"] is None
                and before["executionId"] == dep and before["authoritySha256"] == plan["authoritySha256"]
                and before["runtimeTemplateSha256"] == plan["fromTemplateSha256"], "INTENT")
        staged = dict(before, revision=before["revision"] + 1, runtimeTemplateSha256=plan["toTemplateSha256"])
    require(plan["operationId"] == events["operationId"] == op and plan["executionId"] == dep
            and events["revision"] == 14
            and (events["events"][-1]["action"], events["events"][-1]["phase"])
            == ("verify-maintenance-db", "confirmed"), "STAGE")
    require(state == dict(staged, revision=bound["stateRevision"]) and state["revision"] > staged["revision"]
            and state["resources"] == dict(container={}, network={}, volume={
                role: "ido-mobile-candidate-v1-" + dep + "-" + role for role in ROLES
            }), "STOPPED_STATE")
    require(phase["operationId"] == op and phase["phase"] == "stopped" and phase["promotion"] is None
            and phase["stateRevision"] == state["revision"] and phase["stateSha256"] == M.sha(M.canonical(state))
            and phase["runtimeTemplateSha256"] == plan["toTemplateSha256"]
            and phase["startClaim"] == dict(stateRevision=staged["revision"], stateSha256=M.sha(M.canonical(staged))),
            "PHASE")
    db = json.loads(database_ready)
    containers = phase["containers"]
    require(set(containers) == ROLES and all(v["startDispatched"] is True and
            re.fullmatch("[a-f0-9]{64}", v["id"]) for v in containers.values())
            and db["databaseReady"] is True and str(db["mainPid"]) == str(arm["ownerProcess"]["pid"])
            and db["databaseIds"] == {role: row["id"] for role, row in containers.items()}
            and len(set(db["databaseIds"].values())) == len(ROLES)
            and continuation["operationId"] == op and continuation["databaseReadySha256"] == E.sha(database_ready),
            "DATABASE_EVIDENCE")
    require(export["operationId"] == op and export["encryptedOnly"] is True
            and type(export["bytes"]) is int and 0 < export["bytes"] == len(packet) <= E.MAX
            and E.sha(packet) == export["sha256"] == bound["exportSha256"], "EXPORT")
    E.parse_recovery(packet, op, bound["capsuleSha256"])
    return dict(operationId=op, stateRevision=state["revision"], maintenanceRevision=events["revision"],
                stateSha256=M.sha(M.canonical(state)), volumeNames=state["resources"]["volume"],
                priorDatabaseIds=db["databaseIds"])


def record_paths(bound):
    """All names originate from a sealed binding, never from a receipt's paths."""
    op = bound["operationId"]
    var = PurePosixPath("/var/lib")
    work = var / ("ido-launch0149-execution-" + UUID(op).hex)
    private = var / ("ido-ai-deployment-" + bound["executionId"])
    guard = private / ("guardian-" + op)
    maint = private / "launch0149-maintenance"
    owner = var / "ido-mobile-candidate-v1"
    endpoint = PurePosixPath("/run") / ("ido-launch0149-runtime-" + UUID(op).hex)
    records = dict(capsule=work/"capsule.json", scope=work/"maintenance-scope.json", arm=guard/"arm.json",
                   stop=work/"stop-result.json", guardian_stop=guard/"stop-result.json", plan=maint/"plan.json",
                   events=maint/"events.json", intent=maint/"handoff-intent.json", state=owner/"state.json",
                   phase=owner/("launch0149-phase-" + op + ".json"), database_ready=maint/"database-ready.json",
                   continuation=maint/"continuation-dispatch.json", export=work/"recovery-ready.json",
                   packet=work/"recovery.zip")
    forbidden = [work/n for n in ("recovery-imported.json", "signed-recovery.json",
                                   "recovery-accept-attempt.json", "recovery-accepted.json")]
    forbidden.extend((maint/"continuation-verified.json", guard/"runtime-accepted.json",
                      owner/("launch0149-migration-" + op), owner/("launch0149-activation-" + op),
                      endpoint/"runtime-grant.json", maint/"backup-custody/recovery-receipt.json",
                      maint/"journal-recovery/journal-receipt.json"))
    return records, forbidden


def require_no_later_stage(paths, exists=os.path.lexists):
    require(not any(exists(path) for path in paths), "LATER_STAGE")


def inspect(bound):
    """Read a live export-only checkpoint without starting a unit or opening admission."""
    paths, forbidden = record_paths(bound)
    require_no_later_stage(forbidden)
    # The stopped release's sealed bundle determines whether it took over an
    # already stopped database. Journal filenames or caller flags cannot select this path.
    bundle_root = Path("/srv") / ("ido-launch0149-execution-" + bound["bundleSha256"])
    _, files = E.verify_bundle(bundle_root, bound["bundleSha256"], linux=True)
    records = {}
    if BINDING in files:
        records["previous"] = binding(files[BINDING])
        forbidden.append(paths.pop("intent"))
        paths["succession"] = paths["plan"].with_name("stopped-manifest-succession.json")
        paths["prefix"] = paths["capsule"].with_name("prefix-result.json")
    else:
        forbidden.append(paths["plan"].with_name("stopped-manifest-succession.json"))
    require_no_later_stage(forbidden)
    for name, path in paths.items():
        owner = 1000 if name in ("state", "phase") else 0
        mode = 0o600 if name in ("state", "phase", "events") else 0o400
        raw = E.read(Path(path), E.MAX if name == "packet" else 1048576, owner=owner, mode=mode)
        records[name] = raw if name in ("capsule", "database_ready", "packet", "succession") else json.loads(raw)
    result = check_records(bound, **records)
    for name in ("phase", "state", "events"):
        owner = 0 if name == "events" else 1000
        raw = E.read(Path(paths[name]), 1048576, owner=owner, mode=0o600)
        require(json.loads(raw) == records[name], "SNAPSHOT_CHANGED")
    require_no_later_stage(forbidden)
    return result


def selected_files(selection, plan):
    """Restrict both pinned files to the same owner slot created by this plan."""
    import owner_unit_start as U
    names = (R.MAIN, "ido-mobile-candidate-v1-recovery.service")
    slots = [U.selection_filename(plan)]
    if plan["format"] == M.COLD_PLAN:
        slots.append("zz-0149-owner.successor-" + UUID(plan["operationId"]).hex + ".conf")
    require(selection["operationId"] == plan["operationId"] and
            (selection["main"], selection["recovery"]) == names, "SELECTION")
    for slot in slots:
        paths = {str(R.SYSTEMD/(name + ".d")/slot) for name in names}
        if paths == set(selection["filePins"]):
            return selection["filePins"]
    raise ValueError("STOPPED_PREDECESSOR_SELECTION_FILES")


def verify_units_and_volumes(bound, facts, parent=None):
    import cooperative_unit_control as C
    import host_unit_control as H
    import retained_0148 as R
    import runtime_guardian as G
    from host_execution_entry import command, unit_name

    paths, forbidden = record_paths(bound)
    scope = json.loads(E.read(Path(paths["scope"]), 65536, owner=0, mode=0o400))
    owner = R.MAIN
    recovery = "ido-mobile-candidate-v1-recovery.service"
    names = [owner, recovery, unit_name(bound["operationId"])]
    states = C.observe_many(names)
    require(all(C.drained(states[name]) for name in names), "ACTIVE_UNIT")
    require(scope["bootId"] == C.boot_id(), "BOOT_CHANGED")
    import deployment_lease as L
    require(scope["lockPath"] == str(R.PRIVATE/"lock")
            and scope["lockIdentity"] == list(L._metadata((R.PRIVATE/"lock").lstat())), "LOCK_CHANGED")
    import core_control_sources as K
    directories = [Path(K.ROOT)/"admission", R.STAGED/"admission"]
    require([g["path"] for g in scope["gates"]] == list(map(str, directories)), "GATE_PATHS")
    for row, path in zip(scope["gates"], directories):
        require(G.directory_identity(path, 0o755) == row["identity"]
                and not os.path.lexists(path/"open.json"), "ADMISSION_OPEN")
    selection = json.loads(E.read(R.JOURNAL/"owner-start/selection.json", 131072, owner=0, mode=0o600))
    plan = json.loads(E.read(R.JOURNAL/"plan.json", 65536, owner=0, mode=0o400))
    require(plan["operationId"] == bound["operationId"], "SELECTION")
    pins = dict(selected_files(selection, plan))
    if plan["format"] == M.COLD_PLAN:
        require(type(parent) is StoppedHandoff and parent.operation == plan["predecessorOperationId"]
                and parent.bound["capsuleSha256"] == plan["predecessorCapsuleSha256"], "SELECTION_PARENT")
        archived = R.JOURNAL.with_name(R.JOURNAL.name + ".retired-" + UUID(parent.operation).hex)
        old_plan = json.loads(E.read(archived/"plan.json", 65536, owner=0, mode=0o400))
        old_selection = json.loads(E.read(archived/"owner-start/selection.json", 131072, owner=0, mode=0o600))
        require(old_plan["operationId"] == parent.operation and old_plan["format"] != M.COLD_PLAN, "SELECTION_PARENT_PLAN")
        older = selected_files(old_selection, old_plan)
        require(not (pins.keys() & older.keys()), "SELECTION_SLOT_REUSED")
        pins.update(older)
    for path, expected_pin in pins.items():
        require(E.sha(E.read(Path(path), 32768, owner=0, mode=0o644)) == expected_pin, "UNIT_FILE")
    for name in (owner, recovery):
        loaded = H.configuration(name)
        require(all(path in loaded["DropInPaths"] for path in pins if Path(path).parent.name == name + ".d"),
                "SELECTION_NOT_LOADED")
        expected = H.stopped_configuration(name, selection["configurations"][name], loaded)
        if (name == owner and expected["service"]["Type"] == "exec"
                and expected["service"]["WatchdogUSec"] == 300000000
                and loaded["service"]["WatchdogUSec"] == 0):
            require(C.drained(C.observe(name)), "WATCHDOG_WITH_LIVE_OWNER")
            expected = copy.deepcopy(expected)
            expected["service"]["WatchdogUSec"] = 0
        require(loaded == expected, "UNIT_CONFIGURATION")
    def docker(*argv):
        return command(["/usr/bin/docker", "--host", "unix:///var/run/docker.sock", *argv])
    volumes = facts["volumeNames"]
    rows = json.loads(docker("volume", "inspect", *volumes.values()))
    require(type(rows) is list and len(rows) == 2 and {r["Name"] for r in rows} == set(volumes.values()), "VOLUMES")
    by_name = {r["Name"]: r for r in rows}
    fields = ("Name", "Driver", "Scope", "Labels", "Options", "Mountpoint", "CreatedAt")
    projection = {role: {k: by_name[n].get(k) for k in fields} for role, n in volumes.items()}
    prefix = json.loads(E.read(Path(paths["capsule"]).parent/"prefix-result.json", 1048576, owner=0, mode=0o400))
    base = prefix["maintenance"]["resourceBaseline"]
    require(prefix["status"] == "old-runtime-stopped-and-template-handed-off"
            and M.sha(M.canonical(projection)) == base["volumeMetadataSha256"]
            and E.sha(docker("info", "--format", "{{.ID}}").strip()) == base["engineIdSha256"], "VOLUME_BASELINE")
    for volume in volumes.values():
        require(not docker("ps", "-aq", "--filter", "volume=" + volume).strip(), "VOLUME_IN_USE")
    present = docker("ps", "-aq", "--no-trunc").decode("ascii").splitlines()
    require(not set(facts["priorDatabaseIds"].values()).intersection(present), "OLD_CONTAINER_PRESENT")
    require_no_later_stage(forbidden)
    return dict(selection, filePins=pins)


class StoppedHandoff(R.Handoff):
    """A distinct successor of an export-only operation, with the original claim chain."""

    def __init__(self, raw, previous):
        self.bound = binding(raw)
        require(self.bound["executionId"] == R.DEPLOYMENT, "DEPLOYMENT")
        if type(previous) is StoppedHandoff:
            require(type(previous.parent) is R.Handoff and previous.bound["stateRevision"] == 6069
                    and self.bound["stateRevision"] == 6083, "PREDECESSOR_CHAIN")
        else:
            require(type(previous) is R.Handoff and self.bound["stateRevision"] != 6083, "PREDECESSOR_CHAIN")
        self.parent = previous
        self.operation = self.bound["operationId"]
        require(self.operation not in {x.operation for x in self.parent.history}, "DUPLICATE_OPERATION")
        self.work = Path("/var/lib") / ("ido-launch0149-execution-" + UUID(self.operation).hex)
        self.claim = self.work / "0149-successor-claim.json"
        self.selection = None

    def verify(self, successor=None):
        if successor is not None:
            require(str(UUID(successor)) == successor and successor not in {x.operation for x in self.history},
                    "SELF_SUCCESSION")
        metadata = self.parent.verify(self.operation)
        expected = dict(operationId=self.operation, stateDirectory=str(self.work), bundleSha256=self.bound["bundleSha256"])
        require(E.read(self.parent.claim, 16384, owner=0, mode=0o400) == E.canonical(expected), "BRANCH_CHANGED")
        raw = self.record("capsule.json")
        require(E.sha(raw) == self.bound["capsuleSha256"] and all(json.loads(raw).get(k) == v
                for k, v in expected.items()), "CAPSULE")
        # This record belongs to the retired job and is never updated by its successor.
        stop = json.loads(self.record("stop-result.json"))
        require(stop["status"] == "closed-revoked-owner-unit-stopped" and stop["grantRevoked"] is True
                and stop["admissionClosed"] is True and stop["ownerUnitStopped"] is True, "STOP")
        return metadata

    def inspect_directories(self):
        self.verify()
        self.verify_parent_archive()
        self.facts = inspect(self.bound)
        self.selection = verify_units_and_volumes(self.bound, self.facts, self.parent)
        self.prior_plan = json.loads(E.read(R.JOURNAL/"plan.json", 65536, owner=0, mode=0o400))
        self.baseline = json.loads(self.record("prefix-result.json"))["maintenance"]["resourceBaseline"]
        entries = {}
        for path in (R.STAGED, R.JOURNAL):
            info = path.lstat()
            require(path.resolve(strict=True) == path and stat.S_ISDIR(info.st_mode)
                    and info.st_uid == info.st_gid == 0 and not info.st_mode & 0o022, "DIRECTORY")
            entries[str(path)] = [info.st_dev, info.st_ino]
        return entries

    def owner_snapshot(self):
        self.verify()
        self.verify_parent_archive()
        facts = inspect(self.bound)
        selection = verify_units_and_volumes(self.bound, facts, self.parent)
        return selection

    def prepared_images(self, sources):
        """Locate a completed build bound by the retired manifest, never by a caller path."""
        self.verify()
        self.verify_parent_archive()
        return self._prepared_images(sources, archived=False)

    def _prepared_images(self, sources, *, archived):
        manifest_name = "ai-deployment-manifest.json"
        suffix = ".retired-" + UUID(self.operation).hex if archived else ""
        journal_root = R.JOURNAL.with_name(R.JOURNAL.name + suffix)
        runtime_root = R.STAGED.with_name(R.STAGED.name + suffix)
        plan = json.loads(E.read(journal_root/"plan.json", 65536, owner=0, mode=0o400))
        staged = E.read(runtime_root/manifest_name, 1048576, owner=0)
        require(plan["operationId"] == self.operation and E.sha(staged) == plan["toManifestSha256"],
                "STAGED_MANIFEST")
        manifest = json.loads(staged)
        pins = dict(manifest=manifest["parentManifestSha256"], template=manifest["oldTemplateSha256"])
        release = manifest["launch0149Release"]
        old_root = Path("/srv") / ("ido-launch0149-execution-" + self.bound["bundleSha256"])
        _, original = E.verify_bundle(old_root, self.bound["bundleSha256"], linux=True)
        # Inputs and the builders (including their embedded dependency pins) must still match.
        recipes = {"host_api_image.py", "host_agent_image.py", "host-baseline.py",
                   "runtime-derive.py", "management-web-derive.py", "image_command.py",
                   "api-image-inputs/api-candidate.json.gz", "agent-image-inputs/candidate.json.gz",
                   "release-prepare-inputs/web.json.gz", "release-prepare-inputs/recipient-public.json"}
        import ast
        for name in ("host_api_image.py", "host_agent_image.py"):
            assignment, = [node for node in ast.parse(original[name]).body
                           if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and
                           t.id == "CODE_PINS" for t in node.targets)]
            recipes.update(ast.literal_eval(assignment.value))
        require(all(original[n] == sources[n] for n in recipes), "IMAGE_RECIPE_CHANGED")
        roles = ("api", "agent")
        images = {r: release[r+"Image"] for r in roles}
        lower = (self.work/"start-attempt.json").stat().st_mtime_ns
        upper = (self.work/"maintenance-scope.json").stat().st_mtime_ns
        matches = []
        for path in Path("/var/lib").glob("ido-launch0149-prepare-*/candidate/prepared.json"):
            if not re.fullmatch("ido-launch0149-prepare-[a-f0-9]{32}", path.parents[1].name):
                continue
            if not lower <= path.lstat().st_mtime_ns <= upper:
                continue
            prepared = json.loads(E.read(path, 1048576, owner=0))
            if prepared.get("runtimePins") == pins and prepared.get("images") == images:
                matches.append((path.parent, prepared))
        require(len(matches) == 1, "PREPARED_IMAGE_SOURCE")
        candidate, prepared = matches[0]
        read = lambda p, limit=65536: E.read(p, limit, owner=0)
        require(prepared["status"] == "release-candidate-prepared" and prepared["productionHostVerified"] is True
                and prepared["sourceCommit"] == release["sourceCommit"] and prepared["runtimeFiles"] == 112
                and E.sha(read(candidate/"runtime"/manifest_name, 1048576)) == pins["manifest"],
                "PARENT_MANIFEST")
        engine = json.loads(read(candidate/"inputs.json"))["engineId"]
        if plan["format"] == M.COLD_PLAN:
            require(type(self.parent) is StoppedHandoff and self.parent.operation == plan["predecessorOperationId"]
                    and self.parent.bound["capsuleSha256"] == plan["predecessorCapsuleSha256"],
                    "RETAINED_IMAGE_PARENT")
            parent = self.parent._prepared_images(sources, archived=True)
            origin = json.loads(read(candidate/"retained-image-origin.json"))
            require(origin == dict(operationId=self.parent.operation, runtimePins=pins)
                    and parent["runtimePins"] == pins and parent["engineId"] == engine, "RETAINED_IMAGE_ORIGIN")
            for role, (build, ledger) in parent["builds"].items():
                proof = json.loads(read(candidate/("verify-retained-"+role+"-complete.json")))
                require(proof == build and build["candidateImage"] == images[role]
                        and build["candidateTag"] == prepared["imageTags"][role], "RETAINED_IMAGE_RECEIPT")
                if ledger is not None:
                    require(ledger == read(candidate/"ledger.json"), "RETAINED_IMAGE_LEDGER")
            return dict(parent, operationId=self.operation)
        builds = {}
        for role in roles:
            row = json.loads(read(candidate/("build-"+role+"-complete.json")))
            tag = row["candidateTag"]
            require(re.fullmatch("ido-launch0149-"+role+":[a-f0-9]{32}", tag) and
                    tag == prepared["imageTags"][role] and row["candidateImage"] == images[role],
                    "PARENT_IMAGE_ID")
            child = Path("/var/lib")/("ido-launch0149-"+role+"-build-"+tag.split(":")[1])
            proof = read(child/"result.json")
            require(json.loads(read(candidate.parent/(role+"-child.json"))) ==
                    dict(jobPath=str(child), resultSha256=E.sha(proof)) and json.loads(proof) == row,
                    "CHILD_RECEIPT")
            ledger = read(child/"ledger.json") if role == "api" else None
            if ledger is not None:
                require(ledger == read(candidate/"ledger.json") and E.sha(ledger) == row["ledgerSha256"],
                        "PARENT_LEDGER")
            builds[role] = (row, ledger)
        return dict(operationId=self.operation, runtimePins=pins, builds=builds, engineId=engine)

    def succession_binding(self, operation, new_pins):
        prior = self.prior_plan
        require(operation not in {h.operation for h in self.history}
                and new_pins["template"] == prior["toTemplateSha256"]
                and new_pins["manifest"] != prior["toManifestSha256"], "RUNTIME_COMPATIBILITY")
        return dict(format="ido-0149-stopped-manifest-succession-v1",
                    fromOperation=self.operation, operationId=operation,
                    predecessorCapsuleSha256=self.bound["capsuleSha256"],
                    fromStateSha256=self.facts["stateSha256"], revision=self.facts["stateRevision"],
                    fromManifestSha256=prior["toManifestSha256"], toManifestSha256=new_pins["manifest"],
                    runtimeTemplateSha256=new_pins["template"], volumeNames=self.facts["volumeNames"])
