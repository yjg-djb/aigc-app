from dataclasses import dataclass

from app.schemas.creative import DesignBrief, InterpretationMode
from app.schemas.image_generation import ImageAsset, ImagePrompt, ImageQualityReport
from app.skills.base import BaseSkill, SkillContext
from app.skills.source_composition import (
    TEMPLATE_EDIT_SOURCE_COMPOSITION,
    is_template_source_edit,
)


def _sanitized_requirements(values: list[str], private_concepts: list[str]) -> list[str]:
    sanitized: list[str] = []
    for value in values:
        item = value
        for concept in private_concepts:
            item = item.replace(concept, "私密源对象")
        item = item.strip(" ，,。；;：:")
        if item and item not in sanitized:
            sanitized.append(item)
    return sanitized


PRIVATE_RELATION_ROLES = (
    "外婆",
    "奶奶",
    "爷爷",
    "母亲",
    "妈妈",
    "父亲",
    "爸爸",
    "女儿",
    "儿子",
    "母女",
    "父子",
    "姐妹",
    "兄妹",
    "兄弟",
    "爱人",
    "伴侣",
    "恋人",
    "夫妻",
    "家人",
    "朋友",
    "mother",
    "father",
    "grandmother",
    "grandfather",
    "daughter",
    "son",
    "partner",
    "friend",
)


class PromptSkill(BaseSkill[DesignBrief, ImagePrompt]):
    @property
    def name(self) -> str:
        return "image_prompt"

    async def execute(self, skill_input: DesignBrief, context: SkillContext) -> ImagePrompt:
        del context
        spec = skill_input.design_spec
        template_source_edit = is_template_source_edit(skill_input)
        direction = skill_input.selected_direction
        translation = skill_input.concept_translation
        capability = skill_input.category_capability
        fingerprint = skill_input.identity_fingerprint
        interpretation = skill_input.interpretation_policy
        interpretation_mode = interpretation.mode if interpretation else InterpretationMode.STANDARD
        concept_graph = skill_input.concept_graph
        semantic_mapping = skill_input.semantic_mapping
        creative_expression = skill_input.creative_expression_policy
        creative_plan = skill_input.creative_mechanism_plan
        inventive = bool(
            creative_expression
            and creative_expression.mode.value == "inventive"
            and creative_plan
            and creative_plan.enabled
        )
        semantic_evidence = (
            direction.semantic_evidence_map
            if direction and direction.semantic_evidence_map
            else semantic_mapping.evidence
            if semantic_mapping
            else []
        )
        abstract_required = bool(translation and translation.strategy == "abstract_required")
        render_product_type = (
            capability.product_form
            if capability is not None
            else spec.product_type
            if spec is not None
            else skill_input.product_type or "product"
        )
        abstract_allowed = (
            [
                *translation.allowed_form_language,
                *(capability.abstract_form_guidance if capability else []),
            ]
            if translation
            else []
        )
        abstract_excluded = (
            [
                *translation.geometric_exclusions,
                *(capability.abstract_form_exclusions if capability else []),
            ]
            if translation
            else []
        )
        render_anchors = (
            [
                "non-object relationship progression: "
                + " -> ".join(concept_graph.relationship_sequence),
                "encode meaning only as visible distance, density, continuity, direction, "
                "material transition and use sequence",
            ]
            if (
                interpretation_mode is InterpretationMode.HIGH_CONCEPT
                and concept_graph
                and concept_graph.enabled
            )
            else translation.render_anchors
            if translation
            else []
        )
        private_concepts = (
            []
            if translation is None
            else list(translation.source_concepts)
            if interpretation_mode is InterpretationMode.HIGH_CONCEPT
            else [
                concept
                for concept in translation.source_concepts
                if not any(concept in anchor for anchor in render_anchors)
            ]
        )
        if interpretation_mode is InterpretationMode.HIGH_CONCEPT and spec is not None:
            source_text = spec.original_request.casefold()
            private_concepts = list(
                dict.fromkeys(
                    [
                        *private_concepts,
                        *[
                            role
                            for role in PRIVATE_RELATION_ROLES
                            if role.casefold() in source_text
                        ],
                    ]
                )
            )
        safe_must_have = (
            _sanitized_requirements(spec.must_have, private_concepts) if spec is not None else []
        )
        safe_must_avoid = (
            _sanitized_requirements(spec.must_avoid, private_concepts) if spec is not None else []
        )
        prompt_parts = []
        if inventive and creative_plan is not None:
            prompt_parts.extend(
                [
                    "INVENTIVE PRODUCT MODE: execute only the approved creative mechanisms; "
                    "make the novelty clearly visible on the product itself while preserving "
                    "the immutable category core and every protected function.",
                    "APPROVED CREATIVE MECHANISMS: "
                    + ", ".join(item.value for item in creative_plan.mechanisms),
                    f"MAXIMUM CHANGE DEPTH: {creative_plan.change_depth.value}",
                    "MANDATORY CREATIVE OPERATIONS: "
                    + "; ".join(creative_plan.design_operations),
                    "PRODUCT-NATIVE EVIDENCE: "
                    + "; ".join(creative_plan.product_native_evidence),
                    "REQUIRED CREATIVE STATES: "
                    + "; ".join(creative_plan.interaction_states),
                    "CREATIVE HARD REJECTIONS: "
                    + "; ".join(creative_plan.hard_rejections),
                    "REFERENCE ABSTRACTION: reuse only the design mechanism, never another "
                    "product's complete appearance, logo, brand asset or trade dress.",
                ]
            )
        if interpretation_mode is InterpretationMode.DIRECT and not inventive:
            prompt_parts.append(
                "DIRECT EXPRESSION MODE: faithfully execute the explicit request and only "
                "complete necessary product proportions, function and material details; do "
                "not invent a story, metaphor or symbolic system."
            )
        elif interpretation_mode is InterpretationMode.HIGH_CONCEPT and semantic_mapping:
            prompt_parts.extend(
                [
                    "HIGH-CONCEPT MODE: meaning must be visible through category-native "
                    "structure, material or interaction rather than explanatory text.",
                    "REQUIRED STRUCTURAL SEMANTIC EVIDENCE: "
                    + "; ".join(
                        f"{item.semantic_unit} = {item.product_expression}; "
                        f"verify: {item.validation_check}"
                        for item in semantic_evidence
                    ),
                ]
            )
        if spec is not None:
            if abstract_required and translation is not None:
                prompt_parts.extend(
                    [
                        "PRIVATE CONCEPT RENDERING MODE: the source object names are "
                        "intentionally withheld from the image model. Preserve their meaning "
                        "only through the approved non-object relationships below.",
                        f"PRODUCT TYPE: {render_product_type}",
                        f"MUST INCLUDE: {render_product_type}; {'; '.join(render_anchors)}",
                        "EXPLICIT USER SPECIFICATIONS (preserve exact numbers, colours, "
                        f"materials and components): {'; '.join(safe_must_have)}",
                        "HARD USER EXCLUSIONS: "
                        f"{'; '.join(safe_must_avoid) or 'no additional exclusions'}",
                        "ALLOWED FORM LANGUAGE (use these positively): "
                        f"{'; '.join(abstract_allowed)}",
                        f"HARD GEOMETRIC EXCLUSIONS: {'; '.join(abstract_excluded)}",
                        "BLIND-SILHOUETTE TEST: a viewer who has not read the brief must not "
                        "be able to name the private source object from the product outline, "
                        "symmetry or countable parts.",
                        f"FUNCTIONAL REQUIREMENTS: {', '.join(spec.functional_requirements)}",
                        f"LOCKED ASPECTS: {', '.join(spec.locked_aspects)}",
                    ]
                )
            else:
                prompt_parts.extend(
                    [
                        "ORIGINAL USER REQUEST (do not omit its core meaning): "
                        f"{spec.original_request}",
                        f"PRODUCT TYPE: {spec.product_type}",
                        f"MUST INCLUDE: {', '.join(spec.must_have)}",
                        f"NEVER OMIT: {', '.join(spec.must_not_lose)}",
                        f"MUST AVOID: {', '.join(spec.must_avoid) or 'invented logos'}",
                        f"FUNCTIONAL REQUIREMENTS: {', '.join(spec.functional_requirements)}",
                        f"LOCKED ASPECTS: {', '.join(spec.locked_aspects)}",
                    ]
                )
            if spec.current_revision:
                prompt_parts.extend(
                    [
                        f"CURRENT REVISION ONLY: {spec.current_revision}",
                        "REFERENCE-IMAGE EDIT RULE: use the supplied previous design as the "
                        "identity and geometry source; change only the current revision; preserve "
                        "silhouette, construction, materials, theme and all locked aspects. Treat "
                        "placement words literally: if an element moves to the back, remove it "
                        "from "
                        "the front. The result must visibly differ in every requested aspect",
                    ]
                )
        if capability and capability.subcategory == "phone_case":
            prompt_parts.extend(
                [
                    "PHONE-CASE STATE PROTOCOL (non-negotiable): the customizable object is the "
                    "physical protective case, not the phone display. Apply artwork only to the "
                    "case back exterior or an approved case-side zone.",
                    "PHONE FRONT VIEW RULE: if the installed phone front is shown, render an "
                    "ordinary clear UI-free or black/off glass display. Never copy, continue, "
                    "reflect or print the back-case artwork onto the display or front glass.",
                    "PHONE MODEL LOCK: use one identical phone body and camera module in every "
                    "view. Show the case installed on that phone in every panel; do not show an "
                    "empty removed case, exploded case or second phone body.",
                    (
                        "APPROVED INVENTIVE OUTER-SHELL RULE: preserve one complete protective "
                        "backplate, continuous side wall, exact camera and control clearances, "
                        "and installation path. The approved creative outer contour, relief or "
                        "material language may change only outside protected zones; never turn "
                        "the case into a bumper, skeleton, cage or non-installable prop."
                        if inventive
                        else "CONVENTIONAL FULL-SHELL LOCK: use one ordinary continuous "
                        "protective case with a complete backplate and continuous side wall. "
                        "The camera opening is the only large back opening. Never create a "
                        "bumper-only, skeleton, cage, corner-only, spider-frame, split-frame or "
                        "large decorative cutout design. Surface graphics and finish may change; "
                        "the blank shell geometry may not."
                    ),
                    "PHONE DESIGN-BOARD RULE: multiple panels are evidence views of the same "
                    "single product identity, not multiple different products. Keep the exact "
                    "same case geometry, artwork path, cutouts and finish in every panel.",
                ]
            )
        elif capability and capability.subcategory == "earbud_case":
            prompt_parts.extend(
                [
                    "EARBUD-CASE STATE PROTOCOL (non-negotiable): the customizable object is a "
                    "separate protective upper-and-lower shell fitted around one exact charging "
                    "case, not a replacement charging case and not the earbuds.",
                    "OPEN STATE RULE: when open, show the original charging-case interior and the "
                    "correct earbud pair; keep customization on the protective shell exterior, "
                    "never copied onto earbuds, charging wells or the internal cavity.",
                    "AIRPODS FACTORY-STATE LOCK: for an AirPods request, the original charging "
                    "case interior, charging wells and both earbuds remain smooth factory white. "
                    "The dark or colored custom design belongs only to the separate outer "
                    "protective upper and lower shell.",
                    "AIRPODS PRO 2 USB-C CONTROL MAP: the indicator is on the front, the pairing "
                    "button and metal hinge are on the rear, the centered USB-C port and speaker "
                    "openings are on the bottom, and the lanyard interface is on the right side. "
                    "Never move, duplicate, swap or decorate any of these functional details.",
                    "EARBUD MODEL LOCK: keep one identical body ratio, lid split, rear hinge, "
                    "port, "
                    "indicator and control map in closed, open, macro and hand-scale views.",
                    "PROTECTIVE TOP LOCK: the outer top shell is one thin rigid piece attached "
                    "to the original charging lid in every open view. Never add a detached flap, "
                    "second inner lid, floating top piece or deformed hinge bridge.",
                    (
                        "INVENTIVE SHELL KEEP-OUT RULE: the creative outer shell may use approved "
                        "rounded relief, padding or metaphorical contour only over a rigid fitted "
                        "substrate and only outside the indicator, control, speaker, port, hinge "
                        "sweep and split-line margins. All protected zones remain flat, visible "
                        "and operable; no loose fabric, snag point or detached decorative part."
                        if inventive
                        else "FUNCTION KEEP-OUT RULE: leave a clearly visible flat margin with "
                        "zero relief around the indicator, pairing control, speaker holes, "
                        "charging port and hinge sweep, plus a clean flat margin on both sides of "
                        "the upper-lower split. Use flat graphics or near-flat rounded surface "
                        "detail, never tall ridges."
                    ),
                    "NON-LITERAL LINE RULE: when the request describes rhythm or density, render "
                    "non-periodic line spacing that visibly changes from dense to open. Never "
                    "turn it into water waves, sound-wave icons, sinusoidal bands, topographic "
                    "mountains or a sculpted wavy lid. Prefer short marks with varied length and "
                    "angle around one edge plus a large calm blank field; do not form a horizontal "
                    "band or parallel flowing contour.",
                    "EARBUD DESIGN-BOARD RULE: closed, open, rear, bottom, macro and hand panels "
                    "are evidence views of the same single product identity, not duplicate "
                    "products. Keep the exact same split, shell geometry and relief path.",
                ]
            )
        if direction is not None:
            has_back_placement = any(
                marker in placement.casefold()
                for placement in direction.placements
                for marker in ("后", "back", "rear")
            )
            if template_source_edit:
                view_requirement = TEMPLATE_EDIT_SOURCE_COMPOSITION
            elif capability and capability.subcategory == "earbud_case":
                view_requirement = (
                    "VIEW REQUIREMENT: one clean four-panel 2x2 verification board of one "
                    "identical AirPods Pro 2 USB-C protective case only: panel 1 closed front "
                    "three-quarter with front indicator; panel 2 open front three-quarter with "
                    "factory-white charging interior and two factory-white earbuds; panel 3 rear "
                    "macro with the metal hinge and rear pairing-button access; panel 4 bottom "
                    "macro with centered USB-C port and both speaker openings. Use the exact same "
                    "outer-shell split, proportions, surface design and function map in all four "
                    "panels. Do not add a hand panel, exploded view, empty shell, alternate "
                    "variant or fifth product view"
                )
            elif capability and capability.family == "vehicle_wrap":
                if capability.subcategory == "window_film":
                    view_requirement = (
                        "VIEW REQUIREMENT: one clean two-view automotive glazing board of the "
                        "same exact vehicle: front three-quarter and full side profile. Show "
                        "credible glass transparency and reflections in daylight, keep the "
                        "windshield driver view and sensor windows readable, and do not change "
                        "body paint, wheels, lights or vehicle geometry"
                    )
                else:
                    view_requirement = (
                        "VIEW REQUIREMENT: one clean three-view vehicle-wrap design board of the "
                        "same exact vehicle: front three-quarter, full driver-side profile and "
                        "rear three-quarter. Preserve one identical wrap map across every view; "
                        "show door seams, handles, mirrors, wheel arches, bumpers and charging or "
                        "fuel door boundaries; neutral studio background, no alternate designs"
                    )
            else:
                if fingerprint and fingerprint.required_views:
                    view_requirement = (
                        "VIEW REQUIREMENT: one coherent reviewable design board containing: "
                        + "; ".join(fingerprint.required_views)
                        + ". Alternate angles are evidence of one identical product, never "
                        "different variants"
                    )
                else:
                    view_requirement = (
                        "VIEW REQUIREMENT: one clean front-and-back product board, both views "
                        "at equal scale, so every specified placement is visible and reviewable"
                        if has_back_placement
                        else "VIEW REQUIREMENT: one clean front-oriented product view"
                    )
            prompt_parts.extend(
                [
                    (
                        f"SELECTED NON-OBJECT DESIGN LOGIC: {direction.concept}"
                        if abstract_required
                        and interpretation_mode is InterpretationMode.HIGH_CONCEPT
                        else "SELECTED NON-OBJECT DESIGN LOGIC: use only the approved open, "
                        "asymmetric structural and material relationships"
                        if abstract_required
                        else f"SELECTED DIRECTION: {direction.title}. {direction.concept}"
                    ),
                    (
                        "VISUAL LANGUAGE: "
                        f"{', '.join([*abstract_allowed, *direction.visual_language])}"
                        if abstract_required
                        and interpretation_mode is InterpretationMode.HIGH_CONCEPT
                        else f"VISUAL LANGUAGE: {', '.join(abstract_allowed)}"
                        if abstract_required
                        else f"VISUAL LANGUAGE: {', '.join(direction.visual_language)}"
                    ),
                    (
                        "COMPOSITION AND PLACEMENT: "
                        f"{direction.composition}; {', '.join(direction.placements)}"
                        if abstract_required
                        and interpretation_mode is InterpretationMode.HIGH_CONCEPT
                        else "COMPOSITION AND PLACEMENT: apply the category-specific open, "
                        "non-emblem composition above; do not use a centered symbolic focal "
                        "object"
                        if abstract_required
                        else "COMPOSITION AND PLACEMENT: "
                        f"{direction.composition}; {', '.join(direction.placements)}"
                    ),
                    (
                        f"DESIGN MOVES: {', '.join(direction.design_moves)}"
                        if abstract_required
                        and interpretation_mode is InterpretationMode.HIGH_CONCEPT
                        else "DESIGN MOVES: "
                        f"{', '.join(translation.design_operations if translation else [])}"
                        if abstract_required
                        else f"DESIGN MOVES: {', '.join(direction.design_moves)}"
                    ),
                    f"MANUFACTURING NOTES: {', '.join(direction.manufacturing_notes)}",
                    view_requirement,
                ]
            )
        if template_source_edit and direction is None:
            prompt_parts.append(TEMPLATE_EDIT_SOURCE_COMPOSITION)
        if capability is not None:
            prompt_parts.extend(
                [
                    "PROFESSIONAL CATEGORY SKILL: "
                    f"{capability.specialist_skill_id or 'category.general.fallback'}; "
                    f"subcategory={capability.subcategory or capability.product_form}; "
                    f"confidence={capability.specialist_confidence or 0:.2f}",
                    "CATEGORY MANUFACTURING GATES: "
                    f"{'; '.join(capability.manufacturability_checks)}",
                    f"MATERIAL BEHAVIOR: {'; '.join(capability.material_guidance)}",
                    "VISIBLE PRODUCT FAILURE CUES (hard reject, do not merely improve): "
                    f"{'; '.join(capability.visual_risk_checks)}",
                ]
            )
        if fingerprint is not None:
            prompt_parts.extend(
                [
                    "PRODUCT IDENTITY FINGERPRINT (immutable across generation and display): "
                    f"product={fingerprint.product_form}; "
                    f"locks={'; '.join(fingerprint.locked_requirements)}",
                    "IDENTITY GEOMETRY AND CONSTRUCTION LOCKS: "
                    f"{'; '.join([*fingerprint.silhouette_locks, *fingerprint.construction_locks])}",  # noqa: E501
                    "REQUIRED VIEW CONSISTENCY (hard reject): every requested view must show "
                    "the same exact product, item count, silhouette, construction, palette, "
                    "materials, motif and placement. Never omit, move, mirror, add or replace "
                    "a design element or component in any detail, scale or usage view.",
                    f"PROTECTED PRODUCT ZONES: {'; '.join(fingerprint.protected_zones)}",
                    "FORBIDDEN PRODUCT CHANGES: "
                    f"{'; '.join(fingerprint.forbidden_presentation_changes)}",
                ]
            )
        prompt_parts.extend(
            [
                render_product_type,
                ", ".join(skill_input.style_keywords),
                f"color palette: {', '.join(skill_input.color_palette)}",
                f"materials: {', '.join(skill_input.materials)}",
                (
                    f"render anchors: {', '.join(render_anchors)}"
                    if abstract_required and translation is not None
                    else f"design elements: {', '.join(skill_input.design_elements)}"
                ),
                f"scene: {', '.join(skill_input.scenes)}",
                (
                    "Use only the approved render anchors and category form rules; do not "
                    "reconstruct, name or depict the private source object"
                    if abstract_required
                    else skill_input.creative_direction or skill_input.user_request
                ),
                "commercial-quality product design visualization, coherent geometry, controlled "
                "lighting, preserve product function, no invented brand logo",
            ]
        )
        device_case_negative = (
            [
                "artwork on phone screen",
                "printed phone display",
                "case artwork on front glass",
                "mismatched phone models",
                "changed camera module",
                "invented MagSafe ring",
                "empty removed phone case",
                "bumper-only case",
                "skeleton case",
                "cage case",
                "corner-only frame",
                "large decorative cutout",
            ]
            if capability and capability.subcategory == "phone_case"
            else [
                "artwork on earbuds",
                "artwork inside charging wells",
                "missing earbuds",
                "mismatched charging-case models",
                "blocked hinge",
                "detached protective lid",
                "extra inner flap",
                "relief across indicator, control, speaker or charging port",
                "sharp tall ridges",
                "invented attachment",
                "recolored earbuds",
                "dark earbuds",
                "decorated charging-case interior",
                "integrated replacement charging case",
                "literal water waves",
                "sound-wave icon",
                "sinusoidal line bands",
                "sculpted wavy lid",
                *([] if inventive else ["full-surface high relief"]),
            ]
            if capability and capability.subcategory == "earbud_case"
            else []
        )
        return ImagePrompt(
            prompt="\n".join(part for part in prompt_parts if part),
            negative_prompt=(
                "watermark, invented logo, unreadable text, broken geometry, duplicate objects, "
                "low detail, "
                + (", ".join(device_case_negative) + ", " if device_case_negative else "")
                + (
                    ", ".join(
                        [
                            *translation.geometric_exclusions,
                            *(capability.abstract_form_exclusions if capability else []),
                        ]
                    )
                    if abstract_required and translation is not None
                    else ", ".join(spec.must_avoid)
                    if spec
                    else ""
                )
            ),
            parameters={"steps": 30, "guidance": 7.0},
        )


@dataclass(frozen=True, slots=True)
class QualityEvaluationInput:
    assets: list[ImageAsset]
    design_brief: DesignBrief
    prompt: ImagePrompt


class QualityEvaluator(BaseSkill[QualityEvaluationInput, ImageQualityReport]):
    @property
    def name(self) -> str:
        return "image_quality_evaluator"

    async def execute(
        self, skill_input: QualityEvaluationInput, context: SkillContext
    ) -> ImageQualityReport:
        del context
        assets = skill_input.assets
        spec = skill_input.design_brief.design_spec
        translation = skill_input.design_brief.concept_translation
        capability = skill_input.design_brief.category_capability
        interpretation = skill_input.design_brief.interpretation_policy
        concept_graph = skill_input.design_brief.concept_graph
        abstract_required = bool(translation and translation.strategy == "abstract_required")
        high_concept = bool(
            interpretation
            and interpretation.mode is InterpretationMode.HIGH_CONCEPT
            and concept_graph
            and concept_graph.enabled
        )
        checks: list[str] = []
        warnings: list[str] = []
        if assets:
            checks.append("provider returned at least one image asset")
        else:
            warnings.append("provider returned no image assets")
        valid_urls = all(asset.url.strip() for asset in assets)
        if valid_urls and assets:
            checks.append("all assets include a retrievable output reference")
        else:
            warnings.append("one or more assets have an empty output reference")
        dimensions_known = all(asset.width and asset.height for asset in assets)
        if dimensions_known and assets:
            checks.append("all assets include dimensions")
        else:
            warnings.append("provider did not report all image dimensions")
        requirements = (
            [
                capability.product_form if capability else spec.product_type,
                *concept_graph.relationship_sequence,
            ]
            if spec and high_concept and concept_graph
            else [
                capability.product_form if capability else spec.product_type,
                *translation.render_anchors,
            ]
            if spec and translation and abstract_required
            else [
                *(spec.must_have if spec else []),
                *(spec.must_not_lose if spec else []),
            ]
        )
        prompt_text = skill_input.prompt.prompt.casefold()
        missing = [item for item in requirements if item.casefold() not in prompt_text]
        if requirements and not missing:
            checks.append("all anchored requirements are represented in the model prompt")
        elif missing:
            warnings.append(f"prompt omitted anchored requirements: {', '.join(missing)}")
        if spec and abstract_required and "private concept rendering mode" in prompt_text:
            checks.append("private source object is intentionally withheld from render prompt")
        elif spec and spec.original_request in skill_input.prompt.prompt:
            checks.append("original user request is preserved in the model prompt")
        elif spec:
            warnings.append("model prompt omitted the original user request")
        denominator = 5 if spec else 3
        score = (len(checks) / denominator) if assets else 0.0
        passed = bool(assets) and valid_urls and not missing
        return ImageQualityReport(
            passed=passed,
            score=score,
            checks=checks,
            warnings=warnings,
        )
