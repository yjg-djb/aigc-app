"""Carry each selected product's established quality policy into wearable display."""

from app.schemas.creative import ProductRiskTier
from app.schemas.wearable_display import WearableDisplayInput


def wearable_quality(
    request: WearableDisplayInput, fidelity: float, aesthetic: float
) -> tuple[float, float, bool]:
    extra_refine = False
    for item in request.items:
        capability = item.design_brief.category_capability if item.design_brief else None
        if capability is None:
            continue
        contract = capability.professional_contract
        extra_refine = extra_refine or (
            contract.risk_tier is ProductRiskTier.HIGH_SAFETY
            or contract.review.min_presentation_fidelity >= 0.95
        )
        if contract.presentation.profile_id:
            fidelity = max(fidelity, contract.review.min_presentation_fidelity)
            aesthetic = max(aesthetic, contract.review.min_aesthetic_score)
    return fidelity, aesthetic, extra_refine
