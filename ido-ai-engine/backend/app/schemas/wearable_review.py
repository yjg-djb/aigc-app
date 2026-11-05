"""Evidence requirements for a wearable view, separate from legacy review contracts."""

from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.wearable_display import WearableDisplayInput, WearableSlot


class WearableItemEvidence(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)

    item_id: UUID
    slot: WearableSlot
    present: bool
    correct_placement: bool
    evidence_sufficient: bool
    design_preserved: bool


class WearableViewReview(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)

    view: Literal["overall", "hand", "ear", "neck"]
    subject_evidence_sufficient: bool
    subject_consistent: bool
    anchor_evidence_sufficient: bool
    anchor_consistent: bool
    items: tuple[WearableItemEvidence, ...] = Field(min_length=1, max_length=6)


def wearable_review_violations(
    request: WearableDisplayInput, review: WearableViewReview
) -> tuple[str, ...]:
    """Fail closed on missing, duplicate, mismatched, or unobservable evidence."""
    errors: list[str] = []
    if review.view != request.view:
        errors.append("view_mismatch")
    if not review.subject_evidence_sufficient or not review.subject_consistent:
        errors.append("subject_unverified")
    if request.overall_anchor is not None and (
        not review.anchor_evidence_sufficient or not review.anchor_consistent
    ):
        errors.append("overall_anchor_unverified")
    expected = {
        item.item_id: item.slot
        for item in request.items
        if request.view == "overall" or item.slot == request.view
    }
    received = {item.item_id: item.slot for item in review.items}
    if len(received) != len(review.items) or received != expected:
        errors.append("item_evidence_mismatch")
    if any(
        not (item.present and item.correct_placement and item.evidence_sufficient
             and item.design_preserved)
        for item in review.items
    ):
        errors.append("item_unverified")
    return tuple(errors)
