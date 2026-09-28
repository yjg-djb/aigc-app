"""Strict read-only drain evidence. A zero snapshot is not deployment authorization."""

from datetime import UTC, datetime

COUNTERS = frozenset({
    "modelUnresolved", "reservedCredits", "agentActive", "apiActive", "creativeSubmissionUnknown", "displaySubmissionUnknown",
    "designerActive", "designerOutcomeUnknown", "designerPendingIntents",
    "privatePublicationPending", "displayPublicationPending", "creativeMetadataPending",
})


def assess(snapshot, *, now=None):
    invalid = ValueError("REVIEW_DRAIN_EVIDENCE_INVALID")
    if type(snapshot) is not dict or set(snapshot) != {"protocol_version", "observed_at", "counters"}:
        raise invalid
    if type(snapshot["protocol_version"]) is not int or snapshot["protocol_version"] != 1:
        raise invalid
    counts = snapshot["counters"]
    if type(counts) is not dict or set(counts) != COUNTERS:
        raise invalid
    if any(type(value) is not int or not 0 <= value <= 2**53 - 1 for value in counts.values()):
        raise invalid
    try:
        observed = datetime.fromisoformat(snapshot["observed_at"])
        if observed.utcoffset() is None or observed.utcoffset().total_seconds() != 0:
            raise invalid
        age = ((now or datetime.now(UTC)) - observed).total_seconds()
    except (TypeError, ValueError, OverflowError):
        raise invalid from None
    if not 0 <= age <= 30:
        raise ValueError("REVIEW_DRAIN_EVIDENCE_STALE")
    blockers = [{"kind": key, "count": counts[key]} for key in sorted(COUNTERS) if counts[key]]
    return {"drained": not blockers, "blockers": blockers,
            "scope": "snapshot_only", "deploymentAuthorized": False}


def require_drained(snapshot):
    result = assess(snapshot)
    if not result["drained"]:
        raise ValueError("REVIEW_SWITCH_NOT_DRAINED")
    return result
