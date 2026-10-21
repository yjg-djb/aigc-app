"""Shared review contract: complete evidence gates delivery; polish remains advice."""

from math import isfinite
from typing import Any

REVIEW_DECISION_POLICY = (
    "Set passed from visible product identity, structure and explicit user requirements only. "
    "Report every applicable hard-evidence field explicitly, and put concrete missing user "
    "requirements or visible violations in their respective lists. Uncertain hard evidence "
    "must not pass. Overall score, aesthetic_coherence and novelty_coherence_score are "
    "advisory quality ratings, not independent rejection thresholds, even when the category "
    "profile lists minimum creative or aesthetic scores. Optional polish belongs only in "
    "recommendations, never in missing_requirements or violations. Do not lower a hard "
    "identity, intent, fidelity or structure assessment solely because an image is less "
    "attractive. Preserve actual low scores rather than inflating them to permit delivery."
)


def require_review_evidence(
    raw: dict[str, Any], *, flags: tuple[str, ...], scores: tuple[str, ...]
) -> None:
    """Reject incomplete/unknown reviews before considering an advisory model verdict."""
    for key in ("reviewed", "passed", *flags):
        if type(raw.get(key)) is not bool:
            raise ValueError("visual review boolean evidence is missing or invalid")
    for key in ("score", "aesthetic_coherence", *scores):
        value = raw.get(key)
        if (
            isinstance(value, bool)
            or not isinstance(value, (int, float))
            or not isfinite(value)
            or not 0 <= value <= 1
        ):
            raise ValueError("visual review score evidence is missing or invalid")
    for key in ("missing_requirements", "violations"):
        value = raw.get(key)
        if not isinstance(value, list) or any(not isinstance(item, str) for item in value):
            raise ValueError("visual review requirement evidence is missing or invalid")
    if raw.get("unavailable_reason"):
        raise ValueError("visual review is unavailable")


def review_rationale(raw: dict[str, Any]) -> str:
    """Keep the raw model verdict auditable within the existing rationale DTO field."""
    verdict = "true" if raw["passed"] is True else "false"
    audit = f"\n[delivery_policy_audit: raw_model_passed={verdict}]"
    # The existing persisted DTO allows 2,000 characters. Reserve the audit suffix
    # without adding fields that an older extra=forbid consumer would reject.
    rationale = str(raw.get("rationale", ""))
    return rationale[: 2000 - len(audit)] + audit
