"""Bound and freeze a complete outfit before any model invocation."""

from uuid import UUID

from app.image_generation.capture import ImageAssetCapture, ImageCaptureError
from app.models.stage_progress import measure_asset_stage
from app.schemas.creative import ProductRiskTier
from app.schemas.image_generation import ImageAsset
from app.schemas.presentation import (
    PresentationAgentInput,
    PresentationAssetKind,
    PresentationPlan,
    PresentationPrompt,
    TryOnInput,
)
from app.schemas.try_on_review import TryOnVisualReview
from app.skills.presentation import (
    PRESENTATION_COPY_EXCLUSIONS,
    PRODUCT_LETTERING_POLICY,
    PresentationSkillInput,
    _fidelity_context,
)

# Reserve space for an 8 MiB candidate plus JSON within the existing 48 MB vision wire limit.
MAX_TRY_ON_REFERENCE_BYTES = 24 * 1024 * 1024


def try_on_quality(
    value: TryOnInput, fidelity: float, aesthetic: float
) -> tuple[float, float, bool]:
    extra_refine = False
    for item in value.garments:
        capability = item.design_brief.category_capability if item.design_brief else None
        if capability is not None:
            contract = capability.professional_contract
            extra_refine = extra_refine or (
                contract.risk_tier is ProductRiskTier.HIGH_SAFETY
                or contract.review.min_presentation_fidelity >= 0.95
            )
            if contract.presentation.profile_id:
                fidelity = max(fidelity, contract.review.min_presentation_fidelity)
                aesthetic = max(aesthetic, contract.review.min_aesthetic_score)
    return fidelity, aesthetic, extra_refine


async def capture_try_on(
    value: TryOnInput, capture: ImageAssetCapture, *, task_id: UUID | None = None,
) -> TryOnInput:
    frozen = value.model_copy(deep=True)
    total_bytes = 0
    for index, item in enumerate([frozen.person, *frozen.garments]):
        async with measure_asset_stage(
            task_id, "selected_person" if index == 0 else "garment",
            asset_index=0 if index == 0 else index - 1,
        ):
            image = await capture.capture(
                ImageAsset(
                    url=item.asset.url,
                    mime_type=item.asset.mime_type,
                    content_sha256=item.content_sha256,
                    provider="resolved-reference",
                    model="input",
                )
            )
        total_bytes += image.byte_length
        if total_bytes > MAX_TRY_ON_REFERENCE_BYTES:
            raise ImageCaptureError("try-on references exceed aggregate byte limit")
        item.asset = item.asset.model_copy(update={"url": image.review_image.url})
    return frozen


def try_on_plan(value: PresentationAgentInput, minimum: float) -> PresentationPlan:
    return PresentationPlan(
        product_family="apparel",
        output_kinds=[PresentationAssetKind.MODEL_DISPLAY],
        primary_kind=PresentationAssetKind.MODEL_DISPLAY,
        required_views=["one person with every selected garment sufficiently visible"],
        min_product_fidelity=minimum,
        scene_direction=value.options.scene_description,
        model_display_direction="Show the supplied person wearing the complete selected outfit.",
        poster_direction="No poster output is requested.",
        fidelity_rules=["Preserve every selected garment and the supplied person's appearance."],
    )


def try_on_prompt(value: PresentationAgentInput, plan: PresentationPlan) -> PresentationPrompt:
    assert value.try_on is not None
    outfit = value.try_on
    references = [outfit.person.asset.url]
    sections = [
        "Create exactly one photorealistic try-on image: the same single person from reference 1 "
        "wearing ALL selected garments together. Reference 1 controls only the person's visible "
        "appearance, body proportions and identity; do not retain its original clothes where a "
        "selected garment replaces that slot. Keep the supplied person, not a generic model.",
        "Each following reference is a DIFFERENT selected item, except that alternate views "
        "within that reference depict the SAME garment. Never omit, duplicate, blend or swap "
        "garments. Apply outerwear over the selected top, and bottoms on the lower body. "
        "Show enough of EVERY selected garment to verify its design; include the legs when "
        "bottoms or a one-piece are selected. Natural occlusion may hide minor details but "
        "cannot hide an entire selected garment. Do not create a collage or comparison board.",
        PRODUCT_LETTERING_POLICY,
        f"Scene: {value.options.scene_description}",
    ]
    if outfit.contract_version == "try_on_v2":
        sections.append(
            "Full-body framing is mandatory: show the complete head and both feet inside the "
            "image with margin. An outerwear_bottom item is TWO SEPARATE matching garments "
            "in ONE reference: a jacket and trousers, not a jumpsuit or alternate views of "
            "one garment. Wear both together and preserve each component independently."
        )
    for index, garment in enumerate(outfit.garments, 2):
        references.append(garment.asset.url)
        sections.append(
            f"Reference {index}: item_id={garment.item_id}, slot={garment.slot}, "
            f"content_sha256={garment.content_sha256}. Preserve its exact visible silhouette, "
            "color, fabric, construction, graphics, pattern placement and proportions."
        )
        sections.append(
            _fidelity_context(
                PresentationSkillInput(
                    design_asset=garment.asset,
                    design_brief=garment.design_brief,
                    options=value.options,
                    design_summary=garment.asset.description or "exact garment",
                    plan=plan,
                )
            )
        )
    return PresentationPrompt(
        kind=PresentationAssetKind.MODEL_DISPLAY,
        prompt="\n".join(sections),
        negative_prompt="different person, multiple people, missing garment, duplicate garment, "
        "swapped patterns, redesigned clothes, cropped-out selected garment, broken anatomy, "
        f"collage, contact sheet, {PRESENTATION_COPY_EXCLUSIONS}",
        reference_urls=references,
        width=1024,
        height=1536,
    )


def try_on_violations(
    review: TryOnVisualReview,
    source: TryOnInput,
    minimum_fidelity: float,
) -> list[str]:
    errors: list[str] = []
    if source.contract_version == "try_on_v2" and (
        not review.head_fully_visible or not review.feet_fully_visible
    ):
        errors.append("the complete head and both feet must be visible within the frame")
    if (
        review.person_count != 1
        or not review.same_person
        or not review.person_reference_sufficient
        or review.person_consistency_score < minimum_fidelity
    ):
        errors.append("supplied person must be the single visible person with sufficient evidence")
    expected = {str(item.item_id): item for item in source.garments}
    found = {item.item_id: item for item in review.garments}
    if len(found) != len(review.garments) or set(found) != set(expected):
        errors.append("review must cover every selected garment exactly once")
    for key, garment in expected.items():
        item = found.get(key)
        if item is None or (
            item.slot != garment.slot
            or not item.present
            or not item.correct_slot
            or not item.sufficiently_visible
            or not item.design_preserved
            or item.fidelity_score < minimum_fidelity
        ):
            errors.append(f"selected garment {key} is missing, insufficiently visible or changed")
        if garment.slot == "outerwear_bottom":
            components = item.components if item else []
            if (
                len(components) != 2
                or {part.slot for part in components} != {"outerwear", "bottom"}
                or any(
                    not part.present
                    or not part.correct_slot
                    or not part.sufficiently_visible
                    or not part.design_preserved
                    or part.fidelity_score < minimum_fidelity
                    for part in components
                )
            ):
                errors.append(
                    f"two-piece item {key} requires independent jacket and trousers evidence"
                )
    return errors
