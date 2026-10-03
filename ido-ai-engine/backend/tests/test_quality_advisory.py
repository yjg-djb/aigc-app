"""Actual Agent delivery paths distinguish optional polish from hard review evidence."""

import sys
from hashlib import sha256
from pathlib import Path
from types import ModuleType
from uuid import uuid4

import pytest

from app.agents.base import AgentExecutionError
from app.agents.context import AgentContext
from app.agents.creative import CreativeAgent
from app.agents.image import ImageAgent
from app.agents.presentation import PresentationAgent, PresentationQualityError
from app.agents.validation import DesignValidationAgent
from app.agents.visual_review import review_rationale
from app.models.gateway import ModelGateway
from app.models.providers.base import ModelProvider
from app.models.types import ModelCapability, ModelRequest, ModelResponse
from app.schemas.creative import CreativeAgentOutput
from app.schemas.image_generation import ImageAgentOutput
from app.schemas.presentation import PresentationAgentOutput
from app.schemas.validation import DesignValidationReport
from app.workflows.creative_workflow import (
    ProductionWorkflowError,
    ensure_image_output_deliverable,
)
from tests.test_presentation_capture import reference_capture


@pytest.fixture(scope="module")
def previous_schemas():
    """Use committed pre-change DTO source, not the working-tree schema classes."""
    # Frozen source from 42054527ad752fcf826ee68c6ef4e8da533f9c50; works in shallow CI
    # checkouts and source archives without requiring an executable Git or its history.
    fixtures = Path(__file__).parent / "fixtures" / "quality_dto_42054527a"
    hashes = {
        "image_generation": "0b69c50f7f988588130ea7fbc72a51d7ef29509d911b3b55c2a8a21873aafc6a",
        "presentation": "bea45f7ac107d164f15f3df660ff5b77271109b67f767c239102b5bd7cca7d87",
    }
    modules = {}
    try:
        for name, expected_sha256 in hashes.items():
            path = fixtures / f"{name}.py.txt"
            # read_text normalizes checkout CRLF to the original LF source for hashing.
            source = path.read_text(encoding="utf-8")
            assert sha256(source.encode("utf-8")).hexdigest() == expected_sha256
            module = ModuleType(f"_previous_quality_dto_{name}")
            sys.modules[module.__name__] = module
            modules[name] = module
            exec(compile(source, str(path), "exec"), module.__dict__)
        assert "model_passed" not in modules["image_generation"].VisualDesignReview.model_fields
        assert "model_passed" not in modules["presentation"].PresentationAssetReview.model_fields
        yield modules
    finally:
        for module in modules.values():
            sys.modules.pop(module.__name__, None)


@pytest.mark.parametrize("passed", [True, False])
def test_raw_verdict_audit_fits_existing_rationale_limit(passed):
    raw = {"passed": passed, "rationale": "R" * 2000}
    rationale = review_rationale(raw)
    assert len(rationale) == 2000
    assert rationale.startswith("RRR")
    assert rationale.endswith(f"\n[delivery_policy_audit: raw_model_passed={str(passed).lower()}]")


def evidence() -> dict:
    return {
        "reviewed": True,
        "passed": False,
        "score": 0.35,
        "aesthetic_coherence": 0.2,
        "core_intent_preserved": True,
        "product_structure_valid": True,
        "hard_constraints_satisfied": True,
        "concept_translation_valid": True,
        "manufacturing_plausible": True,
        "literal_resemblance_score": 0,
        "semantic_evidence_visible": True,
        "creative_mechanism_visible": True,
        "interaction_states_valid": True,
        "product_native_integration_score": 0.98,
        "novelty_coherence_score": 0.2,
        "user_intent_score": 0.98,
        "category_fit_score": 0.98,
        "presentation_intent_satisfied": True,
        "scene_compliance_score": 0.98,
        "product_fidelity_score": 0.98,
        "same_person": True,
        "person_reference_sufficient": True,
        "person_count": 1,
        "person_consistency_score": 0.98,
        "missing_requirements": [],
        "violations": [],
        "recommendations": ["optional softer studio lighting"],
        "rationale": "All requested details are correct, but optional polish is possible.",
    }


class QualityProvider(ModelProvider):
    def __init__(self, reviews: list[dict]) -> None:
        self.reviews = reviews
        self.images: list[ModelRequest] = []
        self.vision: list[ModelRequest] = []

    @property
    def provider_id(self) -> str:
        return "quality-test"

    @property
    def capabilities(self) -> frozenset[ModelCapability]:
        return frozenset({ModelCapability.IMAGE, ModelCapability.VISION})

    async def generate(self, request: ModelRequest) -> ModelResponse:
        if request.capability == ModelCapability.IMAGE:
            self.images.append(request)
            output = {
                "images": [
                    {
                        "url": "https://assets.example/1024x1024/candidate.png",
                        "width": 1024, "height": 1024,
                    }
                ]
            }
        else:
            self.vision.append(request)
            output = self.reviews[min(len(self.vision) - 1, len(self.reviews) - 1)]
        return ModelResponse(
            provider=self.provider_id, model="test", capability=request.capability, output=output
        )


def gateway_for(reviews: list[dict]) -> tuple[ModelGateway, QualityProvider]:
    provider = QualityProvider(reviews)
    gateway = ModelGateway()
    gateway.register(provider)
    for capability in provider.capabilities:
        gateway.route(capability, provider.provider_id)
    return gateway, provider


def context(category: str, data: dict) -> AgentContext:
    return AgentContext(
        task_id=uuid4(), user_id=uuid4(), project_id=uuid4(), category=category, input=data
    )


async def generate_image(reviews: list[dict], request: dict | None = None):
    creative = CreativeAgentOutput.model_validate(
        (
            await CreativeAgent(ModelGateway()).execute(
                context(
                    "creative",
                    request or {"text": "设计银色戒指，刻字 A&B", "product_type": "戒指"},
                )
            )
        ).output
    )
    gateway, provider = gateway_for(reviews)
    output = ImageAgentOutput.model_validate(
        (
            await ImageAgent(gateway, asset_capture=reference_capture()).execute(
                context(
                    "image_generation",
                    {
                        "design_brief": creative.design_brief.model_dump(mode="json"),
                        "max_auto_refine": 2,
                    },
                )
            )
        ).output
    )
    return output, provider, creative


def display_context(*, person: bool = False) -> AgentContext:
    return context(
        "presentation",
        {
            "design_asset": {
                "url": "https://assets.example/source.png",
                "description": "silver ring with A&B engraving",
            },
            "options": {
                "auto_select_outputs": False,
                "generate_model_display": person,
                "generate_scene": not person,
                "generate_poster": False,
                "max_auto_refine": 1,
                **({"model_reference_url": "https://assets.example/person.png"} if person else {}),
            },
        },
    )


@pytest.mark.asyncio
async def test_low_optional_scores_and_model_verdict_do_not_block_creative_delivery(
    previous_schemas,
):
    output, provider, creative = await generate_image([evidence()])
    assert output.visual_review.passed is True
    assert output.visual_review.rationale.endswith(
        "[delivery_policy_audit: raw_model_passed=false]"
    )
    legacy = previous_schemas["image_generation"].ImageAgentOutput.model_validate(
        output.model_dump(mode="json")
    )
    assert legacy.visual_review.passed and legacy.visual_review.score == 0.35
    assert legacy.visual_review.rationale == output.visual_review.rationale
    assert output.visual_review.score == 0.35
    assert output.visual_review.aesthetic_coherence == 0.2
    assert output.visual_review.recommendations
    assert output.auto_refine_count == 0
    assert len(provider.images) == len(provider.vision) == 1
    ensure_image_output_deliverable(output)
    validation_context = context("creative_production", {})
    validation_context.intermediate_results = {
        "creative_agent": creative.model_dump(mode="json"),
        "image_agent": output.model_dump(mode="json"),
    }
    report = DesignValidationReport.model_validate(
        (await DesignValidationAgent(ModelGateway()).execute(validation_context)).output
    )
    assert report.passed is True
    assert not report.blockers
    assert len(report.warnings) == 2
    assert (
        "advisory quality ratings"
        in provider.vision[0].parameters["requirements"]["review_decision_policy"]
    )


@pytest.mark.asyncio
async def test_inventive_novelty_coherence_is_advisory_not_another_aesthetic_gate():
    output, provider, _ = await generate_image(
        [evidence()],
        {
            "text": "AirPods Pro 2耳机保护壳，做成迷你羽绒服一样，有趣但能正常开盖充电",
            "product_type": "耳机保护壳",
        },
    )
    assert provider.vision[0].parameters["requirements"]["creative_mechanism_plan"]["enabled"]
    assert output.visual_review.passed is True
    assert output.visual_review.novelty_coherence_score == 0.2
    assert len(provider.images) == 1
    ensure_image_output_deliverable(output)


@pytest.mark.asyncio
async def test_low_optional_scores_and_model_verdict_do_not_redraw_presentation(previous_schemas):
    gateway, provider = gateway_for([evidence()])
    output = PresentationAgentOutput.model_validate(
        (await PresentationAgent(gateway).execute(display_context())).output
    )
    review = output.reviews[0]
    assert review.passed is True
    assert review.rationale.endswith("[delivery_policy_audit: raw_model_passed=false]")
    legacy = previous_schemas["presentation"].PresentationAgentOutput.model_validate(
        output.model_dump(mode="json")
    )
    assert legacy.reviews[0].passed and legacy.reviews[0].score == 0.35
    assert legacy.reviews[0].rationale == review.rationale
    assert review.score == 0.35 and review.aesthetic_coherence == 0.2
    assert review.recommendations
    assert review.auto_refine_count == 0
    assert len(provider.images) == len(provider.vision) == 1
    assert output.generated_assets[0].asset_id == output.decision.primary_asset_id


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "patch",
    [
        {"core_intent_preserved": False},
        {"product_structure_valid": False},
        {"hard_constraints_satisfied": False},
        {"user_intent_score": 0.2},
        {"missing_requirements": ["A&B engraving"]},
        {"violations": ["wrong product"]},
    ],
)
async def test_real_creative_failures_still_block_even_with_optimistic_model(patch):
    raw = {**evidence(), "passed": True, "score": 0.98, "aesthetic_coherence": 0.98, **patch}
    output, _, _ = await generate_image([raw])
    assert output.visual_review.reviewed is True
    assert output.visual_review.passed is False
    assert output.visual_review.score == 0.98
    assert output.visual_review.rationale.endswith("[delivery_policy_audit: raw_model_passed=true]")
    with pytest.raises(ProductionWorkflowError):
        ensure_image_output_deliverable(output)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "patch",
    [
        {"core_intent_preserved": False},
        {"product_structure_valid": False},
        {"product_fidelity_score": 0.2},
        {"presentation_intent_satisfied": False},
        {"scene_compliance_score": 0.2},
        {"missing_requirements": ["A&B engraving"]},
        {"violations": ["wrong product"]},
    ],
)
async def test_real_presentation_failures_still_block(patch):
    gateway, _ = gateway_for([{**evidence(), "passed": True, **patch}])
    with pytest.raises(AgentExecutionError) as caught:
        await PresentationAgent(gateway).execute(display_context())
    assert isinstance(caught.value.__cause__, PresentationQualityError)
    assert caught.value.__cause__.rejected_reviews[0].passed is False


@pytest.mark.asyncio
async def test_selected_wrong_person_still_blocks():
    gateway, _ = gateway_for([{**evidence(), "same_person": False}])
    with pytest.raises(AgentExecutionError) as caught:
        await PresentationAgent(gateway, reference_capture=reference_capture()).execute(
            display_context(person=True)
        )
    error = caught.value.__cause__
    assert isinstance(error, PresentationQualityError)
    assert "selected person identity" in " ".join(error.rejected_reviews[0].violations)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "field,value",
    [
        ("same_person", None),
        ("same_person", 1),
        ("person_reference_sufficient", None),
        ("person_reference_sufficient", "true"),
        ("person_consistency_score", None),
        ("person_consistency_score", True),
        ("person_consistency_score", "0.98"),
        ("person_consistency_score", float("nan")),
        ("person_count", None),
        ("person_count", True),
        ("person_count", "1"),
    ],
)
async def test_selected_person_requires_explicit_typed_evidence(field, value):
    raw = evidence()
    if value is None:
        del raw[field]
    else:
        raw[field] = value
    gateway, provider = gateway_for([raw])
    with pytest.raises(AgentExecutionError) as caught:
        await PresentationAgent(gateway, reference_capture=reference_capture()).execute(
            display_context(person=True)
        )
    error = caught.value.__cause__
    assert isinstance(error, PresentationQualityError)
    assert not error.rejected_reviews[0].reviewed
    assert not error.rejected_reviews[0].passed
    assert len(provider.images) == len(provider.vision) == 1


@pytest.mark.asyncio
async def test_selected_correct_person_can_deliver_despite_optional_low_scores():
    gateway, provider = gateway_for([evidence()])
    output = PresentationAgentOutput.model_validate(
        (
            await PresentationAgent(gateway, reference_capture=reference_capture()).execute(
                display_context(person=True)
            )
        ).output
    )
    assert output.reviews[0].passed
    assert output.reviews[0].score == 0.35
    assert output.reviews[0].aesthetic_coherence == 0.2
    assert len(provider.images) == len(provider.vision) == 1


@pytest.mark.asyncio
@pytest.mark.parametrize("pipeline", ["creative", "presentation"])
@pytest.mark.parametrize(
    "field,value",
    [
        ("reviewed", None),
        ("passed", None),
        ("product_structure_valid", None),
        ("missing_requirements", None),
        ("violations", None),
        ("score", float("nan")),
        ("aesthetic_coherence", "0.9"),
        ("unavailable_reason", "provider_unavailable"),
    ],
)
async def test_incomplete_or_unknown_review_never_becomes_deliverable(pipeline, field, value):
    raw = evidence()
    if value is None:
        del raw[field]
    else:
        raw[field] = value
    if pipeline == "creative":
        output, provider, _ = await generate_image([raw])
        assert not output.visual_review.reviewed and not output.visual_review.passed
        with pytest.raises(ProductionWorkflowError):
            ensure_image_output_deliverable(output)
    else:
        gateway, provider = gateway_for([raw])
        with pytest.raises(AgentExecutionError) as caught:
            await PresentationAgent(gateway).execute(display_context())
        error = caught.value.__cause__
        assert isinstance(error, PresentationQualityError)
        assert not error.rejected_reviews[0].reviewed
    # Unknown review evidence calls for investigation, not another paid redraw.
    assert len(provider.images) == 1


@pytest.mark.asyncio
async def test_hard_repair_does_not_turn_optional_polish_into_mandatory_prompt():
    raw = {**evidence(), "missing_requirements": ["A&B engraving"]}
    gateway, provider = gateway_for([raw, evidence()])
    output = PresentationAgentOutput.model_validate(
        (await PresentationAgent(gateway).execute(display_context())).output
    )
    assert len(provider.images) == 2
    assert output.reviews[0].passed is True
    assert "restore from source: A&B engraving" in provider.images[1].prompt
    assert "optional softer studio lighting" not in provider.images[1].prompt
    assert "below the suggested" not in provider.images[1].prompt
