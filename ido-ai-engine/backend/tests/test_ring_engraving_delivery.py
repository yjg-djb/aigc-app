"""Offline ring-edit regressions; synthetic review evidence never calls a provider."""

from uuid import uuid4

import pytest

from app.agents.creative import CreativeAgent
from app.agents.image import ImageAgent
from app.agents.validation import DesignValidationAgent
from app.models.gateway import ModelGateway, ModelInvocationError
from app.models.types import ModelCapability, ModelRequest, ModelResponse
from app.schemas.creative import CreativeAgentOutput, InterpretationMode
from app.schemas.image_generation import ImageAgentOutput
from app.schemas.validation import DesignValidationReport
from app.workflows.creative_workflow import (
    ProductionWorkflowError,
    ensure_image_output_deliverable,
)
from tests.test_presentation_capture import reference_capture
from tests.test_quality_advisory import QualityProvider, context, evidence, gateway_for

OPEN_RING = ("交叠开口戒指", "https://catalog.example/overlap-ring.png")
CLOSED_RING = ("月弧素圈戒指", "https://catalog.example/moon-band.png")


async def ring_output(
    gateway: ModelGateway,
    template: tuple[str, str],
    lettering: str,
    *,
    owner=None,
    max_auto_refine: int = 1,
):
    title, reference = template
    creative_context = context(
        "creative",
        {
            "text": f"帮我在戒指刻上{lettering}",
            "title": title,
            "product_type": "戒指",
            "images": [reference],
        },
    )
    if owner is not None:
        creative_context = creative_context.model_copy(update={"user_id": owner})
    creative = CreativeAgentOutput.model_validate(
        (await CreativeAgent(ModelGateway()).execute(creative_context)).output
    )
    image_context = creative_context.model_copy(
        update={
            "category": "image_generation",
            "input": {
                "design_brief": creative.design_brief.model_dump(mode="json"),
                # Match the two channels emitted by DesignerReferenceService.
                "reference_images": [reference],
                "max_auto_refine": max_auto_refine,
            },
        }
    )
    output = ImageAgentOutput.model_validate(
        (await ImageAgent(gateway, asset_capture=reference_capture()).execute(image_context)).output
    )
    return creative, output, image_context


async def test_switching_ring_templates_keeps_exact_lettering_and_current_reference():
    """Same account, new projects: old initials/reference cannot leak into the next edit."""
    gateway, provider = gateway_for([evidence()])
    owner = uuid4()
    projects = []
    for template, lettering in (
        (OPEN_RING, "zz&pp一生一世"),
        (CLOSED_RING, "pp&zz一生一世"),
    ):
        creative, output, execution = await ring_output(
            gateway, template, lettering, owner=owner
        )
        projects.append(execution.project_id)
        assert creative.design_brief.interpretation_policy.mode is InterpretationMode.DIRECT
        assert [str(url) for url in creative.design_brief.reference_urls] == [template[1]]
        assert lettering in creative.design_brief.design_spec.original_request
        assert lettering in provider.images[-1].prompt
        assert provider.images[-1].parameters["reference_images"] == [template[1]]
        assert provider.vision[-1].parameters["requirements"]["reference_image_url"] == template[1]
        assert output.visual_review.passed
        assert output.visual_review.score == 0.35
        assert output.visual_review.aesthetic_coherence == 0.2
        assert output.auto_refine_count == 0
        ensure_image_output_deliverable(output)
        validation = execution.model_copy(
            update={
                "category": "creative_production",
                "intermediate_results": {
                    "creative_agent": creative.model_dump(mode="json"),
                    "image_agent": output.model_dump(mode="json"),
                },
            }
        )
        report = DesignValidationReport.model_validate(
            (await DesignValidationAgent(ModelGateway()).execute(validation)).output
        )
        assert report.passed and not report.blockers
    assert len(set(projects)) == 2
    assert len(provider.images) == len(provider.vision) == 2
    assert "zz&pp一生一世" not in provider.images[-1].prompt
    assert OPEN_RING[1] not in provider.images[-1].parameters["reference_images"]


@pytest.mark.parametrize(
    "field,problem",
    [
        ("missing_requirements", "缺少完整刻字pp&zz一生一世"),
        ("violations", "刻字顺序错误：显示zz&pp一生一世，应为pp&zz一生一世"),
    ],
)
async def test_missing_or_reversed_engraving_stays_blocked_after_bounded_repair(field, problem):
    raw = {
        **evidence(),
        "passed": True,
        "score": 0.98,
        "aesthetic_coherence": 0.98,
        field: [problem],
    }
    gateway, provider = gateway_for([raw])
    _, output, _ = await ring_output(gateway, CLOSED_RING, "pp&zz一生一世")
    assert output.visual_review.reviewed and not output.visual_review.passed
    assert getattr(output.visual_review, field) == [problem]
    assert output.auto_refine_count == 1
    assert len(provider.images) == len(provider.vision) == 2
    assert problem in provider.images[1].prompt
    assert all("pp&zz一生一世" in request.prompt for request in provider.images)
    assert provider.images[0].parameters["reference_images"] == [CLOSED_RING[1]]
    repaired_references = provider.images[1].parameters["reference_images"]
    assert repaired_references[0] == CLOSED_RING[1]
    assert len(repaired_references) == 2
    assert repaired_references[1].startswith("data:image/png;base64,")
    assert all(
        request.parameters["requirements"]["reference_image_url"] == CLOSED_RING[1]
        for request in provider.vision
    )
    with pytest.raises(ProductionWorkflowError) as caught:
        ensure_image_output_deliverable(output)
    assert caught.value.code == "image_asset_review_failed"


class TimeoutVisionProvider(QualityProvider):
    async def generate(self, request: ModelRequest) -> ModelResponse:
        if request.capability is ModelCapability.VISION:
            self.vision.append(request)
            raise ModelInvocationError("synthetic vision timeout", code="MODEL_TIMEOUT")
        return await super().generate(request)


async def test_vision_timeout_does_not_redraw_or_claim_an_engraving_violation():
    provider = TimeoutVisionProvider([evidence()])
    gateway = ModelGateway(
        {provider.provider_id: provider},
        {capability: provider.provider_id for capability in provider.capabilities},
    )
    _, output, _ = await ring_output(
        gateway, CLOSED_RING, "pp&zz一生一世", max_auto_refine=2
    )
    assert len(provider.images) == len(provider.vision) == 1
    assert output.auto_refine_count == 0
    assert not output.visual_review.reviewed and not output.visual_review.passed
    assert output.visual_review.unavailable_reason == "MODEL_TIMEOUT"
    assert not output.visual_review.missing_requirements
    assert not output.visual_review.violations
    with pytest.raises(ProductionWorkflowError):
        ensure_image_output_deliverable(output)
