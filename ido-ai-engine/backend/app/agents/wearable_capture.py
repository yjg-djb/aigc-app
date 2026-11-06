"""Freeze server-authorized wearable references before any model invocation."""

from app.image_generation.capture import ImageAssetCapture, ImageCaptureError
from app.schemas.image_generation import ImageAsset
from app.schemas.wearable_display import (
    MAX_WEARABLE_REFERENCE_BYTES,
    WearableDisplayInput,
    WearableImage,
)


async def capture_wearable(
    request: WearableDisplayInput, capture: ImageAssetCapture
) -> WearableDisplayInput:
    request = request.model_copy(deep=True)
    total = 0

    async def freeze(image: WearableImage) -> WearableImage:
        nonlocal total
        captured = await capture.capture(ImageAsset(
            url=image.url,
            mime_type=image.mime_type,
            content_sha256=image.content_sha256,
            provider="resolved-reference",
            model="wearable-input",
        ))
        total += captured.byte_length
        if total > MAX_WEARABLE_REFERENCE_BYTES:
            raise ImageCaptureError("wearable references exceed aggregate byte limit")
        return image.model_copy(update={"url": captured.review_image.url})

    person = await freeze(request.person)
    items = []
    for item in request.items:
        items.append(item.model_copy(update={"image": await freeze(item.image)}))
    anchor = await freeze(request.overall_anchor) if request.overall_anchor else None
    return request.model_copy(
        update={"person": person, "items": tuple(items), "overall_anchor": anchor}
    )
