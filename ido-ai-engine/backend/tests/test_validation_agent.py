from uuid import uuid4

import pytest

from app.agents.context import AgentContext
from app.agents.creative import CreativeAgent
from app.agents.validation import DesignValidationAgent
from app.models.gateway import ModelGateway
from app.schemas.creative import CreativeAgentOutput
from app.schemas.image_generation import ImageAgentOutput
from app.schemas.validation import DesignValidationReport


async def creative_output() -> CreativeAgentOutput:
    agent = CreativeAgent(ModelGateway())
    context = AgentContext(
        task_id=uuid4(),
        project_id=uuid4(),
        user_id=uuid4(),
        category="creative",
        input={"text": "有老虎刺绣的滑雪服", "product_type": "滑雪服"},
    )
    return CreativeAgentOutput.model_validate((await agent.execute(context)).output)


def image_output(
    *,
    reviewed: bool = True,
    passed: bool = True,
    score: float = 0.9,
    aesthetic: float = 0.9,
    core: bool = True,
    structure: bool = True,
    missing: list[str] | None = None,
    violations: list[str] | None = None,
) -> ImageAgentOutput:
    return ImageAgentOutput.model_validate(
        {
            "prompt": {
                "prompt": "compiled prompt",
                "negative_prompt": "watermark",
                "parameters": {},
            },
            "images": [
                {
                    "url": "https://assets.example/design.png",
                    "provider": "test-image",
                    "model": "test-image",
                }
            ],
            "quality": {"passed": True, "score": 1, "checks": [], "warnings": []},
            "visual_review": {
                "reviewed": reviewed,
                "passed": passed,
                "score": score,
                "core_intent_preserved": core,
                "product_structure_valid": structure,
                "aesthetic_coherence": aesthetic,
                "missing_requirements": missing or [],
                "violations": violations or [],
                "strengths": [],
                "recommendations": [],
                "rationale": "test review",
                "unavailable_reason": None if reviewed else "provider_unavailable",
            },
            "auto_refine_count": 0,
        }
    )


async def validate(image: ImageAgentOutput) -> DesignValidationReport:
    creative = await creative_output()
    context = AgentContext(
        task_id=uuid4(),
        project_id=uuid4(),
        user_id=uuid4(),
        category="creative_production",
        input={},
        intermediate_results={
            "creative_agent": creative.model_dump(mode="json"),
            "image_agent": image.model_dump(mode="json"),
        },
    )
    result = await DesignValidationAgent(ModelGateway()).execute(context)
    return DesignValidationReport.model_validate(result.output)


@pytest.mark.asyncio
async def test_visual_review_unavailable_blocks_delivery() -> None:
    report = await validate(image_output(reviewed=False, passed=False, score=0, aesthetic=0))

    assert report.passed is False
    assert report.outcome == "design_gate_blocked"
    assert "visual_review_executed" in {check.key for check in report.checks if not check.passed}


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("image", "failed_key"),
    [
        (image_output(core=False), "visual_core_intent_preserved"),
        (image_output(structure=False), "visual_product_structure_valid"),
        (image_output(missing=["老虎刺绣"]), "visual_requirements_complete"),
        (image_output(violations=["可见品牌标志"]), "visual_avoid_rules_respected"),
    ],
)
async def test_each_visual_hard_gate_blocks_delivery(
    image: ImageAgentOutput, failed_key: str
) -> None:
    report = await validate(image)

    assert report.passed is False
    assert failed_key in {check.key for check in report.checks if not check.passed}


@pytest.mark.asyncio
async def test_visual_scores_at_threshold_pass_delivery() -> None:
    report = await validate(image_output(score=0.8, aesthetic=0.8))

    assert report.passed is True
    assert report.outcome == "design_gate_passed"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("image", "warning_key"),
    [
        (image_output(score=0.2), "visual_score_threshold"),
        (image_output(aesthetic=0.2), "aesthetic_score_threshold"),
    ],
)
async def test_optional_scores_warn_without_blocking_delivery(
    image: ImageAgentOutput, warning_key: str
) -> None:
    report = await validate(image)
    assert report.passed is True
    assert not report.blockers
    assert report.warnings
    check = next(check for check in report.checks if check.key == warning_key)
    assert check.passed is False
    assert check.severity == "warning"
