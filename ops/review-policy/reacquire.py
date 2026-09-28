"""One-use, read-only maintenance reacquisition after a completed helper release.

The operation owns only new helper claims. It never replays a policy transaction
or selects/starts business services. Interrupted owners use existing observation,
quiescence and release tools with a separately bound inspection request.
"""
import builtins
import copy
import re
from pathlib import Path

FORMAT = "ido-review-policy-reacquisition-v1"
INSPECTION = "ido-review-policy-reacquisition-inspection-v1"
INTENT = "ido-review-policy-reacquisition-intent-v1"


def require(value, code="REVIEW_REACQUISITION_REFUSED"):
    if value is not True:
        raise ValueError(code)


def validate(plan, authorization, own):
    require(type(plan) is dict and set(plan) == {
        "format", "operation", "tools_sha256", "window_seconds", "inspection", "evidence", "release"})
    require(plan["format"] == FORMAT and authorization == own["database"].digest(plan),
            "REVIEW_REACQUISITION_AUTHORIZATION_REQUIRED")
    require(type(plan["operation"]) is str and
            re.fullmatch(r"review-policy-readback-[a-z0-9-]{1,48}", plan["operation"]) is not None)
    require(type(plan["window_seconds"]) is int and plan["window_seconds"] == 600)
    request = plan["inspection"]
    # No recursive reacquisition chains or reuse of a failed readback as a new
    # forward operation. Those owners may only be observed/stopped/released.
    require(request["format"] == "ido-review-policy-inspection-v1")
    own["inspection"].validate(request, own["database"].digest(request), own)
    require(plan["tools_sha256"] == request["tools_sha256"])
    require(plan["operation"] != request["prior_plan"]["host"]["operation"])
    report = plan["evidence"]
    require(report["status"] == "review-policy-failure-inspected" and report["helpersOnly"] is True)
    require(report["operation"] == own["database"].digest(request["prior_plan"]) and
            report["intentSha256"] == request["prior_intent_sha256"] and report["toolsSha256"] == plan["tools_sha256"])
    require(report["database"] == {"verified": False, "commit": "unverified", "drain": None})
    require(all(report[key] is False for key in ("resumeAuthorized", "deploymentAuthorized", "automaticRetry")))
    require(set(report["helpers"]) == {"app-db", "identity-db"})
    for helper in report["helpers"].values():
        own["cleanup"].releasable(helper)
        require(helper["containerId"] is None, "REVIEW_REACQUISITION_RELEASE_REQUIRED")
    release = plan["release"]
    require(type(release) is dict and set(release) == {"operation", "intent_sha256", "receipt_sha256"})
    require(type(release["operation"]) is str and
            re.fullmatch(r"review-policy-cleanup-[a-z0-9-]{1,64}", release["operation"]) is not None)
    require(all(type(release[k]) is str and re.fullmatch(r"[a-f0-9]{64}", release[k]) is not None
                for k in ("intent_sha256", "receipt_sha256")))
    return copy.deepcopy(plan)


def verify_release(inspector, plan):
    """Freeze original intent/journals and exact completed cleanup dependency."""
    own, C = inspector.own, inspector.C
    request = plan["inspection"]
    original = C.PRIVATE / request["prior_plan"]["host"]["operation"]
    require(type(plan["evidence"]["journalSha256"]) is dict)
    expected = {"intent.json", *(name + ".json" for name in own["inspection"].JOURNALS),
                *("designer-database-" + role + "-" + suffix + ".json"
                  for role in ("app-db", "identity-db") for suffix in ("create", "binding", "start"))}
    require(set(plan["evidence"]["journalSha256"]) == expected)
    for name, digest in plan["evidence"]["journalSha256"].items():
        path = original / name
        inspector.optional(path)
        raw = inspector.files[path]
        require((None if raw is None else own["delivery"].sha(raw)) == digest, "REVIEW_REACQUISITION_PRIOR_CHANGED")
    require(own["delivery"].sha(inspector.files[original / "intent.json"]) == request["prior_intent_sha256"])
    prior = own["database"].rows(inspector.files[original / "intent.json"], 1)[0]
    require(set(prior) == {"operation", "plan", "started"} and prior["plan"] == request["prior_plan"] and
            prior["operation"] == own["database"].digest(request["prior_plan"]))
    folder = C.PRIVATE / plan["release"]["operation"]
    intent = inspector.optional(folder / "intent.json")
    require(own["delivery"].sha(inspector.files[folder / "intent.json"]) == plan["release"]["intent_sha256"])
    require(set(intent) == {"format", "operation", "plan", "started"} and
            intent["format"] == "ido-review-policy-helper-cleanup-intent-v1")
    cleanup = own["cleanup"].validate(intent["plan"], intent["operation"], own)
    require(cleanup["operation"] == plan["release"]["operation"])
    require(cleanup["inspection"]["format"] == "ido-review-policy-inspection-v1" and
            cleanup["inspection"]["prior_plan"] == request["prior_plan"] and
            cleanup["inspection"]["prior_intent_sha256"] == request["prior_intent_sha256"])
    removed = 0
    for role, helper in cleanup["evidence"]["helpers"].items():
        cid = helper["containerId"]
        if cid is None: continue
        require(inspector.optional(folder / (role + "-remove-claim.json")) == {
            "operation": intent["operation"], "containerId": cid, "instanceSha256": helper["instanceSha256"]})
        require(inspector.optional(folder / (role + "-removed.json")) == {"operation": intent["operation"], "containerId": cid})
        removed += 1
    receipt = inspector.optional(folder / "complete.json")
    require(own["delivery"].sha(inspector.files[folder / "complete.json"]) == plan["release"]["receipt_sha256"])
    require(receipt == {"status": "review-policy-stopped-helpers-released", "operation": intent["operation"],
        "priorOperation": prior["operation"], "containersRemoved": removed, "volumesRemoved": False,
        "runtimeChanged": False, "admissionOpened": False, "databaseVerified": False, "commit": "unverified",
        "databaseWrites": 0, "automaticRetry": False, "resumeAuthorized": False, "paidCalls": 0},
        "REVIEW_REACQUISITION_RELEASE_UNPROVEN")
    return True


def inspection_request(plan, intent_raw, own, tools_sha256=None):
    return {"format": INSPECTION, "tools_sha256": tools_sha256 or plan["tools_sha256"],
        "prior_plan": copy.deepcopy(plan["inspection"]["prior_plan"]),
        "prior_intent_sha256": own["delivery"].sha(intent_raw), "reacquisition_plan": copy.deepcopy(plan)}


def reacquisition_class(base):
    class Reacquisition(base):
        validate = staticmethod(validate)

        def __init__(self, *args):
            super().__init__(*args)
            self.resources = None

        def inspect_evidence(self):
            return self.inspector.observe_helpers()

        def preflight(self):
            super().preflight()
            verify_release(self.inspector, self.plan)
            self.observe_all()
            for role in self.owner.ROLES: self.owner.free(role)
            return {"status": "review-policy-reacquisition-preflight-passed", "databaseVerified": False,
                    "containersStarted": 0, "credentialsRead": False, "sqlDispatched": 0, "resumeAuthorized": False}

        def new_owner(self):
            # Reuse the exact original owner construction with a NEW intent scope
            # and directory. Credentials/attachment are enabled only for ensure.
            view = copy.copy(self.inspector)
            view.folder, view.guard = self.folder, self.boundary
            owner = view.owner(self.intent)
            def write(path, raw, mode):
                self.boundary()
                require(path.parent == self.folder and mode == 0o400 and any(
                    path == owner.path(role, suffix) for role in owner.ROLES for suffix in ("create", "binding", "start")))
                self.C.write_new(path, raw, mode)
                self.records[path] = raw
                self.boundary()
            owner.C.write_new = write
            owner.guard = self.boundary
            root = Path(self.inspector.plan["runtime"]["before"]["directory"])
            start = self.r.entry.module("review_readback_private_start", self.C.read(root / "runtime/linux-start.py"),
                                        root / "runtime/linux-start.py")
            owner.attachment, owner.credentials = start.Attachment, self.C.credentials
            return owner

        def request(self):
            return inspection_request(self.plan, self.C.read(self.folder / "intent.json", mode=0o400), self.own)

        def readback(self):
            prior = self.inspector.plan
            keys = {"app-db": "database_identity", "identity-db": "identity_database_identity"}
            databases = {role: self.own["database"].PolicyDatabase(self.C,
                lambda role=role: self.resources.source(role), self.boundary, prior["host"][key],
                prior["before"]["allowance"]["id"], transition=self.own["queries"], drain=self.own["drain"],
                drain_sql=self.inspector.drain_sql) for role, key in keys.items()}
            return self.own["poststop"].collect(databases, self.boundary, prior, self.r.db_module,
                                               self.own["drain"], self.own["database"].digest)

        def retire(self):
            # The top-level 600-second window still bounds these nested actions.
            request = self.request()
            digest = self.own["database"].digest
            def verify(value): return self.boundary() and self.verify(value)
            def reader():
                return self.own["inspection"].Inspector(self.r, request, digest(request), self.own,
                                                        verify, self.inspector.drain_sql)
            report = reader().observe_helpers()["report"]
            shared = {"tools_sha256": self.plan["tools_sha256"], "window_seconds": 600, "inspection": request}
            if any(v["status"] == "running" for v in report["helpers"].values()):
                plan = {**shared, "format": "ido-review-policy-helper-quiesce-v1",
                    "operation": "review-policy-quiesce-readback-" + self.operation[:24], "evidence": report,
                    "signal": "SIGINT", "exit_timeout_seconds": 30}
                action = self.own["quiesce"].quiesce_class(self.own["cleanup"].Cleanup)(
                    self.r, plan, digest(plan), self.own, verify, self.inspector.drain_sql)
                action.apply()
            report = reader().inspect(read_database=False)["report"]
            plan = {**shared, "format": "ido-review-policy-stopped-helper-cleanup-v1",
                "operation": "review-policy-cleanup-readback-" + self.operation[:24], "evidence": report}
            action = self.own["cleanup"].Cleanup(self.r, plan, digest(plan), self.own, verify, self.inspector.drain_sql)
            result = action.apply()
            for role in self.resources.ROLES: self.resources.free(role)
            return result

        def apply(self):
            self.preflight()
            self.own["lifecycle"].Lifecycle.verify_delivery(self.inspector, self.inspector.plan)
            intent = {"format": INTENT, "operation": self.operation, "plan": copy.deepcopy(self.plan),
                      "started": self.r.window.clock()}
            self.boundary()
            self.folder.mkdir(mode=0o700)
            self.C.fsync_directory(self.folder.parent)
            self.C.write_new(self.folder / "intent.json", self.C.canonical(intent), 0o400)
            self.intent = intent
            self.boundary()
            try:
                try:
                    self.resources = self.new_owner()
                    self.resources.ensure()
                    evidence = self.readback()
                    self.boundary()
                    resolution = self.own["resolution"].assess(self.inspector.plan, evidence,
                        self.plan["evidence"]["selection"], self.r.reader.read(),
                        self.own["database"].digest, self.own["drain"], self.r.db_module.IDLE_KEYS)
                    self.boundary()
                    self.record("database-evidence", evidence["report"])
                    self.record("resolution", resolution)
                except BaseException as failure:
                    try:
                        require(self.resources is not None, "REVIEW_REACQUISITION_OWNER_NOT_ESTABLISHED")
                        release = self.retire()
                        self.record("failed-released", {"operation": self.operation, "releaseOperation": release["operation"],
                            "helpersReleased": True, "automaticRetry": False, "resumeAuthorized": False})
                    except BaseException as cleanup_error:
                        raise builtins.BaseExceptionGroup("REVIEW_REACQUISITION_AND_RELEASE_FAILED",
                                                          [failure, cleanup_error]) from cleanup_error
                    raise
                # One retirement attempt only. A failed/lost signal or removal
                # never enters the failure branch above or repeats its action.
                release = self.retire()
                result = {"status": "review-policy-reacquired-evidence-released", "operation": self.operation,
                    "priorOperation": self.inspector.operation, "evidence": evidence["report"], "resolution": resolution,
                    "releaseOperation": release["operation"], "helpersReleased": True, "volumesRemoved": False,
                    "runtimeChanged": False, "admissionOpened": False, "policySqlDispatched": 0,
                    "automaticRetry": False, "resumeAuthorized": False, "deploymentAuthorized": False}
                self.record("complete", result)
                return {"report": result, "privatePolicySnapshot": evidence["privatePolicySnapshot"]}
            finally:
                if self.resources is not None: self.resources.close()
    return Reacquisition
