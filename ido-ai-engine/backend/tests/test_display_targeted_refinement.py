"""Repair rejected criteria without treating the aggregate score as product evidence."""

import pytest

from app.agents.presentation import PresentationAgent, PresentationQualityError
from app.models.types import ModelRequest, ModelResponse
from app.schemas.presentation import PresentationAgentOutput
from tests.test_presentation_agent import build_review_sequence_gateway
from tests.test_presentation_capture import context, reference_capture

CASES = [
    pytest.param({"same_person": False}, "preserve their face", id="different-person"),
    pytest.param({"person_count": 2}, "selected person identity", id="extra-person"),
    pytest.param(
        {"person_consistency_score": 0.4}, "preserve their face", id="person-score"
    ),
    pytest.param(
        {"scene_compliance_score": 0.4}, "match the requested environment", id="scene"
    ),
    pytest.param(
        {"presentation_intent_satisfied": False},
        "visibly complete the requested model_display transformation",
        id="presentation-intent",
    ),
]


def configure_reviews(vision, changes, *, repeat=False):
    original = vision.generate

    async def review(request: ModelRequest) -> ModelResponse:
        response = await original(request)
        if repeat or len(vision.calls) == 1:
            return response.model_copy(update={"output": {**response.output, **changes}})
        return response

    vision.generate = review


def display_context(*, max_auto_refine=1):
    ctx = context()
    ctx.input["options"].update(generate_scene=False, max_auto_refine=max_auto_refine)
    return ctx


def correction(prompt: str) -> str:
    return prompt.split("PRESENTATION FIDELITY CORRECTION (mandatory):", 1)[1]


@pytest.mark.parametrize(("changes", "expected"), CASES)
async def test_non_product_failure_refines_its_own_criterion(changes, expected):
    gateway, images, vision = build_review_sequence_gateway([])
    configure_reviews(vision, changes)
    execution = await PresentationAgent(
        gateway, reference_capture=reference_capture()
    ).execute(display_context())
    output = PresentationAgentOutput.model_validate(execution.output)

    # A provider's high overall score or passed=true must not bypass the failed criterion.
    assert len(images.calls) == len(vision.calls) == 2
    assert output.reviews[0].passed and output.reviews[0].auto_refine_count == 1
    text = correction(images.calls[1].prompt)
    assert expected in text
    assert "restore exact product fidelity" not in text
    assert "minimum fidelity score" not in text
    assert "match the source product more exactly" not in text
    assert "Reference 1 remains the selected person" in text
    assert "Reference 2 remains the immutable product design source" in text
    assert "preserve every correctly rendered detail" in text
    assert images.calls[0].parameters == images.calls[1].parameters
    assert vision.calls[0].parameters["requirements"] == vision.calls[1].parameters["requirements"]


@pytest.mark.parametrize(
    ("changes", "expected"),
    [
        pytest.param(
            {"product_fidelity_score": 0.4}, "minimum fidelity score of 0.80", id="fidelity"
        ),
        pytest.param(
            {"core_intent_preserved": False}, "restore the source product's core design", id="core"
        ),
        pytest.param(
            {"product_structure_valid": False},
            "restore the source product's silhouette, proportions and construction",
            id="structure",
        ),
        pytest.param(
            {"missing_requirements": ["white mountain graphic"]},
            "restore from source: white mountain graphic",
            id="missing-detail",
        ),
        pytest.param(
            {"violations": ["changed sleeve length"]},
            "remove or correct: changed sleeve length",
            id="changed-detail",
        ),
    ],
)
async def test_product_failures_remain_rejected_and_get_specific_corrections(changes, expected):
    gateway, images, vision = build_review_sequence_gateway([])
    configure_reviews(vision, changes)
    result = await PresentationAgent(
        gateway, reference_capture=reference_capture()
    ).execute(display_context())
    assert len(images.calls) == len(vision.calls) == 2
    assert expected in correction(images.calls[1].prompt)
    assert PresentationAgentOutput.model_validate(result.output).reviews[0].passed


@pytest.mark.parametrize("max_auto_refine", [0, 1, 2])
async def test_persistent_person_failure_never_delivers_or_exceeds_existing_limit(max_auto_refine):
    gateway, images, vision = build_review_sequence_gateway([])
    configure_reviews(vision, {"same_person": False}, repeat=True)
    with pytest.raises(PresentationQualityError) as caught:
        await PresentationAgent(
            gateway, reference_capture=reference_capture()
        ).execute_skills(display_context(max_auto_refine=max_auto_refine))
    assert len(images.calls) == len(vision.calls) == max_auto_refine + 1
    assert caught.value.failures[0].attempts == max_auto_refine + 1
    review = caught.value.rejected_reviews[0]
    assert review.reviewed and not review.passed
    assert review.product_fidelity_score == 0.96 and "person_identity" in review.failed_checks
    for call in images.calls[1:]:
        assert "preserve their face" in correction(call.prompt)
        assert "restore exact product fidelity" not in correction(call.prompt)


@pytest.mark.parametrize(
    ("first", "second", "first_instruction", "second_instruction"),
    [
        pytest.param(
            {"product_fidelity_score": 0.4},
            {"same_person": False},
            "restore exact product fidelity",
            "selected person identity was not preserved",
            id="product-fixed-person-now-fails",
        ),
        pytest.param(
            {"same_person": False},
            {"product_structure_valid": False},
            "selected person identity was not preserved",
            "restore the source product's silhouette",
            id="person-fixed-structure-now-fails",
        ),
        pytest.param(
            {"scene_compliance_score": 0.4},
            {"core_intent_preserved": False},
            "match the requested environment",
            "restore the source product's core design",
            id="scene-fixed-design-now-fails",
        ),
    ],
)
async def test_second_refinement_replaces_resolved_failures_with_current_evidence(
    first, second, first_instruction, second_instruction
):
    gateway, images, vision = build_review_sequence_gateway([])
    original = vision.generate
    changes = [first, second, {}]

    async def review(request: ModelRequest) -> ModelResponse:
        response = await original(request)
        return response.model_copy(
            update={"output": {**response.output, **changes[len(vision.calls) - 1]}}
        )

    vision.generate = review
    execution = await PresentationAgent(
        gateway, reference_capture=reference_capture()
    ).execute(display_context(max_auto_refine=2))
    output = PresentationAgentOutput.model_validate(execution.output)
    assert len(images.calls) == len(vision.calls) == 3
    assert output.reviews[0].passed and output.reviews[0].auto_refine_count == 2
    assert first_instruction in correction(images.calls[1].prompt)
    final_prompt = images.calls[2].prompt
    assert final_prompt.startswith(images.calls[0].prompt)
    assert first_instruction not in correction(final_prompt)
    assert second_instruction in correction(final_prompt)
    assert final_prompt.count("PRESENTATION FIDELITY CORRECTION (mandatory):") == 1
    assert images.calls[0].parameters == images.calls[1].parameters == images.calls[2].parameters
    assert [call.metadata["generation_variant"] for call in images.calls] == [
        "initial", "refine-1", "refine-2"
    ]


@pytest.mark.parametrize(
    "changes",
    [
        pytest.param({"aesthetic_coherence": 0.4}, id="aesthetic"),
        pytest.param({"score": 0.4}, id="overall-score"),
        pytest.param({"passed": False}, id="unspecified-rejection"),
    ],
)
async def test_advisory_scores_never_spend_a_repair(changes):
    # Aesthetic and overall scores are advisory; the provider's own passed flag is ignored.
    gateway, images, vision = build_review_sequence_gateway([])
    configure_reviews(vision, changes)
    execution = await PresentationAgent(
        gateway, reference_capture=reference_capture()
    ).execute(display_context())
    output = PresentationAgentOutput.model_validate(execution.output)
    assert len(images.calls) == len(vision.calls) == 1
    assert output.reviews[0].passed and "failed_checks" not in output.reviews[0].model_dump()


async def test_insufficient_person_photo_fails_without_another_paid_image():
    # Drawing again cannot create evidence the supplied person photo lacks.
    gateway, images, vision = build_review_sequence_gateway([])
    configure_reviews(vision, {"person_reference_sufficient": False}, repeat=True)
    with pytest.raises(PresentationQualityError) as caught:
        await PresentationAgent(
            gateway, reference_capture=reference_capture()
        ).execute_skills(display_context(max_auto_refine=2))
    assert len(images.calls) == len(vision.calls) == 1
    assert caught.value.failures[0].attempts == 1
    assert "person_reference_insufficient" in caught.value.rejected_reviews[0].failed_checks


async def test_failure_diagnostic_keeps_only_check_codes():
    from app.presentation.diagnostics import failure_diagnostic

    gateway, images, vision = build_review_sequence_gateway([])
    configure_reviews(vision, {"same_person": False, "scene_compliance_score": 0.2}, repeat=True)
    with pytest.raises(PresentationQualityError) as caught:
        await PresentationAgent(
            gateway, reference_capture=reference_capture()
        ).execute_skills(display_context(max_auto_refine=0))
    review = failure_diagnostic(caught.value).reviews[0]
    assert {"person_identity", "scene_compliance"} <= set(review.failed_checks)
    assert "selected person" not in review.model_dump_json()
