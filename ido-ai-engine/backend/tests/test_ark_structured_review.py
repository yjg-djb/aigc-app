"""Structured wire contracts, strict parsing and explicit v3/v4 compatibility."""

import base64
import json
from hashlib import sha256
from typing import Literal
from unittest.mock import AsyncMock
from uuid import uuid4

import httpx
import pytest
from pydantic import JsonValue, ValidationError

from app.config.settings import Settings
from app.models.dependencies import build_model_gateway
from app.models.invocations import ModelClaim, PostgresModelJournal, digest
from app.models.providers.ark import ArkModelProvider, ArkProviderError
from app.models.providers.ark_contract import ArkTryOnReview
from app.models.providers.ark_policy import ark_policy
from app.models.providers.ark_review_format import review_format_policy
from app.models.types import ModelCapability, ModelRequest
from tests.ark_fixture import ArkFixture, review_payload
from tests.image_fixtures import png_bytes
from tests.test_generated_image_handoff import request

ITEM = "00000000-0000-4000-8000-000000000001"


def provider(
    fixture: ArkFixture,
    version: Literal[3, 4] = 4,
) -> tuple[ArkModelProvider, AsyncMock]:
    journal = AsyncMock(spec=PostgresModelJournal)
    journal.claim.side_effect = lambda *_: ModelClaim("a" * 64, "b" * 64, uuid4())
    journal.allowance_id = "synthetic-scope"
    journal.operations_checksum = None
    return ArkModelProvider(
        api_key="synthetic-ark-key",
        image_model="synthetic-image-model",
        vision_model="synthetic-vision-model",
        policy_version=version,
        journal=journal,
        reference_origins=["https://assets.example"],
        image_origins=["https://assets.example"],
        transport=httpx.MockTransport(fixture.handle),
    ), journal


def vision_request(kind: str = "base") -> ModelRequest:
    requirements: dict[str, JsonValue] = {}
    if kind == "design":
        requirements["output_stage"] = "creative_design_source"
    elif kind == "person":
        requirements.update(
            review_mode="presentation_fidelity",
            presentation_kind="model_display",
            reference_image_url="https://assets.example/source.png",
            person_reference_url="https://assets.example/person.png",
        )
    elif kind == "try_on":
        raw = png_bytes("synthetic-reference")
        reference: dict[str, JsonValue] = {
            "asset": {
                "url": "data:image/png;base64," + base64.b64encode(raw).decode(),
                "mime_type": "image/png",
            },
            "content_sha256": sha256(raw).hexdigest(),
        }
        requirements.update(
            review_mode="try_on_fidelity",
            contract_version="try_on_v2",
            try_on_references={
                "person": reference,
                "garments": [
                    {**reference, "item_id": ITEM, "slot": "top"},
                ],
            },
        )
    return request().model_copy(
        update={
            "capability": ModelCapability.VISION,
            "parameters": {
                "image_url": "https://assets.example/candidate.png",
                "requirements": requirements,
            },
        }
    )


def full_review(kind: str = "base") -> dict[str, object]:
    result = review_payload()
    if kind == "design":
        result["unverified_details"] = []
    elif kind == "person":
        result.update(
            same_person=True,
            person_reference_sufficient=True,
            person_count=1,
            person_consistency_score=0.98,
        )
    elif kind == "try_on":
        result["try_on"] = {
            "person_count": 1,
            "same_person": True,
            "person_reference_sufficient": True,
            "person_consistency_score": 0.98,
            "head_fully_visible": True,
            "feet_fully_visible": True,
            "garments": [
                {
                    "item_id": ITEM,
                    "slot": "top",
                    "present": True,
                    "correct_slot": True,
                    "sufficiently_visible": True,
                    "design_preserved": True,
                    "fidelity_score": 0.95,
                    "components": [],
                }
            ],
        }
    return result


def wire(content: dict[str, object]) -> bytes:
    return json.dumps(
        {
            "id": "synthetic-review",
            "model": "synthetic-vision-model",
            "choices": [
                {
                    "finish_reason": "stop",
                    "message": {
                        "role": "assistant",
                        "content": json.dumps(content),
                    },
                }
            ],
            "usage": {"prompt_tokens": 100, "completion_tokens": 200},
        }
    ).encode()


@pytest.mark.parametrize("kind", ["base", "design", "person", "try_on"])
async def test_all_review_modes_send_closed_schema_and_parse_complete_evidence(kind: str) -> None:
    api, _ = provider(ArkFixture())
    value = vision_request(kind)
    _, raw = await api._prepare(value)
    body = json.loads(raw)
    assert body["response_format"]["type"] == "json_schema"
    schema = body["response_format"]["json_schema"]
    assert schema["strict"] is True
    assert body["max_tokens"] == 4000
    assert body["thinking"] == {"type": "disabled"}
    assert "$ref" not in json.dumps(schema) and "default" not in json.dumps(schema)

    def check(node: dict[str, object]) -> None:
        if node["type"] == "object":
            assert node["additionalProperties"] is False
            assert set(node["required"]) == set(node["properties"])
            for child in node["properties"].values():
                check(child)
        if node["type"] == "array":
            check(node["items"])

    check(schema["schema"])
    images = [c for c in body["messages"][1]["content"] if c["type"] == "image_url"]
    assert len(images) == {"base": 1, "design": 1, "person": 3, "try_on": 3}[kind]
    review = full_review(kind)
    result = await api._parse(value, wire(review), None)
    assert result.output == review


@pytest.mark.parametrize("field", ["head_fully_visible", "feet_fully_visible", "components"])
async def test_missing_nested_evidence_cannot_use_legacy_defaults(field: str) -> None:
    review = full_review("try_on")
    if field == "components":
        del review["try_on"]["garments"][0][field]
    else:
        del review["try_on"][field]
    # Historical receipt parsing remains unchanged.
    ArkTryOnReview.model_validate(review)
    api, _ = provider(ArkFixture())
    with pytest.raises(ArkProviderError) as caught:
        await api._parse(vision_request("try_on"), wire(review), None)
    assert caught.value.code == "MODEL_REVIEW_SCHEMA_INVALID"


@pytest.mark.parametrize("fault", ["score", "text_length", "array_length", "slot", "item_id"])
async def test_local_bounds_remain_mandatory_under_structured_output(fault: str) -> None:
    review = full_review("try_on")
    if fault == "score":
        review["score"] = 1.5
    elif fault == "text_length":
        review["rationale"] = "x" * 2001
    elif fault == "array_length":
        review["violations"] = ["x"] * 31
    else:
        review["try_on"]["garments"][0][fault] = "invalid"
    api, _ = provider(ArkFixture())
    with pytest.raises(ArkProviderError) as caught:
        await api._parse(vision_request("try_on"), wire(review), None)
    assert caught.value.code == "MODEL_REVIEW_SCHEMA_INVALID"


@pytest.mark.parametrize("status", [400, 429, 500])
async def test_rejected_structured_request_never_falls_back_or_retries(status: int) -> None:
    class Rejected(ArkFixture):
        async def handle(self, req: httpx.Request) -> httpx.Response:
            self.posts.append(req)
            assert json.loads(req.content)["response_format"]["type"] == "json_schema"
            return httpx.Response(status, json={"error": "private vendor detail"})

    fixture = Rejected()
    api, journal = provider(fixture)
    with pytest.raises(ArkProviderError) as caught:
        await api.generate(vision_request())
    assert caught.value.code == "MODEL_HTTP_FAILED" and caught.value.http_status == status
    assert len(fixture.posts) == 1
    journal.complete.assert_not_awaited()


def test_policy_v4_is_explicit_and_covers_every_wire_and_validation_schema() -> None:
    settings = dict(
        image_model="synthetic-image-model",
        vision_model="synthetic-vision-model",
        reference_origins=["https://assets.example"],
        image_origins=["https://assets.example"],
    )
    legacy = ark_policy(**settings)
    assert legacy == ark_policy(**settings, version=3)
    newer = ark_policy(**settings, version=4)
    assert newer["review_formats"] == review_format_policy()
    assert len(newer["review_formats"]) == 4
    assert digest(newer) != digest(legacy)
    assert {k: v for k, v in newer.items() if k not in ("adapter", "review_formats")} == {
        k: v for k, v in legacy.items() if k != "adapter"
    }


async def test_default_runtime_keeps_legacy_policy_and_image_request_bytes() -> None:
    old, _ = provider(ArkFixture(), 3)
    new, _ = provider(ArkFixture(), 4)
    value = request()
    assert await old._prepare(value) == await new._prepare(value)
    _, raw = await old._prepare(vision_request())
    assert json.loads(raw)["response_format"] == {"type": "json_object"}
    assert Settings(_env_file=None).direct_ark_policy_version == 3


def test_factory_propagates_explicit_protocol_version() -> None:
    _, journal = provider(ArkFixture())
    settings = Settings(
        _env_file=None,
        environment="test",
        task_store_backend="postgres",
        direct_ark_enabled=True,
        task_service_token="synthetic-service-token-32-characters",
        direct_ark_api_key="synthetic-ark-key",
        direct_ark_image_model="synthetic-image-model",
        direct_ark_vision_model="synthetic-vision-model",
        direct_ark_allowance_id="synthetic-scope",
        image_capture_enabled=True,
        direct_ark_reference_origins=["https://assets.example"],
        image_capture_allowed_origins=["https://assets.example"],
        direct_ark_policy_version=4,
    )
    gateway = build_model_gateway(settings, model_journal=journal)
    actual = gateway._providers["ark-direct"]
    expected, _ = provider(ArkFixture())
    assert actual.policy_sha256 == expected.policy_sha256


@pytest.mark.parametrize("value", ["3", "4", "5", "6"])
def test_protocol_version_can_be_selected_by_the_real_environment(
    monkeypatch: pytest.MonkeyPatch,
    value: str,
) -> None:
    monkeypatch.setenv("DIRECT_ARK_POLICY_VERSION", value)
    assert Settings(_env_file=None).direct_ark_policy_version == int(value)


@pytest.mark.parametrize("value", ["4.0", "04", "true", "7", True, 4.0])
def test_protocol_version_rejects_ambiguous_or_unknown_values(value: object) -> None:
    with pytest.raises(ValidationError):
        Settings(_env_file=None, direct_ark_policy_version=value)
