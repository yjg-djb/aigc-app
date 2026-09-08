import json
from uuid import uuid4

import pytest

from app.agents.context import AgentContext
from app.agents.creative import CreativeAgent
from app.models.gateway import ModelGateway
from app.schemas.creative import CreativeAgentOutput
from app.skills.base import SkillContext
from app.skills.image_generation import PromptSkill


async def _creative(text: str, product_type: str) -> CreativeAgentOutput:
    execution = await CreativeAgent(ModelGateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="creative",
            input={"text": text, "product_type": product_type},
        )
    )
    return CreativeAgentOutput.model_validate(execution.output)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("text", "product_type", "expected_skill", "expected_subcategory"),
    [
        (
            "手机壳做低饱和水彩，不要文字",
            "手机壳",
            "category.device_accessory.phone_case",
            "phone_case",
        ),
        (
            "AirPods耳机保护壳做从密到疏的线条，不要音符",
            "耳机保护壳",
            "category.device_accessory.earbud_case",
            "earbud_case",
        ),
    ],
)
async def test_device_case_skill_routes_by_product_not_supplier_process(
    text: str,
    product_type: str,
    expected_skill: str,
    expected_subcategory: str,
) -> None:
    output = await _creative(text, product_type)
    capability = output.category_capability
    serialized = capability.model_dump(mode="json")

    assert capability.specialist_skill_id == expected_skill
    assert capability.subcategory == expected_subcategory
    assert "process_options" not in serialized
    assert "selected_process" not in serialized
    assert any("供应链系统" in value for value in capability.manufacturability_checks)
    assert any("不在创作阶段" in value for value in capability.material_guidance)
    assert capability.composition_guidance
    assert capability.abstract_form_guidance
    assert capability.abstract_form_exclusions
    assert output.interaction_policy.max_auto_refine == 2
    assert capability.professional_contract.review.min_creative_score == 0.90
    assert capability.professional_contract.review.min_presentation_fidelity == 0.95


@pytest.mark.asyncio
async def test_phone_case_skill_locks_screen_device_and_native_composition() -> None:
    output = await _creative(
        "我想要一个上班也能用的手机壳，雾灰蓝、炭灰和一点暖珊瑚色，灵感来自城市速写，"
        "简洁，不要字，也别影响镜头和按键",
        "手机壳",
    )
    capability = output.category_capability
    contract = capability.professional_contract
    fingerprint = output.design_brief.identity_fingerprint
    assert fingerprint is not None

    assert capability.subcategory == "phone_case"
    assert output.design_brief.color_palette[:3] == ["雾灰蓝", "炭灰", "暖珊瑚色"]
    assert fingerprint.palette[:3] == ["雾灰蓝", "炭灰", "暖珊瑚色"]
    assert any("手机正面" in value for value in capability.functional_defaults)
    assert any("摄像头岛" in value for value in capability.composition_guidance)
    assert any("贴上去" in value for value in capability.composition_guidance)
    assert any("居中徽章" in value for value in capability.abstract_form_exclusions)
    assert any("普通海报" in value for value in capability.visual_risk_checks)
    assert any("front view" in value and "screen" in value for value in fingerprint.required_views)
    assert any("front glass" in value for value in fingerprint.protected_zones)
    assert "must never repeat the back-case artwork" in contract.presentation.scene_direction

    prompt = await PromptSkill().execute(
        output.design_brief,
        SkillContext(request_id=str(uuid4()), metadata={}),
    )
    assert "PHONE-CASE STATE PROTOCOL" in prompt.prompt
    assert "PHONE FRONT VIEW RULE" in prompt.prompt
    assert "CONVENTIONAL FULL-SHELL LOCK" in prompt.prompt
    assert "bumper-only" in prompt.prompt
    assert "SELECTED CUSTOMIZATION PROCESS" not in prompt.prompt
    assert "artwork on phone screen" in prompt.negative_prompt
    assert "skeleton case" in prompt.negative_prompt


@pytest.mark.asyncio
async def test_earbud_case_skill_locks_outer_shell_and_split_aware_design() -> None:
    output = await _creative(
        "我想要一个不幼稚、有设计感的AirPods耳机保护壳，灵感是声音从杂乱逐渐变得清晰。"
        "不要画声波图标、音符、耳朵或文字，用从密集到舒展的线条、柔和层次和负空间表达；"
        "保持开盖、取耳机、指示灯和充电正常。",
        "耳机保护壳",
    )
    capability = output.category_capability
    fingerprint = output.design_brief.identity_fingerprint
    assert fingerprint is not None

    assert capability.subcategory == "earbud_case"
    assert output.concept_graph.relationship_sequence == [
        "杂乱与高密度",
        "节奏开始分离",
        "线距逐步舒展",
        "清晰与留白",
    ]
    assert any("保护壳是包覆" in value for value in capability.functional_defaults)
    assert any("同一视觉句子" in value for value in capability.composition_guidance)
    assert any("指示灯" in value for value in capability.composition_guidance)
    assert any("手机壳版式" in value for value in capability.abstract_form_exclusions)
    assert any("原充电盒内腔" in value for value in capability.visual_risk_checks)
    assert any("correct earbud count" in value for value in fingerprint.required_views)
    assert any("charging-case split line" in value for value in fingerprint.protected_zones)

    prompt = await PromptSkill().execute(
        output.design_brief,
        SkillContext(request_id=str(uuid4()), metadata={}),
    )
    assert "EARBUD-CASE STATE PROTOCOL" in prompt.prompt
    assert "OPEN STATE RULE" in prompt.prompt
    assert "AIRPODS FACTORY-STATE LOCK" in prompt.prompt
    assert "AIRPODS PRO 2 USB-C CONTROL MAP" in prompt.prompt
    assert "PROTECTIVE TOP LOCK" in prompt.prompt
    assert "FUNCTION KEEP-OUT RULE" in prompt.prompt
    assert "NON-LITERAL LINE RULE" in prompt.prompt
    assert "one clean four-panel 2x2 verification board" in prompt.prompt
    assert "rear pairing-button access" in prompt.prompt
    assert "EARBUD DESIGN-BOARD RULE" in prompt.prompt
    assert "SELECTED CUSTOMIZATION PROCESS" not in prompt.prompt
    assert "detached protective lid" in prompt.negative_prompt
    assert "artwork inside charging wells" in prompt.negative_prompt
    assert "dark earbuds" in prompt.negative_prompt
    assert "literal water waves" in prompt.negative_prompt


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("text", "product_type"),
    [
        ("手机壳用UV打印做蓝色水彩", "手机壳"),
        ("耳机壳做3D打印浅山脊", "耳机保护壳"),
        ("手机壳用激光雕刻做城市线稿", "手机壳"),
    ],
)
async def test_supplier_terms_never_create_agent_process_routing(
    text: str, product_type: str
) -> None:
    output = await _creative(text, product_type)
    capability_json = json.dumps(
        output.category_capability.model_dump(mode="json"), ensure_ascii=False
    )
    prompt = await PromptSkill().execute(
        output.design_brief,
        SkillContext(request_id=str(uuid4()), metadata={}),
    )

    assert "selected_process" not in capability_json
    assert "process_options" not in capability_json
    assert "候选工艺" not in capability_json
    assert "SELECTED CUSTOMIZATION PROCESS" not in prompt.prompt
