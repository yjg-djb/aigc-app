from dataclasses import dataclass

from app.prompts.presentation_policy import PRESENTATION_STAGE_POLICY
from app.schemas.creative import DesignBrief
from app.schemas.presentation import (
    CommercialLayout,
    DesignAssetInput,
    LayoutSlot,
    PresentationAsset,
    PresentationAssetKind,
    PresentationOptions,
    PresentationPlan,
    PresentationPrompt,
    VehicleTransferInput,
)
from app.skills.base import BaseSkill, SkillContext

# Presentation copy must not erase lettering already approved as product design.
PRODUCT_LETTERING_POLICY = (
    "Preserve the source product's existing engraving, lettering and graphics exactly, "
    "including their wording and placement. Do not add captions, headlines, overlaid text "
    "or unrequested marks outside the product. Provider-generated provenance labels are "
    "separate from product design and presentation copy. "
)
PRESENTATION_COPY_EXCLUSIONS = (
    "unrequested overlaid text, added captions, added headlines, invented marks, "
    "added decorative watermarks"
)


@dataclass(frozen=True, slots=True)
class PresentationPlanningInput:
    design_asset: DesignAssetInput
    design_brief: DesignBrief | None
    options: PresentationOptions


@dataclass(frozen=True, slots=True)
class PresentationSkillInput:
    design_asset: DesignAssetInput
    design_brief: DesignBrief | None
    options: PresentationOptions
    design_summary: str
    plan: PresentationPlan
    vehicle_transfer: VehicleTransferInput | None = None


class PresentationPlanningSkill(BaseSkill[PresentationPlanningInput, PresentationPlan]):
    """Choose a useful display package without asking the user to pick a mode."""

    _FAMILY_TERMS = {
        "apparel": (
            "服装",
            "婚服",
            "滑雪服",
            "外套",
            "夹克",
            "裙",
            "裤",
            "T恤",
            "长袖",
            "短袖",
            "睡衣",
            "shirt",
            "jacket",
            "apparel",
            "dress",
            "pants",
            "trousers",
        ),
        "jewelry": (
            "珠宝",
            "首饰",
            "戒指",
            "婚戒",
            "项链",
            "耳饰",
            "ring",
            "necklace",
            "bracelet",
            "earring",
            "jewelry",
        ),
        "wearable_accessory": (
            "鞋履",
            "鞋",
            "手表",
            "腕表",
            "表带",
            "眼镜",
            "眼镜框",
            "太阳镜",
            "墨镜",
            "棒球帽",
            "鸭舌帽",
            "针织帽",
            "毛线帽",
            "帽子",
            "帽",
            "shoe",
            "footwear",
            "watch",
            "watch strap",
            "eyeglass frame",
            "glasses",
            "sunglasses",
            "baseball cap",
            "beanie",
            "hat",
            "cap",
        ),
        "packaging": (
            "包装",
            "礼盒",
            "珠宝盒",
            "首饰盒",
            "伴手礼盒",
            "婚礼礼盒",
            "gift box",
            "jewelry box",
            "wedding favor box",
            "packaging",
        ),
        "home": ("家居", "灯", "家具", "lamp", "home", "furniture"),
        "home_textile": (
            "家纺",
            "抱枕",
            "靠枕",
            "床品",
            "四件套",
            "被套",
            "地毯",
            "地垫",
            "窗帘",
            "home textile",
            "throw pillow",
            "bedding set",
            "rug",
            "curtain",
        ),
        "pet_accessory": (
            "宠物用品",
            "宠物服",
            "宠物项圈",
            "宠物胸背",
            "宠物床",
            "宠物窝",
            "宠物碗",
            "pet accessory",
            "pet apparel",
            "pet harness",
            "pet bed",
            "pet bowl",
        ),
        "accessory": (
            "箱包",
            "背包",
            "手袋",
            "通勤包",
            "托特包",
            "手提包",
            "肩包",
            "bag",
            "tote",
            "backpack",
            "accessory",
        ),
        "sport_equipment": (
            "滑雪板",
            "滑板",
            "瑜伽垫",
            "运动装备",
            "sport equipment",
            "snowboard",
            "skateboard",
            "yoga mat",
            "ski board",
        ),
        "device_accessory": (
            "电子饰品",
            "手机壳",
            "手机保护壳",
            "平板保护壳",
            "电脑保护套",
            "内胆包",
            "耳机保护壳",
            "耳机",
            "表带",
            "数据线",
            "充电底座",
            "device accessory",
            "phone case",
            "laptop sleeve",
            "tablet case",
            "earbud case",
            "headphone",
            "watch band",
            "charging dock",
        ),
        "drinkware": (
            "杯壶",
            "马克杯",
            "陶瓷杯",
            "咖啡杯",
            "随行杯",
            "保温杯",
            "吸管杯",
            "水瓶",
            "运动水壶",
            "mug",
            "tumbler",
            "travel mug",
            "water bottle",
        ),
        "vehicle_accessory": (
            "汽车配饰",
            "汽车内饰",
            "汽车脚垫",
            "汽车座椅套",
            "汽车遮阳挡",
            "车载",
            "车品",
            "vehicle accessory",
            "car accessory",
            "car floor mat",
            "car seat cover",
            "car sunshade",
        ),
        "vehicle_wrap": (
            "汽车贴膜",
            "车身贴膜",
            "改色膜",
            "汽车拉花",
            "车身拉花",
            "隐形车衣",
            "车窗膜",
            "隔热膜",
            "太阳膜",
            "vehicle wrap",
            "car wrap",
            "vehicle livery",
            "car livery",
            "paint protection film",
            "window tint",
        ),
        "mobility": (
            "自行车",
            "单车",
            "婴儿推车",
            "轮椅",
            "bicycle",
            "bike",
            "stroller",
            "wheelchair",
        ),
    }

    _CAPABILITY_FAMILY_MAP = {
        "apparel": "apparel",
        "jewelry": "jewelry",
        "bag": "accessory",
        "device_accessory": "device_accessory",
        "drinkware": "drinkware",
        "lighting": "home",
        "home_textile": "home_textile",
        "pet_accessory": "pet_accessory",
        "packaging": "packaging",
        "footwear": "wearable_accessory",
        "wearable_accessory": "wearable_accessory",
        "furniture": "home",
        "vehicle_wrap": "vehicle_wrap",
        "vehicle_accessory": "vehicle_accessory",
        "sport_equipment": "sport_equipment",
        "mobility": "mobility",
    }

    @property
    def name(self) -> str:
        return "presentation_planning"

    def _family(self, skill_input: PresentationPlanningInput) -> str:
        brief = skill_input.design_brief
        if brief and brief.category_capability:
            routed = self._CAPABILITY_FAMILY_MAP.get(brief.category_capability.family)
            if routed:
                return routed
        source = " ".join(
            filter(
                None,
                (
                    brief.product_type if brief else None,
                    brief.title if brief else None,
                    skill_input.design_asset.description,
                ),
            )
        ).casefold()
        for family, terms in self._FAMILY_TERMS.items():
            if any(term.casefold() in source for term in terms):
                return family
        return "general"

    def _output_kinds(
        self, family: str, options: PresentationOptions
    ) -> list[PresentationAssetKind]:
        if options.auto_select_outputs:
            if family in {"apparel", "jewelry", "wearable_accessory", "accessory"}:
                return [
                    PresentationAssetKind.MODEL_DISPLAY,
                    PresentationAssetKind.SCENE,
                    PresentationAssetKind.POSTER,
                ]
            return [PresentationAssetKind.SCENE, PresentationAssetKind.POSTER]
        selected: list[PresentationAssetKind] = []
        if options.generate_model_display:
            selected.append(PresentationAssetKind.MODEL_DISPLAY)
        if options.generate_scene:
            selected.append(PresentationAssetKind.SCENE)
        if options.generate_poster:
            selected.append(PresentationAssetKind.POSTER)
        return selected

    async def execute(
        self, skill_input: PresentationPlanningInput, context: SkillContext
    ) -> PresentationPlan:
        del context
        family = self._family(skill_input)
        capability = (
            skill_input.design_brief.category_capability if skill_input.design_brief else None
        )
        mechanism_plan = (
            skill_input.design_brief.creative_mechanism_plan if skill_input.design_brief else None
        )
        inventive = bool(mechanism_plan and mechanism_plan.enabled)
        specialist_profile = (
            capability.professional_contract.presentation
            if capability and capability.professional_contract.presentation.profile_id
            else None
        )
        kinds = (
            [PresentationAssetKind(item) for item in specialist_profile.output_kinds]
            if specialist_profile and skill_input.options.auto_select_outputs
            else self._output_kinds(family, skill_input.options)
        )
        primary = (
            PresentationAssetKind(specialist_profile.primary_kind)
            if specialist_profile
            and skill_input.options.auto_select_outputs
            and PresentationAssetKind(specialist_profile.primary_kind) in kinds
            else PresentationAssetKind.MODEL_DISPLAY
            if family in {"apparel", "jewelry", "wearable_accessory", "accessory"}
            and PresentationAssetKind.MODEL_DISPLAY in kinds
            else PresentationAssetKind.SCENE
            if PresentationAssetKind.SCENE in kinds
            else kinds[0]
        )
        model_directions = {
            "apparel": (
                "Use a natural three-quarter or full-body pose that clearly shows fit, "
                "silhouette and the important front/back design areas."
            ),
            "jewelry": (
                "Use an elegant close-up of the correct wearing area and keep the jewelry "
                "large enough for its structure and paired relationship to be judged."
            ),
            "wearable_accessory": (
                "Use the correct wearing area and a natural pose that makes scale, fit and "
                "the product's visible construction easy to judge."
            ),
            "accessory": (
                "Use one natural carrying pose that shows human scale, carrying ergonomics, "
                "the opening area and the product's main visible structure."
            ),
        }
        scene_directions = {
            "apparel": "Use a credible lifestyle setting suited to the garment's real use.",
            "jewelry": "Use a restrained luxury setting with macro material detail.",
            "packaging": "Show the opening experience, scale and premium gifting context.",
            "home": "Show believable room scale, ambient light and everyday use.",
            "home_textile": (
                "Show the complete product or set at truthful room scale with exact pattern, "
                "panel, seam, edge and material behavior."
            ),
            "pet_accessory": (
                "Show one correctly sized pet using the exact product in a calm, anatomically "
                "credible state that proves fit and clearance."
            ),
            "accessory": "Show carrying scale, functional use and a believable lifestyle.",
            "wearable_accessory": "Show realistic fit, body scale and a believable lifestyle.",
            "device_accessory": (
                "Show exact device fit, port alignment and a clean everyday-use context."
            ),
            "drinkware": (
                "Show truthful hand scale, functional lid or handle use and continuous "
                "wrap placement in a credible drinking context."
            ),
            "vehicle_accessory": (
                "Show one exact vehicle configuration, the complete installed product set, "
                "correct anchors and all driving or occupant safety clearances."
            ),
            "sport_equipment": (
                "Show the exact surface design on one correct product at truthful athletic "
                "scale without changing geometry, mounting, edge or traction zones."
            ),
            "vehicle_wrap": (
                "Render one exact vehicle in a clean front three-quarter or side-dominant "
                "automotive setting. Preserve the vehicle model, body panels and wrap map; "
                "keep windows, lights, plates, cameras and sensors unobstructed, and avoid "
                "motion blur over the applied design."
            ),
            "mobility": (
                "Show correct human scale and one credible operating state while preserving "
                "all steering, braking, support and safety structures."
            ),
        }
        window_film = bool(
            capability
            and capability.family == "vehicle_wrap"
            and capability.subcategory == "window_film"
        )
        category_fidelity_rules = (
            [
                "Preserve the exact vehicle make/model, wheelbase, body panels, lights, "
                "wheels and trim; a different vehicle or body kit is a failed presentation.",
                "Preserve the exact wrap or window-film mapping, colors, finish, scale and "
                "direction "
                "at every visible seam, handle, mirror, wheel arch and bumper.",
                "Never move the wrap onto glass, lights, number plates, cameras, radar, "
                "charging or fuel doors, or safety markings that were clear in the source.",
            ]
            if family == "vehicle_wrap" and not window_film
            else [
                "Preserve the exact vehicle and the exact per-window transparency, reflection "
                "and color behavior without tinting body paint, lights or sensor windows.",
                "Keep the windshield driving view, mirror observation areas and camera or "
                "sensor windows visibly clear; do not infer legal certification from an image.",
            ]
            if family == "vehicle_wrap"
            else []
        )
        poster_direction = (
            "Use a side-dominant or front-three-quarter automotive composition with the exact "
            "vehicle and wrap map as the hero. Reserve clean copy space outside the car and "
            "never place graphics over the body, glass or protected vehicle zones."
            if family == "vehicle_wrap"
            else "Build hierarchy around the product, reserve clean copy space, and never let "
            "graphics cover or reinterpret the design."
        )
        base_fidelity_rules = [
            "Preserve the exact product category, silhouette and proportions.",
            "Preserve the exact palette, material appearance and construction details.",
            "Preserve every motif's identity, placement, scale and orientation.",
            "Do not add, remove, duplicate, redesign or restyle the product.",
            "Change only the model, camera, lighting, scene and surrounding layout.",
            "Evaluate only product areas visible at the selected camera angle; do not "
            "fail hidden back or side details merely because they are out of view.",
            *category_fidelity_rules,
            *(specialist_profile.fidelity_rules if specialist_profile else []),
            *(
                [
                    "Preserve the approved creative mechanism and its outer-shell, material, "
                    "component or surface evidence exactly; do not simplify it into a sticker.",
                    "Preserve the immutable category core and every protected functional zone "
                    "while showing the approved inventive payoff clearly.",
                ]
                if inventive
                else []
            ),
        ]
        return PresentationPlan(
            product_family=family,
            subcategory=capability.subcategory if capability else None,
            specialist_profile_id=(specialist_profile.profile_id if specialist_profile else None),
            output_kinds=kinds,
            primary_kind=primary,
            required_views=(
                list(
                    dict.fromkeys(
                        [
                            *(
                                mechanism_plan.interaction_states
                                if mechanism_plan and mechanism_plan.enabled
                                else []
                            ),
                            *(
                                capability.professional_contract.visual_identity.required_views
                                if capability and specialist_profile
                                else []
                            ),
                        ]
                    )
                )[:12]
            ),
            protected_zones=(
                capability.professional_contract.customization.protected_zones
                if capability and specialist_profile
                else []
            ),
            min_product_fidelity=(
                capability.professional_contract.review.min_presentation_fidelity
                if capability and specialist_profile
                else 0.80
            ),
            scene_direction=(
                (
                    specialist_profile.scene_direction
                    if specialist_profile
                    else scene_directions.get(
                        family, "Use a believable premium lifestyle setting at realistic scale."
                    )
                )
                + (
                    " Make the approved creative payoff readable through a truthful product "
                    "state or viewing angle without changing the product."
                    if inventive
                    else ""
                )
            ),
            model_display_direction=(
                specialist_profile.model_direction
                if specialist_profile
                else model_directions.get(
                    family,
                    "Use a natural human interaction only when it clarifies scale and usage.",
                )
            ),
            poster_direction=(
                poster_direction
                if family == "vehicle_wrap"
                else specialist_profile.poster_direction
                if specialist_profile
                else poster_direction
            ),
            fidelity_rules=list(dict.fromkeys(base_fidelity_rules)),
        )


def _fidelity_context(skill_input: PresentationSkillInput) -> str:
    brief = skill_input.design_brief
    spec = brief.design_spec if brief else None
    fingerprint = brief.identity_fingerprint if brief else None
    mechanism_plan = brief.creative_mechanism_plan if brief else None
    sections = [
        "STAGE PRIORITY: " + PRESENTATION_STAGE_POLICY,
        f"DESIGN SUMMARY: {skill_input.design_summary}",
        "SOURCE OF TRUTH: the supplied product image",
        "FIDELITY RULES: " + "; ".join(skill_input.plan.fidelity_rules),
        "SOURCE REFERENCE VIEWS (not requested output panels): "
        + "; ".join(skill_input.plan.required_views),
        "PROTECTED PRODUCT ZONES: " + "; ".join(skill_input.plan.protected_zones),
        f"MINIMUM PRODUCT FIDELITY: {skill_input.plan.min_product_fidelity:.2f}",
    ]
    if spec:
        sections.extend(
            [
                "MUST HAVE: " + "; ".join(spec.must_have),
                "MUST NOT LOSE: " + "; ".join(spec.must_not_lose),
                "MUST AVOID: " + "; ".join(spec.must_avoid),
                "LOCKED ASPECTS: " + "; ".join(spec.locked_aspects),
            ]
        )
    if fingerprint:
        sections.extend(
            [
                "IMMUTABLE PRODUCT IDENTITY: " + "; ".join(fingerprint.locked_requirements),
                "SILHOUETTE AND CONSTRUCTION LOCKS: "
                + "; ".join([*fingerprint.silhouette_locks, *fingerprint.construction_locks]),
                "EXACT PALETTE AND MATERIALS: "
                + "; ".join([*fingerprint.palette, *fingerprint.materials]),
                "EXACT ELEMENTS AND PLACEMENTS: "
                + "; ".join([*fingerprint.design_elements, *fingerprint.placements]),
                "PROTECTED ZONES: " + "; ".join(fingerprint.protected_zones),
                "FORBIDDEN DISPLAY CHANGES: "
                + "; ".join(fingerprint.forbidden_presentation_changes),
            ]
        )
    if mechanism_plan and mechanism_plan.enabled:
        sections.extend(
            [
                "APPROVED CREATIVE MECHANISMS: "
                + "; ".join(item.value for item in mechanism_plan.mechanisms),
                "IMMUTABLE CREATIVE OPERATIONS: " + "; ".join(mechanism_plan.design_operations),
                "REQUIRED CREATIVE STATES: " + "; ".join(mechanism_plan.interaction_states),
            ]
        )
    return "\n".join(sections)


class VirtualTryOnSkill(BaseSkill[PresentationSkillInput, PresentationPrompt]):
    @property
    def name(self) -> str:
        return "virtual_try_on"

    async def execute(
        self, skill_input: PresentationSkillInput, context: SkillContext
    ) -> PresentationPrompt:
        del context
        references = [skill_input.design_asset.url]
        if skill_input.options.model_reference_url:
            # Match the successful try-on path: edit the selected person image,
            # borrowing only the product from the design board in reference two.
            references.insert(0, skill_input.options.model_reference_url)
        source_handling = {
            "apparel": (
                "The source may show front, back or detail views of one garment. Treat every "
                "garment view as design evidence for the same single product, never as a request "
                "for multiple people or duplicate garments. Render exactly one person wearing "
                "exactly one garment. Use the front view for this shot; use back and detail views "
                "only as locked construction references."
            ),
            "jewelry": (
                "Preserve the source item count and relationships exactly. A paired ring design "
                "must remain one intentional pair; do not clone either ring or invent extra pieces."
            ),
            "wearable_accessory": (
                "Treat alternate angles as views of the same product, not additional products. "
                "Show one natural wearing instance, except for products inherently used as a pair."
            ),
            "accessory": (
                "Treat alternate angles as views of one bag or carried accessory. Show exactly "
                "one product in one natural carrying position; do not clone it as a prop."
            ),
        }.get(
            skill_input.plan.product_family,
            "Treat alternate source angles as views of the same product, not duplicates.",
        )
        capability = (
            skill_input.design_brief.category_capability if skill_input.design_brief else None
        )
        jewelry_framing = ""
        if capability and capability.family == "jewelry":
            category = capability.subcategory
            specialist = capability.specialist_skill_id
            framing = {
                "ring": "Make the ring-wearing hand the prominent foreground subject.",
                "wedding_ring": "Make the ring-wearing hand the prominent foreground subject.",
                "earwear": "Frame the ear and earrings prominently as a wearing close-up.",
                "necklace": "Frame the neck and necklace prominently as a wearing close-up.",
            }
            if category in framing and specialist == f"category.jewelry.{category}":
                jewelry_framing = (
                    f"{framing[category]} Show the exact jewelry clearly at a scale that allows "
                    "its visible design and placement to be inspected. "
                    + (
                        "Keep the selected person's face visible and recognizable in the same "
                        "continuous image so their identity can be checked. "
                        if skill_input.options.model_reference_url else ""
                    )
                )
        return PresentationPrompt(
            kind=PresentationAssetKind.MODEL_DISPLAY,
            prompt=(
                (
                    "Edit the FIRST reference image: dress or equip this selected person with "
                    "the exact product from the SECOND reference. The second image supplies "
                    "only product identity, never the output layout or person. "
                    "Use EXACTLY the person in the first reference: preserve their face, hair, "
                    "apparent age and body proportions. Ignore all people in the product source, "
                    "including collage panels. Do not create a new fashion model. Keep the "
                    "selected person's face visible and recognizable. These identity locks "
                    "override any conflicting model direction below. "
                    if skill_input.options.model_reference_url
                    else "Create a photorealistic wearing or human-scale presentation of the "
                    "exact supplied product. The first reference is the immutable product source. "
                )
                + f"{source_handling} "
                f"{skill_input.plan.model_display_direction} "
                f"{jewelry_framing}"
                f"Display instruction: {skill_input.options.scene_description}.\n"
                f"{_fidelity_context(skill_input)}"
            ),
            negative_prompt=(
                "changed product, changed silhouette, changed motif, changed placement, "
                "changed color, changed material, duplicate product, duplicate person, "
                "multiple models, extra accessories, "
                "broken anatomy, invented branding, unrequested product text, "
                "removed or changed source engraving, reproduced source collage"
            ),
            reference_urls=references,
            width=1024,
            height=1536,
        )


class SceneSkill(BaseSkill[PresentationSkillInput, PresentationPrompt]):
    @property
    def name(self) -> str:
        return "commercial_scene"

    async def execute(
        self, skill_input: PresentationSkillInput, context: SkillContext
    ) -> PresentationPrompt:
        del context
        if skill_input.vehicle_transfer is not None:
            window = skill_input.plan.subcategory == "window_film"
            film_rule = (
                "Transfer the source film's visible tint, color, reflection and transparency "
                "onto the corresponding windows of the selected vehicle. Preserve visibility "
                "through the windshield and mirror observation areas. Do not tint the body."
                if window
                else "Transfer the source film's visible graphics, colors and finish onto the "
                "corresponding body panels of the selected vehicle. Adapt naturally to its "
                "geometry without mirroring, inventing or deleting design elements. Do not "
                "apply body film to glass."
            )
            return PresentationPrompt(
                kind=PresentationAssetKind.SCENE,
                prompt=(
                    "Create one continuous, photorealistic scene of the selected vehicle with "
                    "the supplied film design applied. Reference 1 is the selected target "
                    "vehicle: retain its visible shape, body panels, lights, wheels and trim. "
                    "Reference 2 is the source product: retain the film design rather than "
                    "copying its vehicle. "
                    f"{film_rule} Keep lights, cameras, sensors and license plate unobstructed. "
                    f"{PRODUCT_LETTERING_POLICY} "
                    f"Scene preference: {skill_input.options.scene_description}. "
                    f"Design summary: {skill_input.design_summary}. "
                    "One vehicle, one view, no grid, no collage."
                ),
                negative_prompt=(
                    "source vehicle substituted for selected vehicle, incorrect vehicle shape, "
                    "changed film design, wrong film area, obscured lights, blocked camera, "
                    "blocked sensors, mirrored graphics, collage, multiple vehicles"
                ),
                reference_urls=[
                    skill_input.vehicle_transfer.asset.url, skill_input.design_asset.url
                ],
                width=1536,
                height=1024,
            )
        if skill_input.plan.product_family == "vehicle_wrap":
            capability = (
                skill_input.design_brief.category_capability if skill_input.design_brief else None
            )
            window_film = bool(capability and capability.subcategory == "window_film")
            source_handling = (
                "The source may be a multi-view board of one vehicle. Render exactly one "
                "instance of that same vehicle. Treat every source angle as immutable evidence "
                "for one consistent per-window film system; preserve daylight transparency, "
                "reflection, color and every clear sensor or driving-view zone."
                if window_film
                else "The source may be a multi-view board of one vehicle. Render exactly one "
                "instance of that same vehicle. Treat every source angle as immutable evidence "
                "for one continuous wrap map; transfer each visible graphic segment to its "
                "original door, fender, hood, mirror, wheel-arch, bumper and rear panel position."
            )
            category_negative = (
                " changed vehicle model, changed body paint, opaque windshield, blocked mirror "
                "view, tinted lights, tinted sensor window, inconsistent per-window tint,"
                if window_film
                else " changed vehicle model, changed body kit, changed wheels, shifted wrap "
                "panel map, mirrored wrap, wrap over glass, wrap over lights, wrap over plate, "
                "wrap over camera or radar,"
            )
        elif skill_input.plan.product_family == "device_accessory":
            if skill_input.plan.subcategory == "phone_case":
                source_handling = (
                    "Treat removed-case, installed-back, installed-front and macro source views "
                    "as evidence for one exact case on one exact phone model. Reuse the exact "
                    "exterior artwork or engraving path as a locked surface asset; do not "
                    "redraw, simplify, mirror, crop-shift or regenerate it. Show a real clear "
                    "or black phone screen only when the front is visible, never the back-case "
                    "artwork on the screen."
                )
                category_negative = (
                    " changed phone model, changed camera layout, changed case artwork, redrawn "
                    "motif, mirrored motif, front-screen artwork, blocked camera, blocked button, "
                    "blocked speaker, blocked charging port, invented MagSafe ring, invented stand,"
                )
            elif skill_input.plan.subcategory == "earbud_case":
                source_handling = (
                    "Treat closed, open, hinge, port and hand-scale source views as evidence for "
                    "one exact protective shell around one exact charging-case model. Reuse the "
                    "exact exterior motif or relief paths as locked surface assets; do not "
                    "redraw, simplify, mirror or regenerate them. In an open view preserve the "
                    "original charging-case interior and correct earbuds inside the external shell."
                )
                category_negative = (
                    " changed charging-case model, changed shell motif, redrawn relief paths, "
                    "mirrored motif, shell mistaken for charging case, missing original interior, "
                    "wrong earbud count, fused lid, blocked hinge, blocked indicator, "
                    "blocked port, "
                    "invented clip, invented screen,"
                )
            else:
                source_handling = (
                    "Treat all source angles as one exact accessory for one exact device model. "
                    "Render exactly one installed accessory and preserve every camera, button, "
                    "port, speaker, indicator, charging, hinge and ventilation clearance."
                )
                category_negative = (
                    " changed device model, wrong camera cutout, blocked button, blocked port, "
                    "blocked speaker, blocked indicator, blocked charging zone, floating case, "
                    "device intersecting case,"
                )
        elif skill_input.plan.product_family == "drinkware":
            source_handling = (
                "Treat front, back and wrap views as one exact vessel. Render exactly one "
                "product and preserve body taper, handle or grip, lid, seal, straw, threads "
                "and the continuous wrap seam without moving decoration into contact zones."
            )
            category_negative = (
                " changed vessel shape, changed lid, missing seal, floating handle, floating "
                "straw, blocked drinking opening, decoration on rim, broken wrap seam, liquid "
                "intersecting vessel,"
            )
        elif skill_input.plan.product_family == "packaging":
            source_handling = (
                "Treat closed, open and contents views as one exact package. Preserve the "
                "contents count, insert layout, opening order, hinge or fold system and closure."
            )
            category_negative = (
                " changed box structure, missing contents, extra contents, floating insert, "
                "impossible hinge, blocked opening, box unable to close,"
            )
        elif skill_input.plan.product_family == "home_textile":
            source_handling = (
                "Treat front, back, component and installed views as one exact textile product "
                "or one complete set. Preserve item count, panel boundaries, pattern direction, "
                "seams, openings, pile or drape and edge treatment."
            )
            category_negative = (
                " wrong item count, changed panel, changed pattern direction, mirrored textile, "
                "floating seam, floating textile, missing opening, wrong room scale,"
            )
        elif skill_input.plan.product_family == "wearable_accessory":
            source_handling = (
                "Treat alternate views as one exact wearable product or its intentional paired "
                "components. Preserve body fit, item count, lens or dial visibility, lugs, "
                "hinges, closures, adjustment and all skin-contact geometry."
            )
            category_negative = (
                " wrong wearing area, wrong body scale, changed item count, floating lens, "
                "floating crown, broken lug, broken hinge, missing closure, impossible adjustment, "
                "sharp skin contact,"
            )
        elif skill_input.plan.product_family == "pet_accessory":
            source_handling = (
                "Render exactly one correctly sized target pet using the exact product. Preserve "
                "the complete fit, closures, load path, feeding or resting clearance and every "
                "skin, limb, airway and food-contact safety zone."
            )
            category_negative = (
                " wrong pet body type, wrong pet scale, duplicate pet, strangulation, restricted "
                "limb, blocked airway, blocked feeding, floating buckle, broken load path, pet "
                "intersecting product,"
            )
        elif skill_input.plan.product_family == "vehicle_accessory":
            source_handling = (
                "Treat all source views as one complete accessory set for one exact vehicle, "
                "model year and cabin configuration. Preserve every template edge, anchor, "
                "pedal, airbag, belt, ISOFIX, sensor, control and adjustment clearance."
            )
            category_negative = (
                " changed vehicle, wrong cabin, wrong item count, missing anchor, loose floor "
                "mat, blocked pedal, blocked airbag, blocked seat belt, blocked ISOFIX, blocked "
                "sensor, blocked driving view,"
            )
        elif skill_input.plan.product_family == "sport_equipment":
            source_handling = (
                "Treat top, bottom and detail views as one exact sports product, not duplicates. "
                "Preserve the supplier geometry, nose-tail direction, mounting holes, edges, "
                "traction and grip zones and the exact full-surface design."
            )
            category_negative = (
                " duplicate board, changed board shape, wrong nose-tail direction, blocked "
                "mounting hole, changed edge, changed traction zone, floating equipment, wrong "
                "athletic scale,"
            )
        else:
            source_handling = ""
            category_negative = ""
        return PresentationPrompt(
            kind=PresentationAssetKind.SCENE,
            prompt=(
                "Place the exact supplied product into one single full-bleed commercially "
                "believable scene with one coherent camera and one continuous environment. "
                "The source may be a multi-view design board: extract its immutable product "
                "identity, but never reproduce, extend or rearrange the source board layout. "
                "Do not output a grid, collage, contact sheet, split frame, inset, comparison "
                "board or multi-panel composition. Choose the one camera view that best proves "
                "the product's primary use and critical visible structure. "
                f"{source_handling} {PRODUCT_LETTERING_POLICY}"
                f"Scene preference: {skill_input.options.scene_description}. "
                f"Category direction: {skill_input.plan.scene_direction}\n"
                f"{_fidelity_context(skill_input)}"
            ),
            negative_prompt=(
                "changed design, changed proportions, changed motif, changed placement, "
                "changed colors, duplicate product, extra product, "
                f"{PRESENTATION_COPY_EXCLUSIONS},"
                " grid, collage, contact sheet, design board, split screen, multi-panel, inset,"
                f"{category_negative}"
            ),
            reference_urls=[skill_input.design_asset.url],
            width=1536,
            height=1024,
        )


class LayoutSkill(BaseSkill[tuple[list[PresentationAsset], PresentationOptions], CommercialLayout]):
    @property
    def name(self) -> str:
        return "commercial_layout"

    async def execute(
        self,
        skill_input: tuple[list[PresentationAsset], PresentationOptions],
        context: SkillContext,
    ) -> CommercialLayout:
        del context
        assets, options = skill_input
        return CommercialLayout(
            headline=options.headline,
            call_to_action=options.call_to_action,
            aspect_ratio="4:5",
            slots=[
                LayoutSlot(role=asset.kind.value, asset_id=asset.asset_id, order=index)
                for index, asset in enumerate(assets)
            ],
        )


class PosterPromptSkill(BaseSkill[PresentationSkillInput, PresentationPrompt]):
    @property
    def name(self) -> str:
        return "poster_prompt"

    async def execute(
        self, skill_input: PresentationSkillInput, context: SkillContext
    ) -> PresentationPrompt:
        del context
        vehicle_wrap_rule = (
            "The source may contain multiple views of one vehicle; render exactly one same "
            "vehicle and preserve one identical wrap or window-film map from the source. "
            if skill_input.plan.product_family == "vehicle_wrap"
            else ""
        )
        vehicle_wrap_negative = (
            "changed vehicle, changed wheels, changed body kit, shifted or mirrored wrap map, "
            "film over protected zones, "
            if skill_input.plan.product_family == "vehicle_wrap"
            else ""
        )
        return PresentationPrompt(
            kind=PresentationAssetKind.POSTER,
            prompt=(
                "Create a premium commercial campaign key visual around the exact supplied "
                "product. Reserve clean negative space for later APP captions and headlines. "
                f"{PRODUCT_LETTERING_POLICY}"
                f"{vehicle_wrap_rule}"
                f"Campaign concept: {skill_input.options.headline}. "
                f"{skill_input.plan.poster_direction}\n{_fidelity_context(skill_input)}"
            ),
            negative_prompt=(
                "changed product, changed silhouette, changed motif, changed placement, "
                f"{vehicle_wrap_negative}changed colors, clutter, "
                f"{PRESENTATION_COPY_EXCLUSIONS}, "
                "altered product lettering, duplicate product"
            ),
            reference_urls=[skill_input.design_asset.url],
            width=1024,
            height=1280,
        )
