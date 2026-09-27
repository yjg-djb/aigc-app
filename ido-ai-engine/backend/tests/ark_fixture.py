"""Synthetic vendor HTTP only; production adapter and journal remain real."""

import json
from collections.abc import Awaitable, Callable
from hashlib import sha256

import httpx
from app.models.providers.ark_contract import ArkModelDisplayReview, ArkReview

from tests.image_fixtures import generated_png_bytes


def review_payload(*, passed: bool = True) -> dict[str, object]:
    payload: dict[str, object] = {
        "reviewed": True,
        "passed": passed,
        "score": 0.96 if passed else 0.4,
        "core_intent_preserved": passed,
        "product_structure_valid": True,
        "aesthetic_coherence": 0.95,
        "hard_constraints_satisfied": passed,
        "concept_translation_valid": True,
        "literal_resemblance_score": 0.0,
        "semantic_evidence_visible": True,
        "creative_mechanism_visible": True,
        "product_native_integration_score": 0.96,
        "novelty_coherence_score": 0.96,
        "interaction_states_valid": True,
        "manufacturing_plausible": True,
        "user_intent_score": 0.96,
        "category_fit_score": 0.96,
        "presentation_intent_satisfied": passed,
        "scene_compliance_score": 0.96,
        "product_fidelity_score": 0.96,
        "missing_requirements": [] if passed else ["motif"],
        "violations": [],
        "strengths": ["synthetic visible motif"],
        "recommendations": [] if passed else ["restore motif"],
        "rationale": "synthetic review",
    }
    ArkReview.model_validate(payload)
    return payload


class ArkFixture:
    def __init__(
        self, read_reference: Callable[[str], Awaitable[None]] | None = None,
        *, model_display_review: bool = False,
    ) -> None:
        self.posts: list[httpx.Request] = []
        self.images: list[httpx.Request] = []
        self.visions: list[httpx.Request] = []
        self.read_reference = read_reference
        self.fail_reviews = 0
        self.model_display_review = model_display_review

    async def handle(self, request: httpx.Request) -> httpx.Response:
        if request.method == "GET" and request.url.host == "assets.example":
            return httpx.Response(
                200,
                content=generated_png_bytes(str(request.url)),
                headers={"content-type": "image/png"},
            )
        assert request.method == "POST"
        assert request.url.host == "ark.cn-beijing.volces.com"
        assert request.headers["authorization"] == "Bearer synthetic-ark-key"
        self.posts.append(request)
        body = json.loads(request.content)
        if request.url.path == "/api/v3/images/generations":
            self.images.append(request)
            assert body["sequential_image_generation"] == "disabled"
            assert body["response_format"] == "url" and body["watermark"] is True
            if self.read_reference:
                for value in body.get("image", []):
                    await self.read_reference(value)
            name = sha256(request.content).hexdigest()
            return httpx.Response(
                200,
                json={
                    "model": body["model"],
                    "usage": {"generated_images": 1},
                    "data": [
                        {
                            "url": f"https://assets.example/{body['size']}/{name}.png",
                            "size": body["size"],
                        }
                    ],
                },
                headers={"x-request-id": "synthetic-image-" + name},
            )
        assert request.url.path == "/api/v3/chat/completions"
        self.visions.append(request)
        assert body["thinking"] == {"type": "disabled"} and body["n"] == 1
        passed = len(self.visions) > self.fail_reviews
        review = review_payload(passed=passed)
        if self.model_display_review and "same_person" in body["messages"][0]["content"]:
            review.update({
                "same_person": passed, "person_reference_sufficient": True,
                "person_count": 1, "person_consistency_score": 0.96 if passed else 0.4,
            })
            ArkModelDisplayReview.model_validate(review)
        if "unverified_details" in body["messages"][0]["content"]:
            review["unverified_details"] = []
        return httpx.Response(
            200,
            json={
                "id": "synthetic-vision",
                "model": body["model"],
                "usage": {"prompt_tokens": 600, "completion_tokens": 500},
                "choices": [
                    {
                        "finish_reason": "stop",
                        "message": {
                            "role": "assistant",
                            "content": json.dumps(review),
                        },
                    }
                ],
            },
        )
