"""Release only owned, never-started or cleanly exited maintenance containers.

A separate immutable cleanup plan authorizes exact IDs, not SQL, stop/start,
runtime selection, volume deletion or restoration. No automatic retry.
"""
import copy
import re


def require(value, code="REVIEW_HELPER_CLEANUP_REFUSED"):
    if value is not True:
        raise ValueError(code)


def releasable(value):
    require(type(value) is dict and value.get("databaseReadable") is False)
    status = value.get("status")
    require(status in ("uncreated", "create-claimed-missing", "bound-missing", "created", "exited"),
            "REVIEW_HELPER_NOT_STOPPED")
    if status in ("created", "exited"):
        require(type(value.get("containerId")) is str and re.fullmatch(r"[a-f0-9]{64}", value["containerId"]) is not None)
        require(type(value.get("instanceSha256")) is str and re.fullmatch(r"[a-f0-9]{64}", value["instanceSha256"]) is not None)
        if status == "created":
            require(value.get("startRecorded") is False, "REVIEW_HELPER_START_UNRESOLVED")
        else:
            require(value.get("bindingRecorded") is True and value.get("startRecorded") is True,
                    "REVIEW_HELPER_OWNER_INCOMPLETE")
    else:
        require(value.get("containerId") is None)
    return True


def validate(plan, authorization, own):
    require(type(plan) is dict and set(plan) == {
        "format", "operation", "tools_sha256", "window_seconds", "inspection", "evidence"})
    require(plan["format"] == "ido-review-policy-stopped-helper-cleanup-v1")
    require(authorization == own["database"].digest(plan), "REVIEW_CLEANUP_AUTHORIZATION_REQUIRED")
    require(type(plan["operation"]) is str and
            re.fullmatch(r"review-policy-cleanup-[a-z0-9-]{1,64}", plan["operation"]) is not None)
    require(type(plan["window_seconds"]) is int and plan["window_seconds"] == 600)
    request = own["inspection"].validate(plan["inspection"], own["database"].digest(plan["inspection"]), own)
    require(plan["tools_sha256"] == request["tools_sha256"])
    require(plan["operation"] != own["inspection"].subject(request, own)["name"])
    report = plan["evidence"]
    require(report["status"] == "review-policy-failure-inspected" and report["toolsSha256"] == plan["tools_sha256"])
    require(report["operation"] == own["inspection"].subject(request, own)["operation"] and
            report["intentSha256"] == request["prior_intent_sha256"])
    require(report["database"] == {"verified": False, "commit": "unverified", "drain": None},
            "REVIEW_CLEANUP_DATABASE_MUST_STAY_STOPPED")
    require(report["resumeAuthorized"] is False and report["deploymentAuthorized"] is False and
            report["automaticRetry"] is False)
    require(set(report["helpers"]) == {"app-db", "identity-db"})
    for value in report["helpers"].values():
        releasable(value)
    return copy.deepcopy(plan)


class Cleanup:
    validate = staticmethod(validate)

    def inspect_evidence(self):
        return self.inspector.inspect(read_database=False)

    def __init__(self, runtime, plan, authorization, own, verify, drain_sql):
        self.plan = self.validate(plan, authorization, own)
        self.r, self.C, self.own, self.verify = runtime, runtime.C, own, verify
        self.operation = own["database"].digest(self.plan)
        self.folder = self.C.PRIVATE / self.plan["operation"]
        request = self.plan["inspection"]
        self.inspector = own["inspection"].Inspector(runtime, request, own["database"].digest(request), own, verify, drain_sql)
        self.intent = self.state = self.owner = None
        self.removed, self.records = set(), {}

    def preflight(self):
        # Existing operation directories, including partial writes, are one-use.
        try:
            self.folder.lstat()
        except FileNotFoundError:
            pass
        else:
            raise ValueError("REVIEW_CLEANUP_ALREADY_CLAIMED")
        self.state = copy.deepcopy(self.r.reader.read())
        result = self.inspect_evidence()
        require(result["report"] == self.plan["evidence"] and result["privatePolicySnapshot"] is None,
                "REVIEW_CLEANUP_EVIDENCE_CHANGED")
        require(self.r.reader.read() == self.state)
        original = self.inspector.optional(self.inspector.folder / "intent.json")
        self.owner = self.inspector.owner(original)
        self.observe_all()
        return {"status": "review-policy-helper-cleanup-preflight-passed", "databaseVerified": False,
                "runtimeChanged": False, "databaseWrites": 0, "containersRemoved": 0}

    def boundary(self):
        self.inspector.guard()
        require(self.verify(self.plan["tools_sha256"]) is True)
        require(self.r.reader.read() == self.state and
                self.own["inspection"].selection(self.r, self.inspector.plan) == self.plan["evidence"]["selection"],
                "REVIEW_CLEANUP_RUNTIME_CHANGED")
        if self.intent is not None:
            require(self.C.read(self.folder / "intent.json", mode=0o400) == self.C.canonical(self.intent),
                    "REVIEW_CLEANUP_INTENT_CHANGED")
            elapsed = self.r.window.elapsed(self.intent["started"], self.r.window.clock())
            require(type(elapsed) in (int, float) and 0 <= elapsed < self.plan["window_seconds"],
                    "REVIEW_CLEANUP_WINDOW_ELAPSED")
        for path, raw in self.records.items():
            require(self.C.read(path, mode=0o400) == raw, "REVIEW_CLEANUP_RECORD_CHANGED")
        return True

    def observe_all(self):
        self.boundary()
        for role in self.owner.ROLES:
            observed, _source = self.inspector.helper(self.owner, role)
            releasable(observed)
            if role in self.removed:
                require(observed["containerId"] is None, "REVIEW_CLEANUP_HELPER_REAPPEARED")
            else:
                require(observed == self.plan["evidence"]["helpers"][role], "REVIEW_CLEANUP_HELPER_CHANGED")
        self.boundary()
        return True

    def record(self, name, value):
        self.boundary()
        require(re.fullmatch(r"[a-z][a-z0-9-]{0,80}", name) is not None)
        path, raw = self.folder / (name + ".json"), self.C.canonical(value)
        self.C.write_new(path, raw, 0o400)
        self.records[path] = raw
        self.boundary()

    def apply(self):
        self.preflight()
        self.inspector.own["lifecycle"].Lifecycle.verify_delivery(self.inspector, self.inspector.plan)
        intent = {"format": "ido-review-policy-helper-cleanup-intent-v1", "operation": self.operation,
                  "plan": copy.deepcopy(self.plan), "started": self.r.window.clock()}
        self.boundary()
        self.folder.mkdir(mode=0o700)  # Exclusive directory plus durable claim.
        self.C.fsync_directory(self.folder.parent)
        self.C.write_new(self.folder / "intent.json", self.C.canonical(intent), 0o400)
        self.intent = intent
        self.observe_all()
        for role in self.owner.ROLES:
            expected = self.plan["evidence"]["helpers"][role]
            cid = expected["containerId"]
            if cid is None:
                continue
            self.observe_all()  # BOTH owners must still match before each action.
            self.record(role + "-remove-claim", {"operation": self.operation, "containerId": cid,
                                                "instanceSha256": expected["instanceSha256"]})
            self.observe_all()
            # No stop, force, volume flag, retry or response-loss replay.
            self.C.docker(["container", "rm", cid], timeout=15, limit=16384)
            self.removed.add(role)
            self.observe_all()
            self.record(role + "-removed", {"operation": self.operation, "containerId": cid})
        self.observe_all()
        for role in self.owner.ROLES:
            self.owner.free(role)
        self.boundary()
        result = {"status": "review-policy-stopped-helpers-released", "operation": self.operation,
            "priorOperation": self.inspector.operation, "containersRemoved": len(self.removed),
            "volumesRemoved": False, "runtimeChanged": False, "admissionOpened": False,
            "databaseVerified": False, "commit": "unverified", "databaseWrites": 0,
            "automaticRetry": False, "resumeAuthorized": False, "paidCalls": 0}
        # This separate receipt never fills in the original databases-released
        # record or allows Recovery to assume the migration/target preflight ran.
        self.record("complete", result)
        return result
