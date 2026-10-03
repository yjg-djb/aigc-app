from uuid import uuid4

import pytest

from app.agents.base import AgentExecutionError
from app.agents.context import AgentContext
from app.agents.creative import CreativeAgent
from app.agents.presentation import PresentationAgent, PresentationQualityError
from app.models.gateway import ModelGateway
from app.models.providers.base import ModelProvider
from app.models.types import ModelCapability, ModelRequest, ModelResponse
from app.schemas.creative import CreativeAgentOutput
from app.schemas.presentation import (
    PresentationAgentOutput,
    PresentationAssetKind,
    PresentationAssetReview,
    PresentationPrompt,
)


class TrackingPresentationProvider(ModelProvider):
    def __init__(self) -> None:
        self.calls: list[ModelRequest] = []

    @property
    def provider_id(self) -> str:
        return "presentation-image"

    @property
    def capabilities(self) -> frozenset[ModelCapability]:
        return frozenset({ModelCapability.IMAGE})

    async def generate(self, request: ModelRequest) -> ModelResponse:
        self.calls.append(request)
        kind = request.metadata["asset_kind"]
        return ModelResponse(
            provider=self.provider_id,
            model=request.model or "sdxl-commercial",
            capability=request.capability,
            output={
                "images": [
                    {
                        "url": (
                            f"https://assets.example/{request.parameters['width']}"
                            f"x{request.parameters['height']}/{kind}.png"
                        ),
                        "width": request.parameters["width"],
                        "height": request.parameters["height"],
                    }
                ]
            },
        )


class OneSceneFailureProvider(TrackingPresentationProvider):
    async def generate(self, request: ModelRequest) -> ModelResponse:
        if request.metadata["asset_kind"] == "scene":
            self.calls.append(request)
            raise RuntimeError("upstream rate limit")
        return await super().generate(request)


class TrackingPresentationVisionProvider(ModelProvider):
    def __init__(self, outcomes: list[bool] | None = None) -> None:
        self.calls: list[ModelRequest] = []
        self.outcomes = list(outcomes or [])

    @property
    def provider_id(self) -> str:
        return "presentation-vision"

    @property
    def capabilities(self) -> frozenset[ModelCapability]:
        return frozenset({ModelCapability.VISION})

    async def generate(self, request: ModelRequest) -> ModelResponse:
        self.calls.append(request)
        passed = self.outcomes.pop(0) if self.outcomes else True
        return ModelResponse(
            provider=self.provider_id,
            model="presentation-review-test",
            capability=request.capability,
            output={
                "reviewed": True,
                "passed": passed,
                "score": 0.96 if passed else 0.65,
                "core_intent_preserved": passed,
                "product_structure_valid": True,
                "aesthetic_coherence": 0.95,
                "presentation_intent_satisfied": passed,
                "scene_compliance_score": 0.95 if passed else 0.6,
                "product_fidelity_score": 0.96 if passed else 0.65,
                "missing_requirements": [] if passed else ["exact product motif"],
                "violations": [],
                "recommendations": [] if passed else ["restore the source motif"],
                "rationale": "source and presentation candidate were compared",
                **(
                    {
                        "same_person": True,
                        "person_reference_sufficient": True,
                        "person_count": 1,
                        "person_consistency_score": 0.96,
                    }
                    if request.parameters.get("requirements", {}).get("person_reference_url")
                    else {}
                ),
            },
        )


def build_presentation_gateway() -> tuple[ModelGateway, TrackingPresentationProvider]:
    provider = TrackingPresentationProvider()
    vision = TrackingPresentationVisionProvider()
    gateway = ModelGateway()
    gateway.register(provider)
    gateway.register(vision)
    gateway.route(ModelCapability.IMAGE, provider.provider_id)
    gateway.route(ModelCapability.VISION, vision.provider_id)
    return gateway, provider


def build_review_sequence_gateway(
    outcomes: list[bool],
) -> tuple[ModelGateway, TrackingPresentationProvider, TrackingPresentationVisionProvider]:
    image = TrackingPresentationProvider()
    vision = TrackingPresentationVisionProvider(outcomes)
    gateway = ModelGateway()
    gateway.register(image)
    gateway.register(vision)
    gateway.route(ModelCapability.IMAGE, image.provider_id)
    gateway.route(ModelCapability.VISION, vision.provider_id)
    return gateway, image, vision


@pytest.mark.asyncio
async def test_vehicle_wrap_presentation_preserves_vehicle_and_panel_map() -> None:
    creative_result = await CreativeAgent(ModelGateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="creative",
            input={
                "text": "为黑色SUV设计电光蓝和银灰汽车拉花，不覆盖车窗和传感器",
                "product_type": "汽车贴膜",
            },
        )
    )
    brief = CreativeAgentOutput.model_validate(creative_result.output).design_brief
    gateway, image, vision = build_review_sequence_gateway([])

    execution = await PresentationAgent(gateway).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="presentation",
            input={
                "design_asset": {
                    "url": "https://assets.example/vehicle-wrap-board.png",
                    "description": "同一辆SUV的汽车车身贴膜三视图",
                },
                "design_brief": brief.model_dump(mode="json"),
            },
        )
    )

    output = PresentationAgentOutput.model_validate(execution.output)
    assert output.plan.product_family == "vehicle_wrap"
    assert output.plan.subcategory == "body_wrap"
    assert output.plan.specialist_profile_id == "presentation.vehicle_wrap.body_wrap"
    assert len(output.plan.required_views) == 3
    assert output.plan.protected_zones
    assert output.plan.min_product_fidelity == 0.93
    assert [kind.value for kind in output.plan.output_kinds] == ["scene", "poster"]
    assert output.plan.primary_kind.value == "scene"
    assert "exact vehicle make/model" in " ".join(output.plan.fidelity_rules)
    assert "exact wrap or window-film mapping" in " ".join(output.plan.fidelity_rules)
    scene_call = image.calls[0]
    assert "Render exactly one instance of that same vehicle" in scene_call.prompt
    assert "one continuous wrap map" in scene_call.prompt
    assert "mirrored wrap" in str(scene_call.parameters["negative_prompt"])
    review_requirements = vision.calls[0].parameters["requirements"]
    assert "exact vehicle make/model" in " ".join(review_requirements["must_not_lose"])
    assert "exact wrap or window-film mapping" in " ".join(review_requirements["locked_aspects"])


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("request_text", "product_type", "subcategory"),
    [
        ("为两个人设计有共同意义的婚戒", "婚戒", "wedding_ring"),
        ("重新创作一套有山河节奏的中式婚服", "中式婚服", "chinese_wedding"),
        ("设计一个适合通勤的米白色手提包", "手提包", "handbag"),
    ],
)
async def test_market_priority_subcategory_drives_its_own_display_profile(
    request_text: str, product_type: str, subcategory: str
) -> None:
    creative_result = await CreativeAgent(ModelGateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="creative",
            input={"text": request_text, "product_type": product_type},
        )
    )
    brief = CreativeAgentOutput.model_validate(creative_result.output).design_brief
    gateway, image = build_presentation_gateway()

    execution = await PresentationAgent(gateway).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="presentation",
            input={
                "design_asset": {
                    "url": "https://assets.example/approved-design-board.png",
                    "description": f"approved {product_type} design board",
                },
                "design_brief": brief.model_dump(mode="json"),
            },
        )
    )

    output = PresentationAgentOutput.model_validate(execution.output)
    assert output.plan.subcategory == subcategory
    assert brief.category_capability is not None
    assert output.plan.specialist_profile_id == (
        f"presentation.{brief.category_capability.family}.{subcategory}"
    )
    assert output.plan.required_views
    assert output.plan.protected_zones
    assert output.plan.min_product_fidelity == 0.93
    assert output.plan.primary_kind.value == "model_display"
    assert all(review.passed for review in output.reviews)
    assert any("MINIMUM PRODUCT FIDELITY: 0.93" in call.prompt for call in image.calls)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("request_text", "product_type", "family", "subcategory", "prompt_lock"),
    [
        (
            "设计一个适配指定机型的雾蓝色手机壳，不遮挡镜头和接口",
            "手机壳",
            "device_accessory",
            "phone_case",
            "Reuse the exact exterior artwork or engraving path",
        ),
        (
            "设计一个黑金环绕图案的随行杯，保留杯盖和饮口",
            "随行杯",
            "drinkware",
            "tumbler",
            "preserve body taper, handle or grip, lid, seal",
        ),
        (
            "设计一套能装四件礼物的中式婚礼伴手礼盒",
            "婚礼伴手礼盒",
            "packaging",
            "wedding_favor_box",
            "Preserve the contents count, insert layout, opening order",
        ),
        (
            "设计一个深灰雾蓝浅浮雕的耳机保护壳，能正常开盖和充电",
            "耳机保护壳",
            "device_accessory",
            "earbud_case",
            "Reuse the exact exterior motif or relief paths",
        ),
    ],
)
async def test_template_products_keep_exact_identity_in_scene_presentation(
    request_text: str,
    product_type: str,
    family: str,
    subcategory: str,
    prompt_lock: str,
) -> None:
    creative_result = await CreativeAgent(ModelGateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="creative",
            input={"text": request_text, "product_type": product_type},
        )
    )
    brief = CreativeAgentOutput.model_validate(creative_result.output).design_brief
    gateway, image = build_presentation_gateway()

    execution = await PresentationAgent(gateway).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="presentation",
            input={
                "design_asset": {
                    "url": "https://assets.example/approved-template-product-board.png",
                    "description": f"approved {product_type} design board",
                },
                "design_brief": brief.model_dump(mode="json"),
            },
        )
    )

    output = PresentationAgentOutput.model_validate(execution.output)
    assert brief.category_capability is not None
    assert brief.category_capability.family == family
    assert output.plan.subcategory == subcategory
    assert output.plan.specialist_profile_id == f"presentation.{family}.{subcategory}"
    assert output.plan.required_views
    assert output.plan.protected_zones
    assert output.plan.primary_kind.value == "scene"
    assert output.plan.min_product_fidelity == (
        0.95 if subcategory in {"phone_case", "earbud_case"} else 0.93
    )
    assert all(review.passed for review in output.reviews)
    assert prompt_lock in image.calls[0].prompt


@pytest.mark.asyncio
@pytest.mark.parametrize(
    (
        "product_type",
        "family",
        "subcategory",
        "primary_kind",
        "min_fidelity",
        "prompt_lock",
    ),
    [
        (
            "吊灯",
            "lighting",
            "pendant_lamp",
            "scene",
            0.93,
            "ceiling mount and suspension detail",
        ),
        (
            "四件套",
            "home_textile",
            "bedding_set",
            "scene",
            0.93,
            "Preserve item count, panel boundaries, pattern direction",
        ),
        (
            "宠物胸背",
            "pet_accessory",
            "pet_collar_harness",
            "scene",
            0.95,
            "Preserve the complete fit, closures, load path",
        ),
        (
            "运动鞋",
            "footwear",
            "sneaker",
            "model_display",
            0.93,
            "upper, closure and sole macro",
        ),
        (
            "汽车脚垫",
            "vehicle_accessory",
            "car_floor_mat",
            "scene",
            0.95,
            "Preserve every template edge, anchor, pedal, airbag",
        ),
        (
            "滑雪板",
            "sport_equipment",
            "snowboard",
            "scene",
            0.93,
            "Preserve the supplier geometry, nose-tail direction",
        ),
    ],
)
async def test_p1_professional_categories_drive_creation_to_display_contract(
    product_type: str,
    family: str,
    subcategory: str,
    primary_kind: str,
    min_fidelity: float,
    prompt_lock: str,
) -> None:
    creative_result = await CreativeAgent(ModelGateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="creative",
            input={"text": f"设计一款有设计感的{product_type}", "product_type": product_type},
        )
    )
    brief = CreativeAgentOutput.model_validate(creative_result.output).design_brief
    gateway, image = build_presentation_gateway()

    execution = await PresentationAgent(gateway).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="presentation",
            input={
                "design_asset": {
                    "url": "https://assets.example/approved-p1-product-board.png",
                    "description": f"approved {product_type} design board",
                },
                "design_brief": brief.model_dump(mode="json"),
            },
        )
    )

    output = PresentationAgentOutput.model_validate(execution.output)
    assert brief.category_capability is not None
    assert brief.category_capability.family == family
    assert output.plan.subcategory == subcategory
    assert output.plan.specialist_profile_id == f"presentation.{family}.{subcategory}"
    assert output.plan.primary_kind.value == primary_kind
    assert output.plan.min_product_fidelity == min_fidelity
    assert output.plan.required_views
    assert output.plan.protected_zones
    assert all(review.passed for review in output.reviews)
    assert prompt_lock in "\n".join(call.prompt for call in image.calls)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("product_type", "family", "subcategory", "primary_kind", "min_fidelity", "prompt_lock"),
    [
        (
            "手表",
            "wearable_accessory",
            "watch",
            "model_display",
            0.93,
            "crown, lug, crystal and clasp macro",
        ),
        (
            "太阳镜",
            "wearable_accessory",
            "sunglasses",
            "model_display",
            0.95,
            "preserve fit, visibility, closures",
        ),
        (
            "书架",
            "furniture",
            "bookshelf",
            "scene",
            0.93,
            "joint, back and anti-tip detail",
        ),
        (
            "电动自行车",
            "mobility",
            "ebike",
            "scene",
            0.95,
            "battery, motor, brake, light and control detail",
        ),
    ],
)
async def test_controlled_categories_keep_fit_structure_and_safety_in_display(
    product_type: str,
    family: str,
    subcategory: str,
    primary_kind: str,
    min_fidelity: float,
    prompt_lock: str,
) -> None:
    creative_result = await CreativeAgent(ModelGateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="creative",
            input={"text": f"设计一款专业且有设计感的{product_type}", "product_type": product_type},
        )
    )
    brief = CreativeAgentOutput.model_validate(creative_result.output).design_brief
    gateway, image = build_presentation_gateway()

    execution = await PresentationAgent(gateway).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="presentation",
            input={
                "design_asset": {
                    "url": "https://assets.example/approved-controlled-product-board.png",
                    "description": f"approved {product_type} design board",
                },
                "design_brief": brief.model_dump(mode="json"),
            },
        )
    )

    output = PresentationAgentOutput.model_validate(execution.output)
    assert brief.category_capability is not None
    assert brief.category_capability.family == family
    assert output.plan.subcategory == subcategory
    assert output.plan.specialist_profile_id == f"presentation.{family}.{subcategory}"
    assert output.plan.primary_kind.value == primary_kind
    assert output.plan.min_product_fidelity == min_fidelity
    assert all(review.passed for review in output.reviews)
    assert prompt_lock in "\n".join(call.prompt for call in image.calls)


@pytest.mark.asyncio
async def test_presentation_generation_failure_keeps_fixed_code_not_raw_provider_detail() -> None:
    image = OneSceneFailureProvider()
    vision = TrackingPresentationVisionProvider()
    gateway = ModelGateway()
    gateway.register(image)
    gateway.register(vision)
    gateway.route(ModelCapability.IMAGE, image.provider_id)
    gateway.route(ModelCapability.VISION, vision.provider_id)

    execution = await PresentationAgent(gateway).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="presentation",
            input={
                "design_asset": {
                    "url": "https://assets.example/vehicle-wrap-board.png",
                    "description": "汽车贴膜三视图",
                }
            },
        )
    )

    output = PresentationAgentOutput.model_validate(execution.output)
    assert output.completion_state.value == "partial"
    assert output.failed_assets[0].kind.value == "scene"
    assert output.failed_assets[0].reason == "PRESENTATION_GENERATION_FAILED"


@pytest.mark.asyncio
async def test_presentation_agent_generates_commercial_asset_set() -> None:
    gateway, provider = build_presentation_gateway()
    agent = PresentationAgent(gateway)
    context = AgentContext(
        task_id=uuid4(),
        project_id=uuid4(),
        user_id=uuid4(),
        category="presentation",
        input={
            "design_asset": {
                "url": "https://assets.example/source.png",
                "description": "minimal recycled-gold ring",
            },
            "options": {"headline": "A future keepsake"},
        },
    )

    execution = await agent.execute(context)
    output = PresentationAgentOutput.model_validate(execution.output)

    assert len(provider.calls) == 3
    assert [asset.kind.value for asset in output.generated_assets] == [
        "model_display",
        "scene",
        "poster",
    ]
    assert output.layout.headline == "A future keepsake"
    assert len(output.layout.slots) == 3
    assert output.plan.product_family == "jewelry"
    assert output.plan.primary_kind.value == "model_display"
    assert all(review.passed for review in output.reviews)
    assert output.decision.primary_asset_id == output.generated_assets[0].asset_id
    assert output.warnings
    assert all(
        call.parameters["reference_images"][0] == "https://assets.example/source.png"
        for call in provider.calls
    )


@pytest.mark.asyncio
async def test_presentation_agent_refines_a_drifted_asset_before_delivery() -> None:
    gateway, image, vision = build_review_sequence_gateway([False, True])
    agent = PresentationAgent(gateway)
    context = AgentContext(
        task_id=uuid4(),
        project_id=uuid4(),
        user_id=uuid4(),
        category="presentation",
        input={
            "design_asset": {
                "url": "https://assets.example/source.png",
                "description": "premium gift box",
            },
            "options": {
                "auto_select_outputs": False,
                "generate_model_display": False,
                "generate_scene": True,
                "generate_poster": False,
            },
        },
    )

    execution = await agent.execute(context)
    output = PresentationAgentOutput.model_validate(execution.output)

    assert len(image.calls) == 2
    assert len(vision.calls) == 2
    assert output.reviews[0].passed is True
    assert output.reviews[0].auto_refine_count == 1
    assert "PRESENTATION FIDELITY CORRECTION" in image.calls[1].prompt


@pytest.mark.asyncio
async def test_high_safety_scene_gets_two_refinements_and_forbids_collage_output() -> None:
    creative_result = await CreativeAgent(ModelGateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="creative",
            input={
                "text": "为指定SUV车型设计一套深灰黑色汽车脚垫，不要文字",
                "product_type": "汽车脚垫",
            },
        )
    )
    brief = CreativeAgentOutput.model_validate(creative_result.output).design_brief
    gateway, image, vision = build_review_sequence_gateway([False, False, True])

    execution = await PresentationAgent(gateway).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="presentation",
            input={
                "design_asset": {
                    "url": "https://assets.example/car-floor-mat-board.png",
                    "description": "approved multi-view car floor mat board",
                },
                "design_brief": brief.model_dump(mode="json"),
                "options": {
                    "auto_select_outputs": False,
                    "generate_model_display": False,
                    "generate_scene": True,
                    "generate_poster": False,
                },
            },
        )
    )

    output = PresentationAgentOutput.model_validate(execution.output)
    assert len(image.calls) == 3
    assert len(vision.calls) == 3
    assert output.reviews[0].passed is True
    assert output.reviews[0].auto_refine_count == 2
    assert "one single full-bleed" in image.calls[0].prompt
    assert "contact sheet" in str(image.calls[0].parameters["negative_prompt"])
    assert (
        "grid, collage, contact sheet"
        in (vision.calls[0].parameters["requirements"]["presentation_intent"])
    )


def test_presentation_refinement_does_not_turn_a_graphic_mark_into_a_brand_request() -> None:
    agent = PresentationAgent(ModelGateway())
    prompt = PresentationPrompt(
        kind=PresentationAssetKind.SCENE,
        prompt="Preserve the source product.",
        negative_prompt="watermark",
    )
    review = PresentationAssetReview(
        asset_id=uuid4(),
        kind=PresentationAssetKind.SCENE,
        reviewed=True,
        passed=False,
        score=0.7,
        core_design_preserved=False,
        product_structure_valid=True,
        aesthetic_coherence=0.8,
        missing_requirements=["restore the small tiger paw logo"],
    )

    refined = agent._refined_prompt(prompt, review)

    assert "source graphic mark" in refined.prompt
    assert "logo" not in refined.prompt.casefold()


@pytest.mark.asyncio
async def test_presentation_agent_delivers_passed_assets_when_one_kind_still_fails() -> None:
    gateway, image, vision = build_review_sequence_gateway([False, False, True])
    agent = PresentationAgent(gateway)
    context = AgentContext(
        task_id=uuid4(),
        project_id=uuid4(),
        user_id=uuid4(),
        category="presentation",
        input={
            "design_asset": {
                "url": "https://assets.example/source.png",
                "description": "premium gift box",
            },
        },
    )

    execution = await agent.execute(context)
    output = PresentationAgentOutput.model_validate(execution.output)

    assert len(image.calls) == 3
    assert len(vision.calls) == 3
    assert output.completion_state.value == "partial"
    assert [asset.kind.value for asset in output.generated_assets] == ["poster"]
    assert output.failed_assets[0].kind.value == "scene"
    assert output.failed_assets[0].stage == "review"
    assert output.failed_assets[0].attempts == 2
    assert output.decision.primary_asset_id == output.generated_assets[0].asset_id
    assert "自动切换" in output.decision.rationale
    assert "已隐藏" in output.warnings[-1]


@pytest.mark.asyncio
async def test_model_display_review_uses_visible_region_fidelity_policy() -> None:
    gateway, image, vision = build_review_sequence_gateway([])
    agent = PresentationAgent(gateway)
    context = AgentContext(
        task_id=uuid4(),
        project_id=uuid4(),
        user_id=uuid4(),
        category="presentation",
        input={
            "design_asset": {
                "url": "https://assets.example/source.png",
                "description": "有背部刺绣的滑雪服",
            },
            "options": {
                "auto_select_outputs": False,
                "generate_model_display": True,
                "generate_scene": False,
                "generate_poster": False,
            },
        },
    )

    await agent.execute(context)

    requirements = vision.calls[0].parameters["requirements"]
    assert "visible" in requirements["visibility_policy"]
    assert "outside the candidate camera view" in requirements["do_not_fail_for"][0]
    assert "exactly one person wearing exactly one garment" in image.calls[0].prompt
    assert "back and detail views" in image.calls[0].prompt


@pytest.mark.asyncio
async def test_presentation_agent_blocks_an_asset_that_still_changes_the_product() -> None:
    gateway, image, vision = build_review_sequence_gateway([False, False])
    agent = PresentationAgent(gateway)
    context = AgentContext(
        task_id=uuid4(),
        project_id=uuid4(),
        user_id=uuid4(),
        category="presentation",
        input={
            "design_asset": {
                "url": "https://assets.example/source.png",
                "description": "premium gift box",
            },
            "options": {
                "auto_select_outputs": False,
                "generate_model_display": False,
                "generate_scene": True,
                "generate_poster": False,
            },
        },
    )

    with pytest.raises(AgentExecutionError) as exc_info:
        await agent.execute(context)

    assert isinstance(exc_info.value.__cause__, PresentationQualityError)
    assert len(image.calls) == 2
    assert len(vision.calls) == 2


@pytest.mark.asyncio
async def test_unavailable_review_does_not_spend_a_second_image_call() -> None:
    gateway, image, vision = build_review_sequence_gateway([])

    async def unavailable_review(_request: ModelRequest) -> ModelResponse:
        raise RuntimeError("review unavailable")

    vision.generate = unavailable_review
    agent = PresentationAgent(gateway)
    context = AgentContext(
        task_id=uuid4(),
        project_id=uuid4(),
        user_id=uuid4(),
        category="presentation",
        input={
            "design_asset": {"url": "https://assets.example/source.png"},
            "options": {
                "auto_select_outputs": False,
                "generate_model_display": False,
                "generate_scene": True,
                "generate_poster": False,
            },
        },
    )
    with pytest.raises(AgentExecutionError) as failure:
        await agent.execute(context)
    assert isinstance(failure.value.__cause__, PresentationQualityError)
    assert len(image.calls) == 1
    assert failure.value.__cause__.failures[0].attempts == 1


class PrettySourceCopyVisionProvider(ModelProvider):
    @property
    def provider_id(self) -> str:
        return "pretty-source-copy-vision"

    @property
    def capabilities(self) -> frozenset[ModelCapability]:
        return frozenset({ModelCapability.VISION})

    async def generate(self, request: ModelRequest) -> ModelResponse:
        return ModelResponse(
            provider=self.provider_id,
            model="presentation-review-test",
            capability=request.capability,
            output={
                "reviewed": True,
                "passed": True,
                "score": 0.95,
                "core_intent_preserved": True,
                "product_structure_valid": True,
                "aesthetic_coherence": 0.94,
                "presentation_intent_satisfied": False,
                "scene_compliance_score": 0.35,
                "product_fidelity_score": 0.96,
                "missing_requirements": [],
                "violations": [],
                "recommendations": ["move the product into the requested night scene"],
                "rationale": "beautiful source copy, but no requested scene transformation",
            },
        )


class HighFidelityNearMissVisionProvider(ModelProvider):
    def __init__(self) -> None:
        self.calls: list[ModelRequest] = []

    @property
    def provider_id(self) -> str:
        return "high-fidelity-near-miss-vision"

    @property
    def capabilities(self) -> frozenset[ModelCapability]:
        return frozenset({ModelCapability.VISION})

    async def generate(self, request: ModelRequest) -> ModelResponse:
        self.calls.append(request)
        return ModelResponse(
            provider=self.provider_id,
            model="presentation-review-test",
            capability=request.capability,
            output={
                "reviewed": True,
                "passed": True,
                "score": 0.94,
                "core_intent_preserved": True,
                "product_structure_valid": True,
                "aesthetic_coherence": 0.96,
                "presentation_intent_satisfied": True,
                "scene_compliance_score": 0.96,
                "product_fidelity_score": 0.94,
                "missing_requirements": [],
                "violations": [],
                "recommendations": [],
                "rationale": "visually close, but below the category fidelity contract",
            },
        )


class BalancedHighProductFidelityVisionProvider(ModelProvider):
    """A strong presentation whose overall score is below the category identity lock."""

    def __init__(self) -> None:
        self.calls: list[ModelRequest] = []

    @property
    def provider_id(self) -> str:
        return "balanced-high-product-fidelity-vision"

    @property
    def capabilities(self) -> frozenset[ModelCapability]:
        return frozenset({ModelCapability.VISION})

    async def generate(self, request: ModelRequest) -> ModelResponse:
        self.calls.append(request)
        return ModelResponse(
            provider=self.provider_id,
            model="presentation-review-test",
            capability=request.capability,
            output={
                "reviewed": True,
                "passed": True,
                "score": 0.94,
                "core_intent_preserved": True,
                "product_structure_valid": True,
                "aesthetic_coherence": 0.96,
                "presentation_intent_satisfied": True,
                "scene_compliance_score": 0.98,
                "product_fidelity_score": 0.97,
                "missing_requirements": [],
                "violations": [],
                "recommendations": [],
                "rationale": "strong scene and exact product identity",
            },
        )


@pytest.mark.asyncio
async def test_category_product_fidelity_lock_does_not_replace_overall_quality_gate() -> None:
    creative_result = await CreativeAgent(ModelGateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="creative",
            input={
                "text": (
                    "设计一个简洁的AirPods Pro 2 USB-C耳机保护壳，"
                    "深石墨灰和雾蓝，不遮挡开盖、指示灯和充电口"
                ),
                "product_type": "耳机保护壳",
            },
        )
    )
    brief = CreativeAgentOutput.model_validate(creative_result.output).design_brief
    image = TrackingPresentationProvider()
    vision = BalancedHighProductFidelityVisionProvider()
    gateway = ModelGateway()
    gateway.register(image)
    gateway.register(vision)
    gateway.route(ModelCapability.IMAGE, image.provider_id)
    gateway.route(ModelCapability.VISION, vision.provider_id)

    execution = await PresentationAgent(gateway).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="presentation",
            input={
                "design_asset": {
                    "url": "https://assets.example/earbud-case-source.png",
                    "description": "approved earbud protective case design",
                },
                "design_brief": brief.model_dump(mode="json"),
                "options": {
                    "auto_select_outputs": False,
                    "generate_model_display": False,
                    "generate_scene": True,
                    "generate_poster": False,
                    "max_auto_refine": 0,
                },
            },
        )
    )

    output = PresentationAgentOutput.model_validate(execution.output)
    assert len(image.calls) == 1
    assert len(vision.calls) == 1
    assert output.reviews[0].passed is True
    assert output.reviews[0].score == pytest.approx(0.94)
    assert output.reviews[0].product_fidelity_score == pytest.approx(0.97)


@pytest.mark.asyncio
async def test_phone_case_near_miss_gets_two_silent_repairs_and_actionable_gate_reason() -> None:
    creative_result = await CreativeAgent(ModelGateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="creative",
            input={
                "text": "给指定机型做一个蓝灰色UV打印手机壳，不遮挡任何开孔",
                "product_type": "手机壳",
            },
        )
    )
    brief = CreativeAgentOutput.model_validate(creative_result.output).design_brief
    image = TrackingPresentationProvider()
    vision = HighFidelityNearMissVisionProvider()
    gateway = ModelGateway()
    gateway.register(image)
    gateway.register(vision)
    gateway.route(ModelCapability.IMAGE, image.provider_id)
    gateway.route(ModelCapability.VISION, vision.provider_id)

    with pytest.raises(AgentExecutionError) as exc_info:
        await PresentationAgent(gateway).execute(
            AgentContext(
                task_id=uuid4(),
                project_id=uuid4(),
                user_id=uuid4(),
                category="presentation",
                input={
                    "design_asset": {
                        "url": "https://assets.example/phone-case-source.png",
                        "description": "approved phone case design",
                    },
                    "design_brief": brief.model_dump(mode="json"),
                    "options": {
                        "auto_select_outputs": False,
                        "generate_model_display": False,
                        "generate_scene": True,
                        "generate_poster": False,
                        "max_auto_refine": 0,
                    },
                },
            )
        )

    quality_error = exc_info.value.__cause__
    assert isinstance(quality_error, PresentationQualityError)
    assert len(image.calls) == 3
    assert len(vision.calls) == 3
    assert "minimum fidelity score of 0.95" in image.calls[1].prompt
    review = quality_error.rejected_reviews[0]
    assert review.auto_refine_count == 2
    assert any("0.94" in item and "0.95" in item for item in review.recommendations)


@pytest.mark.asyncio
async def test_presentation_gate_rejects_a_pretty_source_copy_without_scene_change() -> None:
    image = TrackingPresentationProvider()
    vision = PrettySourceCopyVisionProvider()
    gateway = ModelGateway()
    gateway.register(image)
    gateway.register(vision)
    gateway.route(ModelCapability.IMAGE, image.provider_id)
    gateway.route(ModelCapability.VISION, vision.provider_id)
    agent = PresentationAgent(gateway)
    context = AgentContext(
        task_id=uuid4(),
        project_id=uuid4(),
        user_id=uuid4(),
        category="presentation",
        input={
            "design_asset": {
                "url": "https://assets.example/source.png",
                "description": "ambient bedside lamp",
            },
            "options": {
                "auto_select_outputs": False,
                "generate_model_display": False,
                "generate_scene": True,
                "generate_poster": False,
                "scene_description": "a dark bedroom illuminated only by the lamp",
                "max_auto_refine": 0,
            },
        },
    )

    with pytest.raises(AgentExecutionError) as exc_info:
        await agent.execute(context)

    quality_error = exc_info.value.__cause__
    assert isinstance(quality_error, PresentationQualityError)
    assert quality_error.rejected_reviews[0].presentation_intent_satisfied is False
    assert quality_error.rejected_reviews[0].passed is False
    assert quality_error.rejected_reviews[0].score == pytest.approx(0.95)
