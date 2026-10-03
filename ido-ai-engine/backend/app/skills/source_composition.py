"""Source-image composition scope; persisted category contracts remain lossless."""

from typing import Any

from app.schemas.creative import DesignBrief, InterpretationMode

TEMPLATE_EDIT_SOURCE_COMPOSITION = (
    "CURRENT SOURCE COMPOSITION: this is an edit of an existing product reference. "
    "The default is one clear image/composition, not an automatic multi-view design board. "
    "One image does not mean one item: retain the complete product, pair or set and its exact "
    "item count. Preserve the source product identity, dimensions, structure and every "
    "unchanged detail; make the requested edit and exact lettering clearly visible. A camera "
    "adjustment is allowed when necessary to show the requested edit. "
    "EXPLICIT COMPOSITION PRIORITY: follow the complete original request and current revision "
    "if they explicitly ask for multiple angles, front/back or inner/outer views, a design "
    "board, an inside/open view, a detail panel or a worn presentation. Those requested views "
    "take priority over the single-composition default. Do not infer extra views or worn "
    "poses from category catalogues, design suggestions or later production handoff needs. "
    "If multiple views are requested or actually present, every view must preserve the same "
    "product identity, proportions, structure, item count and requested lettering; visible "
    "cross-view differences are still violations."
)


def is_template_source_edit(brief: DesignBrief) -> bool:
    """Use the same lossless brief predicate for generation and review, never a noun regex."""
    if (
        not brief.reference_urls
        or brief.interpretation_policy is None
        or brief.interpretation_policy.mode
        not in {InterpretationMode.DIRECT, InterpretationMode.STANDARD}
        or (brief.creative_mechanism_plan and brief.creative_mechanism_plan.enabled)
        or (brief.concept_graph and brief.concept_graph.enabled)
        or (brief.semantic_mapping and brief.semantic_mapping.enabled)
        or (
            brief.creative_expression_policy
            and brief.creative_expression_policy.mode.value == "inventive"
        )
    ):
        return False
    capability = brief.category_capability
    # These existing source protocols carry topology/state evidence. Their
    # verification views are not interchangeable with a general category gallery.
    return not (
        capability
        and (
            capability.subcategory in {"phone_case", "earbud_case"}
            or capability.family == "vehicle_wrap"
        )
    )


def source_review_context(brief: DesignBrief) -> dict[str, Any]:
    """Project only this request's review context; never mutate the stored brief."""
    fingerprint = (
        brief.identity_fingerprint.model_dump(mode="json") if brief.identity_fingerprint else {}
    )
    capability = (
        brief.category_capability.model_dump(mode="json") if brief.category_capability else {}
    )
    context: dict[str, Any] = {
        "identity_fingerprint": fingerprint,
        "category_capability": capability,
    }
    if not is_template_source_edit(brief):
        return context
    context["source_composition_policy"] = TEMPLATE_EDIT_SOURCE_COMPOSITION
    # These lists are category defaults for later design/presentation/production
    # stages. Explicit user views stay in the complete request and requirements.
    fingerprint.pop("required_views", None)
    contract = capability.get("professional_contract", {})
    contract.get("visual_identity", {}).pop("required_views", None)
    contract.get("production", {}).pop("handoff_artifacts", None)
    contract.get("creative_affordance", {}).pop("required_state_views", None)
    return context
