import base64
from hashlib import sha256
from uuid import uuid4

import httpx
import pytest

from app.agents.context import AgentContext
from app.image_generation.capture import MAX_IMAGE_BYTES, ImageAssetCapture, ImageCaptureError
from app.schemas.image_generation import ImageAgentInput, ImageAsset, VisualDesignReview
from tests.image_fixtures import png_bytes
from tests.test_asset_reviews_and_versions import ReviewedBatchAgent, render

PNG = png_bytes("capture", 1024, 1024)


def asset(url: str = "https://synthetic.invalid/image.png") -> ImageAsset:
    return ImageAsset(asset_id=uuid4(), url=url, provider="synthetic", model="offline")


@pytest.mark.asyncio
async def test_capture_binds_review_to_exact_bytes_without_forwarding_credentials() -> None:
    requests: list[httpx.Request] = []

    async def send(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return httpx.Response(200, content=PNG, headers={"content-type": "image/png"})

    capture = ImageAssetCapture(["https://synthetic.invalid"], transport=httpx.MockTransport(send))
    result = await capture.capture(asset())
    assert result.content_sha256 == sha256(PNG).hexdigest()
    assert result.byte_length == len(PNG)
    assert (result.review_image.width, result.review_image.height) == (1024, 1024)
    assert result.review_image.url == "data:image/png;base64," + base64.b64encode(PNG).decode()
    assert "authorization" not in requests[0].headers


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "url",
    [
        "http://synthetic.invalid/image",
        "https://foreign.invalid/image",
        "https://secret@synthetic.invalid/image",
    ],
)
async def test_unapproved_sources_never_reach_transport(url: str) -> None:
    def send(request: httpx.Request) -> httpx.Response:
        raise AssertionError("unexpected network request")

    capture = ImageAssetCapture(["https://synthetic.invalid"], transport=httpx.MockTransport(send))
    with pytest.raises(ImageCaptureError):
        await capture.capture(asset(url))


@pytest.mark.asyncio
@pytest.mark.parametrize("fault", ["redirect", "mime", "oversize", "signature"])
async def test_bad_downloads_are_not_reviewed(fault: str) -> None:
    def send(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            302 if fault == "redirect" else 200,
            content=b"bad" if fault == "signature" else PNG,
            headers={
                "content-type": "text/html" if fault == "mime" else "image/png",
                "content-length": str(MAX_IMAGE_BYTES + 1 if fault == "oversize" else len(PNG)),
                "location": "https://foreign.invalid/image",
            },
        )

    capture = ImageAssetCapture(["https://synthetic.invalid"], transport=httpx.MockTransport(send))
    with pytest.raises(ImageCaptureError):
        await capture.capture(asset())


@pytest.mark.asyncio
async def test_inline_capture_requires_valid_base64_and_matching_mime() -> None:
    capture = ImageAssetCapture([])
    for url in ["data:image/jpeg;base64,AAAA", "data:image/png;base64,@@@"]:
        with pytest.raises(ImageCaptureError):
            await capture.capture(asset(url))
    result = await capture.capture(asset("data:image/png;base64," + base64.b64encode(PNG).decode()))
    assert result.content_sha256 == sha256(PNG).hexdigest()


class ByteReviewedAgent(ReviewedBatchAgent):
    async def _review(
        self,
        *,
        image: ImageAsset | None,
        agent_input: ImageAgentInput,
        context: AgentContext,
        generation_variant: str = "initial",
        asset_index: int = 0,
        composition_receipt: object = None,
    ) -> VisualDesignReview:
        assert image is not None
        assert image.url == "data:image/png;base64," + base64.b64encode(PNG).decode()
        assert image.content_sha256 == sha256(PNG).hexdigest()
        self.visited.append(image.url)
        return VisualDesignReview(
            reviewed=True,
            passed=True,
            score=0.9,
            core_intent_preserved=True,
            product_structure_valid=True,
            aesthetic_coherence=0.9,
            hard_constraints_satisfied=True,
            concept_translation_valid=True,
        )


@pytest.mark.asyncio
async def test_image_agent_records_reviewed_pixel_digest_but_keeps_source_reference() -> None:
    capture = ImageAssetCapture(
        ["https://synthetic.invalid"],
        transport=httpx.MockTransport(
            lambda request: httpx.Response(200, content=PNG, headers={"content-type": "image/png"})
        ),
    )
    agent = ByteReviewedAgent()
    agent._asset_capture = capture
    output = await render(agent)
    assert len(agent.visited) == 2
    for image, review in zip(output.images, output.asset_reviews, strict=True):
        assert image.url.startswith("https://synthetic.invalid/")
        assert image.content_sha256 == review.content_sha256 == sha256(PNG).hexdigest()
        assert image.byte_length == len(PNG)
