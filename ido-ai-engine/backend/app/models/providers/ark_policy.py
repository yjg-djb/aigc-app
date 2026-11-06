"""Public Ark policy description shared by runtime and offline allowance preparation."""

import re
from typing import Literal

from app.image_generation.capture import ImageAssetCapture, origin
from app.image_generation.validation import IMAGE_VALIDATION_POLICY, MAX_IMAGE_PIXELS
from app.models.providers.ark_contract import ArkReview
from app.models.providers.ark_review_format import review_format_policy

ARK_ORIGIN = "https://ark.cn-beijing.volces.com/api/v3"
MAX_WIRE_BYTES = 11_900_000
MAX_REQUEST_BYTES = 48_000_000


def image_sequence_options(model: str) -> dict[str, str]:
    # This exact deployed model rejected the sequence field in a real HTTP 400 receipt.
    # Keep the compatibility choice explicit; never retry a paid request with changed fields.
    if model == "doubao-seedream-5-0-pro-260628":
        return {}
    return {"sequential_image_generation": "disabled"}


def ark_policy(
    *,
    image_model: str,
    vision_model: str,
    reference_origins: list[str],
    image_origins: list[str],
    vision_max_output_tokens: int = 4000,
    version: Literal[1, 2, 3, 4, 5, 6] = 3,
) -> dict[str, object]:
    if type(version) is not int or version not in (1, 2, 3, 4, 5, 6):
        raise ValueError("unsupported Ark policy version")
    for model in (image_model, vision_model):
        if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._-]{0,199}", model):
            raise ValueError("explicit Ark model identifiers required")
    if type(vision_max_output_tokens) is not int or not 1 <= vision_max_output_tokens <= 4000:
        raise ValueError("invalid Ark call bounds")
    ImageAssetCapture(reference_origins)
    ImageAssetCapture(image_origins)
    # Preserve v1-v3 hashes. v4 is explicit so existing deployments do not drift.
    policy: dict[str, object] = {
        "adapter": "ark-direct-v1",
        "origin": ARK_ORIGIN,
        "image_model": image_model,
        "vision_model": vision_model,
        "reference_origins": sorted({origin(value) for value in reference_origins}),
        "vision_max_output_tokens": vision_max_output_tokens,
        "image_origins": sorted(origin(value) for value in image_origins),
        "max_request_bytes": MAX_REQUEST_BYTES,
        "max_response_bytes": MAX_WIRE_BYTES,
        "review_schema": ArkReview.model_json_schema(),
        "image_count": 1,
        "watermark": True,
        "thinking": "disabled",
    }
    if version >= 2:
        policy.update(
            adapter="ark-direct-v2",
            image_validation=IMAGE_VALIDATION_POLICY,
            max_image_pixels=MAX_IMAGE_PIXELS,
            image_output_size="exact_request",
        )
    if version >= 3:
        policy.update(
            adapter="ark-direct-v3", image_sequence_options=image_sequence_options(image_model)
        )
    if version == 4:
        policy.update(adapter="ark-direct-v4", review_formats=review_format_policy())
    if version == 5:
        policy.update(
            adapter="ark-direct-v5", review_formats=review_format_policy(include_vehicle=True)
        )
    if version == 6:
        policy.update(
            adapter="ark-direct-v6",
            review_formats=review_format_policy(include_vehicle=True, include_wearable=True),
            max_image_references=7 if image_model == "doubao-seedream-5-0-pro-260628" else 4,
        )
    return policy
