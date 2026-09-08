from collections.abc import Callable

import httpx
import pytest

from app.models.providers.app_vision import AppVisionProvider
from app.models.types import ModelCapability, ModelRequest


def build_provider(
    handler: Callable[[httpx.Request], httpx.Response],
) -> AppVisionProvider:
    return AppVisionProvider(
        base_url="http://app.test",
        api_token="app-token",
        transport=httpx.MockTransport(handler),
    )


@pytest.mark.asyncio
async def test_app_vision_provider_routes_complete_design_spec_to_app() -> None:
    captured: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured.append(request)
        return httpx.Response(
            200,
            json={
                "reviewed": True,
                "passed": True,
                "score": 0.91,
                "core_intent_preserved": True,
                "product_structure_valid": True,
                "aesthetic_coherence": 0.89,
                "missing_requirements": [],
                "violations": [],
                "strengths": ["core motif is visible"],
                "recommendations": [],
                "rationale": "The image visibly matches the brief.",
                "model": "doubao-vision-test",
            },
        )

    response = await build_provider(handler).generate(
        ModelRequest(
            capability=ModelCapability.VISION,
            prompt="Review only visible pixels",
            parameters={
                "image_url": "https://assets.example/tiger-jacket.png",
                "requirements": {
                    "review_mode": "presentation_fidelity",
                    "original_request": "有老虎元素的滑雪服",
                    "must_not_lose": ["老虎"],
                    "reference_image_url": "https://assets.example/source.png",
                },
            },
            metadata={},
        )
    )

    assert response.capability == ModelCapability.VISION
    assert response.model == "doubao-vision-test"
    request = captured[0]
    assert request.url.path == "/api/ai/review"
    assert request.headers["authorization"] == "Bearer app-token"
    assert b'"must_not_lose":["' in request.content
    assert b'"image_url":"https://assets.example/tiger-jacket.png"' in request.content
    assert b'"reference_image_url":"https://assets.example/source.png"' in request.content
    assert b'"review_mode":"presentation_fidelity"' in request.content
    assert b'"review_prompt":"Review only visible pixels"' in request.content


@pytest.mark.asyncio
async def test_app_vision_provider_health_uses_language_configuration() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "configured": {"language": True},
                "languageModel": "doubao-seed-test",
            },
        )

    health = await build_provider(handler).health()

    assert health.status == "configured"
    assert health.detail == "model=doubao-seed-test"


@pytest.mark.asyncio
async def test_local_app_vision_provider_uses_explicit_development_identity_header() -> None:
    captured: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured.append(request)
        return httpx.Response(
            200,
            json={
                "reviewed": False,
                "passed": False,
                "score": 0,
                "core_intent_preserved": False,
                "product_structure_valid": False,
                "aesthetic_coherence": 0,
                "missing_requirements": [],
                "violations": [],
                "strengths": [],
                "recommendations": [],
                "rationale": "",
                "unavailable_reason": "not_configured",
            },
        )

    provider = AppVisionProvider(
        base_url="http://localhost:8787",
        transport=httpx.MockTransport(handler),
    )
    await provider.generate(
        ModelRequest(
            capability=ModelCapability.VISION,
            prompt="review",
            parameters={"image_url": "https://assets.example/design.png"},
        )
    )

    assert captured[0].headers["x-zdy-presentation-demo"] == "1"
