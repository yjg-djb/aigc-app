from collections.abc import Callable
from uuid import NAMESPACE_URL, UUID, uuid5

import httpx
import pytest

from app.models.providers.app_image import AppImageProvider, AppImageProviderError
from app.models.types import ModelCapability, ModelRequest
from app.schemas.image_generation import ImageAsset
from app.schemas.presentation import DesignAssetInput

GENERATION_ID = "58fc0419-1d4d-4f35-863e-d00d93dc35a8"


def build_provider(
    handler: Callable[[httpx.Request], httpx.Response],
    *,
    api_token: str | None = "app-token",
) -> AppImageProvider:
    return AppImageProvider(
        base_url="http://app.test",
        api_token=api_token,
        poll_interval_seconds=0,
        transport=httpx.MockTransport(handler),
    )


@pytest.mark.asyncio
async def test_app_image_provider_submits_and_polls_generation() -> None:
    submitted_requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        submitted_requests.append(request)
        if request.method == "POST":
            return httpx.Response(
                202,
                json={"generationId": GENERATION_ID, "status": "queued"},
            )
        return httpx.Response(
            200,
            json={
                "generationId": GENERATION_ID,
                "status": "completed",
                "imageUrl": "https://assets.example/app.png",
                "model": "doubao-seedream-test",
            },
        )

    provider = build_provider(handler)
    response = await provider.generate(
        ModelRequest(
            capability=ModelCapability.IMAGE,
            prompt="A minimal recycled-gold ring",
            parameters={"reference_images": ["https://assets.example/ring.jpg"]},
            metadata={
                "task_id": "42c1154a-8128-48f2-aa57-96fc5dbb11c7",
                "title": "Future Keepsake",
                "product_type": "ring",
            },
        )
    )

    assert response.provider == "ido-app-image"
    assert response.model == "doubao-seedream-test"
    assert response.raw_id == GENERATION_ID
    assert response.output == {
        "images": [
            {
                "url": "https://assets.example/app.png",
                "mime_type": "image/png",
            }
        ]
    }
    post = submitted_requests[0]
    assert post.url.path == "/api/ai/generations"
    assert post.headers["authorization"] == "Bearer app-token"
    assert UUID(post.headers["idempotency-key"])
    assert post.read()
    assert b'"title":"Future Keepsake"' in post.content
    assert b'"productType":"ring"' in post.content
    assert b'"referenceImage":"https://assets.example/ring.jpg"' in post.content


@pytest.mark.asyncio
async def test_app_image_provider_uses_scene_endpoint_for_presentation_asset() -> None:
    paths: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        paths.append(request.url.path)
        if request.method == "POST":
            return httpx.Response(
                202,
                json={"generationId": GENERATION_ID, "status": "queued"},
            )
        return httpx.Response(
            200,
            json={
                "generationId": GENERATION_ID,
                "status": "completed",
                "imageUrl": "https://assets.example/scene.png",
            },
        )

    provider = build_provider(handler, api_token=None)
    await provider.generate(
        ModelRequest(
            capability=ModelCapability.IMAGE,
            prompt="Commercial campaign scene",
            metadata={"task_id": "task-1", "asset_kind": "scene"},
        )
    )

    assert paths == [
        "/api/ai/scenes",
        f"/api/ai/generations/{GENERATION_ID}",
    ]


@pytest.mark.asyncio
async def test_local_app_image_provider_uses_explicit_development_identity_header() -> None:
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if request.method == "POST":
            return httpx.Response(202, json={"generationId": GENERATION_ID, "status": "queued"})
        return httpx.Response(
            200,
            json={
                "generationId": GENERATION_ID,
                "status": "completed",
                "imageUrl": "https://assets.example/design.png",
            },
        )

    provider = AppImageProvider(
        base_url="http://127.0.0.1:8787",
        poll_interval_seconds=0,
        transport=httpx.MockTransport(handler),
    )
    await provider.generate(ModelRequest(capability=ModelCapability.IMAGE, prompt="design"))

    assert requests[0].headers["x-zdy-presentation-demo"] == "1"


@pytest.mark.asyncio
async def test_app_image_provider_surfaces_failed_generation() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.method == "POST":
            return httpx.Response(
                202,
                json={"generationId": GENERATION_ID, "status": "queued"},
            )
        return httpx.Response(
            200,
            json={
                "generationId": GENERATION_ID,
                "status": "failed",
                "errorMessage": "provider rejected prompt",
            },
        )

    provider = build_provider(handler)
    with pytest.raises(AppImageProviderError, match="provider rejected prompt"):
        await provider.generate(
            ModelRequest(capability=ModelCapability.IMAGE, prompt="unsafe prompt")
        )


@pytest.mark.asyncio
async def test_app_image_provider_health_reports_model() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/api/health"
        return httpx.Response(
            200,
            json={
                "configured": {"image": True},
                "imageProvider": "doubao",
                "imageModel": "doubao-seedream-test",
            },
        )

    health = await build_provider(handler).health()

    assert health.status == "configured"
    assert health.detail == "provider=doubao; model=doubao-seedream-test"


def test_app_inline_image_can_flow_into_presentation_contract() -> None:
    inline_image = f"data:image/jpeg;base64,{'a' * 25_000}"

    image_asset = ImageAsset(
        url=inline_image,
        provider="ido-app-image",
        model="doubao-seedream-test",
    )
    presentation_asset = DesignAssetInput(url=image_asset.url)

    assert presentation_asset.url == inline_image


def test_app_image_provider_detects_inline_image_mime_type() -> None:
    provider = build_provider(lambda _: httpx.Response(200))

    assert provider._mime_type("data:image/jpeg;base64,abc") == "image/jpeg"
    assert provider._mime_type("data:image/webp;base64,abc") == "image/webp"


@pytest.mark.asyncio
async def test_multiasset_refinements_have_distinct_stable_keys_and_keep_zero_identity() -> None:
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return httpx.Response(
            200,
            json={
                "generationId": GENERATION_ID,
                "status": "completed",
                "imageUrl": "https://assets.example/design.png",
            },
        )

    provider = build_provider(handler)
    for index in ("0", "1", "2", "1"):
        await provider.generate(ModelRequest(
            capability=ModelCapability.IMAGE,
            prompt="Repair this exact candidate",
            metadata={"task_id": "task-1", "asset_kind": "design",
                      "generation_variant": "refine-1", "asset_index": index},
        ))
    keys = [request.headers["idempotency-key"] for request in requests]
    assert keys[0] == str(uuid5(NAMESPACE_URL, "task-1:design:refine-1"))
    assert len(set(keys[:3])) == 3
    assert keys[1] == keys[3]
