from uuid import uuid4

import pytest

from app.agents.context import AgentContext
from app.agents.creative import CreativeAgent
from app.models.gateway import ModelGateway
from app.schemas.creative import CreativeAgentOutput


@pytest.mark.asyncio
async def test_creative_agent_builds_structured_design_brief_without_image_model() -> None:
    agent = CreativeAgent(ModelGateway())
    context = AgentContext(
        task_id=uuid4(),
        project_id=uuid4(),
        user_id=uuid4(),
        category="creative",
        input={
            "text": "设计一款极简金色纪念戒指，适合年轻用户",
            "product_type": "ring",
            "preferences": {"materials": ["recycled gold"], "scenes": ["museum display"]},
        },
    )

    result = await agent.execute(context)
    output = CreativeAgentOutput.model_validate(result.output)

    assert output.design_brief.product_type == "ring"
    assert "minimal" in output.style.style_keywords
    assert "gold" in output.style.color_palette
    assert output.design_brief.materials == ["recycled gold"]
    assert output.prompt_preparation.parameters["draft"] is True


@pytest.mark.asyncio
async def test_short_tiger_request_is_anchored_without_forcing_questions() -> None:
    agent = CreativeAgent(ModelGateway())
    context = AgentContext(
        task_id=uuid4(),
        project_id=uuid4(),
        user_id=uuid4(),
        category="creative",
        input={"text": "我想要一件特别一点、有老虎元素的滑雪服", "product_type": "滑雪服"},
    )

    result = await agent.execute(context)
    output = CreativeAgentOutput.model_validate(result.output)

    assert output.interaction_policy.strategy == "auto_delegate"
    assert output.interaction_policy.question_budget == 0
    assert "老虎" in output.design_spec.must_not_lose
    assert "老虎" in output.prompt_preparation.prompt
    assert output.direction.direction_id == "ridge-guardian"
    assert output.design_brief.selected_direction == output.direction
    assert [direction.title for direction in output.directions] == [
        "山脊守护",
        "雪痕潜行",
        "东方虎符",
    ]


@pytest.mark.asyncio
async def test_simple_request_uses_one_direct_direction_without_invented_meaning() -> None:
    result = await CreativeAgent(ModelGateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="creative",
            input={
                "text": "做一个简单的白色陶瓷马克杯，不要图案",
                "product_type": "马克杯",
            },
        )
    )

    output = CreativeAgentOutput.model_validate(result.output)
    assert output.interpretation_policy.mode == "direct"
    assert output.interpretation_policy.advanced_concept_skills_enabled is False
    assert output.interaction_policy.candidate_count == 1
    assert output.interaction_policy.explanation_level == "minimal"
    assert output.concept_graph.enabled is False
    assert output.semantic_mapping.enabled is False
    assert [item.direction_id for item in output.directions] == ["direct-faithful-expression"]
    assert "不增加隐喻、故事或象征系统" in output.direction.design_moves
    assert "DIRECT EXPRESSION RULE" in output.prompt_preparation.prompt


@pytest.mark.asyncio
async def test_direct_high_safety_request_gets_second_silent_refinement() -> None:
    result = await CreativeAgent(ModelGateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="creative",
            input={
                "text": "为中型犬设计一套简单的灰色宠物胸背，不要文字",
                "product_type": "宠物胸背",
            },
        )
    )

    output = CreativeAgentOutput.model_validate(result.output)
    assert output.interpretation_policy.mode == "direct"
    assert output.interaction_policy.question_budget == 0
    assert output.interaction_policy.max_auto_refine == 2
    assert any("high-safety category" in item for item in output.interaction_policy.signals)


@pytest.mark.asyncio
async def test_normal_design_request_keeps_standard_design_development() -> None:
    result = await CreativeAgent(ModelGateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="creative",
            input={
                "text": "想要一个有设计感、很特别的日常通勤包",
                "product_type": "通勤包",
            },
        )
    )

    output = CreativeAgentOutput.model_validate(result.output)
    assert output.interpretation_policy.mode == "standard"
    assert output.concept_graph.enabled is False
    assert output.semantic_mapping.enabled is False
    assert output.direction.direction_id == "offset-commute-architecture"
    assert len(output.directions) == 3


@pytest.mark.asyncio
async def test_personal_nonliteral_story_enables_high_concept_evidence() -> None:
    result = await CreativeAgent(ModelGateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="creative",
            input={
                "text": "我经历过失去又找回，希望做成项链，整体不要具象",
                "product_type": "jewelry",
            },
        )
    )

    output = CreativeAgentOutput.model_validate(result.output)
    assert output.interpretation_policy.mode == "high_concept"
    assert output.interpretation_policy.advanced_concept_skills_enabled is True
    assert output.concept_graph.enabled is True
    assert output.concept_graph.relationship_sequence == [
        "分离",
        "距离变化",
        "逐步趋近",
        "重新连接",
    ]
    assert output.semantic_mapping.enabled is True
    assert output.direction.direction_id == "semantic-structure"
    assert output.direction.semantic_evidence_map
    assert "HIGH-CONCEPT RELATIONSHIP SEQUENCE" in output.prompt_preparation.prompt
    assert "失去又找回" in output.concept_graph.theme


@pytest.mark.asyncio
async def test_simple_literal_motif_does_not_enable_high_concept_reasoning() -> None:
    result = await CreativeAgent(ModelGateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="creative",
            input={
                "text": "简单做一条有桂花小图案的项链",
                "product_type": "jewelry",
            },
        )
    )

    output = CreativeAgentOutput.model_validate(result.output)
    assert output.interpretation_policy.mode == "direct"
    assert output.concept_translation.strategy == "literal_allowed"
    assert output.concept_graph.enabled is False
    assert output.direction.direction_id == "direct-faithful-expression"


@pytest.mark.asyncio
async def test_direct_request_keeps_exact_materials_and_removes_forbidden_stones() -> None:
    result = await CreativeAgent(ModelGateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="creative",
            input={
                "text": "做一个银色素圈戒指，内径18mm，不要宝石",
                "product_type": "戒指",
            },
        )
    )

    output = CreativeAgentOutput.model_validate(result.output)
    assert output.interpretation_policy.mode == "direct"
    assert output.style.color_palette == ["silver"]
    assert output.style.materials == ["贵金属"]
    assert "个人记忆的抽象轨迹" not in output.direction.visual_language
    assert all("镶嵌" not in value for value in output.category_capability.material_guidance)


@pytest.mark.asyncio
async def test_direct_request_structures_specific_color_and_material_vocabulary() -> None:
    result = await CreativeAgent(ModelGateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="creative",
            input={
                "text": "做一个深灰尼龙双肩包，能放16寸电脑，不要品牌Logo",
                "product_type": "背包",
            },
        )
    )

    output = CreativeAgentOutput.model_validate(result.output)
    assert output.style.color_palette == ["深灰"]
    assert output.style.materials == ["尼龙"]
    assert "16寸电脑" in " ".join(output.constraint_analysis.hard_constraints)


@pytest.mark.asyncio
async def test_high_concept_forces_private_nonliteral_rendering_and_state_transition() -> None:
    result = await CreativeAgent(ModelGateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="creative",
            input={
                "text": "把母女从误解到理解的关系做成胸针，不要具象，也不要人物",
                "product_type": "jewelry",
            },
        )
    )

    output = CreativeAgentOutput.model_validate(result.output)
    assert output.interpretation_policy.mode == "high_concept"
    assert output.concept_translation.strategy == "abstract_required"
    assert output.concept_graph.relationship_sequence == [
        "误解与分歧",
        "保持距离",
        "逐步倾听",
        "理解与和解",
    ]


@pytest.mark.asyncio
async def test_high_concept_bicycle_uses_mobility_capability() -> None:
    result = await CreativeAgent(ModelGateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="creative",
            input={
                "text": "把分离后重逢的关系做成城市自行车，不要具象和文字",
                "product_type": "自行车",
            },
        )
    )

    output = CreativeAgentOutput.model_validate(result.output)
    assert output.interpretation_policy.mode == "high_concept"
    assert output.category_capability.family == "mobility"
    assert output.category_capability.product_form == "自行车"
    assert "传动" in " ".join(output.category_capability.functional_defaults)
    assert "车架" in " ".join(output.semantic_mapping.structural_operations)


@pytest.mark.asyncio
async def test_simple_vehicle_body_wrap_uses_professional_specialist_skill() -> None:
    result = await CreativeAgent(ModelGateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="creative",
            input={
                "text": "给白色SUV做简单的哑光深灰改色膜，不要图案",
                "product_type": "汽车贴膜",
            },
        )
    )

    output = CreativeAgentOutput.model_validate(result.output)
    capability = output.category_capability
    assert output.interpretation_policy.mode == "direct"
    assert capability.family == "vehicle_wrap"
    assert capability.product_form == "汽车车身贴膜"
    assert capability.specialist_skill_id == "category.vehicle_wrap.body_wrap"
    assert capability.subcategory == "body_wrap"
    assert capability.specialist_confidence and capability.specialist_confidence >= 0.88
    assert "PVC车身膜" in output.design_brief.materials
    assert any("车门" in value for value in capability.manufacturability_checks)
    assert any("传感器" in value for value in capability.visual_risk_checks)
    assert output.design_spec.assumptions["category_specialist"] == [
        "category.vehicle_wrap.body_wrap"
    ]


@pytest.mark.asyncio
async def test_vehicle_window_film_routes_to_separate_professional_skill() -> None:
    result = await CreativeAgent(ModelGateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="creative",
            input={
                "text": "设计一套汽车车窗隔热膜，前挡保持清晰视野，不要镜面反光",
                "product_type": "汽车车窗膜",
            },
        )
    )

    capability = CreativeAgentOutput.model_validate(result.output).category_capability
    assert capability.family == "vehicle_wrap"
    assert capability.product_form == "汽车车窗膜"
    assert capability.specialist_skill_id == "category.vehicle_wrap.window_film"
    assert capability.subcategory == "window_film"
    assert any("可见光透过" in value for value in capability.functional_defaults)
    assert any("除雾线" in value for value in capability.manufacturability_checks)
    assert any("法规" in value for value in capability.visual_risk_checks)


@pytest.mark.asyncio
async def test_high_concept_vehicle_wrap_uses_panel_native_semantic_mapping() -> None:
    result = await CreativeAgent(ModelGateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="creative",
            input={
                "text": "把从秩序到突破的变化做成汽车车身贴膜，不要具象符号和文字",
                "product_type": "汽车贴膜",
            },
        )
    )

    output = CreativeAgentOutput.model_validate(result.output)
    assert output.interpretation_policy.mode == "high_concept"
    assert output.category_capability.specialist_skill_id == ("category.vehicle_wrap.body_wrap")
    assert output.semantic_mapping.family == "vehicle_wrap"
    assert any("腰线" in value for value in output.semantic_mapping.structural_operations)


@pytest.mark.asyncio
async def test_dining_chair_no_longer_uses_general_fallback() -> None:
    result = await CreativeAgent(ModelGateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="creative",
            input={
                "text": "白蜡木餐椅，座高45厘米，轻盈稳固，不要软包",
                "product_type": "餐椅",
            },
        )
    )

    capability = CreativeAgentOutput.model_validate(result.output).category_capability
    assert capability.family == "furniture"
    assert capability.product_form == "餐椅"
    assert capability.specialist_skill_id == "category.furniture.dining_chair"
    assert capability.subcategory == "dining_chair"
    assert any("座高" in value for value in capability.functional_defaults)
    assert any("榫接" in value for value in capability.manufacturability_checks)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("product_type", "skill_id"),
    [
        ("戒指", "category.jewelry.ring"),
        ("婚戒", "category.jewelry.wedding_ring"),
        ("项链", "category.jewelry.necklace"),
        ("耳饰", "category.jewelry.earwear"),
        ("手链", "category.jewelry.bracelet"),
        ("床头灯", "category.lighting.bedside_lamp"),
        ("台灯", "category.lighting.desk_lamp"),
        ("吊灯", "category.lighting.pendant_lamp"),
        ("落地灯", "category.lighting.floor_lamp"),
        ("壁灯", "category.lighting.wall_lamp"),
        ("抱枕", "category.home_textile.throw_pillow"),
        ("四件套", "category.home_textile.bedding_set"),
        ("地毯", "category.home_textile.rug"),
        ("窗帘", "category.home_textile.curtain"),
        ("宠物服", "category.pet_accessory.pet_apparel"),
        ("宠物胸背", "category.pet_accessory.pet_collar_harness"),
        ("宠物床", "category.pet_accessory.pet_bed"),
        ("宠物碗", "category.pet_accessory.pet_bowl"),
        ("手表", "category.wearable_accessory.watch"),
        ("表带", "category.wearable_accessory.watch_strap"),
        ("眼镜框", "category.wearable_accessory.eyeglass_frame"),
        ("太阳镜", "category.wearable_accessory.sunglasses"),
        ("棒球帽", "category.wearable_accessory.baseball_cap"),
        ("针织帽", "category.wearable_accessory.beanie"),
        ("滑雪服", "category.apparel.ski_apparel"),
        ("中式婚服", "category.apparel.chinese_wedding"),
        ("礼服", "category.apparel.formalwear"),
        ("日常服装", "category.apparel.daily_apparel"),
        ("潮流外套", "category.apparel.fashion_outerwear"),
        ("定制T恤", "category.apparel.personalized_top"),
        ("通勤包", "category.bag.commute_bag"),
        ("托特包", "category.bag.tote"),
        ("背包", "category.bag.backpack"),
        ("斜挎包", "category.bag.crossbody_bag"),
        ("手提包", "category.bag.handbag"),
        ("旅行包", "category.bag.travel_bag"),
        ("钱包", "category.bag.small_leather_goods"),
        ("手机壳", "category.device_accessory.phone_case"),
        ("电脑保护套", "category.device_accessory.laptop_sleeve"),
        ("平板保护壳", "category.device_accessory.tablet_case"),
        ("耳机保护壳", "category.device_accessory.earbud_case"),
        ("马克杯", "category.drinkware.mug"),
        ("随行杯", "category.drinkware.tumbler"),
        ("水瓶", "category.drinkware.water_bottle"),
        ("珠宝盒", "category.packaging.jewelry_box"),
        ("婚礼伴手礼盒", "category.packaging.wedding_favor_box"),
        ("礼盒", "category.packaging.gift_box"),
        ("包装", "category.packaging.package"),
        ("鞋履", "category.footwear.shoe"),
        ("运动鞋", "category.footwear.sneaker"),
        ("帆布鞋", "category.footwear.canvas_shoe"),
        ("拖鞋", "category.footwear.slipper"),
        ("汽车脚垫", "category.vehicle_accessory.car_floor_mat"),
        ("汽车座椅套", "category.vehicle_accessory.car_seat_cover"),
        ("汽车遮阳挡", "category.vehicle_accessory.car_sunshade"),
        ("滑雪板", "category.sport_equipment.snowboard"),
        ("滑板板面", "category.sport_equipment.skateboard_deck"),
        ("瑜伽垫", "category.sport_equipment.yoga_mat"),
        ("自行车", "category.mobility.bicycle"),
        ("婴儿推车", "category.mobility.stroller"),
        ("轮椅", "category.mobility.wheelchair"),
        ("手推车", "category.mobility.trolley"),
        ("餐椅", "category.furniture.dining_chair"),
        ("椅子", "category.furniture.chair"),
        ("沙发", "category.furniture.sofa"),
        ("桌子", "category.furniture.table"),
        ("柜子", "category.furniture.cabinet"),
        ("茶几", "category.furniture.coffee_table"),
        ("书架", "category.furniture.bookshelf"),
        ("床头柜", "category.furniture.bedside_table"),
        ("汽车贴膜", "category.vehicle_wrap.body_wrap"),
        ("汽车车窗膜", "category.vehicle_wrap.window_film"),
        ("电动自行车", "category.mobility.ebike"),
        ("滑板车", "category.mobility.kick_scooter"),
    ],
)
async def test_every_advertised_subcategory_has_a_registered_specialist_skill(
    product_type: str, skill_id: str
) -> None:
    result = await CreativeAgent(ModelGateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="creative",
            input={"text": f"设计一款{product_type}", "product_type": product_type},
        )
    )

    output = CreativeAgentOutput.model_validate(result.output)
    capability = output.category_capability
    assert capability.specialist_skill_id == skill_id
    assert capability.specialist_confidence and capability.specialist_confidence >= 0.88
    assert capability.specialist_skill_id != "category.general.fallback"
    assert any("同一设计板" in item for item in capability.visual_risk_checks)
    contract = capability.professional_contract
    assert contract.presentation.profile_id == (
        f"presentation.{capability.family}.{capability.subcategory}"
    )
    assert contract.customization.modes
    assert contract.customization.protected_zones
    assert contract.customization.critical_dimensions
    assert contract.production.processes
    assert contract.production.supplier_template_required
    assert contract.visual_identity.required_views
    assert contract.review.min_presentation_fidelity >= 0.93
    fingerprint = output.design_brief.identity_fingerprint
    assert fingerprint is not None
    assert fingerprint.specialist_skill_id == skill_id
    assert fingerprint.required_views == contract.visual_identity.required_views
    assert fingerprint.protected_zones == contract.customization.protected_zones


@pytest.mark.asyncio
@pytest.mark.parametrize("product_type", ["手机壳", "手表"])
async def test_live_validated_low_risk_categories_are_release_candidates(
    product_type: str,
) -> None:
    result = await CreativeAgent(ModelGateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="creative",
            input={"text": f"设计一款{product_type}", "product_type": product_type},
        )
    )

    capability = CreativeAgentOutput.model_validate(result.output).category_capability
    assert capability.professional_contract.status.value == "release_candidate"


@pytest.mark.asyncio
async def test_league_theme_becomes_original_complete_ski_outfit() -> None:
    result = await CreativeAgent(ModelGateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="creative",
            input={
                "text": "我需要一套英雄联盟主题的滑雪服",
                "product_type": "滑雪服套装",
                "constraints": [
                    "必须包含带帽滑雪夹克和背带滑雪裤",
                    "不要使用官方Logo、角色肖像、游戏文字或现成技能图标",
                ],
            },
        )
    )

    output = CreativeAgentOutput.model_validate(result.output)
    assert output.interaction_policy.question_budget == 0
    assert "英雄联盟世界观" in output.design_spec.must_not_lose
    assert output.direction.direction_id == "rift-dual-domain"
    assert output.direction.title == "峡谷双域"
    assert "滑雪夹克与背带滑雪裤" in output.direction.composition
    assert "front-and-back" in output.prompt_preparation.prompt
    assert "不要使用官方Logo" in output.prompt_preparation.negative_prompt


@pytest.mark.asyncio
async def test_creative_agent_builds_meaningful_paired_wedding_rings() -> None:
    agent = CreativeAgent(ModelGateway())
    result = await agent.execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="creative_brief",
            input={
                "text": (
                    "为彭鹏和周珍设计一对定制婚戒，把鹏变成羽翼曲线，周变成环抱结构，珍变成低镶圆钻"
                ),
                "product_type": "jewelry",
                "preferences": {
                    "elements": [
                        "抽象羽翼曲线",
                        "环抱结构",
                        "隐藏无限符号",
                        "低镶珍石",
                    ]
                },
                "constraints": [
                    "组合时形成完整但不直白的无限符号",
                    "戒指外表不出现姓名或字母",
                    "禁止心形、皇冠、夸张大钻和品牌logo",
                ],
            },
        )
    )

    output = CreativeAgentOutput.model_validate(result.output)
    assert output.direction.title == "鹏翼藏珍"
    assert len(output.directions) == 3
    assert output.design_spec.must_not_lose == [
        "抽象羽翼曲线",
        "环抱结构",
        "隐藏无限符号",
        "低镶珍石",
    ]
    assert "组合时形成完整但不直白的无限符号" in (output.design_spec.functional_requirements)
    assert output.design_spec.must_avoid == [
        "戒指外表不出现姓名或字母",
        "禁止心形、皇冠、夸张大钻和品牌logo",
    ]


@pytest.mark.asyncio
async def test_professional_input_switches_hidden_policy_to_precision() -> None:
    agent = CreativeAgent(ModelGateway())
    context = AgentContext(
        task_id=uuid4(),
        project_id=uuid4(),
        user_id=uuid4(),
        category="creative",
        input={
            "text": "滑雪服CMF使用哑光黑与Pantone金，刺绣尺寸80mm，保留版型",
            "product_type": "滑雪服",
        },
    )

    result = await agent.execute(context)
    output = CreativeAgentOutput.model_validate(result.output)

    assert output.interaction_policy.strategy == "precision_execution"
    assert output.interaction_policy.auto_assumption_level == "low"


@pytest.mark.asyncio
async def test_vague_commute_bag_gets_category_led_structure_instead_of_sentence_motif() -> None:
    output = CreativeAgentOutput.model_validate(
        (
            await CreativeAgent(ModelGateway()).execute(
                AgentContext(
                    task_id=uuid4(),
                    project_id=uuid4(),
                    user_id=uuid4(),
                    category="creative",
                    input={
                        "text": "想要一个有设计感、很特别的日常通勤包",
                        "product_type": "箱包",
                    },
                )
            )
        ).output
    )

    assert output.interaction_policy.question_budget == 0
    assert output.design_spec.must_not_lose == ["通勤使用与鲜明设计识别与日常耐用"]
    assert output.direction.direction_id == "offset-commute-architecture"
    assert output.direction.recommended is True
    assert "偏置模块前袋" in output.direction.visual_language
    assert all("想要一个" not in direction.title for direction in output.directions)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("text", "product_type", "avoid", "family", "concept"),
    [
        (
            "想为外婆做一条桂花项链，不要把桂花做得太直白",
            "jewelry",
            "不要把桂花做得太直白",
            "jewelry",
            "桂花",
        ),
        (
            "做一盏月光记忆床头灯，不要做成普通月亮造型，夜间不能刺眼",
            "home",
            "不要做成普通月亮造型",
            "lighting",
            "月亮",
        ),
        (
            "Create an ocean-inspired tote, no literal waves, it must hold a laptop",
            "bag",
            "no literal waves",
            "bag",
            "海浪",
        ),
    ],
)
async def test_general_constraint_translation_and_category_skills(
    text: str,
    product_type: str,
    avoid: str,
    family: str,
    concept: str,
) -> None:
    output = CreativeAgentOutput.model_validate(
        (
            await CreativeAgent(ModelGateway()).execute(
                AgentContext(
                    task_id=uuid4(),
                    project_id=uuid4(),
                    user_id=uuid4(),
                    category="creative",
                    input={"text": text, "product_type": product_type},
                )
            )
        ).output
    )

    assert avoid in output.design_spec.must_avoid
    assert avoid in output.constraint_analysis.hard_constraints
    assert output.concept_translation.strategy == "abstract_required"
    assert concept in output.concept_translation.source_concepts
    assert output.category_capability.family == family
    assert output.category_capability.manufacturability_checks
    assert output.category_capability.visual_risk_checks
    assert "FORBIDDEN LITERAL FORMS" in output.prompt_preparation.prompt
    assert "CATEGORY FUNCTION AND MANUFACTURING GATES" in (output.prompt_preparation.prompt)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("text", "product_type", "family", "required_function"),
    [
        (
            "非具象桂花项链，不要出现完整花朵轮廓，必须适合日常佩戴",
            "jewelry",
            "jewelry",
            "必须适合日常佩戴",
        ),
        (
            "非具象海浪通勤包，不要出现写实海浪，必须能放下14英寸笔记本",
            "bag",
            "bag",
            "必须能放下14英寸笔记本",
        ),
    ],
)
async def test_non_literal_synonyms_enable_safe_rendering_and_classify_functions(
    text: str,
    product_type: str,
    family: str,
    required_function: str,
) -> None:
    output = CreativeAgentOutput.model_validate(
        (
            await CreativeAgent(ModelGateway()).execute(
                AgentContext(
                    task_id=uuid4(),
                    project_id=uuid4(),
                    user_id=uuid4(),
                    category="creative",
                    input={"text": text, "product_type": product_type},
                )
            )
        ).output
    )

    assert output.concept_translation.strategy == "abstract_required"
    assert output.category_capability.family == family
    assert required_function in output.constraint_analysis.functional_requirements


@pytest.mark.asyncio
async def test_explicit_product_specs_become_hard_constraints() -> None:
    output = CreativeAgentOutput.model_validate(
        (
            await CreativeAgent(ModelGateway()).execute(
                AgentContext(
                    task_id=uuid4(),
                    project_id=uuid4(),
                    user_id=uuid4(),
                    category="creative",
                    input={
                        "text": "通勤包宽32厘米，高24厘米，能放15寸电脑，红色拉链",
                        "product_type": "bag",
                    },
                )
            )
        ).output
    )

    assert output.constraint_analysis.hard_constraints
    hard_constraints = "；".join(output.constraint_analysis.hard_constraints)
    assert "32厘米" in hard_constraints
    assert "15寸电脑" in hard_constraints
    assert "红色拉链" in hard_constraints


@pytest.mark.asyncio
async def test_unknown_emotional_concept_survives_abstract_translation() -> None:
    output = CreativeAgentOutput.model_validate(
        (
            await CreativeAgent(ModelGateway()).execute(
                AgentContext(
                    task_id=uuid4(),
                    project_id=uuid4(),
                    user_id=uuid4(),
                    category="creative",
                    input={
                        "text": "做一条表达失而复得和重新连接的项链，不要具象",
                        "product_type": "jewelry",
                    },
                )
            )
        ).output
    )

    assert output.concept_translation.strategy == "abstract_required"
    assert "失而复得和重新连接" in output.design_spec.must_not_lose
    assert any(
        "失而复得和重新连接" in anchor for anchor in output.concept_translation.render_anchors
    )


@pytest.mark.asyncio
async def test_colloquial_do_not_draw_is_a_hard_avoid_constraint() -> None:
    output = CreativeAgentOutput.model_validate(
        (
            await CreativeAgent(ModelGateway()).execute(
                AgentContext(
                    task_id=uuid4(),
                    project_id=uuid4(),
                    user_id=uuid4(),
                    category="creative",
                    input={
                        "text": "设计一条桂花项链，抽象一点，别画桂花",
                        "product_type": "jewelry",
                    },
                )
            )
        ).output
    )

    assert output.concept_translation.strategy == "abstract_required"
    assert "别画桂花" in output.constraint_analysis.avoid_requirements
    assert "别画桂花" in output.constraint_analysis.hard_constraints


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "text",
    [
        "设计一件滑雪服，不要老虎、红色和皮革",
        "设计一件滑雪服，不用老虎、红色和皮革",
        "Design a ski jacket, not tiger themed, red or leather",
    ],
)
async def test_negated_motifs_colours_and_materials_are_never_inferred_positive(
    text: str,
) -> None:
    output = CreativeAgentOutput.model_validate(
        (
            await CreativeAgent(ModelGateway()).execute(
                AgentContext(
                    task_id=uuid4(),
                    project_id=uuid4(),
                    user_id=uuid4(),
                    category="creative",
                    input={
                        "text": text,
                        "product_type": "ski jacket",
                    },
                )
            )
        ).output
    )

    assert "老虎" not in output.design_spec.must_not_lose
    assert "red" not in output.style.color_palette
    assert "皮革" not in output.style.materials
    assert output.direction.direction_id != "ridge-guardian"


@pytest.mark.asyncio
async def test_free_form_personal_story_survives_without_trigger_phrase() -> None:
    output = CreativeAgentOutput.model_validate(
        (
            await CreativeAgent(ModelGateway()).execute(
                AgentContext(
                    task_id=uuid4(),
                    project_id=uuid4(),
                    user_id=uuid4(),
                    category="creative",
                    input={
                        "text": "我经历过失去又找回，希望做成项链，不要具象",
                        "product_type": "jewelry",
                    },
                )
            )
        ).output
    )

    assert "失去又找回" in output.design_spec.must_not_lose
    assert any("失去又找回" in value for value in output.concept_translation.render_anchors)


@pytest.mark.asyncio
async def test_implicit_long_tail_features_become_functional_constraints() -> None:
    output = CreativeAgentOutput.model_validate(
        (
            await CreativeAgent(ModelGateway()).execute(
                AgentContext(
                    task_id=uuid4(),
                    project_id=uuid4(),
                    user_id=uuid4(),
                    category="creative",
                    input={
                        "text": "婴儿推车，单手折叠、双向座舱、五点式安全带和脚刹",
                        "product_type": "婴儿推车",
                    },
                )
            )
        ).output
    )

    functional = "；".join(output.constraint_analysis.functional_requirements)
    assert "单手折叠" in functional
    assert "双向座舱" in functional
    assert "五点式安全带和脚刹" in functional
    assert output.category_capability.family == "mobility"
    assert any("刹车" in value for value in output.category_capability.visual_risk_checks)
