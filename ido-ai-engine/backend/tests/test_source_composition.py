"""Creation composition uses a stage projection, never edits the saved design contract."""

from uuid import uuid4

import pytest

from app.agents.creative import CreativeAgent
from app.agents.image import ImageAgent
from app.models.gateway import ModelGateway
from app.schemas.creative import CreativeAgentOutput
from app.schemas.image_generation import ImageAgentOutput
from app.schemas.presentation import DesignAssetInput, PresentationOptions
from app.skills.base import SkillContext
from app.skills.image_generation import PromptSkill
from app.skills.presentation import PresentationPlanningInput, PresentationPlanningSkill
from app.skills.source_composition import (
    TEMPLATE_EDIT_SOURCE_COMPOSITION,
    is_template_source_edit,
    source_review_context,
)
from app.workflows.creative_workflow import (
    ProductionWorkflowError,
    ensure_image_output_deliverable,
)
from tests.test_presentation_capture import reference_capture
from tests.test_quality_advisory import context, evidence, gateway_for

REFERENCE = "https://catalog.example/product.png"


async def creative(text, product="戒指", *, reference=True, title=None):
    user_text = {"text": text, "product_type": product}
    if reference:
        user_text["images"] = [REFERENCE]
    if title is not None:
        user_text["title"] = title
    result = await CreativeAgent(ModelGateway()).execute(context("creative", user_text))
    return CreativeAgentOutput.model_validate(result.output)


async def generate(brief, review=None):
    gateway, provider = gateway_for([review or evidence()])
    ctx = context(
        "image",
        {
            "design_brief": brief.model_dump(mode="json"),
            "reference_images": [str(url) for url in brief.reference_urls],
            "max_auto_refine": 0,
        },
    )
    result = await ImageAgent(gateway, asset_capture=reference_capture()).execute(ctx)
    return ImageAgentOutput.model_validate(result.output), provider


@pytest.mark.parametrize(
    "title,user_text,product",
    [
        ("月弧素圈戒指", "帮我在戒指刻上pp&zz一生一世，其他不变", "戒指"),
        ("交叠开口戒指", "帮我在戒指刻上zz&pp一生一世，其他不变", "戒指"),
        ("基础T恤", "把这件T恤改成蓝色，其他不变", "T恤"),
    ],
)
async def test_direct_template_edit_uses_one_source_composition_and_preserves_contract(
    title, user_text, product
):
    output = await creative(user_text, product, title=title)
    brief = output.design_brief
    original = brief.model_dump(mode="json")
    assert brief.interpretation_policy.mode == "direct"
    assert brief.identity_fingerprint.required_views
    prompt = await PromptSkill().execute(brief, SkillContext(request_id="source-test", metadata={}))
    assert TEMPLATE_EDIT_SOURCE_COMPOSITION in prompt.prompt
    assert "one coherent reviewable design board containing:" not in prompt.prompt
    assert "one clean front-and-back product board" not in prompt.prompt
    assert user_text in prompt.prompt

    image, provider = await generate(brief)
    ensure_image_output_deliverable(image)
    assert provider.images[0].parameters["reference_images"] == [REFERENCE]
    requirements = provider.vision[0].parameters["requirements"]
    assert requirements["source_composition_policy"] == TEMPLATE_EDIT_SOURCE_COMPOSITION
    assert requirements["original_request"] == user_text
    assert requirements["reference_image_url"] == REFERENCE
    assert requirements["must_have"] == brief.design_spec.must_have
    assert requirements["must_not_lose"] == brief.design_spec.must_not_lose
    assert requirements["must_avoid"] == brief.design_spec.must_avoid
    projected_identity = requirements["identity_fingerprint"]
    expected_identity = {
        k: v for k, v in original["identity_fingerprint"].items() if k != "required_views"
    }
    assert projected_identity == expected_identity
    projected_contract = requirements["category_capability"]["professional_contract"]
    assert "required_views" not in projected_contract["visual_identity"]
    assert "required_state_views" not in projected_contract["creative_affordance"]
    assert "handoff_artifacts" not in projected_contract["production"]
    assert (
        projected_contract["customization"]
        == (original["category_capability"]["professional_contract"]["customization"])
    )
    assert (
        projected_contract["review"]
        == (original["category_capability"]["professional_contract"]["review"])
    )
    assert brief.model_dump(mode="json") == original
    assert output.design_brief.identity_fingerprint.required_views == (
        output.category_capability.professional_contract.visual_identity.required_views
    )

    # A later presentation still gets the full category view package.
    plan = await PresentationPlanningSkill().execute(
        PresentationPlanningInput(
            design_asset=DesignAssetInput(url="https://assets.example/product.png"),
            design_brief=brief,
            options=PresentationOptions(),
        ),
        SkillContext(request_id=str(uuid4()), metadata={}),
    )
    assert set(brief.identity_fingerprint.required_views) <= set(plan.required_views)


@pytest.mark.parametrize(
    "user_text",
    [
        "给戒指刻上pp&zz；展示正面、侧面和内圈的多角度设计板",
        "戒指刻上pp&zz，戴在手上展示真实佩戴效果",
        "戒指刻上pp&zz，请提供内外两个视图",
        "戒指刻上pp&zz；不要多视图拼板，只要一张清晰图片",
        "Engrave pp&zz and show both the inner band and side view.",
        "Engrave pp&zz. Show a worn presentation with an engraving detail panel.",
    ],
)
async def test_explicit_composition_is_preserved_verbatim_and_overrides_the_default(user_text):
    output = await creative(user_text)
    brief = output.design_brief
    assert brief.interpretation_policy.mode == "direct"
    image, provider = await generate(brief)
    assert image.visual_review.passed
    assert user_text in provider.images[0].prompt
    requirements = provider.vision[0].parameters["requirements"]
    assert requirements["original_request"] == user_text
    assert "EXPLICIT COMPOSITION PRIORITY" in provider.images[0].prompt
    assert "Those requested views take priority" in requirements["source_composition_policy"]
    # We do not infer a new user's intent field by searching for "views" or "不要".
    assert "explicit_multi_view" not in requirements


async def test_single_composition_does_not_remove_paired_or_set_products():
    user_text = "上衣和裤子两件滑雪服都改成蓝色，保持这个套装的结构，不要增加其他物品"
    output = await creative(user_text, "滑雪服套装")
    brief = output.design_brief
    _, provider = await generate(brief)
    assert is_template_source_edit(brief)
    assert "One image does not mean one item" in provider.images[0].prompt
    assert user_text in provider.images[0].prompt
    requirements = provider.vision[0].parameters["requirements"]
    assert "both separate pieces must be present" in requirements["stage_policy"]
    assert requirements["original_request"] == user_text
    assert requirements["identity_fingerprint"]["construction_locks"] == (
        brief.identity_fingerprint.construction_locks
    )


@pytest.mark.parametrize(
    "reference,user_text,product,marker",
    [
        (False, "给戒指刻上pp&zz", "戒指", "one coherent reviewable design board"),
        (
            True,
            "有趣的蝴蝶滑雪服，放大蝴蝶并形成疏密节奏，保留运动功能",
            "滑雪服",
            "INVENTIVE PRODUCT MODE",
        ),
        (True, "把这个手机壳改成蓝色，其他不变", "手机壳", "PHONE-CASE STATE PROTOCOL"),
        (
            True,
            "把AirPods Pro 2耳机保护壳改成蓝色，其他不变",
            "耳机保护壳",
            "one clean four-panel 2x2 verification board",
        ),
        (
            True,
            "把汽车改色膜改成蓝色，其他不变",
            "汽车改色膜",
            "three-view vehicle-wrap design board",
        ),
    ],
)
async def test_other_source_protocols_keep_their_required_evidence(
    reference, user_text, product, marker
):
    output = await creative(user_text, product, reference=reference)
    brief = output.design_brief
    assert not is_template_source_edit(brief)
    prompt = await PromptSkill().execute(brief, SkillContext(request_id="source-test", metadata={}))
    assert marker in prompt.prompt
    assert TEMPLATE_EDIT_SOURCE_COMPOSITION not in prompt.prompt
    projected = source_review_context(brief)
    assert projected["identity_fingerprint"] == brief.identity_fingerprint.model_dump(mode="json")
    assert projected["category_capability"] == brief.category_capability.model_dump(mode="json")
    assert "source_composition_policy" not in projected


@pytest.mark.parametrize(
    "review",
    [
        {**evidence(), "violations": ["ring width and thickness change between actual views"]},
        {**evidence(), "missing_requirements": ["requested engraving pp&zz is missing"]},
        {
            **evidence(),
            "missing_requirements": ["trousers missing from the requested two-piece set"],
        },
    ],
)
async def test_scope_never_relabels_real_missing_details_or_cross_view_drift_as_passed(review):
    output = await creative("给戒指刻上pp&zz，其他不变")
    image, _ = await generate(output.design_brief, review)
    assert image.visual_review.reviewed and not image.visual_review.passed
    assert image.visual_review.missing_requirements == review["missing_requirements"]
    assert image.visual_review.violations == review["violations"]
    with pytest.raises(ProductionWorkflowError):
        ensure_image_output_deliverable(image)


async def test_review_projection_returns_detached_copies_and_handles_no_selected_direction():
    output = await creative("给戒指刻上pp&zz，其他不变")
    brief = output.design_brief.model_copy(update={"selected_direction": None}, deep=True)
    before = brief.model_dump(mode="json")
    projected = source_review_context(brief)
    projected["identity_fingerprint"]["construction_locks"].clear()
    projected["category_capability"]["professional_contract"]["customization"][
        "protected_zones"
    ].clear()
    assert brief.model_dump(mode="json") == before
    prompt = await PromptSkill().execute(brief, SkillContext(request_id="source-test", metadata={}))
    assert TEMPLATE_EDIT_SOURCE_COMPOSITION in prompt.prompt


async def test_real_guide_style_memorial_edit_is_single_composition_without_losing_meaning():
    user_text = (
        "月弧素圈银白戒指，保持简约柔和弧面，在内圈刻pp&zz一生一世，"
        "细腻阴刻，外圈干净素面，突出低调耐看的纪念感。"
    )
    output = await creative(user_text)
    brief = output.design_brief
    before = brief.model_dump(mode="json")
    assert brief.interpretation_policy.mode == "standard"
    assert brief.creative_expression_policy.mode == "personalized"
    assert is_template_source_edit(brief)
    image, provider = await generate(brief)
    assert image.visual_review.passed
    assert user_text in provider.images[0].prompt
    assert TEMPLATE_EDIT_SOURCE_COMPOSITION in provider.images[0].prompt
    assert "one coherent reviewable design board containing:" not in provider.images[0].prompt
    requirements = provider.vision[0].parameters["requirements"]
    assert requirements["original_request"] == user_text
    assert requirements["source_composition_policy"] == TEMPLATE_EDIT_SOURCE_COMPOSITION
    assert "required_views" not in requirements["identity_fingerprint"]
    assert brief.model_dump(mode="json") == before


@pytest.mark.parametrize("mode", ["direct", "standard"])
@pytest.mark.parametrize(
    "enabled_field",
    [
        "creative_mechanism_plan",
        "concept_graph",
        "semantic_mapping",
    ],
)
async def test_enabled_advanced_plans_keep_source_evidence_even_with_simple_interpretation(
    mode, enabled_field
):
    from app.schemas.creative import InterpretationMode

    output = await creative("给戒指刻上pp&zz，其他不变")
    brief = output.design_brief.model_copy(deep=True)
    brief.interpretation_policy = brief.interpretation_policy.model_copy(
        update={"mode": InterpretationMode(mode)}
    )
    setattr(
        brief, enabled_field, getattr(brief, enabled_field).model_copy(update={"enabled": True})
    )
    assert not is_template_source_edit(brief)
    projected = source_review_context(brief)
    assert projected["identity_fingerprint"] == brief.identity_fingerprint.model_dump(mode="json")
    assert "source_composition_policy" not in projected


async def test_high_concept_source_keeps_existing_multiview_contract():
    output = await creative("做一条纪念从迁居到归属的项链，要抽象，不要画房子或地图", "项链")
    brief = output.design_brief
    assert brief.interpretation_policy.mode == "high_concept"
    assert not is_template_source_edit(brief)
    projected = source_review_context(brief)
    assert projected["identity_fingerprint"]["required_views"] == (
        brief.identity_fingerprint.required_views
    )
    prompt = await PromptSkill().execute(brief, SkillContext(request_id="source-test", metadata={}))
    assert TEMPLATE_EDIT_SOURCE_COMPOSITION not in prompt.prompt
    assert "one coherent reviewable design board" in prompt.prompt


async def test_custom_prompt_template_keeps_the_same_source_composition_as_review():
    from app.schemas.prompts import CreatePromptRequest
    from tests.test_knowledge_prompt_system import build_phase5_services

    output = await creative("给戒指刻上pp&zz，其他不变")
    brief = output.design_brief
    _, _, prompts = build_phase5_services()
    definition = await prompts.create(
        CreatePromptRequest(
            key="source-composition.custom",
            name="Synthetic source template",
            template="Product {product_type}; complete edit: {user_request}; anchors: {anchors}",
            variables=["product_type", "user_request", "anchors"],
        )
    )
    gateway, provider = gateway_for([evidence()])
    ctx = context(
        "image",
        {
            "design_brief": brief.model_dump(mode="json"),
            "reference_images": [REFERENCE],
            "prompt_id": str(definition.prompt_id),
            "prompt_variables": {
                "anchors": "; ".join(
                    [
                        *brief.design_spec.must_have,
                        *brief.design_spec.must_not_lose,
                    ]
                )
            },
            "max_auto_refine": 0,
        },
    )
    result = await ImageAgent(gateway, prompts, asset_capture=reference_capture()).execute(ctx)
    image = ImageAgentOutput.model_validate(result.output)
    ensure_image_output_deliverable(image)
    assert "complete edit: " + brief.user_request in provider.images[0].prompt
    assert TEMPLATE_EDIT_SOURCE_COMPOSITION in provider.images[0].prompt
    assert provider.vision[0].parameters["requirements"]["source_composition_policy"] == (
        TEMPLATE_EDIT_SOURCE_COMPOSITION
    )
