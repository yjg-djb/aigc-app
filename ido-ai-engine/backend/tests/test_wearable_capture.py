from hashlib import sha256
from uuid import uuid4

import httpx
import pytest

from app.agents.wearable_capture import capture_wearable
from app.image_generation.capture import ImageAssetCapture, ImageCaptureError
from app.schemas.wearable_display import WearableDisplayInput
from tests.image_fixtures import png_bytes

PNG = png_bytes("wearable-snapshot", 128, 128)


def reference(name: str) -> dict[str, str]:
    return {
        "url": f"https://assets.example/{name}.png",
        "mime_type": "image/png",
        "content_sha256": sha256(PNG).hexdigest(),
    }


def request() -> WearableDisplayInput:
    return WearableDisplayInput.model_validate({
        "contract_version": "wearable_display_v1", "person": reference("person"),
        "items": [{"item_id": str(uuid4()), "slot": "top", "image": reference("top")},
                  {"item_id": str(uuid4()), "slot": "hand", "image": reference("ring")}],
        "view": "hand", "overall_anchor": reference("overall"), "scene": "自然光",
    })


@pytest.mark.asyncio
async def test_freezes_every_reference_and_keeps_original_unchanged() -> None:
    seen: list[str] = []

    def send(value: httpx.Request) -> httpx.Response:
        seen.append(value.url.path)
        return httpx.Response(200, content=PNG, headers={"content-type": "image/png"})

    original = request()
    frozen = await capture_wearable(
        original, ImageAssetCapture(["https://assets.example"], transport=httpx.MockTransport(send))
    )
    assert seen == ["/person.png", "/top.png", "/ring.png", "/overall.png"]
    assert frozen.person.url.startswith("data:image/png;base64,")
    assert all(item.image.url.startswith("data:image/png;base64,") for item in frozen.items)
    assert frozen.overall_anchor is not None
    assert frozen.overall_anchor.url.startswith("data:image/png;base64,")
    assert original.person.url == "https://assets.example/person.png"


@pytest.mark.asyncio
async def test_changed_or_untrusted_bytes_fail_before_generation() -> None:
    def send(value: httpx.Request) -> httpx.Response:
        del value
        return httpx.Response(200, content=PNG, headers={"content-type": "image/png"})

    original = request()
    wrong = original.person.model_copy(update={"content_sha256": "a" * 64})
    with pytest.raises(ImageCaptureError):
        await capture_wearable(
            original.model_copy(update={"person": wrong}),
            ImageAssetCapture(["https://assets.example"], transport=httpx.MockTransport(send)),
        )
    with pytest.raises(ImageCaptureError):
        await capture_wearable(original, ImageAssetCapture([]))
