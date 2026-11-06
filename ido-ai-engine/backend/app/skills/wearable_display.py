"""Build distinct overall and jewelry-wearing views from authorized references."""

from app.schemas.presentation import (
    DesignAssetInput,
    PresentationAssetKind,
    PresentationOptions,
    PresentationPlan,
    PresentationPrompt,
)
from app.schemas.wearable_display import WearableDisplayInput
from app.skills.presentation import PresentationSkillInput, _fidelity_context

_FRAMING = {
    "hand": "Show a natural hand and the selected ring at a clearly inspectable scale.",
    "ear": "Show the person's ear and selected earrings at a clearly inspectable scale.",
    "neck": "Show the person's neck, chain and pendant at a clearly inspectable scale.",
}


def wearable_prompt(
    value: WearableDisplayInput, plan: PresentationPlan | None = None
) -> PresentationPrompt:
    references: list[str] = []
    directions: list[str] = []
    if value.overall_anchor is not None:
        references.append(value.overall_anchor.url)
        directions.append(
            "Reference 1 is the accepted overall result. Preserve the same person, outfit, "
            "lighting and visible styling while changing only the camera to a close view."
        )
    references.append(value.person.url)
    directions.append(
        f"Reference {len(references)} is the selected person. Preserve their visible identity "
        "and appearance; do not invent another person."
    )
    selected = (
        value.items
        if value.view == "overall"
        else [item for item in value.items if item.slot == value.view]
    )
    for item in selected:
        references.append(item.image.url)
        directions.append(
            f"Reference {len(references)} is item {item.item_id}, worn at {item.slot}. "
            "Preserve its design, color, material, shape, existing engraving or graphics, "
            "and correct wearing position."
        )
        if item.design_brief is not None:
            if plan is None:
                raise ValueError("a wearable plan is required for locked product requirements")
            directions.append(_fidelity_context(PresentationSkillInput(
                design_asset=DesignAssetInput(url=item.image.url, mime_type=item.image.mime_type),
                design_brief=item.design_brief,
                options=PresentationOptions(scene_description=value.scene),
                design_summary=item.design_brief.creative_direction or item.design_brief.title,
                plan=plan,
            )))
    framing = (
        "Show one coherent full-body outfit with each selected item on the correct body area. "
        "Jewelry may be small in the overall view; do not use a collage or invented detail."
        if value.view == "overall" else _FRAMING[value.view]
    )
    return PresentationPrompt(
        kind=PresentationAssetKind.MODEL_DISPLAY,
        prompt=(
            f"Create one photorealistic wearing image. {framing} "
            + " ".join(directions)
            + f" Scene: {value.scene}. Preserve any lettering already on the product. "
            "Do not add unrequested products, branding or overlaid text."
        ),
        negative_prompt=(
            "different person, wrong wearing area, omitted item, changed jewelry, changed outfit, "
            "duplicated products, malformed anatomy, collage, unrequested text"
        ),
        reference_urls=references,
        width=1024,
        height=1536 if value.view == "overall" else 1024,
    )
