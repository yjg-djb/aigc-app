from __future__ import annotations

import logging
import re
from hashlib import sha256
from typing import TYPE_CHECKING, Any, cast

from pydantic import BaseModel, ConfigDict, Field, JsonValue

from app.agents.base import BaseAgent
from app.agents.context import AgentContext
from app.agents.image_composition import ComposedDesign, compose_design, render_design
from app.agents.image_refinement import (
    original_references,
    refinement_request,
    require_refinement_source,
)
from app.agents.visual_review import (
    REVIEW_DECISION_POLICY,
    require_review_evidence,
    review_rationale,
)
from app.models.gateway import (
    ModelGateway,
    ModelGatewayError,
    ModelInvocationError,
    model_failure_details,
)
from app.models.stage_progress import measure_asset_stage
from app.models.types import ModelCapability, ModelRequest, ModelResponse
from app.prompts.manager import PromptManager
from app.schemas.image_generation import (
    ImageAgentInput,
    ImageAgentOutput,
    ImageAsset,
    ImageAssetReview,
    ImagePrompt,
    VisualDesignReview,
)
from app.schemas.prompts import RenderPromptRequest
from app.skills.base import SkillContext
from app.skills.image_generation import PromptSkill, QualityEvaluationInput, QualityEvaluator
from app.skills.source_composition import (
    TEMPLATE_EDIT_SOURCE_COMPOSITION,
    is_template_source_edit,
    source_review_context,
)

if TYPE_CHECKING:
    from collections.abc import Mapping

    from app.composition import FontSource
    from app.image_generation.capture import CapturedImage, ImageAssetCapture
    from app.schemas.composition import CompositionInput

IMAGE_AGENT_NAME = "image_agent"


def _normalize_visual_mark_terms(value: str) -> str:
    """Keep reviewer terminology from inventing a brand/IP request."""

    return re.sub(r"\blogo(?:s)?\b", "source graphic mark", value, flags=re.IGNORECASE).replace(
        "商标", "图形标记"
    )


def _normalize_review_values(values: list[str]) -> list[str]:
    return list(dict.fromkeys(value.strip() for value in values if value.strip()))


class ProviderImage(BaseModel):
    model_config = ConfigDict(extra="ignore")

    url: str | None = None
    b64_json: str | None = None
    mime_type: str = "image/png"
    width: int | None = Field(default=None, gt=0)
    height: int | None = Field(default=None, gt=0)
    seed: int | None = Field(default=None, ge=0)
    content_sha256: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")
    byte_length: int | None = Field(default=None, ge=1, le=8 * 1024 * 1024)


class ImageAgentConfigurationError(RuntimeError):
    pass


def _provider_items(output: str | dict[str, Any] | list[Any]) -> list[Any]:
    if isinstance(output, str):
        return [output]
    if isinstance(output, list):
        return output
    candidates = output.get("images", output.get("data"))
    if isinstance(candidates, list):
        return candidates
    if "url" in output or "b64_json" in output:
        return [output]
    return []


def normalize_image_assets(response: ModelResponse) -> list[ImageAsset]:
    assets: list[ImageAsset] = []
    for item in _provider_items(response.output):
        provider_image = (
            ProviderImage(url=item) if isinstance(item, str) else ProviderImage.model_validate(item)
        )
        url = provider_image.url
        if url is None and provider_image.b64_json:
            url = f"data:{provider_image.mime_type};base64,{provider_image.b64_json}"
        if not url:
            continue
        assets.append(
            ImageAsset(
                url=url,
                mime_type=provider_image.mime_type,
                width=provider_image.width,
                height=provider_image.height,
                seed=provider_image.seed,
                content_sha256=provider_image.content_sha256,
                byte_length=provider_image.byte_length,
                provider=response.provider,
                model=response.model,
            )
        )
    return assets


def _composition_feedback(review: VisualDesignReview) -> str:
    """What the review found, for the one redraw of a placed motif (never garment instructions)."""
    findings = "；".join([*review.missing_requirements, *review.violations])[:600]
    return f"上一稿的问题（这一稿必须改正）：{findings}。" if findings else ""


def _composition_review_policy(composition: CompositionInput) -> dict[str, Any]:
    """What a placed design is judged on: the motif, not what the store photo and zone guarantee."""
    zone = composition.zone
    return {
        "composition": {"position": zone.option, "view": zone.view, "process": composition.process},
        "stage_policy": (
            "This image is the store's own product photo with ONE design placed inside a measured "
            f"zone ({zone.option}, {composition.process}). A standalone motif inside that zone is "
            "exactly the requested form: never report it as an isolated badge, a missing all-over "
            "design or a missing product-native mechanism. Garment, colour, material, fit, "
            "construction, placement and physical size are fixed by the store photo and the zone; "
            "report them only if visibly broken. Judge the motif itself: its subject, number of "
            "elements, palette and detail against must_have, within what the process can show "
            "(embroidery is simplified stitched colour areas with few thread colours; a print can "
            "show fine detail). Fabric texture and light over the motif come from a realism pass "
            "and are not violations."
        ),
    }


class ImageAgent(BaseAgent):
    _min_intent_score = 0.80
    _min_category_fit_score = 0.75
    _min_aesthetic_score = 0.80

    def __init__(
        self,
        gateway: ModelGateway,
        prompt_manager: PromptManager | None = None,
        *,
        asset_capture: ImageAssetCapture | None = None,
        reference_capture: ImageAssetCapture | None = None,
        fonts: Mapping[str, FontSource] | None = None,
    ) -> None:
        super().__init__(gateway)
        self._prompt_manager = prompt_manager
        self._prompt = PromptSkill()
        self._quality = QualityEvaluator()
        self._asset_capture = asset_capture
        self._reference_capture = reference_capture
        self._fonts = fonts

    @property
    def name(self) -> str:
        return IMAGE_AGENT_NAME

    async def _generate(
        self,
        *,
        context: AgentContext,
        agent_input: ImageAgentInput,
        prompt: ImagePrompt,
        generation_variant: str,
        refinement_source: CapturedImage | None = None,
        asset_index: int = 0,
    ) -> list[ImageAsset]:
        request_prompt = prompt.prompt
        references = original_references(agent_input)
        if refinement_source is not None:
            request_prompt, references = await refinement_request(
                agent_input, prompt, refinement_source
            )
        response = await self.invoke_model(
            ModelRequest(
                capability=ModelCapability.IMAGE,
                prompt=request_prompt,
                provider=agent_input.provider,
                model=agent_input.model,
                parameters={
                    **prompt.parameters,
                    "negative_prompt": prompt.negative_prompt,
                    "reference_images": references,
                    "count": 1 if refinement_source is not None else agent_input.count,
                    "width": agent_input.width,
                    "height": agent_input.height,
                },
                metadata={
                    "task_id": str(context.task_id),
                    "user_id": str(context.user_id),
                    "project_id": str(context.project_id),
                    "asset_kind": "design",
                    "asset_index": str(asset_index),
                    "title": agent_input.design_brief.title,
                    "product_type": agent_input.design_brief.product_type or "creative product",
                    "generation_variant": generation_variant,
                },
            )
        )
        return normalize_image_assets(response)

    async def _review(
        self,
        *,
        image: ImageAsset | None,
        agent_input: ImageAgentInput,
        context: AgentContext,
        generation_variant: str = "initial",
        asset_index: int = 0,
    ) -> VisualDesignReview:
        if image is None:
            return VisualDesignReview(
                reviewed=False,
                passed=False,
                score=0,
                core_intent_preserved=False,
                product_structure_valid=False,
                aesthetic_coherence=0,
                unavailable_reason="no_image_asset",
            )
        brief = agent_input.design_brief
        spec = brief.design_spec
        translation = brief.concept_translation
        capability = brief.category_capability
        interpretation = brief.interpretation_policy
        concept_graph = brief.concept_graph
        semantic_mapping = brief.semantic_mapping
        fingerprint = brief.identity_fingerprint
        creative_expression = brief.creative_expression_policy
        creative_plan = brief.creative_mechanism_plan
        # A composition keeps the store's photo and places one motif in a measured zone: product
        # identity, placement and size hold by construction, and an inventive mechanism or an
        # abstract translation has no surface to act on (live rejections, 2026-10-18).
        composition = agent_input.composition
        inventive = bool(
            creative_expression
            and creative_expression.mode.value == "inventive"
            and creative_plan
            and creative_plan.enabled
            and composition is None
        )
        category_review = (
            capability.professional_contract.review
            if capability and capability.professional_contract
            else None
        )
        min_creative_score = max(
            0.0,
            category_review.min_creative_score if category_review else 0.0,
        )
        min_intent_score = max(
            self._min_intent_score,
            category_review.min_user_intent_score if category_review else 0.0,
        )
        min_aesthetic_score = max(
            self._min_aesthetic_score,
            category_review.min_aesthetic_score if category_review else 0.0,
        )
        identity_locks = (
            [
                *fingerprint.locked_requirements,
                *fingerprint.silhouette_locks,
                *fingerprint.construction_locks,
                *fingerprint.palette,
                *fingerprint.materials,
                *fingerprint.design_elements,
                *fingerprint.placements,
                *fingerprint.protected_zones,
                *fingerprint.forbidden_presentation_changes,
            ]
            if fingerprint
            else []
        )
        high_concept = bool(
            interpretation
            and interpretation.mode == "high_concept"
            and semantic_mapping
            and semantic_mapping.enabled
            and composition is None
        )
        abstract = bool(
            translation and translation.strategy == "abstract_required" and composition is None
        )
        if spec and translation and abstract:
            must_have = _normalize_review_values(
                [
                    *[
                        value
                        for value in spec.must_have
                        if value not in translation.source_concepts
                    ],
                    *translation.semantic_anchors,
                    *(
                        [item.visible_evidence for item in semantic_mapping.evidence]
                        if high_concept and semantic_mapping
                        else []
                    ),
                ]
            )
            must_not_lose = translation.semantic_anchors
        else:
            must_have = spec.must_have if spec else brief.design_elements
            must_not_lose = spec.must_not_lose if spec else []
        if inventive and creative_plan:
            must_have = _normalize_review_values(
                [*must_have, *creative_plan.product_native_evidence]
            )
            must_not_lose = _normalize_review_values(
                [*must_not_lose, *creative_plan.design_operations]
            )
        requirements: dict[str, Any] = {
            "output_stage": (
                "creative_design_source" if composition is None else "placed_design_on_store_photo"
            ),
            "review_decision_policy": REVIEW_DECISION_POLICY,
            "stage_policy": (
                "Review this design source image. Category presentation_preferences and "
                "professional_contract.presentation describe later presentation outputs, not "
                "mandatory scenes, posters or worn poses in this source image. Check the "
                "user's explicitly requested composition and visible product design; do not "
                "invent an extra output requirement from a later stage. Preserve every hard "
                "user requirement, product identity, construction and abstraction constraint. "
                "For an explicit jacket-and-trousers set, both separate pieces must be present."
            ),
            "evidence_policy": (
                "This is a design appearance approval, not a manufacturing inspection. "
                "Missing garments, wrong colors, visibly broken construction and missing "
                "explicitly requested evidence views are blocking missing_requirements or "
                "violations. A hidden lining, inner snow skirt, concealed vent or material "
                "performance that cannot be established from this view belongs in "
                "unverified_details, not missing_requirements, unless the user explicitly "
                "asked to SHOW that detail, an inside/open view or a technical proof panel. "
                "Keep that requirement in the design brief; do not claim it is verified. "
                "Do not demand additional views merely to prove every category suggestion. "
                "Optional polish belongs in recommendations and does not fail an otherwise "
                "faithful appearance approval. Apply scores and passed to this output stage."
            ),
            "provenance_policy": (
                "A provider-required AI provenance label at the image boundary is not a "
                "requested garment logo, print or product decoration. It is a violation if "
                "it obscures required product detail. Product graphics and unrequested text "
                "printed on the product remain subject to every user exclusion."
            ),
            "original_request": spec.original_request if spec else brief.user_request,
            "product_type": spec.product_type if spec else brief.product_type or "product",
            "must_have": must_have,
            "must_not_lose": must_not_lose,
            "must_avoid": spec.must_avoid if spec else [],
            "functional_requirements": [
                *(spec.functional_requirements if spec else []),
                *(creative_plan.interaction_states if inventive and creative_plan else []),
                *(
                    [
                        "all views must show the same exact product identity without adding, "
                        "removing, moving, mirroring or replacing any design or component"
                    ]
                    if fingerprint
                    else []
                ),
            ],
            "locked_aspects": [*(spec.locked_aspects if spec else []), *identity_locks],
            "current_revision": spec.current_revision if spec else None,
            "reference_image_url": (
                agent_input.reference_images[0] if agent_input.reference_images else None
            ),
            "selected_direction": (
                brief.selected_direction.model_dump(mode="json") if brief.selected_direction else {}
            ),
            "concept_translation": (
                translation.model_dump(mode="json") if translation and abstract else {}
            ),
            "interpretation_policy": (
                interpretation.model_dump(mode="json") if interpretation and high_concept else {}
            ),
            "creative_expression_policy": (
                creative_expression.model_dump(mode="json")
                if creative_expression and composition is None
                else {}
            ),
            "creative_mechanism_plan": (
                creative_plan.model_dump(mode="json") if creative_plan and inventive else {}
            ),
            "concept_graph": concept_graph.model_dump(mode="json") if concept_graph else {},
            "semantic_mapping": (
                semantic_mapping.model_dump(mode="json")
                if semantic_mapping and high_concept
                else {}
            ),
            **source_review_context(brief),
            "semantic_evidence_map": (
                [
                    item.model_dump(mode="json")
                    for item in brief.selected_direction.semantic_evidence_map
                ]
                if brief.selected_direction
                else []
            ),
            # Last, so a placed design's stage policy replaces the source-image one.
            **(_composition_review_policy(composition) if composition is not None else {}),
        }
        try:
            response = await self.invoke_model(
                ModelRequest(
                    capability=ModelCapability.VISION,
                    prompt=(
                        "Review the generated product image against the complete design spec. "
                        "Judge only what is visibly present in the pixels."
                    ),
                    parameters={"image_url": image.url, "requirements": requirements},
                    metadata={
                        "task_id": str(context.task_id),
                        "user_id": str(context.user_id),
                        "project_id": str(context.project_id),
                        "asset_kind": "design",
                        "generation_variant": generation_variant,
                        "asset_index": str(asset_index),
                    },
                )
            )
            if not isinstance(response.output, dict):
                raise ValueError("vision provider returned a non-object response")
            raw = response.output
            require_review_evidence(
                raw,
                flags=(
                    "core_intent_preserved",
                    "product_structure_valid",
                    "hard_constraints_satisfied",
                    "concept_translation_valid",
                    "manufacturing_plausible",
                    *(("semantic_evidence_visible",) if high_concept else ()),
                    *(
                        ("creative_mechanism_visible", "interaction_states_valid")
                        if inventive
                        else ()
                    ),
                ),
                scores=(
                    "user_intent_score",
                    "category_fit_score",
                    *(("literal_resemblance_score",) if abstract else ()),
                    *(
                        ("product_native_integration_score", "novelty_coherence_score")
                        if inventive
                        else ()
                    ),
                ),
            )
            reviewed = raw["reviewed"]
            core = raw.get("core_intent_preserved") is True
            structure = raw.get("product_structure_valid") is True
            hard_constraints = raw.get("hard_constraints_satisfied") is True
            # A composition shows the motif literally by design; there is no translation to judge.
            translation_valid = (
                composition is not None or raw.get("concept_translation_valid") is True
            )
            literal_resemblance = float(raw.get("literal_resemblance_score", 1))
            manufacturing = raw.get("manufacturing_plausible") is True
            semantic_evidence_visible = (
                raw.get("semantic_evidence_visible") is True if high_concept else True
            )
            creative_mechanism_visible = (
                raw.get("creative_mechanism_visible") is True if inventive else True
            )
            product_native_integration = (
                float(raw.get("product_native_integration_score", 0)) if inventive else 1.0
            )
            novelty_coherence = float(raw.get("novelty_coherence_score", 0)) if inventive else 1.0
            interaction_states_valid = (
                raw.get("interaction_states_valid") is True if inventive else True
            )
            intent_score = float(raw.get("user_intent_score", 0))
            category_fit = float(raw.get("category_fit_score", 0))
            aesthetic = float(raw.get("aesthetic_coherence", 0))
            raw_score = float(raw.get("score", 0))
            missing = [str(value) for value in raw.get("missing_requirements", [])]
            violations = [str(value) for value in raw.get("violations", [])]
            passed = (
                reviewed
                and core
                and structure
                and hard_constraints
                and translation_valid
                and (not abstract or literal_resemblance <= 0.35)
                and manufacturing
                and semantic_evidence_visible
                and creative_mechanism_visible
                and product_native_integration >= 0.80
                and interaction_states_valid
                and intent_score >= min_intent_score
                and category_fit >= self._min_category_fit_score
                and not missing
                and not violations
            )
            recommendations = [str(value) for value in raw.get("recommendations", [])]
            if raw_score < min_creative_score or aesthetic < min_aesthetic_score:
                recommendations.append(
                    "Optional polish: improve overall visual coherence without changing "
                    "the product or any explicit user requirement."
                )
            if inventive and novelty_coherence < 0.80:
                recommendations.append(
                    "Optional polish: simplify competing creative ideas while keeping "
                    "every required mechanism and interaction."
                )
            return VisualDesignReview(
                reviewed=reviewed,
                passed=passed,
                score=raw_score,
                core_intent_preserved=core,
                product_structure_valid=structure,
                aesthetic_coherence=aesthetic,
                hard_constraints_satisfied=hard_constraints,
                concept_translation_valid=translation_valid,
                literal_resemblance_score=literal_resemblance,
                semantic_evidence_visible=semantic_evidence_visible,
                creative_mechanism_visible=creative_mechanism_visible,
                product_native_integration_score=product_native_integration,
                novelty_coherence_score=novelty_coherence,
                interaction_states_valid=interaction_states_valid,
                manufacturing_plausible=manufacturing,
                user_intent_score=intent_score,
                category_fit_score=category_fit,
                missing_requirements=missing,
                unverified_details=[str(value) for value in raw.get("unverified_details", [])],
                violations=violations,
                strengths=[str(value) for value in raw.get("strengths", [])],
                recommendations=list(dict.fromkeys(recommendations))[:20],
                rationale=review_rationale(raw),
                provider=response.provider,
                model=response.model,
                unavailable_reason=(
                    str(raw["unavailable_reason"]) if raw.get("unavailable_reason") else None
                ),
            )
        except (ModelGatewayError, RuntimeError, ValueError, TypeError) as exc:
            failure = model_failure_details(exc)
            return VisualDesignReview(
                reviewed=False,
                passed=False,
                score=0,
                core_intent_preserved=False,
                product_structure_valid=False,
                aesthetic_coherence=0,
                unavailable_reason=str(failure.get("failure_code") or type(exc).__name__),
            )

    def _refined_prompt(
        self,
        prompt: ImagePrompt,
        review: VisualDesignReview,
        agent_input: ImageAgentInput,
    ) -> ImagePrompt:
        corrections = [
            *[f"restore visibly: {item}" for item in review.missing_requirements],
            *[f"remove or fix: {item}" for item in review.violations],
        ]
        brief = agent_input.design_brief
        translation = brief.concept_translation
        abstract_required = bool(translation and translation.strategy == "abstract_required")
        high_concept = bool(
            brief.interpretation_policy
            and brief.interpretation_policy.mode == "high_concept"
            and brief.semantic_mapping
            and brief.semantic_mapping.enabled
        )
        inventive = bool(
            brief.creative_expression_policy
            and brief.creative_expression_policy.mode.value == "inventive"
            and brief.creative_mechanism_plan
            and brief.creative_mechanism_plan.enabled
        )
        if not review.hard_constraints_satisfied:
            corrections.append("satisfy every hard user constraint visibly")
        if abstract_required and not review.concept_translation_valid:
            corrections.append(
                "apply the required semantic distance; remove literal object silhouettes"
            )
        if abstract_required and review.literal_resemblance_score > 0.35:
            corrections.append(
                "the blind silhouette is still recognizable as the source object; replace "
                "its outline and countable parts with non-object structural relationships"
            )
        if high_concept and not review.semantic_evidence_visible:
            corrections.append(
                "rebuild the product structure so every required semantic relationship has "
                "visible distance, density, continuity or material evidence"
            )
        if inventive and not review.creative_mechanism_visible:
            corrections.append(
                "make every approved creative mechanism clearly visible on the product itself"
            )
        if inventive and review.product_native_integration_score < 0.80:
            corrections.append(
                "rebuild novelty through the product's own form, material, opening or use path; "
                "remove pasted props and disconnected decoration"
            )
        if inventive and not review.interaction_states_valid:
            corrections.append(
                "show the required before, after, open, closed or operating states as one exact "
                "consistent product"
            )
        if not review.manufacturing_plausible:
            corrections.append("restore plausible category construction and material behavior")
        capability = agent_input.design_brief.category_capability
        subcategory = capability.subcategory if capability else None
        case_rebuild = (
            "PHONE-CASE REBUILD: rebuild all requested views from one identical phone and one "
            "identical physical case. Keep artwork on the case back exterior only. The installed "
            "front view must show ordinary clear or black phone glass with zero case artwork on "
            "the screen; then verify the same camera, buttons, microphones, speakers and port."
            if subcategory == "phone_case"
            else "EARBUD-CASE REBUILD: rebuild closed, open and detail views from one identical "
            "charging case plus one identical protective upper-and-lower shell. Keep artwork only "
            "on the shell exterior and preserve the same split line, hinge, port, indicator, "
            "control and correct earbud pair. Attach one thin outer top shell directly to the "
            "original charging lid; remove any detached flap, second inner lid or deformed hinge "
            "bridge. Create flat zero-relief keep-out margins around the indicator, pairing "
            "control, every speaker hole, charging port and hinge sweep. Lower and round every "
            "ridge for pocket contact. Multiple design-board panels are evidence views of that "
            "same product, so keep one exact shell geometry and relief path across them."
            if subcategory == "earbud_case"
            else ""
        )
        correction_text = _normalize_visual_mark_terms("; ".join(corrections)) or (
            "restore the core intent, product structure and explicit user requirements"
        )
        return prompt.model_copy(
            update={
                "prompt": (
                    f"{prompt.prompt}\nVISUAL REVIEW CORRECTION (mandatory): {correction_text}. "
                    "Preserve every locked aspect and all correctly rendered design details. "
                    "Do not turn unverified hidden details or optional recommendations into "
                    "new mandatory views, components, abstractions or decorations. "
                    f"{case_rebuild}"
                )
            }
        )

    async def execute_skills(self, context: AgentContext) -> dict[str, JsonValue]:
        from app.image_generation.capture import generated_image_handoff

        with generated_image_handoff():
            return await self._execute_skills(context)

    async def _execute_skills(self, context: AgentContext) -> dict[str, JsonValue]:
        agent_input = ImageAgentInput.model_validate(context.input)
        skill_context = SkillContext(
            request_id=str(context.task_id), metadata={"project_id": str(context.project_id)}
        )
        prompt = await self._prompt.execute(agent_input.design_brief, skill_context)
        if agent_input.prompt_id:
            if self._prompt_manager is None:
                raise ImageAgentConfigurationError(
                    "A PromptManager is required when prompt_id is supplied"
                )
            brief = agent_input.design_brief
            variables: dict[str, str | int | float | bool] = {
                "title": brief.title,
                "user_request": brief.user_request,
                "product_type": brief.product_type or "design",
                "target_audience": brief.target_audience or "brand audience",
                "style_keywords": ", ".join(brief.style_keywords),
                "color_palette": ", ".join(brief.color_palette),
                "materials": ", ".join(brief.materials),
                "design_elements": ", ".join(brief.design_elements),
                "scenes": ", ".join(brief.scenes),
                **agent_input.prompt_variables,
            }
            rendered = await self._prompt_manager.render(
                agent_input.prompt_id,
                RenderPromptRequest(
                    version=agent_input.prompt_version,
                    variables=variables,
                    knowledge_query=brief.user_request,
                ),
            )
            prompt = ImagePrompt(
                prompt=(
                    rendered.content + "\n" + TEMPLATE_EDIT_SOURCE_COMPOSITION
                    if is_template_source_edit(brief)
                    else rendered.content
                ),
                negative_prompt=prompt.negative_prompt,
                parameters=prompt.parameters,
            )
        composed = None
        if agent_input.composition is not None:
            if self._asset_capture is None or self._reference_capture is None:
                raise ImageAgentConfigurationError(
                    "composition requires image and reference capture"
                )
            composition_input, asset_capture, reference_capture = (
                agent_input.composition,
                self._asset_capture,
                self._reference_capture,
            )

            async def compose(
                variant: str = "initial", feedback: str | None = None
            ) -> ComposedDesign:
                try:
                    return await compose_design(
                        context=context,
                        agent_input=agent_input,
                        composition=composition_input,
                        invoke=self.invoke_model,
                        normalize=normalize_image_assets,
                        asset_capture=asset_capture,
                        reference_capture=reference_capture,
                        variant=variant,
                        feedback=feedback,
                        # The costly realism pass runs only after the flat composite passed review.
                        render=False,
                        **({"fonts": self._fonts} if self._fonts is not None else {}),
                    )
                except Exception as error:
                    # The task record keeps only the exception type; the log names the step.
                    logging.getLogger(__name__).warning(
                        "composition failed task=%s variant=%s error=%s code=%s",
                        context.task_id,
                        variant,
                        type(error).__name__,
                        getattr(error, "code", None),
                    )
                    raise

            composed = await compose()
            images = [composed.asset]
            # The review compares against the photo the zone lives on (it may be a back view).
            agent_input = agent_input.model_copy(
                update={"reference_images": [composed.photo_reference]}
            )
        else:
            images = await self._generate(
                context=context,
                agent_input=agent_input,
                prompt=prompt,
                generation_variant="initial",
            )

        if len(images) > agent_input.count:
            raise ValueError("image provider returned an invalid asset count")
        # Per-execution and per-output: neither a shared URL nor another task can
        # supply the candidate for this repair. Keep captured pixels after review.
        captured_candidates: dict[int, CapturedImage] = {}
        asset_prompts = [prompt for _ in images]

        async def review_asset(
            index: int, variant: str, call_index: int | None = None
        ) -> ImageAssetReview:
            from app.image_generation.capture import ImageAssetCapture

            # A second review of the same draft (its rendered bytes) is a distinct paid identity.
            call = index if call_index is None else call_index

            asset = images[index]
            review_image = asset
            captured_candidates.pop(index, None)
            capture = self._asset_capture
            if capture is None and asset.url.startswith("data:"):
                capture = ImageAssetCapture([])
            if capture is not None:
                async with measure_asset_stage(
                    context.task_id,
                    "review_capture",
                    asset_kind="design",
                    generation_variant=variant,
                    asset_index=call,
                ):
                    captured = await capture.capture(asset)
                captured_candidates[index] = captured
                review_image = captured.review_image
                asset = asset.model_copy(
                    update={
                        "content_sha256": captured.content_sha256,
                        "byte_length": captured.byte_length,
                        "width": captured.review_image.width,
                        "height": captured.review_image.height,
                    }
                )
                images[index] = asset
            visual = await self._review(
                image=review_image,
                agent_input=agent_input,
                context=context,
                generation_variant=variant,
                asset_index=call,
            )
            quality = await self._quality.execute(
                QualityEvaluationInput([asset], agent_input.design_brief, asset_prompts[index]),
                skill_context,
            )
            return ImageAssetReview(
                asset_id=asset.asset_id,
                reference_sha256=sha256(asset.url.encode("utf-8")).hexdigest(),
                content_sha256=asset.content_sha256,
                generation_variant=variant,
                quality=quality,
                visual_review=visual,
            )

        asset_reviews = [await review_asset(index, "initial") for index in range(len(images))]
        auto_refine_count = 0
        if (
            composed is not None
            and agent_input.composition is not None
            and agent_input.composition.artwork is not None
            and asset_reviews[0].visual_review.reviewed
            and not asset_reviews[0].visual_review.passed
        ):
            # One targeted redraw: the store photo, zone and render rule stay; the motif is drawn
            # again with what the review found. One imperfect drawing no longer fails the creation.
            first = (composed, list(images), list(asset_reviews), dict(captured_candidates))
            composed = await compose(
                "refine-1", _composition_feedback(asset_reviews[0].visual_review)
            )
            images = [composed.asset]
            asset_reviews = [await review_asset(0, "refine-1")]
            auto_refine_count = 1
            if not asset_reviews[0].review_passed and first[2][0].rank() > asset_reviews[0].rank():
                # The redraw came out worse: the better draft is the one delivered.
                composed, images, asset_reviews = first[0], first[1], first[2]
                captured_candidates.clear()
                captured_candidates.update(first[3])
        if (
            composed is not None
            and composed.pending is not None
            and agent_input.composition is not None
            and self._asset_capture is not None
            and asset_reviews
            and asset_reviews[0].visual_review.reviewed
            and asset_reviews[0].visual_review.passed
        ):
            # Only a reviewed, passing composite gets the costly realism pass (2026-10-19: rejected
            # drafts had each paid for a render first). The rendered bytes are reviewed too and
            # replace the flat ones only when they also pass; a refused render delivers the
            # passing flat design.
            draft_variant = asset_reviews[0].generation_variant
            realism, render_state, render_metrics = await render_design(
                composed,
                context=context,
                agent_input=agent_input,
                composition=agent_input.composition,
                invoke=self.invoke_model,
                normalize=normalize_image_assets,
                asset_capture=self._asset_capture,
                variant=draft_variant,
            )
            if realism is None:
                composed = composed.with_render(render_state, render_metrics)
            else:
                flat_images, flat_reviews = list(images), list(asset_reviews)
                flat_captured = dict(captured_candidates)
                images = [realism.asset]
                rendered_review = await review_asset(0, draft_variant, call_index=1)
                if rendered_review.visual_review.reviewed and rendered_review.visual_review.passed:
                    composed, asset_reviews = realism, [rendered_review]
                else:
                    images, asset_reviews = flat_images, flat_reviews
                    captured_candidates.clear()
                    captured_candidates.update(flat_captured)
                    composed = composed.with_render(
                        "rejected", {**render_metrics, "rendered_review_passed": False}
                    )
        while (
            asset_reviews
            and all(item.visual_review.reviewed for item in asset_reviews)
            and any(not item.visual_review.passed for item in asset_reviews)
            and auto_refine_count < (0 if composed is not None else agent_input.max_auto_refine)
        ):
            failed_indices = [
                index for index, item in enumerate(asset_reviews) if not item.visual_review.passed
            ]
            # Preflight the whole repair round before making any additional call.
            sources = {
                index: require_refinement_source(agent_input, captured_candidates.get(index))
                for index in failed_indices
            }
            auto_refine_count += 1
            variant = f"refine-{auto_refine_count}"
            for index in failed_indices:
                prior_prompt = asset_prompts[index]
                asset_prompts[index] = self._refined_prompt(
                    asset_prompts[index], asset_reviews[index].visual_review, agent_input
                )
                repaired = await self._generate(
                    context=context,
                    agent_input=agent_input,
                    prompt=asset_prompts[index],
                    generation_variant=variant,
                    refinement_source=sources[index],
                    asset_index=index,
                )
                if len(repaired) != 1:
                    raise ModelInvocationError(
                        "Refinement returned an invalid asset count", code="MODEL_RESPONSE_INVALID"
                    )
                previous = (images[index], asset_reviews[index], captured_candidates.get(index))
                images[index] = repaired[0]
                asset_reviews[index] = await review_asset(index, variant)
                if not asset_reviews[index].visual_review.reviewed:
                    # An unknown check is not a reason to spend another image call.
                    break
                if (
                    not asset_reviews[index].review_passed
                    and previous[1].rank() > asset_reviews[index].rank()
                ):
                    # The repair came out worse: keep the better candidate (and its pixels).
                    images[index], asset_reviews[index] = previous[0], previous[1]
                    asset_prompts[index] = prior_prompt
                    if previous[2] is not None:
                        captured_candidates[index] = previous[2]
        # A placed design (store photo, measured zone: product, position and size hold by
        # construction) whose review did not pass but has nothing blocking is delivered with the
        # review's findings as deviations; the user, who sees it, confirms, refines or regenerates.
        # A whole-image design keeps the strict gate: there the review guards the product itself.
        if composed is not None:
            asset_reviews = [item.decided() for item in asset_reviews]
        # The legacy prompt/visual fields describe the first output. Each other
        # output keeps its own prompt evaluation, review identity and variant.
        prompt = asset_prompts[0] if asset_prompts else prompt
        quality = await self._quality.execute(
            QualityEvaluationInput(images, agent_input.design_brief, prompt), skill_context
        )
        output = ImageAgentOutput(
            prompt=prompt,
            images=images,
            quality=quality,
            # Legacy field remains the first asset's result; gates use all asset_reviews.
            visual_review=(
                asset_reviews[0].visual_review
                if asset_reviews
                else await self._review(image=None, agent_input=agent_input, context=context)
            ),
            auto_refine_count=auto_refine_count,
            asset_reviews=asset_reviews,
            composition=composed.receipt if composed is not None else None,
        )
        return cast(dict[str, JsonValue], output.model_dump(mode="json"))
