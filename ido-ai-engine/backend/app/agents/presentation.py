import json
import re
from hashlib import sha256
from typing import Any, cast

from pydantic import JsonValue

from app.agents.base import BaseAgent
from app.agents.context import AgentContext
from app.agents.image import normalize_image_assets
from app.agents.try_on import (
    capture_try_on,
    try_on_plan,
    try_on_prompt,
    try_on_quality,
    try_on_violations,
)
from app.agents.visual_review import (
    REVIEW_DECISION_POLICY,
    require_review_evidence,
    review_rationale,
)
from app.agents.wearable_capture import capture_wearable
from app.agents.wearable_quality import wearable_quality
from app.image_generation.capture import (
    ImageAssetCapture,
    ImageCaptureError,
    generated_image_handoff,
)
from app.models.gateway import ModelGateway, ModelGatewayError, model_failure_details
from app.models.invocations import ModelAllowanceError
from app.models.stage_progress import measure_asset_stage
from app.models.types import ModelCapability, ModelRequest
from app.prompts.presentation_policy import PRESENTATION_STAGE_POLICY
from app.schemas.creative import ProductRiskTier
from app.schemas.image_generation import ImageAsset
from app.schemas.presentation import (
    UNREPAIRABLE_PRESENTATION_CHECKS,
    DesignAssetInput,
    PresentationAgentInput,
    PresentationAgentOutput,
    PresentationAsset,
    PresentationAssetFailure,
    PresentationAssetKind,
    PresentationAssetReview,
    PresentationCompletionState,
    PresentationDecisionSummary,
    PresentationFailedCheck,
    PresentationPrompt,
    VehicleTransferReview,
)
from app.schemas.try_on_review import TryOnVisualReview
from app.schemas.wearable_review import WearableViewReview, wearable_review_violations
from app.skills.base import SkillContext
from app.skills.presentation import (
    LayoutSkill,
    PosterPromptSkill,
    PresentationPlanningInput,
    PresentationPlanningSkill,
    PresentationSkillInput,
    SceneSkill,
    VirtualTryOnSkill,
)
from app.skills.wearable_display import wearable_prompt

PRESENTATION_AGENT_NAME = "presentation_agent"


def _normalize_visual_mark_terms(value: str) -> str:
    """Avoid turning a reviewer's generic 'logo' wording into a brand request."""

    return re.sub(r"\blogo(?:s)?\b", "source graphic mark", value, flags=re.IGNORECASE).replace(
        "商标", "图形标记"
    )


def _generation_failure_reason(exc: Exception) -> str:
    """Persist only fixed codes; upstream messages may contain private image URLs."""

    if isinstance(exc, ModelAllowanceError):
        if str(exc) == "model call allowance exhausted":
            return "MODEL_ALLOWANCE_EXHAUSTED"
        if str(exc) in {
            "model invocation outcome is unresolved; no retry",
            "task has an unresolved model call; no refinement",
        }:
            return "MODEL_CALL_UNRESOLVED"
        return "MODEL_ALLOWANCE_UNAVAILABLE"
    if isinstance(exc, ImageCaptureError):
        return "IMAGE_CAPTURE_FAILED"
    if isinstance(exc, ModelGatewayError):
        return "MODEL_PROVIDER_FAILED"
    if isinstance(exc, (ValueError, TypeError)):
        return "PRESENTATION_OUTPUT_INVALID"
    return "PRESENTATION_GENERATION_FAILED"


class PresentationGenerationError(RuntimeError):
    pass


class PresentationQualityError(RuntimeError):
    def __init__(
        self,
        message: str,
        *,
        rejected_assets: list[PresentationAsset] | None = None,
        rejected_reviews: list[PresentationAssetReview] | None = None,
        failures: list[PresentationAssetFailure] | None = None,
    ) -> None:
        super().__init__(message)
        self.rejected_assets = list(rejected_assets or [])
        self.rejected_reviews = list(rejected_reviews or [])
        self.failures = list(failures or [])


class PresentationAgent(BaseAgent):
    def __init__(
        self,
        gateway: ModelGateway,
        *,
        require_visual_review: bool = True,
        min_fidelity_score: float = 0.80,
        min_aesthetic_score: float = 0.80,
        min_presentation_intent_score: float = 0.80,
        asset_capture: ImageAssetCapture | None = None,
        reference_capture: ImageAssetCapture | None = None,
    ) -> None:
        super().__init__(gateway)
        if not 0 <= min_fidelity_score <= 1:
            raise ValueError("min_fidelity_score must be between 0 and 1")
        if not 0 <= min_aesthetic_score <= 1:
            raise ValueError("min_aesthetic_score must be between 0 and 1")
        if not 0 <= min_presentation_intent_score <= 1:
            raise ValueError("min_presentation_intent_score must be between 0 and 1")
        self._require_visual_review = require_visual_review
        self._asset_capture = asset_capture
        self._freeze_source_reference = reference_capture is not None
        self._reference_capture = reference_capture or ImageAssetCapture([])
        self._min_fidelity_score = min_fidelity_score
        self._min_aesthetic_score = min_aesthetic_score
        self._min_presentation_intent_score = min_presentation_intent_score
        self._planning = PresentationPlanningSkill()
        self._try_on = VirtualTryOnSkill()
        self._scene = SceneSkill()
        self._poster = PosterPromptSkill()
        self._layout = LayoutSkill()

    @property
    def name(self) -> str:
        return PRESENTATION_AGENT_NAME

    async def _generate_asset(
        self,
        prompt: PresentationPrompt,
        agent_input: PresentationAgentInput,
        context: AgentContext,
        *,
        generation_variant: str,
    ) -> PresentationAsset:
        response = await self.invoke_model(
            ModelRequest(
                capability=ModelCapability.IMAGE,
                prompt=prompt.prompt,
                provider=agent_input.provider,
                model=agent_input.model,
                parameters={
                    "negative_prompt": prompt.negative_prompt,
                    "reference_images": prompt.reference_urls,
                    "width": prompt.width,
                    "height": prompt.height,
                    "count": 1,
                },
                metadata={
                    "task_id": str(context.task_id),
                    "user_id": str(context.user_id),
                    "project_id": str(context.project_id),
                    "asset_index": "0",
                    "asset_kind": prompt.kind.value,
                    "generation_variant": generation_variant,
                    "title": (
                        agent_input.source_brief.title
                        if agent_input.source_brief
                        else "IDO Presentation Asset"
                    ),
                    "product_type": (
                        agent_input.source_brief.product_type
                        if agent_input.source_brief and agent_input.source_brief.product_type
                        else "creative product"
                    ),
                },
            )
        )
        images = normalize_image_assets(response)
        if not images:
            raise PresentationGenerationError(
                f"Provider returned no image for presentation asset '{prompt.kind.value}'"
            )
        image = images[0]
        return PresentationAsset(
            kind=prompt.kind,
            url=image.url,
            mime_type=image.mime_type,
            width=image.width,
            height=image.height,
            provider=image.provider,
            model=image.model,
            content_sha256=image.content_sha256,
            byte_length=image.byte_length,
        )

    def _review_requirements(
        self,
        agent_input: PresentationAgentInput,
        kind: PresentationAssetKind,
    ) -> dict[str, Any]:
        if agent_input.wearable is not None:
            wearable = agent_input.wearable
            return {
                "review_mode": "wearable_v1",
                "wearable_references": wearable.model_dump(mode="json"),
                "wearable_item_requirements": [
                    {
                        "item_id": str(item.item_id),
                        "requirements": {
                            key: value for key, value in self._review_requirements(
                                PresentationAgentInput(
                                    design_asset=DesignAssetInput(
                                        url=item.image.url, mime_type=item.image.mime_type
                                    ),
                                    design_brief=item.design_brief,
                                    options=agent_input.options,
                                ), kind
                            ).items() if key != "reference_image_url"
                        },
                    }
                    for item in wearable.items
                    if wearable.view == "overall" or item.slot == wearable.view
                ],
                "review_decision_policy": REVIEW_DECISION_POLICY,
                "scene_description": wearable.scene,
                "evidence_policy": (
                    "Check every selected item visible in this requested view separately. "
                    "Report true only if the exact item, its wearing position and design can be "
                    "seen and verified from pixels. Do not infer hidden small details. "
                    "The person and, for a detail, the overall-result reference must also be "
                    "consistent with sufficient observable evidence."
                ),
            }
        if agent_input.vehicle_transfer is not None:
            brief = agent_input.source_brief
            capability = brief.category_capability if brief else None
            if capability is None and agent_input.vehicle_catalog_film is None:
                raise ValueError("vehicle transfer requires a verified film category")
            film_type = capability.subcategory if capability else "body_wrap"
            window = film_type == "window_film"
            return {
                "review_mode": "vehicle_transfer_v1",
                "output_stage": "approved_product_presentation",
                "reference_image_url": agent_input.source_asset.url,
                "vehicle_reference_url": agent_input.vehicle_transfer.asset.url,
                "film_type": film_type,
                "film_policy": (
                    "Compare the source window-film tint, transparency, color and reflections "
                    "with the corresponding windows of the selected vehicle. Preserve visibility."
                    if window else
                    "Compare the source body-film graphics, colors, finish and panel placement "
                    "with the target vehicle. Keep the film off windows."
                ),
                "vehicle_policy": "The target vehicle is the vehicle reference, not the car "
                "in the product image. Compare its visible shape, lights, wheels and trim.",
                "safety_policy": "Keep lights, license plates, cameras and sensors unobstructed.",
                "scene_description": agent_input.options.scene_description,
                "review_decision_policy": REVIEW_DECISION_POLICY,
            }
        if agent_input.try_on is not None:
            outfit = agent_input.try_on
            return {
                "review_mode": "try_on_fidelity",
                "review_decision_policy": REVIEW_DECISION_POLICY,
                "contract_version": outfit.contract_version,
                "framing_policy": (
                    "The complete head and both feet must be inside the image. Report "
                    "head_fully_visible and feet_fully_visible from actual pixels."
                    if outfit.contract_version == "try_on_v2"
                    else "Selected garment visibility."
                ),
                "component_policy": (
                    "For each outerwear_bottom item, report exactly two components: outerwear "
                    "and bottom. They are separate matching jacket and trousers in one source "
                    "image. Independently verify presence, slot, visibility and exact design "
                    "fidelity against that reference. Missing either component must fail."
                ),
                "scene_description": agent_input.options.scene_description,
                "try_on_references": {
                    "person": outfit.person.model_dump(mode="json"),
                    "garments": [
                        {
                            **item.model_dump(mode="json", exclude={"design_brief"}),
                            "requirements": {
                                key: value
                                for key, value in self._review_requirements(
                                    PresentationAgentInput(
                                        design_asset=item.asset,
                                        design_brief=item.design_brief,
                                        options=agent_input.options,
                                    ),
                                    kind,
                                ).items()
                                if key != "reference_image_url"
                            },
                        }
                        for item in outfit.garments
                    ],
                },
                "visibility_policy": "Every selected garment must be present and sufficiently "
                "visible to judge its identity. Minor natural occlusion is acceptable; an "
                "entire garment hidden by a crop or another garment must fail.",
                "person_policy": "Exactly one person; compare the supplied person's visible "
                "appearance and proportions. Insufficient person evidence must fail.",
                "outfit_policy": "Check each item ID exactly once; preserve its slot, color, "
                "silhouette, material, construction and graphics. No substitutions.",
            }
        brief = agent_input.source_brief
        spec = brief.design_spec if brief else None
        capability = brief.category_capability if brief else None
        fingerprint = brief.identity_fingerprint if brief else None
        creative_expression = brief.creative_expression_policy if brief else None
        creative_plan = brief.creative_mechanism_plan if brief else None
        vehicle_wrap_locks: list[str] = []
        if capability and capability.family == "vehicle_wrap":
            vehicle_wrap_locks = [
                "exact vehicle make/model, body panels, wheelbase, wheels, lights and trim",
                "exact wrap or window-film mapping on every visible vehicle panel or glass area",
            ]
            if capability.subcategory == "window_film":
                vehicle_wrap_locks.append(
                    "keep the selected film on the intended glass, preserving the exact "
                    "per-window transparency, reflection and color; preserve driving and mirror "
                    "visibility and keep lights, number plates, cameras, radar, charging or fuel "
                    "doors and safety zones unobstructed"
                )
            else:
                vehicle_wrap_locks.append(
                    "all glass, lights, number plates, cameras, radar, charging or fuel doors "
                    "and safety zones remain unobstructed"
                )
        visibility_policy = {
            PresentationAssetKind.MODEL_DISPLAY: (
                "Judge exact fidelity only on product regions visible in the selected pose. "
                "Do not report a back, side, lining or other occluded detail as missing merely "
                "because the camera cannot see it. Visible category, silhouette, construction, "
                "palette and motifs must still match exactly."
            ),
            PresentationAssetKind.SCENE: (
                "Judge exact fidelity on all visible product regions. Perspective, distance, "
                "lighting and natural occlusion may change visibility but may not change "
                "visible design."
            ),
            PresentationAssetKind.POSTER: (
                "Judge exact fidelity on all visible product regions. Graphic composition and "
                "negative space may change, but the product itself and visible details may not."
            ),
        }[kind]
        output_intent = {
            PresentationAssetKind.MODEL_DISPLAY: (
                "Show one natural human interaction with correct wearing or carrying scale; "
                "the important visible product structure must be easy to judge."
            ),
            PresentationAssetKind.SCENE: (
                "Transform the source into one single full-bleed scene with one coherent camera, "
                "environment, lighting and use context. A near-copy of the source background, "
                "a grid, collage, contact sheet, split frame or reproduced design board is not "
                "a completed scene transformation."
            ),
            PresentationAssetKind.POSTER: (
                "Create a campaign-ready text-free composition with deliberate hierarchy and "
                "clean negative space while keeping the product dominant."
            ),
        }[kind]
        person_reference = (
            agent_input.options.model_reference_url
            if kind == PresentationAssetKind.MODEL_DISPLAY
            else None
        )
        return {
            **({"person_reference_url": person_reference} if person_reference else {}),
            "output_stage": "approved_product_presentation",
            "stage_policy": PRESENTATION_STAGE_POLICY,
            "review_decision_policy": REVIEW_DECISION_POLICY,
            "review_mode": "presentation_fidelity",
            "presentation_kind": kind.value,
            "presentation_intent": output_intent,
            "scene_description": agent_input.options.scene_description,
            "original_request": (
                spec.original_request
                if spec
                else brief.user_request
                if brief
                else agent_input.source_asset.description or "preserve the supplied product"
            ),
            "product_type": (
                spec.product_type
                if spec
                else brief.product_type
                if brief and brief.product_type
                else "product"
            ),
            "must_have": spec.must_have if spec else brief.design_elements if brief else [],
            "must_not_lose": [
                *(spec.must_not_lose if spec else []),
                *(fingerprint.locked_requirements if fingerprint else []),
                "exact product silhouette and proportions",
                "exact palette, materials, motif identity, placement, scale and orientation",
                *vehicle_wrap_locks,
            ],
            "must_avoid": [
                *(spec.must_avoid if spec else []),
                *(fingerprint.forbidden_presentation_changes if fingerprint else []),
                "any product redesign, duplicate product or invented product detail",
            ],
            "functional_requirements": (spec.functional_requirements if spec else []),
            "locked_aspects": [
                *(spec.locked_aspects if spec else []),
                *(fingerprint.silhouette_locks if fingerprint else []),
                *(fingerprint.construction_locks if fingerprint else []),
                *(fingerprint.protected_zones if fingerprint else []),
                "all product design details",
                *vehicle_wrap_locks,
            ],
            "current_revision": (
                f"Presentation transformation only ({kind.value}): change the scene, "
                "camera and lighting; do not change the product. "
                + (
                    "Preserve exactly the selected person; never substitute the person shown "
                    "in the product source. Insufficient identity evidence must fail."
                    if person_reference
                    else "A model may be selected for the scene."
                )
            ),
            "visibility_policy": visibility_policy,
            "do_not_fail_for": [
                "source details outside the candidate camera view",
                "natural pose occlusion that does not alter visible product construction",
                "lighting or perspective differences that preserve visible color and "
                "material identity",
            ],
            "reference_image_url": agent_input.source_asset.url,
            "selected_direction": (
                brief.selected_direction.model_dump(mode="json")
                if brief and brief.selected_direction
                else {}
            ),
            "concept_translation": (
                brief.concept_translation.model_dump(mode="json")
                if brief and brief.concept_translation
                else {}
            ),
            "category_capability": (
                brief.category_capability.model_dump(mode="json")
                if brief and brief.category_capability
                else {}
            ),
            "identity_fingerprint": (fingerprint.model_dump(mode="json") if fingerprint else {}),
            "interpretation_policy": (
                brief.interpretation_policy.model_dump(mode="json")
                if brief and brief.interpretation_policy
                else {}
            ),
            "creative_expression_policy": (
                creative_expression.model_dump(mode="json") if creative_expression else {}
            ),
            "creative_mechanism_plan": (
                creative_plan.model_dump(mode="json") if creative_plan else {}
            ),
            "concept_graph": (
                brief.concept_graph.model_dump(mode="json") if brief and brief.concept_graph else {}
            ),
            "semantic_mapping": (
                brief.semantic_mapping.model_dump(mode="json")
                if brief and brief.semantic_mapping
                else {}
            ),
            "semantic_evidence_map": (
                [
                    item.model_dump(mode="json")
                    for item in brief.selected_direction.semantic_evidence_map
                ]
                if brief and brief.selected_direction
                else []
            ),
        }

    async def _review_asset(
        self,
        asset: PresentationAsset,
        agent_input: PresentationAgentInput,
        context: AgentContext,
        *,
        auto_refine_count: int,
        review_url: str | None = None,
    ) -> PresentationAssetReview:
        try:
            response = await self.invoke_model(
                ModelRequest(
                    capability=ModelCapability.VISION,
                    prompt=(
                        (
                            "Compare the candidate with the selected vehicle and source film. "
                            "The selected vehicle supplies vehicle identity; the source supplies "
                            "the film design. Both must be verifiable. "
                            if agent_input.vehicle_transfer is not None
                            else "Compare the candidate with every supplied reference. "
                            if agent_input.try_on is not None or agent_input.wearable is not None
                            else "Compare the presentation candidate with the source "
                            "product image. "
                        )
                        + (
                            "Pass only if the selected vehicle and source film are both preserved. "
                            if agent_input.vehicle_transfer is not None else
                            "Pass only if the candidate is clearly the same product: category, "
                            "silhouette, proportions, colors, materials, construction, motifs, "
                            "placements and orientation must remain unchanged. "
                        )
                        + "Judge only visible "
                        "pixels; attractiveness cannot compensate for product drift. Apply the "
                        "visibility policy: an occluded or out-of-frame source detail is not a "
                        "missing design detail. Source fidelity is necessary but not sufficient: "
                        "also verify that the requested model, scene or poster transformation "
                        "was visibly completed."
                    ),
                    parameters={
                        "image_url": review_url or asset.url,
                        "requirements": self._review_requirements(agent_input, asset.kind),
                    },
                    metadata={
                        "task_id": str(context.task_id),
                        "user_id": str(context.user_id),
                        "project_id": str(context.project_id),
                        "asset_kind": asset.kind.value,
                        "generation_variant": (
                            "initial" if auto_refine_count == 0 else f"refine-{auto_refine_count}"
                        ),
                        "asset_index": "0",
                    },
                )
            )
            if not isinstance(response.output, dict):
                raise ValueError("vision provider returned a non-object response")
            raw = response.output
            selected_person = (
                asset.kind == PresentationAssetKind.MODEL_DISPLAY
                and bool(agent_input.options.model_reference_url)
                and agent_input.try_on is None
                and agent_input.wearable is None
            )
            require_review_evidence(
                raw,
                flags=(
                    "core_intent_preserved",
                    "product_structure_valid",
                    "presentation_intent_satisfied",
                )
                + (("same_person", "person_reference_sufficient") if selected_person else ())
                + (
                    ("same_vehicle", "vehicle_reference_sufficient", "film_design_preserved",
                     "film_placement_valid")
                    if agent_input.vehicle_transfer is not None else ()
                ),
                scores=("scene_compliance_score", "product_fidelity_score")
                + (("person_consistency_score",) if selected_person else ()),
            )
            if selected_person and type(raw.get("person_count")) is not int:
                raise ValueError("visual review person count evidence is missing or invalid")
            capability = (
                agent_input.source_brief.category_capability if agent_input.source_brief else None
            )
            category_review = (
                capability.professional_contract.review
                if capability and capability.professional_contract.presentation.profile_id
                else None
            )
            min_overall_score = self._min_fidelity_score
            min_product_fidelity = max(
                self._min_fidelity_score,
                category_review.min_presentation_fidelity if category_review else 0,
            )
            min_aesthetic = max(
                self._min_aesthetic_score,
                category_review.min_aesthetic_score if category_review else 0,
            )
            reviewed = raw["reviewed"]
            if agent_input.try_on is not None:
                min_product_fidelity, min_aesthetic, _ = try_on_quality(
                    agent_input.try_on,
                    min_product_fidelity,
                    min_aesthetic,
                )
            if agent_input.wearable is not None:
                min_product_fidelity, min_aesthetic, _ = wearable_quality(
                    agent_input.wearable, min_product_fidelity, min_aesthetic
                )
            score = float(raw.get("score", 0))
            aesthetic = float(raw.get("aesthetic_coherence", 0))
            core = raw.get("core_intent_preserved") is True
            structure = raw.get("product_structure_valid") is True
            presentation_intent = raw.get("presentation_intent_satisfied") is True
            scene_compliance = float(raw.get("scene_compliance_score", 0))
            product_fidelity = float(raw["product_fidelity_score"])
            missing = [str(value) for value in raw.get("missing_requirements", [])]
            violations = [str(value) for value in raw.get("violations", [])]
            recommendations = [str(value) for value in raw.get("recommendations", [])]
            failed_checks: list[PresentationFailedCheck] = []
            vehicle_review = (
                VehicleTransferReview.model_validate({
                    key: raw[key] for key in (
                        "same_vehicle", "vehicle_reference_sufficient", "film_design_preserved",
                        "film_placement_valid",
                    )
                }) if agent_input.vehicle_transfer is not None else None
            )
            if agent_input.vehicle_transfer is not None and not all(
                raw.get(key) is True for key in (
                    "same_vehicle", "vehicle_reference_sufficient", "film_design_preserved",
                    "film_placement_valid",
                )
            ):
                violations.append("selected vehicle or film identity could not be verified")
            if selected_person:
                person_score = float(raw["person_consistency_score"])
                if raw.get("person_reference_sufficient") is not True:
                    failed_checks.append("person_reference_insufficient")
                if type(raw.get("person_count")) is not int or raw.get("person_count") != 1:
                    failed_checks.append("person_count")
                if (
                    raw.get("same_person") is not True
                    or not min_product_fidelity <= person_score <= 1
                ):
                    failed_checks.append("person_identity")
                if (
                    raw.get("same_person") is not True
                    or raw.get("person_reference_sufficient") is not True
                    or type(raw.get("person_count")) is not int
                    or raw.get("person_count") != 1
                    or not min_product_fidelity <= person_score <= 1
                ):
                    violations.append("selected person identity was not preserved or verifiable")
                    recommendations.append(
                        "Use the selected person reference, preserve their face, "
                        "hair and proportions, and keep their face visible; "
                        "do not copy a person from the product source."
                    )
            outfit_review = None
            if agent_input.try_on is not None:
                outfit_review = TryOnVisualReview.model_validate(raw.get("try_on"))
                outfit_violations = try_on_violations(
                    outfit_review,
                    agent_input.try_on,
                    min_product_fidelity,
                )
                violations.extend(outfit_violations)
                if outfit_violations:
                    failed_checks.append("try_on_outfit")
            wearable_review = None
            if agent_input.wearable is not None:
                wearable_review = WearableViewReview.model_validate_json(
                    json.dumps(raw.get("wearable"))
                )
                wearable_violations = wearable_review_violations(
                    agent_input.wearable, wearable_review, min_product_fidelity
                )
                violations.extend(wearable_violations)
                if wearable_violations:
                    failed_checks.append("wearable_outfit")
                if not wearable_review.subject_evidence_sufficient or (
                    agent_input.wearable.overall_anchor is not None
                    and not wearable_review.anchor_evidence_sufficient
                ):
                    failed_checks.append("wearable_reference_insufficient")
            if score < min_overall_score:
                recommendations.append(
                    "Optional polish: overall presentation score "
                    f"{score:.2f} is below the suggested {min_overall_score:.2f}; "
                    "preserve every product and presentation requirement."
                )
            if product_fidelity < min_product_fidelity:
                recommendations.append(
                    "restore exact product identity and visible design placement; "
                    f"product fidelity {product_fidelity:.2f} is below the required "
                    f"{min_product_fidelity:.2f}"
                )
            if aesthetic < min_aesthetic:
                recommendations.append(
                    "Optional polish: improve presentation coherence without changing the product; "
                    f"aesthetic score {aesthetic:.2f} is below the suggested "
                    f"{min_aesthetic:.2f}"
                )
            passed = (
                reviewed
                and product_fidelity >= min_product_fidelity
                and presentation_intent
                and scene_compliance >= self._min_presentation_intent_score
                and core
                and structure
                and not missing
                and not violations
            )
            if not passed:
                checks: list[tuple[PresentationFailedCheck, bool]] = [
                    ("review_unavailable", not reviewed),
                    ("product_fidelity", product_fidelity < min_product_fidelity),
                    ("presentation_intent", not presentation_intent),
                    ("scene_compliance", scene_compliance < self._min_presentation_intent_score),
                    ("core_design", not core),
                    ("product_structure", not structure),
                    ("missing_requirements", bool(missing)),
                    ("violations", bool(violations) and not failed_checks),
                ]
                failed_checks = [name for name, failed in checks if failed] + failed_checks
            else:
                failed_checks = []
            return PresentationAssetReview(
                asset_id=asset.asset_id,
                kind=asset.kind,
                reviewed=reviewed,
                passed=passed,
                score=score,
                core_design_preserved=core,
                product_structure_valid=structure,
                aesthetic_coherence=aesthetic,
                presentation_intent_satisfied=presentation_intent,
                scene_compliance_score=scene_compliance,
                product_fidelity_score=product_fidelity,
                missing_requirements=missing,
                violations=violations,
                recommendations=list(dict.fromkeys(recommendations))[:20],
                rationale=review_rationale(raw),
                provider=response.provider,
                model=response.model,
                unavailable_reason=(
                    str(raw["unavailable_reason"]) if raw.get("unavailable_reason") else None
                ),
                auto_refine_count=auto_refine_count,
                try_on=outfit_review,
                vehicle_transfer=vehicle_review,
                wearable=wearable_review,
                failed_checks=list(dict.fromkeys(failed_checks)),
            )
        except (ModelGatewayError, RuntimeError, TypeError, ValueError) as exc:
            failure = model_failure_details(exc)
            return PresentationAssetReview(
                asset_id=asset.asset_id,
                kind=asset.kind,
                reviewed=False,
                passed=False,
                score=0,
                core_design_preserved=False,
                product_structure_valid=False,
                aesthetic_coherence=0,
                unavailable_reason=str(failure.get("failure_code") or type(exc).__name__),
                auto_refine_count=auto_refine_count,
                failed_checks=["review_unavailable"],
            )

    def _refined_prompt(
        self,
        prompt: PresentationPrompt,
        review: PresentationAssetReview,
        agent_input: PresentationAgentInput | None = None,
    ) -> PresentationPrompt:
        capability = (
            agent_input.source_brief.category_capability
            if agent_input and agent_input.source_brief
            else None
        )
        category_review = (
            capability.professional_contract.review
            if capability and capability.professional_contract.presentation.profile_id
            else None
        )
        min_product_fidelity = max(
            self._min_fidelity_score,
            category_review.min_presentation_fidelity if category_review else 0,
        )
        min_aesthetic = max(
            self._min_aesthetic_score,
            category_review.min_aesthetic_score if category_review else 0,
        )
        if agent_input is not None and agent_input.try_on is not None:
            min_product_fidelity, min_aesthetic, _ = try_on_quality(
                agent_input.try_on,
                min_product_fidelity,
                min_aesthetic,
            )
        if agent_input is not None and agent_input.wearable is not None:
            min_product_fidelity, min_aesthetic, _ = wearable_quality(
                agent_input.wearable, min_product_fidelity, min_aesthetic
            )
        corrections = [
            *[f"restore from source: {item}" for item in review.missing_requirements],
            *[f"remove or correct: {item}" for item in review.violations],
        ]
        if {"person_identity", "person_count"}.intersection(review.failed_checks):
            # The person correction lives in this repair, not only in advisory review text.
            corrections.append(
                "use the selected person reference, preserve their face, hair and proportions, "
                "keep their face visible and show exactly that one person; do not copy a person "
                "from the product source"
            )
        if not review.presentation_intent_satisfied:
            corrections.append(f"visibly complete the requested {review.kind.value} transformation")
        if review.scene_compliance_score < self._min_presentation_intent_score:
            corrections.append(
                "match the requested environment, use context, lighting and composition"
            )
        # The overall score is advisory; only hard evidence drives automatic correction.
        # Only product-specific evidence can justify a product correction.
        if not review.core_design_preserved:
            corrections.append(
                "restore the source product's core design and visible motifs without redesigning it"
            )
        if not review.product_structure_valid:
            corrections.append(
                "restore the source product's silhouette, proportions and construction"
            )
        if review.product_fidelity_score < min_product_fidelity:
            corrections.append(
                "restore exact product fidelity from the source image and reach the locked "
                f"minimum fidelity score of {min_product_fidelity:.2f}"
            )
        correction_text = _normalize_visual_mark_terms("; ".join(corrections)) or (
            "complete the requested presentation while preserving the source product "
            "and correctly rendered details"
        )
        reference_correction = "Re-read the first reference as immutable product truth; "
        if agent_input is not None and agent_input.vehicle_transfer is not None:
            reference_correction = (
                "Reference 1 is the selected vehicle; reference 2 is the source film design. "
                "Preserve both, and do not substitute the car from the film source; "
            )
        if agent_input is not None and agent_input.wearable is not None:
            reference_correction = (
                "Retain the original reference order, the selected person's appearance and "
                "the exact selected item identities and wearing positions; "
            )
        if (
            prompt.kind == PresentationAssetKind.MODEL_DISPLAY
            and agent_input is not None
            and (agent_input.try_on is not None or agent_input.options.model_reference_url)
        ):
            # Model display and try-on keep the person first in every round.
            # Never reinterpret that person's original clothes as product evidence.
            reference_correction = (
                "Reference 1 remains the selected person and supplies identity and body "
                "proportions, not product design. "
                + (
                    "References 2 onward remain the immutable selected garment design sources; "
                    "keep their existing item_id and slot mapping. "
                    if agent_input.try_on is not None
                    else "Reference 2 remains the immutable product design source. "
                )
                + "Do not copy replaced clothing from the person reference; "
            )
        return prompt.model_copy(
            update={
                "prompt": (
                    f"{prompt.prompt}\nPRESENTATION FIDELITY CORRECTION (mandatory): "
                    f"{correction_text}. {reference_correction}"
                    "preserve every correctly rendered detail."
                )
            }
        )

    async def _generate_reviewed_asset(
        self,
        prompt: PresentationPrompt,
        agent_input: PresentationAgentInput,
        context: AgentContext,
    ) -> tuple[PresentationAsset, PresentationAssetReview]:
        current_prompt = prompt
        refine_count = 0
        while True:
            asset = await self._generate_asset(
                current_prompt,
                agent_input,
                context,
                generation_variant=("initial" if refine_count == 0 else f"refine-{refine_count}"),
            )
            review_url = asset.url
            if self._asset_capture is not None:
                async with measure_asset_stage(
                    context.task_id,
                    "review_capture",
                    asset_kind=asset.kind.value,
                    generation_variant="initial" if refine_count == 0 else f"refine-{refine_count}",
                ):
                    captured = await self._asset_capture.capture(
                        ImageAsset(
                            asset_id=asset.asset_id,
                            url=asset.url,
                            mime_type=asset.mime_type,
                            width=asset.width,
                            height=asset.height,
                            provider=asset.provider,
                            model=asset.model,
                            content_sha256=asset.content_sha256,
                            byte_length=asset.byte_length,
                        )
                    )
                asset = asset.model_copy(
                    update={
                        "content_sha256": captured.content_sha256,
                        "byte_length": captured.byte_length,
                        "width": captured.review_image.width,
                        "height": captured.review_image.height,
                    }
                )
                review_url = captured.review_image.url
            review = await self._review_asset(
                asset,
                agent_input,
                context,
                auto_refine_count=refine_count,
                review_url=review_url,
            )
            review = review.model_copy(
                update={
                    "reference_sha256": sha256(asset.url.encode("utf-8")).hexdigest(),
                    "content_sha256": asset.content_sha256,
                }
            )
            # A missing reviewer cannot supply actionable correction. Repeating
            # paid image generation would only lengthen a guaranteed rejection.
            # Likewise a cause that drawing again cannot fix (an insufficient person
            # photo) ends here instead of spending another image and review call.
            if (
                review.passed
                or not review.reviewed
                or refine_count >= agent_input.options.max_auto_refine
                or UNREPAIRABLE_PRESENTATION_CHECKS.intersection(review.failed_checks)
            ):
                return asset, review
            refine_count += 1
            # Keep the original request and references; replace obsolete repair advice
            # with the latest review instead of accumulating already-resolved failures.
            current_prompt = self._refined_prompt(prompt, review, agent_input)

    async def execute_skills(self, context: AgentContext) -> dict[str, JsonValue]:
        with generated_image_handoff():
            return await self._execute_skills(context)

    async def _execute_skills(self, context: AgentContext) -> dict[str, JsonValue]:
        agent_input = PresentationAgentInput.model_validate(context.input)
        if agent_input.vehicle_transfer is not None and not (
            self._gateway.supports_vehicle_transfer()
        ):
            raise ValueError("vehicle transfer is unavailable for the configured model providers")
        if agent_input.wearable is not None and not self._gateway.supports_wearable_display():
            raise ValueError("wearable display is unavailable for the configured model providers")
        original_try_on = agent_input.try_on
        original_wearable = agent_input.wearable
        original_catalog_film = agent_input.vehicle_catalog_film
        original_vehicle = agent_input.vehicle_transfer
        original_source = agent_input.source_asset
        if original_try_on is None and original_wearable is None and (
            self._freeze_source_reference or agent_input.vehicle_transfer
        ):
            # Source and selected person must be fixed before a paid generation.
            # The platform's private delivery URL may expire while the provider
            # generates, reviews or refines; all of those calls use these bytes.
            async with measure_asset_stage(context.task_id, "source_design"):
                source = await self._reference_capture.capture(
                    ImageAsset(
                        url=original_source.url,
                        mime_type=original_source.mime_type,
                        content_sha256=(original_catalog_film.content_sha256
                                        if original_catalog_film is not None else None),
                        provider="presentation-reference",
                        model="source-design",
                    )
                )
            frozen_source = original_source.model_copy(update={"url": source.review_image.url})
            if original_catalog_film is not None:
                agent_input = agent_input.model_copy(update={
                    "vehicle_catalog_film": original_catalog_film.model_copy(
                        update={"image": frozen_source}
                    )
                })
            else:
                agent_input = agent_input.model_copy(update={"design_asset": frozen_source})
        if agent_input.vehicle_transfer is not None:
            vehicle = agent_input.vehicle_transfer
            async with measure_asset_stage(context.task_id, "selected_vehicle"):
                captured_vehicle = await self._reference_capture.capture(
                    ImageAsset(
                        url=vehicle.asset.url,
                        mime_type=vehicle.asset.mime_type,
                        content_sha256=vehicle.content_sha256,
                        provider="presentation-reference",
                        model="selected-vehicle",
                    )
                )
            agent_input = agent_input.model_copy(update={
                "vehicle_transfer": vehicle.model_copy(update={
                    "asset": vehicle.asset.model_copy(
                        update={"url": captured_vehicle.review_image.url}
                    )
                })
            })
        if (
            original_try_on is None
            and original_wearable is None
            and agent_input.options.generate_model_display
            and agent_input.options.model_reference_url
        ):
            # Generation, refinement and review must see the same selected person's bytes.
            # Capture once before any paid call; a short-lived delivery URL may expire later.
            person_url = agent_input.options.model_reference_url
            async with measure_asset_stage(context.task_id, "selected_person"):
                if person_url.startswith("data:image/"):
                    captured_person = await self._reference_capture.capture(
                        ImageAsset(
                            url=person_url,
                            mime_type=person_url.split(";", 1)[0][5:],
                            provider="presentation-reference",
                            model="selected-person",
                        )
                    )
                else:
                    captured_person = await self._reference_capture.capture_remote(
                        person_url,
                        provider="presentation-reference",
                        model="selected-person",
                    )
            agent_input = agent_input.model_copy(
                update={
                    "options": agent_input.options.model_copy(
                        update={
                            "model_reference_url": captured_person.review_image.url,
                        }
                    ),
                }
            )
        if original_try_on is not None:
            frozen = await capture_try_on(
                original_try_on, self._reference_capture, task_id=context.task_id
            )
            agent_input = agent_input.model_copy(
                update={
                    "try_on": frozen,
                    "options": agent_input.options.model_copy(
                        update={
                            "auto_select_outputs": False,
                            "generate_model_display": True,
                            "generate_scene": False,
                            "generate_poster": False,
                        }
                    ),
                }
            )
        if original_wearable is not None:
            frozen_wearable = await capture_wearable(original_wearable, self._reference_capture)
            agent_input = agent_input.model_copy(update={
                "wearable": frozen_wearable,
                "options": agent_input.options.model_copy(update={
                    "auto_select_outputs": False, "generate_model_display": True,
                    "generate_scene": False, "generate_poster": False,
                    "scene_description": original_wearable.scene,
                }),
            })
        skill_context = SkillContext(
            request_id=str(context.task_id), metadata={"project_id": str(context.project_id)}
        )
        plan = await self._planning.execute(
            PresentationPlanningInput(
                design_asset=agent_input.source_asset,
                design_brief=agent_input.source_brief,
                options=agent_input.options,
            ),
            skill_context,
        )
        capability = (
            agent_input.source_brief.category_capability if agent_input.source_brief else None
        )
        contract = capability.professional_contract if capability else None
        if agent_input.wearable is not None:
            fidelity, _, _ = wearable_quality(
                agent_input.wearable, self._min_fidelity_score, self._min_aesthetic_score
            )
            plan = plan.model_copy(update={
                "product_family": "wearable",
                "output_kinds": [PresentationAssetKind.MODEL_DISPLAY],
                "primary_kind": PresentationAssetKind.MODEL_DISPLAY,
                "min_product_fidelity": fidelity,
                "model_display_direction": "Show the selected products in the requested view.",
                "fidelity_rules": ["Preserve each selected product and the person."],
            })
        elif agent_input.try_on is not None:
            fidelity, _, _ = try_on_quality(
                agent_input.try_on,
                self._min_fidelity_score,
                self._min_aesthetic_score,
            )
            plan = try_on_plan(agent_input, fidelity)
        elif agent_input.vehicle_transfer is not None:
            plan = plan.model_copy(update={
                **({"product_family": "vehicle_wrap", "subcategory": "body_wrap",
                    "output_kinds": [PresentationAssetKind.SCENE],
                    "primary_kind": PresentationAssetKind.SCENE}
                   if agent_input.vehicle_catalog_film is not None else {}),
                "scene_direction": "Apply the source film design to the selected target vehicle.",
                "fidelity_rules": [
                    "Preserve the selected vehicle's visible shape, lights, wheels and trim.",
                    "Preserve the source film's design, colors, finish and application area.",
                    "Keep the vehicle's lights, cameras, sensors and license plate unobstructed.",
                ],
            })
        needs_high_fidelity_refine = bool(
            contract and contract.review.min_presentation_fidelity >= 0.95
        )
        if agent_input.try_on is not None:
            _, _, additional_refine = try_on_quality(
                agent_input.try_on,
                self._min_fidelity_score,
                self._min_aesthetic_score,
            )
            needs_high_fidelity_refine = needs_high_fidelity_refine or additional_refine
        if agent_input.wearable is not None:
            _, _, additional_refine = wearable_quality(
                agent_input.wearable, self._min_fidelity_score, self._min_aesthetic_score
            )
            needs_high_fidelity_refine = needs_high_fidelity_refine or additional_refine
        if (
            needs_high_fidelity_refine
            or (contract and contract.risk_tier is ProductRiskTier.HIGH_SAFETY)
        ) and agent_input.options.max_auto_refine < 2:
            agent_input = agent_input.model_copy(
                update={"options": agent_input.options.model_copy(update={"max_auto_refine": 2})},
                deep=True,
            )
        design_summary = (
            agent_input.source_brief.creative_direction
            if agent_input.source_brief and agent_input.source_brief.creative_direction
            else agent_input.source_asset.description or "preserve the supplied design"
        )
        skill_input = PresentationSkillInput(
            design_asset=agent_input.source_asset,
            design_brief=agent_input.source_brief,
            options=agent_input.options,
            design_summary=design_summary,
            plan=plan,
            vehicle_transfer=agent_input.vehicle_transfer,
        )
        prompt_builders = {
            PresentationAssetKind.MODEL_DISPLAY: self._try_on,
            PresentationAssetKind.SCENE: self._scene,
            PresentationAssetKind.POSTER: self._poster,
        }
        prompts = (
            [wearable_prompt(agent_input.wearable, plan)]
            if agent_input.wearable is not None
            else [try_on_prompt(agent_input, plan)]
            if agent_input.try_on is not None
            else [
                await prompt_builders[kind].execute(skill_input, skill_context)
                for kind in plan.output_kinds
            ]
        )
        assets: list[PresentationAsset] = []
        reviews: list[PresentationAssetReview] = []
        failed_assets: list[PresentationAssetFailure] = []
        rejected_assets: list[PresentationAsset] = []
        rejected_reviews: list[PresentationAssetReview] = []
        for prompt in prompts:
            try:
                asset, review = await self._generate_reviewed_asset(prompt, agent_input, context)
            except (
                ModelGatewayError,
                PresentationGenerationError,
                RuntimeError,
                ValueError,
                TypeError,
            ) as exc:
                failed_assets.append(
                    PresentationAssetFailure(
                        kind=prompt.kind,
                        stage="generation",
                        reason=_generation_failure_reason(exc),
                        attempts=1,
                    )
                )
                continue
            if review.passed or (
                not self._require_visual_review
                and agent_input.try_on is None
                and agent_input.wearable is None
                and agent_input.vehicle_transfer is None
                and not (
                    asset.kind == PresentationAssetKind.MODEL_DISPLAY
                    and agent_input.options.model_reference_url
                )
            ):
                assets.append(asset)
                reviews.append(review)
            else:
                rejected_assets.append(asset)
                rejected_reviews.append(review)
                failed_assets.append(
                    PresentationAssetFailure(
                        kind=prompt.kind,
                        stage="review",
                        reason="product_or_presentation_requirements_not_met",
                        attempts=review.auto_refine_count + 1,
                    )
                )
        if not assets:
            kinds = ", ".join(item.kind.value for item in failed_assets)
            raise PresentationQualityError(
                f"Presentation quality gate found no deliverable asset for: {kinds}",
                rejected_assets=rejected_assets,
                rejected_reviews=rejected_reviews,
                failures=failed_assets,
            )

        primary = next((asset for asset in assets if asset.kind == plan.primary_kind), assets[0])
        supporting = [asset.asset_id for asset in assets if asset != primary]
        layout = await self._layout.execute((assets, agent_input.options), skill_context)
        warnings: list[str] = []
        if (
            PresentationAssetKind.MODEL_DISPLAY in plan.output_kinds
            and not agent_input.options.model_reference_url
            and agent_input.try_on is None
            and agent_input.wearable is None
        ):
            warnings.append("未提供人物参考，系统已自动选择适合产品的展示人物。")
        if any(not review.passed for review in reviews):
            warnings.append("部分展示图尚未完成视觉一致性复核。")
        if failed_assets:
            missing = "、".join(item.kind.value for item in failed_assets)
            warnings.append(f"{missing} 未达到交付标准，已隐藏；系统已保留其他合格展示图。")
        primary_changed = primary.kind != plan.primary_kind
        output = PresentationAgentOutput(
            source=original_source,
            try_on=original_try_on,
            wearable=original_wearable,
            vehicle_catalog_film=original_catalog_film,
            vehicle_transfer=original_vehicle if original_catalog_film is not None else None,
            plan=plan,
            completion_state=(
                PresentationCompletionState.PARTIAL
                if failed_assets
                else PresentationCompletionState.COMPLETE
            ),
            generated_assets=assets,
            reviews=reviews,
            failed_assets=failed_assets,
            layout=layout,
            decision=PresentationDecisionSummary(
                primary_asset_id=primary.asset_id,
                supporting_asset_ids=supporting,
                rationale=(
                    f"系统根据 {plan.product_family} 品类自动选择了最有助于判断实际效果的 "
                    f"{primary.kind.value} 作为主展示。"
                    + (
                        f"原计划的 {plan.primary_kind.value} 未通过审核，已自动切换为合格结果。"
                        if primary_changed
                        else ""
                    )
                ),
                user_notice="展示图用于场景和佩戴效果参考；产品设计以已确认设计图为准。",
            ),
            warnings=warnings,
        )
        return cast(
            dict[str, JsonValue],
            output.model_dump(
                mode="json",
                exclude={"try_on"} if original_try_on is None else set(),
            ),
        )
