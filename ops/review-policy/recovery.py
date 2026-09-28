"""Explicit 4→3 recovery, bound to original delivery, journal and current state.

No automatic invocation, SQL replay, old snapshot restoration, or helper adoption.
Stopped recovery only covers completed DB retirement and selected v4 runtime.
"""
import copy
import json
import re
from types import SimpleNamespace


def require(value, code="REVIEW_RECOVERY_REFUSED"):
    if value is not True:
        raise ValueError(code)


def validate(plan, digest):
    require((plan["before_version"], plan["after_version"]) == (4, 3))
    recovery = plan["recovery"]
    require(type(recovery) is dict and set(recovery) == {"entry", "prior_plan", "prior_intent_sha256"}
            and recovery["entry"] in ("healthy", "stopped"))
    require(type(recovery["prior_intent_sha256"]) is str and
            re.fullmatch(r"[a-f0-9]{64}", recovery["prior_intent_sha256"]) is not None)
    prior = recovery["prior_plan"]
    require((prior["before_version"], prior["after_version"]) == (3, 4) and "recovery" not in prior)
    require(plan["candidate"] == prior["candidate"] and
            plan["runtime"] == {"before": prior["runtime"]["after"], "after": prior["runtime"]["before"]})
    require(type(prior["host"]["operation"]) is str and
            re.fullmatch(r"review-policy-[a-z0-9-]{1,80}", prior["host"]["operation"]) is not None)
    require(plan["host"]["operation"] != prior["host"]["operation"] and plan["event_key"] != prior["event_key"])
    for key in ("database_identity", "identity_database_identity"):
        require(plan["host"][key] == prior["host"][key])
    for value in (prior, plan):
        require(value["before"]["settings"]["enabled"] is False and value["after"]["settings"]["enabled"] is False)
    require(plan["before"]["allowance"]["id"] == prior["after"]["allowance"]["id"] and
            plan["before"]["allowance"]["policy_sha256"] == prior["after"]["allowance"]["policy_sha256"])
    # Validate the original runtime pins through the same strict source rules.
    digest(prior)
    return copy.deepcopy(recovery)


def reverse_delivery(forward, files, historical, operation):
    """Bind installed v4 as source and exact historical v3 bytes as target."""
    return SimpleNamespace(BEFORE=forward.AFTER, AFTER=forward.BEFORE,
        PARENT=forward.sha(files["ai-deployment-manifest.json"]),
        OLD_TEMPLATE=forward.sha(files["runtime/linux-runtime-template.json"]),
        SOURCE="7fe4a77f5535d1bf018301d8f11d2cbf49194e34", ID=forward.ID, SCHEMA=forward.SCHEMA,
        OLD_IMAGES=copy.deepcopy(forward.IMAGES), IMAGES=copy.deepcopy(forward.OLD_IMAGES),
        OPERATION=operation, sha=forward.sha, canonical=forward.canonical,
        source_files=copy.deepcopy(files), target_files=copy.deepcopy(historical))


def lifecycle_class(base):
    class Recovery(base):
        def __init__(self, *args):
            super().__init__(*args)
            self.recovery = validate(self.plan, self.modules["switch"].authorization_digest)
            self.prior = self.recovery["prior_plan"]
            self.prior_digest = self.modules["database"].digest(self.prior)
            self.prior_folder = self.C.PRIVATE / self.prior["host"]["operation"]
            require(self.prior_folder.parent == self.C.PRIVATE and self.prior_folder != self.folder)

        def journal(self):
            raw = self.C.read(self.prior_folder / "intent.json", mode=0o400)
            require(self.modules["delivery"].sha(raw) == self.recovery["prior_intent_sha256"], "REVIEW_PRIOR_INTENT_CHANGED")
            intent = json.loads(raw)
            require(set(intent) == {"operation", "started", "plan"} and intent["operation"] == self.prior_digest
                    and intent["plan"] == self.prior, "REVIEW_PRIOR_PLAN_CHANGED")
            def receipt(name, expected):
                require(json.loads(self.C.read(self.prior_folder / (name + ".json"), mode=0o400)) == expected,
                        "REVIEW_PRIOR_PHASE_UNPROVEN")
            receipt("databases-released", {"operation": self.prior_digest, "volumesRemoved": False})
            if self.recovery["entry"] == "healthy":
                receipt("complete", self.prior["fingerprint"])
            else:
                require(not (self.prior_folder / "complete.json").exists())
                receipt("failure-cleanup", {"admissionOpen": False, "automaticRetry": False,
                        "volumesRemoved": False, "databaseRestore": False})
            return True

        def stopped_entry(self):
            require(self.r.lease() is True and self.r.selected() == "before")
            require(all(g.verify() is False for g in self.r.gates.values()))
            require(self.r.health.verify_all_stopped() is True)
            # Reject all leftover helpers, even those from the old operation.
            # This recovery never grants itself ownership of them.
            for volume in self.r.reader.read()["resources"]["volume"].values():
                require(self.C.docker(["container", "ls", "-aq", "--filter", "volume=" + volume]).strip() == b"",
                        "REVIEW_RECOVERY_VOLUME_OCCUPIED")
            return True

        def evidence(self):
            if self.maintenance:
                self.readback = self.poststop_evidence(self.prior)
                report = self.readback["report"]
                require(report["commit"] == "committed", "REVIEW_PRIOR_COMMIT_UNPROVEN")
                require(report["paused"] is True, "REVIEW_AUDITED_PAUSE_REQUIRED")
                require(report["globalIdle"] is True, "REVIEW_GLOBAL_NOT_IDLE")
                value = {"audit_state": "committed", "policy": self.readback["privatePolicySnapshot"], "drain": report["drain"]}
            else:
                value = self.database().transition_evidence(self.prior)
            require(value["audit_state"] == "committed", "REVIEW_PRIOR_COMMIT_UNPROVEN")
            require(value["policy"] == self.plan["before"], "REVIEW_POLICY_STATE_CHANGED")
            self.modules["drain"].require_drained(value["drain"])
            return value

        def check_entry(self):
            self.verify_delivery(self.plan); self.journal()
            require(self.r.verify_release_inputs() is True)
            if self.recovery["entry"] == "stopped":
                self.stopped_entry()
                return {"status": "review-policy-stopped-entry-verified", "databaseVerified": False,
                        "databaseWrites": 0, "paidCalls": 0}
            require(self.r.selected() == "before" and self.r.health.verify_ready("before", True) is True)
            self.r.live_database(); self.evidence()
            return {"status": "review-policy-reverse-preflight-passed", "databaseVerified": True,
                    "databaseWrites": 0, "paidCalls": 0}

        def claim(self, operation):
            require(operation == self.operation)
            self.check_entry()
            if self.recovery["entry"] == "healthy":
                return super().claim(operation)
            require(not self.folder.exists() and not self.folder.is_symlink(), "REVIEW_OPERATION_ALREADY_CLAIMED")
            self.intent = {"operation": operation, "started": self.r.window.clock(), "plan": copy.deepcopy(self.plan)}
            self.folder.mkdir(mode=0o700); self.C.fsync_directory(self.folder.parent)
            self.C.write_new(self.folder / "intent.json", self.C.canonical(self.intent), 0o400)
            self.boundary()

        def verify_stopped_entry(self):
            require(self.recovery["entry"] == "stopped")
            self.guard(); self.journal(); self.stopped_entry()
            return True

        def stop_workers(self):
            if self.recovery["entry"] == "healthy":
                return super().stop_workers()
            self.verify_stopped_entry()
            self.record("stop-claim", {"units": list(self.r.units.UNITS)})
            self.r.systemctl("stop", *self.r.units.UNITS, timeout=630)

        def prepare_database(self):
            super().prepare_database()
            # Fresh current state and the historical audit must both pass after
            # takeover. A prior commit claim or journal alone is never enough.
            self.journal(); self.evidence()
            require(self.resources.readback(self.plan["host"]["database_identity"])["state"] == "target")
            self.record("recovery-evidence", {"priorOperation": self.prior_digest,
                        "priorCommitted": True, "currentPlan": self.operation, "globalIdle": True,
                        "readback": copy.deepcopy(self.readback["report"])})

    return Recovery
