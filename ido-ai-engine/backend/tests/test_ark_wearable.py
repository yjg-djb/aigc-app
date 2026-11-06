import base64
import json
from hashlib import sha256
from unittest.mock import AsyncMock

import pytest
from pydantic import ValidationError

from app.models.allowance_plan import parse_manifest, prepare_allowance
from app.models.gateway import ModelGateway
from app.models.invocations import PostgresModelJournal
from app.models.providers.ark import ArkModelProvider, ArkProviderError
from app.models.providers.ark_policy import ark_policy
from app.models.types import ModelCapability
from tests.image_fixtures import png_bytes
from tests.test_ark_structured_review import full_review, request, wire
from tests.test_model_allowance_operations import payload as allowance_payload

IMAGE_MODEL = "doubao-seedream-5-0-pro-260628"
ITEM = "00000000-0000-4000-8000-000000000001"


def provider(version: int, image_model: str = IMAGE_MODEL) -> ArkModelProvider:
    return ArkModelProvider(
        api_key="synthetic-key", image_model=image_model, vision_model="synthetic-vision-model",
        policy_version=version, journal=AsyncMock(spec=PostgresModelJournal),
        reference_origins=["https://assets.example"], image_origins=["https://assets.example"],
    )


def reference() -> dict[str, str]:
    data = png_bytes("wearable-review", 128, 128)
    return {"url": "data:image/png;base64," + base64.b64encode(data).decode(),
            "mime_type": "image/png", "content_sha256": sha256(data).hexdigest()}


def wearable_request():
    return request().model_copy(update={
        "capability": ModelCapability.VISION,
        "parameters": {"image_url": "https://assets.example/candidate.png", "requirements": {
            "review_mode": "wearable_v1", "wearable_references": {
                "contract_version": "wearable_display_v1", "person": reference(),
                "items": [{"item_id": ITEM, "slot": "hand", "image": reference()}],
                "view": "hand", "scene": "自然光",
            },
        }},
    })


def test_new_policy_preserves_old_format_and_records_new_limits() -> None:
    options = {"image_model": IMAGE_MODEL, "vision_model": "synthetic-vision-model",
               "reference_origins": ["https://assets.example"], "image_origins": ["https://assets.example"]}
    old = ark_policy(**options, version=5)
    new = ark_policy(**options, version=6)
    assert "ArkWearableReview" not in old["review_formats"]
    assert "ArkWearableReview" in new["review_formats"]
    assert new["max_image_references"] == 7
    assert ark_policy(**{**options, "image_model": "other"}, version=6)["max_image_references"] == 4
    assert provider(6).supports_vehicle_transfer
    assert provider(6).supports_wearable_display
    assert not provider(5).supports_wearable_display
    assert not provider(6, "unapproved-model").supports_wearable_display


def test_both_routes_must_explicitly_support_the_wearable_contract() -> None:
    gateway = ModelGateway()
    adapter = provider(6)
    gateway.register(adapter)
    assert not gateway.supports_wearable_display()
    gateway.route(ModelCapability.IMAGE, adapter.provider_id)
    assert not gateway.supports_wearable_display()
    gateway.route(ModelCapability.VISION, adapter.provider_id)
    assert gateway.supports_wearable_display()


def test_v6_allowance_is_distinct_and_explicit() -> None:
    old = parse_manifest(json.dumps(allowance_payload()).encode())
    new = parse_manifest(json.dumps({**allowance_payload(), "version": 6}).encode())
    assert new.policy_sha256 != old.policy_sha256
    assert prepare_allowance(new)["can_provision_new"] is True


@pytest.mark.asyncio
async def test_reference_limit_is_explicitly_versioned_and_model_bounded() -> None:
    value = request().model_copy(update={"parameters": {"width": 1024, "height": 1024,
        "reference_images": [f"https://assets.example/{index}.png" for index in range(7)]}})
    _, raw = await provider(6)._prepare(value)
    assert len(json.loads(raw)["image"]) == 7
    with pytest.raises(ValidationError):
        await provider(5)._prepare(value)
    with pytest.raises(ValidationError):
        await provider(6, "unapproved-model")._prepare(value)


@pytest.mark.asyncio
async def test_wearable_review_sends_exact_references_and_requires_structured_evidence() -> None:
    value = wearable_request()
    with pytest.raises(ArkProviderError):
        await provider(5)._prepare(value)
    _, raw = await provider(6)._prepare(value)
    body = json.loads(raw)
    assert body["response_format"]["json_schema"]["name"] == "ArkWearableReview"
    images = [part for part in body["messages"][1]["content"] if part["type"] == "image_url"]
    assert len(images) == 3
    result = full_review()
    result["wearable"] = {"view": "hand", "subject_evidence_sufficient": True,
        "subject_consistent": True, "anchor_evidence_sufficient": True, "anchor_consistent": True,
        "items": [{"item_id": ITEM, "slot": "hand", "present": True, "correct_placement": True,
                   "evidence_sufficient": True, "design_preserved": True, "fidelity_score": 0.95}]}
    output = await provider(6)._parse(value, wire(result), None)
    assert output.output["wearable"]["items"][0]["item_id"] == ITEM
    del result["wearable"]["items"][0]["design_preserved"]
    with pytest.raises(ArkProviderError):
        await provider(6)._parse(value, wire(result), None)
