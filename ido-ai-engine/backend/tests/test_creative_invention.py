from uuid import uuid4

import pytest

from app.agents.context import AgentContext
from app.agents.creative import CreativeAgent
from app.models.gateway import ModelGateway
from app.schemas.creative import (
    CreativeAgentOutput,
    CreativeExpressionMode,
    CreativeMechanism,
    CustomizationMode,
)
from app.schemas.presentation import DesignAssetInput, PresentationOptions
from app.skills.base import SkillContext
from app.skills.image_generation import PromptSkill
from app.skills.presentation import PresentationPlanningInput, PresentationPlanningSkill


async def _creative(text: str, product_type: str) -> CreativeAgentOutput:
    result = await CreativeAgent(ModelGateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="creative",
            input={"text": text, "product_type": product_type},
        )
    )
    return CreativeAgentOutput.model_validate(result.output)


@pytest.mark.asyncio
async def test_simple_work_stays_standard_without_creative_mechanisms() -> None:
    output = await _creative("做一个简洁的黑色陶瓷杯，不要图案", "陶瓷杯")

    assert output.interpretation_policy.mode == "direct"
    assert output.creative_expression_policy.mode is CreativeExpressionMode.STANDARD
    assert output.creative_mechanism_plan.enabled is False
    assert output.creative_mechanism_plan.mechanisms == []
    assert "DIRECT EXPRESSION RULE" in output.prompt_preparation.prompt
    assert "APPROVED CREATIVE MECHANISMS" not in output.prompt_preparation.prompt


@pytest.mark.asyncio
async def test_compound_colors_are_structured_without_enabling_invention() -> None:
    output = await _creative(
        "做一个简洁的雾白陶瓷咖啡杯，细黑杯沿，不要图案",
        "咖啡杯",
    )

    assert output.creative_expression_policy.mode is CreativeExpressionMode.STANDARD
    assert output.style.color_palette == ["雾白", "black"]


@pytest.mark.asyncio
async def test_personal_high_concept_does_not_auto_enable_playful_shape() -> None:
    output = await _creative(
        "做一条纪念从迁居到归属的项链，要抽象，不要画房子或地图",
        "项链",
    )

    assert output.interpretation_policy.mode == "high_concept"
    assert output.creative_expression_policy.mode is CreativeExpressionMode.PERSONALIZED
    assert output.creative_mechanism_plan.enabled is False


@pytest.mark.asyncio
async def test_earbud_case_can_use_product_native_object_metaphor() -> None:
    output = await _creative(
        "AirPods Pro 2耳机保护壳，做成迷你羽绒服一样，有趣但能正常开盖充电",
        "耳机保护壳",
    )

    plan = output.creative_mechanism_plan
    assert output.creative_expression_policy.mode is CreativeExpressionMode.INVENTIVE
    assert plan.enabled is True
    assert CreativeMechanism.OBJECT_METAPHOR in plan.mechanisms
    assert CreativeMechanism.MATERIAL_CONTRAST in plan.mechanisms
    assert plan.change_depth is CustomizationMode.STRUCTURAL
    assert any("原充电盒" in value or "不可改变" in value for value in plan.product_native_evidence)
    assert any("naturally open" in value for value in plan.interaction_states)
    assert "APPROVED CREATIVE MECHANISMS" in output.prompt_preparation.prompt
    image_prompt = await PromptSkill().execute(
        output.design_brief,
        SkillContext(request_id="creative-invention-test", metadata={}),
    )
    assert "INVENTIVE PRODUCT MODE" in image_prompt.prompt
    assert "INVENTIVE SHELL KEEP-OUT RULE" in image_prompt.prompt
    assert len(output.design_brief.identity_fingerprint.silhouette_locks) >= 3


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("text", "product_type", "mechanism", "max_depth", "state_marker"),
    [
        (
            "有趣的蝴蝶滑雪服，放大蝴蝶并形成疏密节奏，保留运动功能",
            "滑雪服",
            CreativeMechanism.MOTIF_SCALE_RHYTHM,
            CustomizationMode.SURFACE_GRAPHIC,
            "skiing movement",
        ),
        (
            "开灯后影子出现第二层图案的床头灯，关灯时外形也要完整",
            "床头灯",
            CreativeMechanism.LIGHT_SHADOW_REVEAL,
            CustomizationMode.COMPONENT,
            "light on",
        ),
        (
            "SUV车身贴膜，只有某个侧角度能拼成完整图案，要有惊喜",
            "汽车贴膜",
            CreativeMechanism.ANAMORPHIC_VIEWPOINT,
            CustomizationMode.SURFACE_GRAPHIC,
            "primary composite viewpoint",
        ),
    ],
)
async def test_inventive_mechanisms_cross_categories(
    text: str,
    product_type: str,
    mechanism: CreativeMechanism,
    max_depth: CustomizationMode,
    state_marker: str,
) -> None:
    output = await _creative(text, product_type)

    plan = output.creative_mechanism_plan
    assert output.creative_expression_policy.mode is CreativeExpressionMode.INVENTIVE
    assert mechanism in plan.mechanisms
    assert plan.change_depth is max_depth
    assert any(state_marker in state for state in plan.interaction_states)
    assert all("工艺" not in item for item in plan.design_operations)


@pytest.mark.asyncio
async def test_high_safety_category_caps_unsafe_transform_request() -> None:
    output = await _creative(
        "做一个有趣可变形的宠物胸背，能变成小翅膀",
        "宠物胸背",
    )

    plan = output.creative_mechanism_plan
    assert output.creative_expression_policy.mode is CreativeExpressionMode.INVENTIVE
    assert plan.enabled is True
    assert CreativeMechanism.STATE_TRANSFORM not in plan.mechanisms
    assert plan.change_depth is CustomizationMode.SURFACE_GRAPHIC
    assert any("勒颈" in value for value in plan.hard_rejections)


@pytest.mark.asyncio
async def test_presentation_plan_preserves_inventive_identity_and_states() -> None:
    output = await _creative(
        "开灯后影子出现第二层图案的床头灯，关灯时外形也要完整",
        "床头灯",
    )
    plan = await PresentationPlanningSkill().execute(
        PresentationPlanningInput(
            design_asset=DesignAssetInput(
                url="https://assets.example/inventive-lamp.png",
                description="approved inventive lamp",
            ),
            design_brief=output.design_brief,
            options=PresentationOptions(),
        ),
        SkillContext(request_id="creative-presentation-test", metadata={}),
    )

    assert "light off" in plan.required_views
    assert "light on" in plan.required_views
    assert any("creative mechanism" in rule for rule in plan.fidelity_rules)
    assert "creative payoff" in plan.scene_direction


@pytest.mark.asyncio
async def test_visual_comparison_does_not_become_an_object_metaphor() -> None:
    output = await _creative(
        "开灯后墙上出现像铅笔线从凌乱到有序的床头灯，不要文字和画笔图标",
        "床头灯",
    )

    assert CreativeMechanism.LIGHT_SHADOW_REVEAL in output.creative_mechanism_plan.mechanisms
    assert CreativeMechanism.OBJECT_METAPHOR not in output.creative_mechanism_plan.mechanisms
