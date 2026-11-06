from app.schemas.wearable_display import WearableDisplayInput
from app.schemas.wearable_review import (
    WearableItemEvidence,
    WearableViewReview,
    wearable_review_violations,
)
from tests.test_wearable_display_contract import body


def evidence(request: WearableDisplayInput) -> tuple[WearableItemEvidence, ...]:
    return tuple(
        WearableItemEvidence(
            item_id=item.item_id,
            slot=item.slot,
            present=True,
            correct_placement=True,
            evidence_sufficient=True,
            design_preserved=True,
            fidelity_score=0.95,
        )
        for item in request.items
        if request.view == "overall" or item.slot == request.view
    )


def review(request: WearableDisplayInput) -> WearableViewReview:
    return WearableViewReview(
        view=request.view,
        subject_evidence_sufficient=True,
        subject_consistent=True,
        anchor_evidence_sufficient=True,
        anchor_consistent=True,
        items=evidence(request),
    )


def test_detail_requires_anchor_and_exact_item_evidence() -> None:
    request = WearableDisplayInput.model_validate(body(["top", "hand", "ear"], "hand", True))
    valid = review(request)
    assert wearable_review_violations(request, valid) == ()
    assert wearable_review_violations(
        request, valid.model_copy(update={"anchor_consistent": False})
    ) == ("overall_anchor_unverified",)
    assert wearable_review_violations(
        request, valid.model_copy(update={"items": evidence(request) * 2})
    ) == ("item_evidence_mismatch",)


def test_unobservable_or_changed_product_never_passes() -> None:
    request = WearableDisplayInput.model_validate(body(["top", "hand"], "overall"))
    valid = review(request)
    altered = valid.items[1].model_copy(update={"evidence_sufficient": False})
    assert wearable_review_violations(
        request, valid.model_copy(update={"items": (valid.items[0], altered)})
    ) == ("item_unverified",)
    assert wearable_review_violations(
        request, valid.model_copy(update={"subject_consistent": False})
    ) == ("subject_unverified",)
