from uuid import uuid4

import pytest

from app.agents.context import AgentContext
from app.agents.creative import CreativeAgent
from app.agents.image import ImageAgent
from app.models.gateway import ModelGateway
from app.models.providers.base import ModelProvider
from app.models.types import ModelCapability, ModelRequest, ModelResponse
from app.schemas.creative import CreativeAgentOutput, DesignBrief
from app.schemas.image_generation import ImageAgentInput, ImageAgentOutput, ImagePrompt


class FakeImageProvider(ModelProvider):
    def __init__(self) -> None:
        self.requests: list[ModelRequest] = []

    @property
    def provider_id(self) -> str:
        return "fake-image"

    @property
    def capabilities(self) -> frozenset[ModelCapability]:
        return frozenset({ModelCapability.IMAGE})

    async def generate(self, request: ModelRequest) -> ModelResponse:
        self.requests.append(request)
        return ModelResponse(
            provider=self.provider_id,
            model=request.model or "flux-test",
            capability=request.capability,
            output={
                "images": [
                    {
                        "url": f"https://assets.example/{request.parameters['width']}x{request.parameters['height']}/design.png",
                        "width": request.parameters["width"],
                        "height": request.parameters["height"],
                        "seed": 42,
                    }
                ]
            },
        )


def build_image_gateway() -> ModelGateway:
    gateway = ModelGateway()
    gateway.register(FakeImageProvider())
    gateway.route(ModelCapability.IMAGE, "fake-image")
    return gateway


async def test_image_generation_deduplicates_source_references_preserving_order() -> None:
    provider = FakeImageProvider()
    gateway = ModelGateway(
        {provider.provider_id: provider}, {ModelCapability.IMAGE: provider.provider_id}
    )
    source = "https://assets.example/template.png"
    previous = "https://assets.example/previous.png"
    revision = "https://assets.example/revision.png"
    context = AgentContext(
        task_id=uuid4(), project_id=uuid4(), user_id=uuid4(), category="image", input={}
    )
    await ImageAgent(gateway)._generate(
        context=context,
        agent_input=ImageAgentInput(
            design_brief=DesignBrief(
                title="Edit",
                user_request="Keep the silhouette",
                reference_urls=[source, previous],
            ),
            reference_images=[source, previous, revision, source],
        ),
        prompt=ImagePrompt(prompt="Keep the silhouette", negative_prompt=""),
        generation_variant="initial",
    )
    assert len(provider.requests) == 1
    assert provider.requests[0].parameters["reference_images"] == [source, previous, revision]


async def _creative_brief(text: str, product_type: str) -> DesignBrief:
    result = await CreativeAgent(ModelGateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="creative",
            input={"text": text, "product_type": product_type},
        )
    )
    return CreativeAgentOutput.model_validate(result.output).design_brief


class FakeVisionProvider(ModelProvider):
    def __init__(self) -> None:
        self.review_count = 0

    @property
    def provider_id(self) -> str:
        return "fake-vision"

    @property
    def capabilities(self) -> frozenset[ModelCapability]:
        return frozenset({ModelCapability.VISION})

    async def generate(self, request: ModelRequest) -> ModelResponse:
        self.review_count += 1
        passed = self.review_count > 1
        return ModelResponse(
            provider=self.provider_id,
            model="vision-test",
            capability=request.capability,
            output={
                "reviewed": True,
                "passed": passed,
                "score": 0.9 if passed else 0.55,
                "core_intent_preserved": passed,
                "product_structure_valid": True,
                "aesthetic_coherence": 0.85,
                "hard_constraints_satisfied": passed,
                "concept_translation_valid": passed,
                "literal_resemblance_score": 0 if passed else 0.8,
                "manufacturing_plausible": True,
                "user_intent_score": 0.9 if passed else 0.55,
                "category_fit_score": 0.9,
                "missing_requirements": [] if passed else ["老虎"],
                "violations": [],
                "strengths": ["ski structure is clear"],
                "recommendations": [] if passed else ["restore a visible abstract tiger motif"],
                "rationale": (
                    "second generation restores the core motif"
                    if passed
                    else "core motif is missing"
                ),
                "unavailable_reason": None,
            },
        )


class LowCreativeScoreVisionProvider(ModelProvider):
    @property
    def provider_id(self) -> str:
        return "low-creative-score-vision"

    @property
    def capabilities(self) -> frozenset[ModelCapability]:
        return frozenset({ModelCapability.VISION})

    async def generate(self, request: ModelRequest) -> ModelResponse:
        return ModelResponse(
            provider=self.provider_id,
            model="vision-test",
            capability=request.capability,
            output={
                "reviewed": True,
                "passed": True,
                "score": 0.84,
                "core_intent_preserved": True,
                "product_structure_valid": True,
                "aesthetic_coherence": 0.90,
                "hard_constraints_satisfied": True,
                "concept_translation_valid": True,
                "literal_resemblance_score": 0,
                "manufacturing_plausible": True,
                "user_intent_score": 0.95,
                "category_fit_score": 0.95,
                "missing_requirements": [],
                "violations": [],
                "strengths": ["recognizable product"],
                "recommendations": [],
                "rationale": "Visually plausible but below the specialist creative threshold.",
            },
        )


class InventiveButPastedVisionProvider(ModelProvider):
    def __init__(self) -> None:
        self.requests: list[ModelRequest] = []

    @property
    def provider_id(self) -> str:
        return "inventive-pasted-vision"

    @property
    def capabilities(self) -> frozenset[ModelCapability]:
        return frozenset({ModelCapability.VISION})

    async def generate(self, request: ModelRequest) -> ModelResponse:
        self.requests.append(request)
        return ModelResponse(
            provider=self.provider_id,
            model="vision-test",
            capability=request.capability,
            output={
                "reviewed": True,
                "passed": True,
                "score": 0.94,
                "core_intent_preserved": True,
                "product_structure_valid": True,
                "aesthetic_coherence": 0.92,
                "hard_constraints_satisfied": True,
                "concept_translation_valid": True,
                "literal_resemblance_score": 0,
                "semantic_evidence_visible": True,
                "creative_mechanism_visible": True,
                "product_native_integration_score": 0.42,
                "novelty_coherence_score": 0.91,
                "interaction_states_valid": True,
                "manufacturing_plausible": True,
                "user_intent_score": 0.93,
                "category_fit_score": 0.91,
                "missing_requirements": [],
                "violations": [],
                "strengths": ["clear object metaphor"],
                "recommendations": ["integrate the metaphor into the protective shell"],
                "rationale": "The novelty is a pasted prop rather than product-native design.",
            },
        )


@pytest.mark.asyncio
async def test_inventive_image_gate_rejects_pasted_novelty() -> None:
    brief = await _creative_brief(
        "AirPods Pro 2耳机保护壳，做成迷你羽绒服一样，有趣但能正常开盖充电",
        "耳机保护壳",
    )
    image = FakeImageProvider()
    vision = InventiveButPastedVisionProvider()
    gateway = ModelGateway()
    gateway.register(image)
    gateway.register(vision)
    gateway.route(ModelCapability.IMAGE, image.provider_id)
    gateway.route(ModelCapability.VISION, vision.provider_id)

    output = ImageAgentOutput.model_validate(
        (
            await ImageAgent(gateway).execute(
                AgentContext(
                    task_id=uuid4(),
                    project_id=uuid4(),
                    user_id=uuid4(),
                    category="image_generation",
                    input={
                        "design_brief": brief.model_dump(mode="json"),
                        "max_auto_refine": 0,
                    },
                )
            )
        ).output
    )

    requirements = vision.requests[0].parameters["requirements"]
    assert requirements["creative_expression_policy"]["mode"] == "inventive"
    assert requirements["creative_mechanism_plan"]["enabled"] is True
    assert output.visual_review.passed is False
    assert output.visual_review.product_native_integration_score == 0.42
    assert output.visual_review.score == pytest.approx(0.94)


@pytest.mark.asyncio
async def test_image_agent_routes_generation_through_gateway() -> None:
    agent = ImageAgent(build_image_gateway())
    brief = DesignBrief(
        title="Minimal ring",
        user_request="Create a minimal ring",
        product_type="ring",
        style_keywords=["minimal"],
        color_palette=["gold"],
        materials=["recycled gold"],
        design_elements=["single focal stone"],
        scenes=["studio"],
    )
    context = AgentContext(
        task_id=uuid4(),
        project_id=uuid4(),
        user_id=uuid4(),
        category="image_generation",
        input={"design_brief": brief.model_dump(mode="json")},
    )

    execution = await agent.execute(context)
    output = ImageAgentOutput.model_validate(execution.output)

    assert output.images[0].provider == "fake-image"
    assert output.images[0].seed == 42
    assert output.quality.passed is True
    assert "minimal" in output.prompt.prompt
    assert output.visual_review.reviewed is False


@pytest.mark.asyncio
async def test_direct_image_prompt_does_not_invent_symbolic_story() -> None:
    brief = await _creative_brief(
        "做一盏简单的黑色金属台灯，圆形底座，不要图案",
        "台灯",
    )
    execution = await ImageAgent(build_image_gateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="image_generation",
            input={"design_brief": brief.model_dump(mode="json")},
        )
    )
    output = ImageAgentOutput.model_validate(execution.output)

    assert "DIRECT EXPRESSION MODE" in output.prompt.prompt
    assert "HIGH-CONCEPT MODE" not in output.prompt.prompt
    assert "do not invent a story, metaphor or symbolic system" in output.prompt.prompt


@pytest.mark.asyncio
async def test_high_concept_image_prompt_carries_visible_semantic_evidence() -> None:
    brief = await _creative_brief(
        "把失而复得的经历做成一个通勤包，不要具象，也不要文字说明",
        "通勤包",
    )
    execution = await ImageAgent(build_image_gateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="image_generation",
            input={"design_brief": brief.model_dump(mode="json")},
        )
    )
    output = ImageAgentOutput.model_validate(execution.output)

    assert "HIGH-CONCEPT MODE" in output.prompt.prompt
    assert "REQUIRED STRUCTURAL SEMANTIC EVIDENCE" in output.prompt.prompt
    assert "分离" in output.prompt.prompt
    assert "重新连接" in output.prompt.prompt
    assert "不等宽包体分区" in output.prompt.prompt


@pytest.mark.asyncio
async def test_high_concept_render_prompt_withholds_person_roles_and_original_story() -> None:
    brief = await _creative_brief(
        "把母女从误解到理解的关系做成胸针，不要具象，也不要人物",
        "jewelry",
    )
    execution = await ImageAgent(build_image_gateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="image_generation",
            input={"design_brief": brief.model_dump(mode="json")},
        )
    )
    output = ImageAgentOutput.model_validate(execution.output)

    assert "PRIVATE CONCEPT RENDERING MODE" in output.prompt.prompt
    assert "母女" not in output.prompt.prompt
    assert "ORIGINAL USER REQUEST" not in output.prompt.prompt
    assert "误解与分歧" in output.prompt.prompt
    assert "理解与和解" in output.prompt.prompt


@pytest.mark.asyncio
async def test_high_concept_render_prompt_sanitizes_roles_inside_exclusions() -> None:
    brief = await _creative_brief(
        "把外婆长期守护的感觉做成外套，不要具象，不要画外婆、手掌、翅膀或文字",
        "外套",
    )
    execution = await ImageAgent(build_image_gateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="image_generation",
            input={"design_brief": brief.model_dump(mode="json")},
        )
    )
    output = ImageAgentOutput.model_validate(execution.output)

    assert "PRIVATE CONCEPT RENDERING MODE" in output.prompt.prompt
    assert "外婆" not in output.prompt.prompt
    assert "不要画私密源对象" in output.prompt.prompt


@pytest.mark.asyncio
async def test_image_prompt_preserves_anchored_original_request() -> None:
    agent = ImageAgent(build_image_gateway())
    brief = DesignBrief.model_validate(
        {
            "title": "Tiger ski jacket",
            "user_request": "我想要一件特别一点、有老虎元素的滑雪服",
            "product_type": "滑雪服",
            "style_keywords": ["高级运动"],
            "color_palette": ["哑光黑", "暗金"],
            "materials": ["三层防水织物"],
            "design_elements": ["抽象虎纹"],
            "scenes": ["商品棚拍"],
            "design_spec": {
                "original_request": "我想要一件特别一点、有老虎元素的滑雪服",
                "product_type": "滑雪服",
                "core_intent": "保留老虎视觉语言",
                "must_have": ["滑雪服", "老虎"],
                "must_not_lose": ["老虎"],
                "must_avoid": [],
                "functional_requirements": [],
                "locked_aspects": ["商品品类", "核心主题"],
                "assumptions": {},
                "assumption_reasons": {},
                "explicit_fields": ["original_request", "product_type"],
            },
        }
    )
    context = AgentContext(
        task_id=uuid4(),
        project_id=uuid4(),
        user_id=uuid4(),
        category="image_generation",
        input={"design_brief": brief.model_dump(mode="json")},
    )

    execution = await agent.execute(context)
    output = ImageAgentOutput.model_validate(execution.output)

    assert brief.user_request in output.prompt.prompt
    assert "NEVER OMIT: 老虎" in output.prompt.prompt
    assert output.quality.passed is True
    assert "original user request is preserved" in " ".join(output.quality.checks)


@pytest.mark.asyncio
async def test_image_agent_auto_refines_once_after_visual_critic_failure() -> None:
    image_provider = FakeImageProvider()
    vision_provider = FakeVisionProvider()
    gateway = ModelGateway()
    gateway.register(image_provider)
    gateway.register(vision_provider)
    gateway.route(ModelCapability.IMAGE, image_provider.provider_id)
    gateway.route(ModelCapability.VISION, vision_provider.provider_id)
    from tests.test_presentation_capture import reference_capture

    agent = ImageAgent(gateway, asset_capture=reference_capture())
    brief = DesignBrief.model_validate(
        {
            "title": "Tiger ski jacket",
            "user_request": "有老虎元素的滑雪服",
            "product_type": "滑雪服",
            "design_elements": ["抽象虎纹"],
            "design_spec": {
                "original_request": "有老虎元素的滑雪服",
                "product_type": "滑雪服",
                "core_intent": "保留老虎视觉语言",
                "must_have": ["滑雪服", "老虎"],
                "must_not_lose": ["老虎"],
                "must_avoid": [],
                "functional_requirements": ["保留专业滑雪结构"],
                "locked_aspects": ["品类", "主题"],
                "assumptions": {},
                "assumption_reasons": {},
                "explicit_fields": ["original_request", "product_type"],
            },
        }
    )
    context = AgentContext(
        task_id=uuid4(),
        project_id=uuid4(),
        user_id=uuid4(),
        category="image_generation",
        input={"design_brief": brief.model_dump(mode="json"), "max_auto_refine": 1},
    )

    output = ImageAgentOutput.model_validate((await agent.execute(context)).output)

    assert output.visual_review.reviewed is True
    assert output.visual_review.passed is True
    assert output.auto_refine_count == 1
    assert len(image_provider.requests) == 2
    assert image_provider.requests[1].metadata["generation_variant"] == "refine-1"
    assert "VISUAL REVIEW CORRECTION" in output.prompt.prompt
    assert "restore visibly: 老虎" in output.prompt.prompt


@pytest.mark.asyncio
async def test_image_agent_keeps_specialist_creative_score_as_advice(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    brief = await _creative_brief(
        "为指定手机型号设计一个深灰色极简保护壳，不要文字",
        "手机壳",
    )
    images = FakeImageProvider()
    gateway = ModelGateway(
        {images.provider_id: images}, {ModelCapability.IMAGE: images.provider_id}
    )
    vision = LowCreativeScoreVisionProvider()
    vision_calls: list[ModelRequest] = []
    original_generate = vision.generate

    async def count_review(request: ModelRequest) -> ModelResponse:
        vision_calls.append(request)
        return await original_generate(request)

    monkeypatch.setattr(vision, "generate", count_review)
    gateway.register(vision)
    gateway.route(ModelCapability.VISION, vision.provider_id)

    execution = await ImageAgent(gateway).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="image_generation",
            input={
                "design_brief": brief.model_dump(mode="json"),
                "max_auto_refine": 0,
            },
        )
    )

    output = ImageAgentOutput.model_validate(execution.output)
    assert brief.category_capability is not None
    assert brief.category_capability.professional_contract.review.min_creative_score == 0.90
    assert output.visual_review.passed is True
    assert output.visual_review.score == pytest.approx(0.84)
    assert output.visual_review.recommendations == []
    assert output.auto_refine_count == 0
    assert len(images.requests) == len(vision_calls) == 1


class OptimisticButLiteralVisionProvider(ModelProvider):
    @property
    def provider_id(self) -> str:
        return "literal-vision"

    @property
    def capabilities(self) -> frozenset[ModelCapability]:
        return frozenset({ModelCapability.VISION})

    async def generate(self, request: ModelRequest) -> ModelResponse:
        return ModelResponse(
            provider=self.provider_id,
            model="vision-test",
            capability=request.capability,
            output={
                "reviewed": True,
                "passed": True,
                "score": 0.94,
                "core_intent_preserved": True,
                "product_structure_valid": True,
                "aesthetic_coherence": 0.92,
                "hard_constraints_satisfied": False,
                "concept_translation_valid": False,
                "literal_resemblance_score": 0.92,
                "semantic_evidence_visible": True,
                "creative_mechanism_visible": True,
                "product_native_integration_score": 0.95,
                "novelty_coherence_score": 0.95,
                "interaction_states_valid": True,
                "manufacturing_plausible": True,
                "user_intent_score": 0.9,
                "category_fit_score": 0.9,
                "missing_requirements": [],
                "violations": ["literal moon silhouette"],
                "strengths": ["clean rendering"],
                "recommendations": ["translate the idea through light and proportion"],
                "rationale": "attractive but violates the non-literal requirement",
            },
        )


@pytest.mark.asyncio
async def test_image_gate_rejects_a_pretty_result_that_breaks_semantic_distance() -> None:
    creative = CreativeAgentOutput.model_validate(
        (
            await CreativeAgent(ModelGateway()).execute(
                AgentContext(
                    task_id=uuid4(),
                    project_id=uuid4(),
                    user_id=uuid4(),
                    category="creative",
                    input={
                        "text": "月光记忆床头灯，不要做成普通月亮造型",
                        "product_type": "home",
                    },
                )
            )
        ).output
    )
    image = FakeImageProvider()
    vision = OptimisticButLiteralVisionProvider()
    gateway = ModelGateway()
    gateway.register(image)
    gateway.register(vision)
    gateway.route(ModelCapability.IMAGE, image.provider_id)
    gateway.route(ModelCapability.VISION, vision.provider_id)

    output = ImageAgentOutput.model_validate(
        (
            await ImageAgent(gateway).execute(
                AgentContext(
                    task_id=uuid4(),
                    project_id=uuid4(),
                    user_id=uuid4(),
                    category="image_generation",
                    input={
                        "design_brief": creative.design_brief.model_dump(mode="json"),
                        "max_auto_refine": 0,
                    },
                )
            )
        ).output
    )

    assert output.visual_review.passed is False
    assert output.visual_review.concept_translation_valid is False
    assert output.visual_review.literal_resemblance_score > 0.35
    assert output.visual_review.reviewed is True
    assert output.visual_review.score == pytest.approx(0.94)


@pytest.mark.asyncio
async def test_abstract_render_prompt_withholds_source_object_names() -> None:
    creative = CreativeAgentOutput.model_validate(
        (
            await CreativeAgent(ModelGateway()).execute(
                AgentContext(
                    task_id=uuid4(),
                    project_id=uuid4(),
                    user_id=uuid4(),
                    category="creative",
                    input={
                        "text": "桂花纪念项链，不要把桂花做得太直白",
                        "product_type": "jewelry",
                    },
                )
            )
        ).output
    )
    image = FakeImageProvider()
    gateway = ModelGateway()
    gateway.register(image)
    gateway.route(ModelCapability.IMAGE, image.provider_id)

    await ImageAgent(gateway).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="image_generation",
            input={"design_brief": creative.design_brief.model_dump(mode="json")},
        )
    )

    render_prompt = image.requests[0].prompt
    assert creative.design_spec.original_request == "桂花纪念项链，不要把桂花做得太直白"
    assert "桂花" not in render_prompt
    assert "PRIVATE CONCEPT RENDERING MODE" in render_prompt
    assert "不等距小尺度点状单元沿开放路径" in render_prompt
    assert "禁止放射对称" in render_prompt
    assert "VISIBLE PRODUCT FAILURE CUES" in render_prompt
    assert "拒绝会勾挂衣物或头发" in render_prompt
    assert "禁止爱心、无穷符号、叶片或水滴形大环" in render_prompt


@pytest.mark.asyncio
async def test_abstract_render_prompt_preserves_exact_numeric_specs() -> None:
    creative = CreativeAgentOutput.model_validate(
        (
            await CreativeAgent(ModelGateway()).execute(
                AgentContext(
                    task_id=uuid4(),
                    project_id=uuid4(),
                    user_id=uuid4(),
                    category="creative",
                    input={
                        "text": "表达桂花的项链，链长45厘米，吊坠宽8毫米，不要具象表达",
                        "product_type": "jewelry",
                    },
                )
            )
        ).output
    )
    image = FakeImageProvider()
    gateway = ModelGateway()
    gateway.register(image)
    gateway.route(ModelCapability.IMAGE, image.provider_id)

    await ImageAgent(gateway).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="image_generation",
            input={"design_brief": creative.design_brief.model_dump(mode="json")},
        )
    )

    render_prompt = image.requests[0].prompt
    assert "桂花" not in render_prompt
    assert "45厘米" in render_prompt
    assert "8毫米" in render_prompt


@pytest.mark.asyncio
async def test_vehicle_body_wrap_prompt_requires_one_consistent_three_view_map() -> None:
    brief = await _creative_brief(
        "为黑色SUV设计电光蓝和银灰汽车拉花，不要覆盖车窗、灯具和传感器",
        "汽车贴膜",
    )
    image = FakeImageProvider()
    gateway = ModelGateway()
    gateway.register(image)
    gateway.route(ModelCapability.IMAGE, image.provider_id)

    await ImageAgent(gateway).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="image_generation",
            input={"design_brief": brief.model_dump(mode="json")},
        )
    )

    render_prompt = image.requests[0].prompt
    assert "PROFESSIONAL CATEGORY SKILL: category.vehicle_wrap.body_wrap" in render_prompt
    assert "three-view vehicle-wrap design board" in render_prompt
    assert "same exact vehicle" in render_prompt
    assert "Preserve one identical wrap map across every view" in render_prompt
    assert "车门" in render_prompt
    assert "传感器" in render_prompt


@pytest.mark.asyncio
async def test_vehicle_window_film_prompt_uses_glazing_specific_view_and_safety() -> None:
    brief = await _creative_brief(
        "汽车车窗隔热膜，前挡视野清晰，不要镜面反光",
        "汽车车窗膜",
    )
    image = FakeImageProvider()
    gateway = ModelGateway()
    gateway.register(image)
    gateway.route(ModelCapability.IMAGE, image.provider_id)

    await ImageAgent(gateway).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="image_generation",
            input={"design_brief": brief.model_dump(mode="json")},
        )
    )

    render_prompt = image.requests[0].prompt
    assert "PROFESSIONAL CATEGORY SKILL: category.vehicle_wrap.window_film" in render_prompt
    assert "two-view automotive glazing board" in render_prompt
    assert "windshield driver view and sensor windows readable" in render_prompt
    assert "概念图不得宣称法规合格" in render_prompt
