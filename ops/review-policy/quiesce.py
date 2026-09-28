"""One SIGINT per exact owned PostgreSQL helper, with no escalation or replay.

Fast PostgreSQL shutdown may abort in-flight transactions. A stopped helper is
not evidence that an earlier migration committed or that recovery is authorized.
"""
import copy
import re
import time


def require(value, code="REVIEW_QUIESCE_REFUSED"):
    if value is not True:
        raise ValueError(code)


def eligible(value, own):
    if value.get("status") != "running":
        return own["cleanup"].releasable(value)
    require(value.get("bindingRecorded") is True and value.get("startRecorded") is True
            and value.get("databaseReadable") is True, "REVIEW_QUIESCE_OWNER_INCOMPLETE")
    require(all(type(value.get(k)) is str and re.fullmatch(r"[a-f0-9]{64}", value[k]) is not None
                for k in ("containerId", "instanceSha256")))
    return True


def validate(plan, authorization, own):
    require(type(plan) is dict and set(plan) == {"format", "operation", "tools_sha256", "window_seconds",
            "inspection", "evidence", "signal", "exit_timeout_seconds"})
    require(plan["format"] == "ido-review-policy-helper-quiesce-v1")
    require(authorization == own["database"].digest(plan), "REVIEW_QUIESCE_AUTHORIZATION_REQUIRED")
    require(type(plan["operation"]) is str and
            re.fullmatch(r"review-policy-quiesce-[a-z0-9-]{1,64}", plan["operation"]) is not None)
    require(type(plan["window_seconds"]) is int and plan["window_seconds"] == 600)
    require(plan["signal"] == "SIGINT" and type(plan["exit_timeout_seconds"]) is int and plan["exit_timeout_seconds"] == 30)
    request = own["inspection"].validate(plan["inspection"], own["database"].digest(plan["inspection"]), own)
    require(plan["tools_sha256"] == request["tools_sha256"] and plan["operation"] != own["inspection"].subject(request, own)["name"])
    report = plan["evidence"]
    require(report["status"] == "review-policy-failure-inspected" and report["helpersOnly"] is True
            and report["toolsSha256"] == plan["tools_sha256"])
    require(report["operation"] == own["inspection"].subject(request, own)["operation"] and
            report["intentSha256"] == request["prior_intent_sha256"])
    require(report["database"] == {"verified": False, "commit": "unverified", "drain": None})
    require(report["resumeAuthorized"] is False and report["deploymentAuthorized"] is False and report["automaticRetry"] is False)
    require(set(report["helpers"]) == {"app-db", "identity-db"})
    for value in report["helpers"].values(): eligible(value, own)
    require(any(value["status"] == "running" for value in report["helpers"].values()), "REVIEW_QUIESCE_NO_RUNNING_HELPER")
    return copy.deepcopy(plan)


def quiesce_class(base):
    # Reuse only the exact-plan boundary, immutable records and exclusive intent
    # discipline. This operation overrides all action/observation entry points.
    class Quiesce(base):
        validate = staticmethod(validate)

        def __init__(self, *args):
            super().__init__(*args)
            self.instances, self.signaled, self.exited = {}, set(), {}

        def inspect_evidence(self):
            return self.inspector.observe_helpers()

        def preflight(self):
            super().preflight()
            for role, expected in self.plan["evidence"]["helpers"].items():
                if expected["status"] == "running": self.ready(role)
            return {"status": "review-policy-helper-quiesce-preflight-passed", "containersSignaled": 0,
                    "databaseVerified": False, "databaseQueries": 0, "runtimeChanged": False}

        def instance(self, role, observed):
            value = self.C.inspect("container", observed["containerId"])
            require(self.own["database"].digest({"state": value["State"], "restartCount": value["RestartCount"]}) ==
                    observed["instanceSha256"], "REVIEW_QUIESCE_INSTANCE_CHANGED")
            identity = {"startedAt": value["State"]["StartedAt"], "restartCount": value["RestartCount"]}
            require(type(identity["startedAt"]) is str and bool(identity["startedAt"]) and
                    type(identity["restartCount"]) is int and identity["restartCount"] >= 0)
            if role not in self.instances:
                require(self.intent is None)
                self.instances[role] = identity
            require(identity == self.instances[role], "REVIEW_QUIESCE_RESTARTED")

        def observe_all(self):
            self.boundary()
            for role in self.owner.ROLES:
                observed, _source = self.inspector.helper(self.owner, role)
                eligible(observed, self.own)
                expected = self.plan["evidence"]["helpers"][role]
                if expected["status"] == "running": self.instance(role, observed)
                if role in self.signaled:
                    require(observed["status"] in ("running", "exited") and observed["containerId"] == expected["containerId"],
                            "REVIEW_QUIESCE_HELPER_CHANGED")
                    if role in self.exited:
                        require(observed == self.exited[role], "REVIEW_QUIESCE_EXIT_CHANGED")
                    elif observed["status"] == "exited":
                        self.exited[role] = copy.deepcopy(observed)
                else:
                    require(observed == expected, "REVIEW_QUIESCE_HELPER_CHANGED")
            self.boundary()
            return True

        def ready(self, role):
            self.observe_all()
            spec = self.owner.specs[role]
            image = self.C.inspect("image", spec["image"])
            require(image["Id"] == spec["image"] and image["Config"]["StopSignal"] == "SIGINT",
                    "REVIEW_QUIESCE_STOP_SIGNAL_CHANGED")
            cid = self.plan["evidence"]["helpers"][role]["containerId"]
            # Only a fixed read of PID 1, never a shell, SQL or untrusted command.
            require(self.C.docker(["exec", cid, "/bin/cat", "/proc/1/comm"], timeout=5, limit=256) == b"postgres\n",
                    "REVIEW_QUIESCE_POSTMASTER_NOT_READY")
            self.observe_all()

        def apply(self):
            self.preflight()
            self.inspector.own["lifecycle"].Lifecycle.verify_delivery(self.inspector, self.inspector.plan)
            intent = {"format": "ido-review-policy-helper-quiesce-intent-v1", "operation": self.operation,
                      "plan": copy.deepcopy(self.plan), "started": self.r.window.clock()}
            self.boundary()
            self.folder.mkdir(mode=0o700)
            self.C.fsync_directory(self.folder.parent)
            self.C.write_new(self.folder / "intent.json", self.C.canonical(intent), 0o400)
            self.intent = intent
            self.observe_all()
            for role in self.owner.ROLES:
                expected = self.plan["evidence"]["helpers"][role]
                if expected["status"] != "running": continue
                self.ready(role)
                cid = expected["containerId"]
                self.record(role + "-signal-claim", {"operation": self.operation, "containerId": cid,
                    "instanceSha256": expected["instanceSha256"], "signal": "SIGINT"})
                self.ready(role)
                deadline = time.monotonic() + self.plan["exit_timeout_seconds"]
                self.signaled.add(role)
                # Explicit SIGINT only. No Docker stop timeout that escalates to
                # SIGKILL, no automatic retry, removal, attach or credential send.
                response = self.C.docker(["container", "kill", "--signal=SIGINT", cid], timeout=15, limit=16384)
                require(response.decode().strip() == cid, "REVIEW_QUIESCE_SIGNAL_ACK_INVALID")
                while True:
                    require(time.monotonic() < deadline, "REVIEW_QUIESCE_EXIT_TIMEOUT")
                    self.observe_all()
                    require(time.monotonic() < deadline, "REVIEW_QUIESCE_EXIT_TIMEOUT")
                    if role in self.exited: break
                    time.sleep(.2)
                self.record(role + "-exited", {"operation": self.operation, "containerId": cid,
                            "observation": self.exited[role]})
            self.observe_all()
            require(self.signaled == set(self.exited))
            result = {"status": "review-policy-owned-helpers-quiesced", "operation": self.operation,
                "priorOperation": self.inspector.operation, "containersSignaled": len(self.signaled),
                "helpers": {role: self.inspector.helper(self.owner, role)[0] for role in self.owner.ROLES},
                "containersRemoved": 0, "volumesRemoved": False, "runtimeChanged": False, "admissionOpened": False,
                "databaseVerified": False, "commit": "unverified", "databaseQueries": 0, "sqlDispatched": 0,
                "automaticRetry": False, "resumeAuthorized": False, "paidCalls": 0}
            self.observe_all()
            self.record("complete", result)
            return result
    return Quiesce
