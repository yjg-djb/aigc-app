"""Align known stopped systemd units to the already selected runtime state.

No runtime-state writes, SQL, database start, policy choice or service resume.
Each replacement/reload has a durable one-use claim; loss of acknowledgement
stops the operation and requires a fresh observation and separate plan.
"""
import copy
import os
import re
import secrets
import stat

UNITS = ("ido-mobile-candidate-v1.service", "ido-mobile-candidate-v1-recovery.service")


def require(value, code="REVIEW_SELECTION_REPAIR_REFUSED"):
    if value is not True:
        raise ValueError(code)


def validate(plan, authorization, own):
    require(type(plan) is dict and set(plan) == {
        "format", "operation", "tools_sha256", "window_seconds", "inspection", "evidence", "target"})
    require(plan["format"] == "ido-review-policy-selection-repair-v1")
    require(authorization == own["database"].digest(plan), "REVIEW_SELECTION_REPAIR_AUTHORIZATION_REQUIRED")
    require(type(plan["operation"]) is str and
            re.fullmatch(r"review-policy-align-[a-z0-9-]{1,64}", plan["operation"]) is not None)
    require(type(plan["window_seconds"]) is int and plan["window_seconds"] == 600)
    request = own["inspection"].validate(plan["inspection"], own["database"].digest(plan["inspection"]), own)
    require(plan["tools_sha256"] == request["tools_sha256"] and
            plan["operation"] != own["inspection"].subject(request, own)["name"])
    report = plan["evidence"]
    require(report["status"] == "review-policy-failure-inspected" and report["helpersOnly"] is True and
            report["toolsSha256"] == plan["tools_sha256"])
    require(report["operation"] == own["inspection"].subject(request, own)["operation"] and
            report["intentSha256"] == request["prior_intent_sha256"])
    require(all(report[key] is False for key in ("resumeAuthorized", "deploymentAuthorized", "automaticRetry")))
    require(report["database"] == {"verified": False, "commit": "unverified", "drain": None})
    require(type(report["runtimeStateSha256"]) is str and
            re.fullmatch(r"[a-f0-9]{64}", report["runtimeStateSha256"]) is not None)
    require(set(report["helpers"]) == {"app-db", "identity-db"})
    for helper in report["helpers"].values():
        own["cleanup"].releasable(helper)
        require(helper["containerId"] is None, "REVIEW_SELECTION_REPAIR_HELPERS_NOT_RELEASED")
    selection = report["selection"]
    require(set(selection) == {"runtime", "units", "alignment"} and selection["alignment"] == "incomplete")
    require(plan["target"] in ("before", "after") and plan["target"] == selection["runtime"],
            "REVIEW_SELECTION_REPAIR_CANNOT_CHANGE_RUNTIME")
    require(set(selection["units"]) == set(UNITS))
    for unit, row in selection["units"].items():
        require(set(row) == {"disk", "start", "stop", "reloadPending"} and type(row["reloadPending"]) is bool)
        require(row["disk"] in ("before", "after") and row["start"] in ("before", "after"))
        require(row["stop"] in ("before", "after") if unit == UNITS[0] else row["stop"] is None)
    require(any(row["disk"] != plan["target"] or row["start"] != plan["target"] or
                row["stop"] not in (None, plan["target"]) or row["reloadPending"] for row in selection["units"].values()),
            "REVIEW_SELECTION_REPAIR_ALREADY_ALIGNED")
    return copy.deepcopy(plan)


def atomic_replace(selector, units, unit, expected, content, pending):
    """Linux fd-relative CAS with one owned temporary visible to the guard."""
    require(unit in UNITS)
    selector.check()
    folder = units.ROOT / (unit + ".d")
    fd = os.open(folder, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC)
    name, created, identity = ".review-unit-" + secrets.token_hex(16), False, None
    try:
        opened, named = os.fstat(fd), folder.lstat()
        require((opened.st_dev, opened.st_ino) == (named.st_dev, named.st_ino))
        require(stat.S_ISDIR(opened.st_mode) and opened.st_uid == 0 and not opened.st_mode & 0o022)
        require(selector.C.read(folder / units.DROPIN, mode=0o644) == expected)
        out = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600, dir_fd=fd)
        created = True
        with os.fdopen(out, "wb") as stream:
            value = os.fstat(stream.fileno()); identity = (value.st_dev, value.st_ino)
            stream.write(content); os.fchmod(stream.fileno(), 0o644)
            stream.flush(); os.fsync(stream.fileno())
        pending({"unit": unit, "name": name, "identity": identity, "content": content})
        selector.check()
        named = folder.lstat()
        require((opened.st_dev, opened.st_ino) == (named.st_dev, named.st_ino))
        require(selector.C.read(folder / units.DROPIN, mode=0o644) == expected)
        value = os.stat(name, dir_fd=fd, follow_symlinks=False)
        require((value.st_dev, value.st_ino) == identity and stat.S_ISREG(value.st_mode) and value.st_nlink == 1)
        require(selector.C.read(folder / name, mode=0o644) == content)
        os.replace(name, units.DROPIN, src_dir_fd=fd, dst_dir_fd=fd)
        created = False
        os.fsync(fd)
    finally:
        try:
            if created:
                try:
                    value = os.stat(name, dir_fd=fd, follow_symlinks=False)
                except FileNotFoundError:
                    pass
                else:
                    require(identity == (value.st_dev, value.st_ino), "REVIEW_SELECTION_TEMP_REPLACED")
                    os.unlink(name, dir_fd=fd)
        finally:
            pending(None)
            os.close(fd)


def repair_class(base):
    class SelectionRepair(base):
        validate = staticmethod(validate)

        def __init__(self, *args):
            super().__init__(*args)
            self.written, self.reloaded, self.selector = set(), False, None
            self.reload_claimed = False
            self.pending_file = None

        def pending(self, value):
            self.pending_file = value

        def inspect_evidence(self):
            return self.inspector.observe_helpers()

        def boundary(self):
            self.inspector.guard()
            require(self.verify(self.plan["tools_sha256"]) is True)
            require(self.r.reader.read() == self.state and
                    self.own["database"].digest(self.state) == self.plan["evidence"]["runtimeStateSha256"],
                    "REVIEW_SELECTION_REPAIR_STATE_CHANGED")
            current = self.own["inspection"].selection(self.r, self.inspector.plan, pending_file=self.pending_file)
            before = self.plan["evidence"]["selection"]
            require(current["runtime"] == self.plan["target"])
            for unit in UNITS:
                row, original = current["units"][unit], before["units"][unit]
                require(row["disk"] == (self.plan["target"] if unit in self.written else original["disk"]),
                        "REVIEW_SELECTION_REPAIR_DISK_CHANGED")
                if self.reloaded:
                    require(row["start"] == self.plan["target"] and row["stop"] in (None, self.plan["target"]))
                    require(row["reloadPending"] is False, "REVIEW_SELECTION_REPAIR_RELOAD_UNPROVEN")
                else:
                    require(row["start"] == original["start"] and row["stop"] == original["stop"],
                            "REVIEW_SELECTION_REPAIR_LOADED_CHANGED")
                    # After a file replacement, systemd may discover the new
                    # mtime at different moments. Only this flag may change.
                    if not self.written:
                        require(row["reloadPending"] == original["reloadPending"])
            if self.intent is not None:
                require(self.C.read(self.folder / "intent.json", mode=0o400) == self.C.canonical(self.intent),
                        "REVIEW_SELECTION_REPAIR_INTENT_CHANGED")
                elapsed = self.r.window.elapsed(self.intent["started"], self.r.window.clock())
                require(type(elapsed) in (int, float) and 0 <= elapsed < 600, "REVIEW_SELECTION_REPAIR_WINDOW_ELAPSED")
            for path, raw in self.records.items():
                require(self.C.read(path, mode=0o400) == raw, "REVIEW_SELECTION_REPAIR_RECORD_CHANGED")
            return True

        def systemctl(self, *args):
            if args == ("daemon-reload",):
                require(self.reload_claimed and not self.reloaded)
                return self.C.command(["/usr/bin/systemctl", "daemon-reload"], timeout=30, limit=16384)
            require(len(args) == 4 and args[0] == "show" and args[1] in UNITS and
                    args[2:] == ("--property=ActiveState", "--value"))
            return self.C.command(["/usr/bin/systemctl", *args], timeout=15, limit=1024)

        def preflight(self):
            super().preflight()
            require(tuple(self.r.units.UNITS) == UNITS)
            self.selector = self.r.units.UnitSelection(self.C, self.systemctl, self.observe_all,
                                                       self.r.binding.baseline_units())
            self.selector.inspect()  # Both baseline units/themes/known drop-ins.
            return {"status": "review-policy-selection-repair-preflight-passed", "target": self.plan["target"],
                "runtimeStateSha256": self.plan["evidence"]["runtimeStateSha256"],
                "unitFilesChanged": 0, "reloadsDispatched": 0, "databaseVerified": False, "resumeAuthorized": False}

        def apply(self):
            self.preflight()
            self.own["lifecycle"].Lifecycle.verify_delivery(self.inspector, self.inspector.plan)
            self.observe_all()
            intent = {"format": "ido-review-policy-selection-repair-intent-v1", "operation": self.operation,
                      "plan": copy.deepcopy(self.plan), "started": self.r.window.clock()}
            self.folder.mkdir(mode=0o700)
            self.C.fsync_directory(self.folder.parent)
            self.C.write_new(self.folder / "intent.json", self.C.canonical(intent), 0o400)
            self.intent = intent
            target = self.r.units.dropins(self.inspector.plan["runtime"][self.plan["target"]]["directory"])
            for index, unit in enumerate(UNITS):
                current = self.selector.inspect()
                if current[unit] == target[unit]: continue
                self.record("unit-" + str(index) + "-write-claim", {"operation": self.operation, "unit": unit,
                    "beforeSha256": self.own["delivery"].sha(current[unit]), "afterSha256": self.own["delivery"].sha(target[unit])})
                self.observe_all()
                # Preserve strict directory checks while the exclusive Linux
                # temporary exists. It is never accepted by ordinary inspection.
                atomic_replace(self.selector, self.r.units, unit, current[unit], target[unit], self.pending)
                self.written.add(unit)
                self.observe_all()
                self.record("unit-" + str(index) + "-written", {"operation": self.operation, "unit": unit})
            require(self.selector.inspect() == target)
            self.record("reload-claim", {"operation": self.operation, "command": "daemon-reload",
                                        "target": self.plan["target"]})
            self.observe_all()
            self.reload_claimed = True
            self.systemctl("daemon-reload")
            self.reloaded = True
            self.observe_all()
            require(self.selector.inspect() == target and self.r.binding.verify_effective_units(self.plan["target"]) is True)
            self.observe_all()
            result = {"status": "review-policy-selection-aligned-stopped", "operation": self.operation,
                "priorOperation": self.inspector.operation, "target": self.plan["target"],
                "selection": self.own["inspection"].selection(self.r, self.inspector.plan),
                "runtimeStateSha256": self.plan["evidence"]["runtimeStateSha256"],
                "unitFilesChanged": len(self.written), "reloadsDispatched": 1, "runtimeStateChanged": False,
                "databaseVerified": False, "sqlDispatched": 0, "containersChanged": False, "admissionOpened": False,
                "automaticRetry": False, "resumeAuthorized": False, "deploymentAuthorized": False}
            self.record("complete", result)
            return result
    return SelectionRepair
