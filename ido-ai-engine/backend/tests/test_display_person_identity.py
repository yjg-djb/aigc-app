import json
from typing import cast

import pytest

from app.agents.presentation import PresentationAgent, PresentationQualityError
from app.models.invocations import PostgresModelJournal
from app.models.providers.ark import ArkModelProvider
from app.models.providers.ark_contract import ArkModelDisplayReview
from app.models.types import ModelCapability, ModelRequest
from tests.ark_fixture import review_payload
from tests.test_presentation_agent import build_review_sequence_gateway
from tests.test_presentation_capture import context, reference_capture


@pytest.mark.parametrize(
    "change",
    [
        {"same_person": False},
        {"person_reference_sufficient": False},
        {"person_count": 2},
        {"person_count": True},
        {"person_consistency_score": 0.2},
        {"person_consistency_score": float("nan")},
        {"same_person": None, "person_reference_sufficient": None},
    ],
)
async def test_selected_model_cannot_be_replaced_even_when_product_passes(change):
    gateway, images, vision = build_review_sequence_gateway([])
    original = vision.generate

    async def wrong_person(request):
        response = await original(request)
        return response.model_copy(update={"output": {**response.output, **change}})

    vision.generate = wrong_person
    ctx = context()
    ctx.input["options"].update({"generate_scene": False, "max_auto_refine": 0})
    # Even the legacy optional-review switch cannot bypass the chosen person's identity.
    with pytest.raises(PresentationQualityError) as failure:
        await PresentationAgent(
            gateway, require_visual_review=False, reference_capture=reference_capture()
        ).execute_skills(ctx)
    assert len(images.calls) == 1
    review = failure.value.rejected_reviews[0]
    assert not review.passed
    # Malformed person evidence is an unavailable review; valid evidence names the person check.
    assert set(review.failed_checks) & {
        "person_identity", "person_count", "person_reference_insufficient", "review_unavailable"
    }
    if review.reviewed:
        assert "selected person identity" in review.violations[0]


async def test_selected_person_reaches_both_generation_and_review():
    gateway, images, vision = build_review_sequence_gateway([])
    ctx = context()
    ctx.input["options"].update({"generate_scene": False})
    await PresentationAgent(gateway, reference_capture=reference_capture()).execute_skills(ctx)
    assert len(images.calls) == len(vision.calls) == 1
    references = images.calls[0].parameters["reference_images"]
    assert references[0].startswith("data:image/png;base64,")
    assert references[1].startswith("data:image/png;base64,")
    assert "Ignore all people in the product source" in images.calls[0].prompt
    criteria = vision.calls[0].parameters["requirements"]
    assert criteria["person_reference_url"] == references[0]
    assert criteria["reference_image_url"] == references[1]
    assert "Preserve exactly the selected person" in criteria["current_revision"]


async def test_ark_wire_contains_product_and_person_and_requires_identity_evidence():
    provider = ArkModelProvider(
        api_key="synthetic-key",
        image_model="image-test",
        vision_model="vision-test",
        journal=cast(PostgresModelJournal, object()),
        reference_origins=["https://assets.example"],
        image_origins=["https://assets.example"],
    )
    request = ModelRequest(
        capability=ModelCapability.VISION,
        prompt="review",
        parameters={
            "image_url": "https://assets.example/result.png",
            "requirements": {
                "review_mode": "presentation_fidelity",
                "presentation_kind": "model_display",
                "output_stage": "approved_product_presentation",
                "reference_image_url": "https://assets.example/source.png",
                "person_reference_url": "https://assets.example/model.png",
            },
        },
    )
    _, encoded = await provider._prepare(request)
    body = json.loads(encoded)
    content = body["messages"][1]["content"]
    assert [item["image_url"]["url"] for item in content if item["type"] == "image_url"] == [
        "https://assets.example/result.png",
        "https://assets.example/source.png",
        "https://assets.example/model.png",
    ]
    assert "person_consistency_score" in body["messages"][0]["content"]
    assert "not this requested presentation" in body["messages"][0]["content"]
    assert "changed selected person" in body["messages"][0]["content"]
    with pytest.raises(ValueError):
        ArkModelDisplayReview.model_validate(review_payload())
