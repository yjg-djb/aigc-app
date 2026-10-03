"""Real agents/provider parsing, synthetic HTTP and journal; no paid calls."""

import asyncio
import json
from collections import Counter
from hashlib import sha256
from unittest.mock import AsyncMock
from uuid import uuid4

import httpx
import pytest

from app.agents.context import AgentContext
from app.agents.image import ImageAgent
from app.agents.presentation import PresentationAgent
from app.image_generation import capture as capture_module
from app.image_generation.capture import (
    ImageAssetCapture,
    ImageCaptureError,
    generated_image_handoff,
)
from app.models.gateway import ModelGateway, model_failure_details
from app.models.invocations import ModelClaim, PostgresModelJournal
from app.models.providers.ark import ArkModelProvider, ArkProviderError
from app.models.types import ModelCapability, ModelRequest
from app.schemas.creative import DesignBrief
from app.schemas.image_generation import ImageAgentOutput
from app.schemas.presentation import PresentationAgentOutput
from tests.ark_fixture import ArkFixture
from tests.image_fixtures import png_bytes
from tests.test_presentation_capture import context as presentation_context


def request() -> ModelRequest:
    return ModelRequest(
        capability=ModelCapability.IMAGE,
        prompt="blue jacket",
        parameters={"count": 1, "width": 1024, "height": 1024},
        metadata={
            "task_id": str(uuid4()),
            "user_id": str(uuid4()),
            "project_id": str(uuid4()),
            "asset_kind": "design",
            "asset_index": "0",
            "generation_variant": "initial",
        },
    )


class DownloadTrackingFixture(ArkFixture):
    def __init__(self) -> None:
        super().__init__()
        self.downloads: list[str] = []

    async def handle(self, req: httpx.Request) -> httpx.Response:
        if req.method == "GET":
            self.downloads.append(str(req.url))
        response = await super().handle(req)
        if req.url.path.endswith("/chat/completions"):
            body = json.loads(req.content)
            system = body["messages"][0]["content"]
            data = response.json()
            message = data["choices"][0]["message"]
            review = json.loads(message["content"])
            if "unverified_details" in system:
                review["unverified_details"] = []
            if "person_consistency_score" in system:
                review.update(
                    same_person=True,
                    person_reference_sufficient=True,
                    person_count=1,
                    person_consistency_score=0.96,
                )
            message["content"] = json.dumps(review)
            return httpx.Response(200, json=data)
        return response


def provider(fixture: ArkFixture) -> tuple[ArkModelProvider, AsyncMock]:
    journal = AsyncMock(spec=PostgresModelJournal)
    journal.claim.side_effect = lambda *_: ModelClaim("a" * 64, "b" * 64, uuid4())
    return ArkModelProvider(
        api_key="synthetic-ark-key",
        image_model="synthetic-image-model",
        vision_model="synthetic-vision-model",
        reference_origins=["https://assets.example"],
        image_origins=["https://assets.example"],
        journal=journal,
        transport=httpx.MockTransport(fixture.handle),
    ), journal


@pytest.mark.parametrize("kind", ["image", "image-refine", "presentation"])
async def test_agents_download_each_generated_image_once_and_keep_receipts_small(kind: str) -> None:
    fixture = DownloadTrackingFixture()
    fixture.fail_reviews = 1 if kind == "image-refine" else 0
    api, journal = provider(fixture)
    gateway = ModelGateway(
        {api.provider_id: api}, {cap: api.provider_id for cap in api.capabilities}
    )
    capture = ImageAssetCapture(
        ["https://assets.example"], transport=httpx.MockTransport(fixture.handle)
    )
    if kind.startswith("image"):
        ctx = AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="image",
            input={
                "design_brief": DesignBrief(
                    title="Ski", user_request="Blue ski apparel"
                ).model_dump(mode="json"),
                "count": 1,
                "max_auto_refine": 1 if kind == "image-refine" else 0,
            },
        )
        result = ImageAgentOutput.model_validate(
            (await ImageAgent(gateway, asset_capture=capture).execute(ctx)).output
        )
        assets, reviews = result.images, result.asset_reviews
        assert result.visual_review.passed
    else:
        output = PresentationAgentOutput.model_validate(
            (
                await PresentationAgent(
                    gateway, asset_capture=capture, reference_capture=capture
                ).execute(presentation_context())
            ).output
        )
        assets, reviews = output.generated_assets, output.reviews
        assert all(review.passed for review in reviews)
    counts = Counter(fixture.downloads)
    assert len(fixture.images) == len(fixture.visions)
    assert len(fixture.images) == len(assets) + (1 if kind == "image-refine" else 0)
    if kind == "image-refine":
        assert result.auto_refine_count == 1
        previous_pixels = json.loads(fixture.visions[0].content)["messages"][1]["content"][1]
        repair_body = json.loads(fixture.images[1].content)
        assert repair_body["image"][-1] == previous_pixels["image_url"]["url"]
        assert len(fixture.downloads) == 2 and all(value == 1 for value in counts.values())
        assert "data:image/" not in result.model_dump_json()
    assert all(counts[asset.url] == 1 for asset in assets)
    for asset, review in zip(assets, reviews, strict=True):
        assert asset.url.startswith("https://")
        assert asset.content_sha256 == review.content_sha256
        assert review.reference_sha256 == sha256(asset.url.encode()).hexdigest()
    for completion in journal.complete.call_args_list:
        assert "data:image/" not in completion.args[1].model_dump_json()


@pytest.mark.parametrize("change", ["new_scope", "one_use", "expired", "digest", "dimensions"])
async def test_handoff_never_authorizes_changed_or_expired_receipt(
    change: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    clock = [0.0]
    monkeypatch.setattr(capture_module, "monotonic", lambda: clock[0])
    downloads = []

    def send(req: httpx.Request) -> httpx.Response:
        data = png_bytes("original" if not downloads else "changed", 256, 256)
        downloads.append(req)
        return httpx.Response(200, content=data, headers={"content-type": "image/png"})

    capture = ImageAssetCapture(["https://assets.example"], transport=httpx.MockTransport(send))
    with generated_image_handoff():
        captured = await capture.capture_generated_remote(
            "https://assets.example/result.png",
            provider="synthetic",
            model="image",
            width=256,
            height=256,
        )
        receipt = captured.review_image.model_copy(
            update={"url": "https://assets.example/result.png"}
        )
        if change == "one_use":
            assert (await capture.capture(receipt)).content_sha256 == captured.content_sha256
        elif change == "expired":
            clock[0] = capture_module.HANDOFF_SECONDS + 1
        elif change == "digest":
            receipt = receipt.model_copy(update={"content_sha256": "0" * 64})
        elif change == "dimensions":
            receipt = receipt.model_copy(update={"width": 512})
        if change != "new_scope":
            with pytest.raises(ImageCaptureError, match="differ"):
                await capture.capture(receipt)
    if change == "new_scope":
        with generated_image_handoff(), pytest.raises(ImageCaptureError, match="differ"):
            await capture.capture(receipt)
    assert len(downloads) == 2


async def test_consumer_origin_policy_is_rechecked_before_handoff() -> None:
    capture = ImageAssetCapture(
        ["https://assets.example"],
        transport=httpx.MockTransport(
            lambda _: httpx.Response(
                200,
                content=png_bytes("original", 256, 256),
                headers={"content-type": "image/png"},
            )
        ),
    )
    with generated_image_handoff():
        captured = await capture.capture_generated_remote(
            "https://assets.example/result.png",
            provider="synthetic",
            model="image",
            width=256,
            height=256,
        )
        receipt = captured.review_image.model_copy(
            update={"url": "https://assets.example/result.png"}
        )
        with pytest.raises(ImageCaptureError, match="origin"):
            await ImageAssetCapture([]).capture(receipt)


async def test_concurrent_executions_never_share_pixels_even_for_same_url() -> None:
    downloads = []
    ready = asyncio.Event()

    def send(req: httpx.Request) -> httpx.Response:
        downloads.append(req)
        return httpx.Response(
            200,
            content=png_bytes(str(len(downloads)), 256, 256),
            headers={"content-type": "image/png"},
        )

    capture = ImageAssetCapture(["https://assets.example"], transport=httpx.MockTransport(send))

    async def execute() -> str:
        with generated_image_handoff():
            captured = await capture.capture_generated_remote(
                "https://assets.example/result.png",
                provider="synthetic",
                model="image",
                width=256,
                height=256,
            )
            if len(downloads) == 2:
                ready.set()
            await asyncio.wait_for(ready.wait(), timeout=5)
            receipt = captured.review_image.model_copy(
                update={"url": "https://assets.example/result.png"}
            )
            reviewed = await capture.capture(receipt)
            assert reviewed.content_sha256 == captured.content_sha256
            return reviewed.content_sha256

    results = await asyncio.gather(execute(), execute())
    assert len(downloads) == 2
    assert len(set(results)) == 2


async def test_revoked_reference_is_never_served_from_generated_output_handoff() -> None:
    downloads = []

    def send(req: httpx.Request) -> httpx.Response:
        downloads.append(req)
        return httpx.Response(
            200 if len(downloads) == 1 else 403,
            content=png_bytes("original", 256, 256),
            headers={"content-type": "image/png"},
        )

    capture = ImageAssetCapture(["https://assets.example"], transport=httpx.MockTransport(send))
    with generated_image_handoff():
        captured = await capture.capture_remote(
            "https://assets.example/reference.png", provider="reference", model="input"
        )
        receipt = captured.review_image.model_copy(
            update={"url": "https://assets.example/reference.png"}
        )
        with pytest.raises(ImageCaptureError, match="download failed"):
            await capture.capture(receipt)
    assert len(downloads) == 2


@pytest.mark.parametrize("bound", ["entries", "bytes"])
async def test_handoff_bounds_evict_oldest_pixels(
    bound: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    data = png_bytes("original", 256, 256)
    if bound == "entries":
        monkeypatch.setattr(capture_module, "MAX_HANDOFF_IMAGES", 1)
    else:
        monkeypatch.setattr(capture_module, "MAX_HANDOFF_BYTES", len(data) * 2)
    downloads = []

    def send(req: httpx.Request) -> httpx.Response:
        downloads.append(req)
        return httpx.Response(200, content=data, headers={"content-type": "image/png"})

    capture = ImageAssetCapture(["https://assets.example"], transport=httpx.MockTransport(send))
    with generated_image_handoff():
        for index in range(2):
            captured = await capture.capture_generated_remote(
                f"https://assets.example/{index}.png",
                provider="synthetic",
                model="image",
                width=256,
                height=256,
            )
            if index == 0:
                receipt = captured.review_image.model_copy(
                    update={"url": "https://assets.example/0.png"}
                )
        await capture.capture(receipt)
    assert len(downloads) == 3


@pytest.mark.parametrize(
    ("stage", "fault", "code"),
    [
        ("POST", "timeout", "MODEL_TIMEOUT"),
        ("GET", "timeout", "IMAGE_DOWNLOAD_TIMEOUT"),
        ("GET", "transport", "IMAGE_DOWNLOAD_FAILED"),
        ("GET", "corrupt", "IMAGE_CONTENT_INVALID"),
    ],
)
async def test_generated_image_delivery_failures_are_distinct_and_never_retried(
    stage: str, fault: str, code: str
) -> None:
    class FailingFixture(DownloadTrackingFixture):
        async def handle(self, req: httpx.Request) -> httpx.Response:
            if req.method == stage:
                if fault == "timeout":
                    raise httpx.ReadTimeout("vendor secret", request=req)
                if fault == "transport":
                    raise httpx.ConnectError("vendor secret", request=req)
                return httpx.Response(200, content=b"broken", headers={"content-type": "image/png"})
            return await super().handle(req)

    fixture = FailingFixture()
    api, journal = provider(fixture)
    with pytest.raises(ArkProviderError) as error:
        await api.generate(request())
    assert model_failure_details(error.value) == {"failure_code": code}
    assert "vendor secret" not in str(error.value)
    assert len(fixture.images) == (0 if stage == "POST" else 1)
    journal.claim.assert_awaited_once()
    journal.complete.assert_not_awaited()


async def test_successful_model_response_finishes_before_image_download_timeout_budget() -> None:
    class SlowImageFixture(DownloadTrackingFixture):
        async def handle(self, req: httpx.Request) -> httpx.Response:
            if req.method == "GET":
                await asyncio.sleep(0.03)
            return await super().handle(req)

    fixture = SlowImageFixture()
    api, journal = provider(fixture)
    api._image_timeout = 0.01
    result = await api.generate(request())
    assert result.capability == ModelCapability.IMAGE
    assert len(fixture.images) == len(fixture.downloads) == 1
    journal.complete.assert_awaited_once()
