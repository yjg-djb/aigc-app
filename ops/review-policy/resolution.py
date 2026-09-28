"""Classify a fresh stopped readback for a separately reviewed recovery plan.

No SQL, runtime mutation, restart, provider call or execution authorization.
Only monotonically increasing usage counters may differ from the original policy.
"""
import copy
import re
from datetime import UTC, datetime

UNITS = ("ido-mobile-candidate-v1.service", "ido-mobile-candidate-v1-recovery.service")
USAGE = ("image_used", "vision_used")
ALLOWANCE = {"id", "policy_sha256", "image_limit", "vision_limit", *USAGE, "expires_at", "revoked"}


def require(value, code="REVIEW_RESOLUTION_REFUSED"):
    if value is not True: raise ValueError(code)


def sha(value):
    return type(value) is str and re.fullmatch(r"[a-f0-9]{64}", value) is not None


def timestamp(value):
    if type(value) is not str: return None
    try:
        result = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return result if result.utcoffset() is not None else None


def protected(snapshot):
    """Unsupported shapes are diagnostic blockers, never partially accepted."""
    if type(snapshot) is not dict or set(snapshot) != {"schema", "settings", "allowance", "provision", "bindings"}:
        return None
    allowance, bindings = snapshot["allowance"], snapshot["bindings"]
    if type(allowance) is not dict or set(allowance) != ALLOWANCE: return None
    if type(allowance["id"]) is not str or not allowance["id"] or not sha(allowance["policy_sha256"]): return None
    if type(allowance["revoked"]) is not bool or timestamp(allowance["expires_at"]) is None: return None
    for kind in ("image", "vision"):
        limit, used = allowance[kind + "_limit"], allowance[kind + "_used"]
        if type(limit) is not int or type(used) is not int or not 0 <= used <= limit <= 10000: return None
    if type(snapshot["settings"]) is not dict or type(snapshot["settings"].get("enabled")) is not bool: return None
    schema = snapshot["schema"]
    if type(schema) is not list or len(schema) != 1 or type(schema[0]) is not dict: return None
    if set(schema[0]) != {"version", "checksum"} or type(schema[0]["version"]) is not int or schema[0]["version"] != 1 or not sha(schema[0]["checksum"]):
        return None
    if type(bindings) is not list or len(bindings) != 4 or any(type(b) is not dict for b in bindings): return None
    if {b.get("capability") for b in bindings} != {"image", "vision", "dialogue", "review"}: return None
    for binding in bindings:
        if not sha(binding.get("policy_sha256")): return None
        if binding["capability"] in ("image", "vision") and (
                binding.get("scope") != allowance["id"] or binding["policy_sha256"] != allowance["policy_sha256"]):
            return None
    provision = snapshot["provision"]
    if provision is not None:
        if type(provision) is not dict or set(provision) != {"allowance_id", "plan_sha256", "manifest", "created_at", "revoked_at", "revocation_ref"}:
            return None
        if provision["allowance_id"] != allowance["id"] or not sha(provision["plan_sha256"]): return None
        if type(provision["manifest"]) is not dict or provision["manifest"].get("allowance_id") != allowance["id"]: return None
        if type(provision["manifest"].get("version")) is not int or provision["manifest"]["version"] not in (3, 4): return None
    value = copy.deepcopy(snapshot)
    for key in USAGE: del value["allowance"][key]
    return value


def compatibility(prior, current):
    profile = protected(current)
    if profile is None: return None, "unsupported-policy-snapshot"
    profiles = {side: protected(prior[side]) for side in ("before", "after")}
    if any(v is None for v in profiles.values()) or profiles["before"] == profiles["after"]:
        return None, "unsupported-original-policy"
    matches = [side for side in profiles if profile == profiles[side]]
    if len(matches) != 1: return None, "configuration-changed"
    side = matches[0]
    if current["provision"] is not None and current["provision"]["manifest"]["version"] != prior[side + "_version"]:
        return None, "provision-version-mismatch"
    if any(current["allowance"][key] < prior[side]["allowance"][key] for key in USAGE):
        return None, "usage-regressed"
    return side, "usage-only" if current != prior[side] else "unchanged"


def validate_selection(selection, state, prior):
    require(type(selection) is dict and set(selection) == {"runtime", "units", "alignment"})
    side = selection["runtime"]
    require(side in ("before", "after") and type(selection["units"]) is dict and set(selection["units"]) == set(UNITS))
    require(type(state) is dict and state.get("runtimeTemplateSha256") == prior["runtime"][side]["template_sha256"],
            "REVIEW_RESOLUTION_RUNTIME_STATE_MISMATCH")
    for unit, row in selection["units"].items():
        require(type(row) is dict and set(row) == {"disk", "start", "stop", "reloadPending"})
        require(row["disk"] in ("before", "after") and row["start"] in ("before", "after") and type(row["reloadPending"]) is bool)
        require(row["stop"] in ("before", "after") if unit == UNITS[0] else row["stop"] is None)
    aligned = all(row["disk"] == row["start"] == side and row["stop"] in (None, side) and
                  row["reloadPending"] is False for row in selection["units"].values())
    require(selection["alignment"] == ("aligned" if aligned else "incomplete"))
    return side


def assess(prior, evidence, selection, state, digest, drain, idle_keys, *, now=None):
    """The caller holds stopped-writer/owner guards around the fresh collection."""
    require((prior["before_version"], prior["after_version"]) == (3, 4) and "recovery" not in prior)
    require(type(evidence) is dict and set(evidence) == {"report", "privatePolicySnapshot"})
    report, policy = evidence["report"], evidence["privatePolicySnapshot"]
    require(report["status"] == "review-policy-poststop-evidence" and report["databaseVerified"] is True)
    require(report["priorOperation"] == digest(prior) and report["policySha256"] == digest(policy))
    require(sha(report["sourceSha256"]) and report["commit"] in ("committed", "unproven", "conflict"))
    identities = {"app-db": prior["host"]["database_identity"], "identity-db": prior["host"]["identity_database_identity"]}
    require(all(sha(v) for v in identities.values()) and len(set(identities.values())) == 2 and report["databaseIdentities"] == identities)
    require(all(report[k] is False for k in ("automaticRetry", "resumeAuthorized", "deploymentAuthorized", "containersChanged")))
    require(type(report["databaseWrites"]) is int and report["databaseWrites"] == 0)
    require(type(policy) is dict and type(policy.get("settings")) is dict and type(policy["settings"].get("enabled")) is bool)
    require(report["paused"] is (policy["settings"]["enabled"] is False))
    match = "before" if policy == prior["before"] else "after" if policy == prior["after"] else "changed"
    require(report["policyMatch"] == match, "REVIEW_RESOLUTION_POLICY_REPORT_MISMATCH")
    current_time = now or datetime.now(UTC)
    drained = drain.assess(report["drain"], now=current_time)
    require(report["aiDrained"] is drained["drained"] and report["aiBlockers"] == drained["blockers"])
    global_blockers = report["globalBlockers"]
    require(type(global_blockers) is list)
    require(all(type(b) is dict and set(b) == {"kind", "count"} and b["kind"] in idle_keys and
                type(b["count"]) is int and 0 < b["count"] <= 2**53 - 1 for b in global_blockers))
    require(len({b["kind"] for b in global_blockers}) == len(global_blockers))
    require(report["globalIdle"] is (not global_blockers))
    runtime = validate_selection(selection, state, prior)
    compatible, change = compatibility(prior, policy)
    blockers = []
    if report["commit"] != "committed": blockers.append("original-commit-" + report["commit"])
    if compatible != "after":
        blockers.append("committed-policy-now-before" if compatible == "before" and report["commit"] == "committed" else "current-policy-before" if compatible == "before" else change)
    if not report["paused"]: blockers.append("audited-pause-required")
    if not drained["drained"]: blockers.append("ai-not-drained")
    if global_blockers: blockers.append("business-not-idle")
    disposition, target = "hold-for-evidence-resolution", None
    if not blockers:
        target = "after"
        disposition = ("prepare-stopped-runtime-transition" if runtime != target else
                       "prepare-unit-alignment" if selection["alignment"] != "aligned" else "prepare-paused-resume")
    ai_blockers = []
    if protected(policy) is None:
        ai_blockers.append("unsupported-policy-snapshot")
    else:
        allowance = policy["allowance"]
        if allowance["revoked"]: ai_blockers.append("allowance-revoked")
        if timestamp(allowance["expires_at"]) <= current_time: ai_blockers.append("allowance-expired")
        for kind in ("image", "vision"):
            if allowance[kind + "_used"] >= allowance[kind + "_limit"]: ai_blockers.append(kind + "-allowance-exhausted")
        provision = policy["provision"]
        if provision is not None and (provision["revoked_at"] is not None or provision["revocation_ref"] is not None):
            ai_blockers.append("provision-revoked")
    return {"status": "review-policy-resolution-assessed", "priorOperation": digest(prior),
        "evidenceSha256": digest(report), "policySha256": report["policySha256"], "runtimeStateSha256": digest(state),
        "selectionSha256": digest(selection), "observedAt": report["drain"]["observed_at"],
        "commit": report["commit"], "policyCompatibleRuntime": compatible, "policyChange": change,
        "runtimeSelected": runtime, "selectionAlignment": selection["alignment"],
        "disposition": disposition, "proposedRuntime": target, "blockers": blockers, "aiReopenBlockers": ai_blockers,
        "requiresFreshEvidenceBeforeAction": True, "snapshotOnly": True, "currentUsagePreserved": True,
        "policySqlReplayAuthorized": False, "runtimeTransitionAuthorized": False,
        "resumeAuthorized": False, "aiReopenAuthorized": False, "deploymentAuthorized": False,
        "automaticRetry": False, "databaseWrites": 0, "runtimeWrites": 0}
