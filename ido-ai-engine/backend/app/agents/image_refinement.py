"""Reference roles for repairs of a captured candidate from the current execution."""

from __future__ import annotations

from typing import TYPE_CHECKING

from app.models.gateway import ModelInvocationError
from app.schemas.image_generation import ImageAgentInput, ImagePrompt

if TYPE_CHECKING:
    from app.image_generation.capture import CapturedImage

# The deployed image provider accepts at most four input images.
MAX_IMAGE_REFERENCES = 4


def original_references(agent_input: ImageAgentInput) -> list[str]:
    return list(
        dict.fromkeys(
            [
                *[str(url) for url in agent_input.design_brief.reference_urls],
                *agent_input.reference_images,
            ]
        )
    )


def require_refinement_source(
    agent_input: ImageAgentInput, source: CapturedImage | None
) -> CapturedImage:
    if source is None:
        raise ModelInvocationError(
            "Refinement requires captured candidate pixels",
            code="IMAGE_REFINEMENT_SOURCE_UNAVAILABLE",
        )
    if len(original_references(agent_input)) >= MAX_IMAGE_REFERENCES:
        raise ModelInvocationError(
            "Refinement cannot retain every original reference within the image limit",
            code="IMAGE_REFINEMENT_REFERENCE_LIMIT",
        )
    return source


async def refinement_request(
    agent_input: ImageAgentInput, prompt: ImagePrompt, source: CapturedImage
) -> tuple[str, list[str]]:
    # Only validated inline pixels may cross into the reference channel. Never grant
    # generated remote URLs the allowlist privileges of merchant/user references.
    from app.image_generation.capture import ImageAssetCapture, ImageCaptureError

    require_refinement_source(agent_input, source)
    if not source.review_image.url.startswith("data:"):
        raise ModelInvocationError(
            "Refinement requires inline candidate pixels",
            code="IMAGE_REFINEMENT_SOURCE_UNAVAILABLE",
        )
    try:
        captured = await ImageAssetCapture([]).capture(source.review_image)
    except ImageCaptureError as exc:
        raise ModelInvocationError(
            "Refinement candidate pixels are invalid", code="IMAGE_CONTENT_INVALID"
        ) from exc
    if (
        captured.content_sha256 != source.content_sha256
        or captured.byte_length != source.byte_length
    ):
        raise ModelInvocationError(
            "Refinement candidate evidence changed", code="IMAGE_CONTENT_INVALID"
        )
    references = original_references(agent_input)
    candidate_index = len(references) + 1
    original_role = (
        f"Images 1 through {len(references)} remain the original source/template references. "
        "They remain authoritative for product identity and the locked source structure. "
        if references
        else "There are no original source images; follow the complete original design brief. "
    )
    roles = (
        "\n\nREFINEMENT IMAGE ROLES (one-based image order): "
        + original_role
        + f"Image {candidate_index} is the previous generated candidate for this exact output. "
        "Edit that candidate to apply the mandatory corrections; preserve its already correct "
        "details. It is not a replacement template and is not evidence that an incorrect detail "
        "is required. All original user requirements and exact requested lettering still apply."
    )
    return prompt.prompt + roles, [*references, captured.review_image.url]
