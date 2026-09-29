"""Refinement must keep the same person/product roles as the initial request."""

import base64
from hashlib import sha256
from uuid import uuid4

import pytest

from app.agents.base import AgentExecutionError
from app.agents.context import AgentContext
from app.agents.presentation import PresentationAgent, PresentationQualityError
from app.models.gateway import ModelInvocationError
from app.models.types import ModelRequest, ModelResponse
from app.presentation.diagnostics import failure_diagnostic
from app.schemas.presentation import PresentationAgentOutput
from tests.image_fixtures import generated_png_bytes
from tests.test_presentation_agent import build_review_sequence_gateway
from tests.test_presentation_capture import context, reference_capture


def pixels(reference: str) -> bytes:
    return base64.b64decode(reference.split(",", 1)[1])


def assert_person_correction(prompt: str) -> None:
    correction = prompt.split("PRESENTATION FIDELITY CORRECTION (mandatory):", 1)[1]
    assert "first reference as immutable product" not in correction.lower()
    assert "Reference 1 remains the selected person" in correction
    assert "not product design" in correction
    assert "preserve every correctly rendered detail" in correction


async def test_selected_person_and_mountain_product_keep_distinct_roles_in_both_refinements():
    gateway, images, vision = build_review_sequence_gateway([False, False, True])
    ctx = context()
    ctx.input["design_asset"]["description"] = "gray T-shirt with small white geometric mountain"
    ctx.input["options"].update(generate_scene=False, max_auto_refine=2)
    output = PresentationAgentOutput.model_validate(
        (
            await PresentationAgent(gateway, reference_capture=reference_capture()).execute(ctx)
        ).output
    )
    assert output.reviews[0].passed and output.reviews[0].auto_refine_count == 2
    assert len(images.calls) == len(vision.calls) == 3
    for image, review in zip(images.calls, vision.calls, strict=True):
        person, product = image.parameters["reference_images"]
        assert pixels(person) == generated_png_bytes("https://assets.example/model.png")
        assert pixels(product) == generated_png_bytes("https://assets.example/source.png")
        assert review.parameters["requirements"]["person_reference_url"] == person
        assert review.parameters["requirements"]["reference_image_url"] == product
        assert "exact product from the SECOND reference" in image.prompt
    for image in images.calls[1:]:
        assert_person_correction(image.prompt)
        assert "Reference 2 remains the immutable product design source" in image.prompt


@pytest.mark.parametrize("kind", ["scene", "poster", "model_display"])
async def test_product_only_outputs_keep_reference_one_as_the_product(kind: str):
    gateway, images, vision = build_review_sequence_gateway([False, True])
    ctx = context()
    ctx.input["options"] = {
        "auto_select_outputs": False,
        "generate_model_display": kind == "model_display",
        "generate_scene": kind == "scene",
        "generate_poster": kind == "poster",
    }
    result = await PresentationAgent(gateway, reference_capture=reference_capture()).execute(ctx)
    assert PresentationAgentOutput.model_validate(result.output).reviews[0].passed
    assert len(images.calls) == len(vision.calls) == 2
    for call in images.calls:
        assert len(call.parameters["reference_images"]) == 1
        assert pixels(call.parameters["reference_images"][0]) == generated_png_bytes(
            "https://assets.example/source.png"
        )
    correction = images.calls[1].prompt.split("PRESENTATION FIDELITY CORRECTION (mandatory):")[1]
    assert "first reference as immutable product truth" in correction
    assert "selected person" not in correction and "Reference 2" not in correction


@pytest.mark.parametrize(
    ("version", "slots"),
    [
        ("try_on_v1", ["top"]),
        ("try_on_v1", ["outerwear", "bottom"]),
        ("try_on_v1", ["top", "outerwear", "bottom"]),
        ("try_on_v2", ["outerwear_bottom", "top"]),
    ],
)
async def test_each_try_on_item_retains_its_reference_and_slot_in_both_refinements(version, slots):
    gateway, images, vision = build_review_sequence_gateway([False, False, True])
    urls = [
        "https://assets.example/person.png",
        *[f"https://assets.example/{slot}.png" for slot in slots],
    ]
    references = [
        {"asset": {"url": url}, "content_sha256": sha256(generated_png_bytes(url)).hexdigest()}
        for url in urls
    ]
    garments = [
        {**reference, "item_id": str(uuid4()), "slot": slot}
        for reference, slot in zip(references[1:], slots, strict=True)
    ]
    ctx = AgentContext(
        task_id=uuid4(),
        project_id=uuid4(),
        user_id=uuid4(),
        category="presentation",
        input={
            "try_on": {"contract_version": version, "person": references[0], "garments": garments},
            "options": {"max_auto_refine": 2, "scene_description": "natural light studio"},
        },
    )
    original = vision.generate

    async def review_outfit(request: ModelRequest) -> ModelResponse:
        response = await original(request)
        passed = response.output["passed"]
        outfit = {
            "person_count": 1,
            "same_person": True,
            "person_reference_sufficient": True,
            "person_consistency_score": 0.98,
            "head_fully_visible": True,
            "feet_fully_visible": True,
            "garments": [
                {
                    "item_id": item["item_id"],
                    "slot": item["slot"],
                    "present": True,
                    "correct_slot": True,
                    "sufficiently_visible": True,
                    "design_preserved": passed,
                    "fidelity_score": 0.98 if passed else 0.5,
                    "components": [
                        {
                            "slot": part,
                            "present": True,
                            "correct_slot": True,
                            "sufficiently_visible": True,
                            "design_preserved": passed,
                            "fidelity_score": 0.98 if passed else 0.5,
                        }
                        for part in (
                            ["outerwear", "bottom"] if item["slot"] == "outerwear_bottom" else []
                        )
                    ],
                }
                for item in garments
            ],
        }
        return response.model_copy(update={"output": {**response.output, "try_on": outfit}})

    vision.generate = review_outfit
    output = PresentationAgentOutput.model_validate(
        (
            await PresentationAgent(gateway, reference_capture=reference_capture()).execute(ctx)
        ).output
    )
    assert output.reviews[0].passed and output.reviews[0].auto_refine_count == 2
    assert len(images.calls) == len(vision.calls) == 3
    for image, review in zip(images.calls, vision.calls, strict=True):
        assert [pixels(ref) for ref in image.parameters["reference_images"]] == [
            generated_png_bytes(url) for url in urls
        ]
        reviewed = review.parameters["requirements"]["try_on_references"]
        assert reviewed["person"]["asset"]["url"] == image.parameters["reference_images"][0]
        assert [row["asset"]["url"] for row in reviewed["garments"]] == image.parameters[
            "reference_images"
        ][1:]
        for index, item in enumerate(garments, 2):
            assert (
                f"Reference {index}: item_id={item['item_id']}, slot={item['slot']}" in image.prompt
            )
        if version == "try_on_v2":
            assert "TWO SEPARATE matching garments" in image.prompt
    for image in images.calls[1:]:
        assert_person_correction(image.prompt)
        assert (
            "References 2 onward remain the immutable selected garment design sources"
            in image.prompt
        )
        assert "existing item_id and slot mapping" in image.prompt


@pytest.mark.parametrize("code", ["MODEL_REVIEW_SCHEMA_INVALID", "MODEL_RESPONSE_TRUNCATED"])
async def test_invalid_review_after_quality_refinement_stops_without_another_image(code: str):
    gateway, images, vision = build_review_sequence_gateway([False])
    original = vision.generate

    async def fail_second_review(request: ModelRequest) -> ModelResponse:
        if vision.calls:
            vision.calls.append(request)
            raise ModelInvocationError("private review body", code=code)
        return await original(request)

    vision.generate = fail_second_review
    ctx = context()
    ctx.input["options"].update(generate_scene=False, max_auto_refine=2)
    with pytest.raises(AgentExecutionError) as caught:
        await PresentationAgent(gateway, reference_capture=reference_capture()).execute(ctx)
    assert len(images.calls) == len(vision.calls) == 2
    assert_person_correction(images.calls[1].prompt)
    failure = caught.value.__cause__
    assert isinstance(failure, PresentationQualityError)
    evidence = failure_diagnostic(failure)
    assert evidence.reviews[0].review_failure_code == code
    assert evidence.failures[0].code == "PRESENTATION_REVIEW_UNAVAILABLE"
    assert "private review body" not in evidence.model_dump_json()


async def test_mixed_outputs_apply_person_roles_only_to_the_model_display():
    gateway, images, vision = build_review_sequence_gateway([False, True] * 3)
    ctx = context()
    ctx.input["options"].update(generate_poster=True)
    result = await PresentationAgent(gateway, reference_capture=reference_capture()).execute(ctx)
    assert len(PresentationAgentOutput.model_validate(result.output).generated_assets) == 3
    assert len(images.calls) == len(vision.calls) == 6
    for image in images.calls:
        if image.metadata["generation_variant"] == "initial":
            continue
        correction = image.prompt.split("PRESENTATION FIDELITY CORRECTION (mandatory):")[1]
        if image.metadata["asset_kind"] == "model_display":
            assert_person_correction(image.prompt)
            assert len(image.parameters["reference_images"]) == 2
        else:
            assert "first reference as immutable product truth" in correction
            assert "Reference 1 remains the selected person" not in correction
            assert len(image.parameters["reference_images"]) == 1
            assert pixels(image.parameters["reference_images"][0]) == generated_png_bytes(
                "https://assets.example/source.png"
            )
