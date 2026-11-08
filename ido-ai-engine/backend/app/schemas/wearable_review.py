"""Evidence requirements for a wearable view, separate from legacy review contracts."""

from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.wearable_display import WearableDisplayInput, WearableSlot


class WearableItemEvidence(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)

    item_id: UUID
    slot: WearableSlot
    present: bool
    correct_placement: bool
    evidence_sufficient: bool
    design_preserved: bool
    fidelity_score: float = Field(ge=0, le=1, allow_inf_nan=False)

    @field_validator("item_id", mode="before")
    @classmethod
    def canonical_item_id(cls, value: object) -> object:
        if isinstance(value, str):
            parsed = UUID(value)
            if str(parsed) != value:
                raise ValueError("canonical item ID required")
            return parsed
        return value


class WearableViewReview(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)

    view: Literal["overall", "hand", "ear", "neck"]
    subject_evidence_sufficient: bool
    subject_consistent: bool
    anchor_evidence_sufficient: bool
    anchor_consistent: bool
    items: tuple[WearableItemEvidence, ...] = Field(min_length=1, max_length=6)

    @field_validator("items", mode="before")
    @classmethod
    def freeze_json_items(cls, value: object) -> object:
        return tuple(value) if isinstance(value, list) else value


def wearable_review_violations(
    request: WearableDisplayInput, review: WearableViewReview, minimum_fidelity: float = 0.80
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
             and item.design_preserved and item.fidelity_score >= minimum_fidelity)
        for item in review.items
    ):
        errors.append("item_unverified")
    return tuple(errors)
