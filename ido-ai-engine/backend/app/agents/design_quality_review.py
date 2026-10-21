"""Evidence-led optional design diagnosis within the existing vision request and response DTO."""

from pydantic import JsonValue

from app.composition.zones import AreaZone
from app.schemas.composition import CompositionInput, CompositionReceipt
from app.schemas.creative import DesignBrief

_DIMENSIONS = (
    (
        "composition",
        "构图",
        "Observe spacing, balance and relationships inside the requested design boundary. "
        "Describe a visible placement or spacing example before suggesting any adjustment.",
    ),
    (
        "focal_hierarchy",
        "焦点层次",
        "Observe how subject, exact text and secondary elements lead attention at the displayed "
        "size. Identify a visible competing or supporting element; do not invent a focal subject.",
    ),
    (
        "palette",
        "配色",
        "Observe visible contrast and relationships among the requested colours and source "
        "material. Link advice to a specific visible colour relationship, within process limits.",
    ),
    (
        "detail_density",
        "细节密度与克制",
        "Observe whether local detail and repetition remain legible at the supplied placement "
        "size. Restraint means intentional organisation, not mandatory simplification "
        "or emptiness.",
    ),
    (
        "product_fit",
        "产品适配",
        "Observe the motif's relationship to the visible product surface and declared boundaries. "
        "Use the category and process context; do not infer hidden geometry "
        "or physical test results.",
    ),
)

_CATEGORIES = {
    "phone_case": "phone_case",
    "手机壳": "phone_case",
    "keycap": "keycap",
    "single_keycap": "keycap",
    "单颗键帽": "keycap",
    "键帽": "keycap",
    "earbud_case": "earbud_case",
    "耳机保护壳": "earbud_case",
    "耳机壳": "earbud_case",
}
_CATEGORY_CONTEXT = {
    "phone_case": (
        "Observe the requested case surface and visible camera/opening boundaries. Preserve the "
        "store phone/case identity; do not move artwork onto phone glass or demand extra views."
    ),
    "keycap": (
        "Observe legibility on this keycap's visible small surface and exact requested legend. "
        "A single measured keycap zone does not request a full keyboard or matching keycap set."
    ),
    "earbud_case": (
        "Observe the protective shell surface near any visible lid split, hinge and port. "
        "Preserve the store case and shell; do not invent extra lids, earbuds or unseen open views."
    ),
    "generic": (
        "Observe only the supplied product and requested surface. Do not infer phone, keycap or "
        "earbud-case geometry from a generic word such as case or shell."
    ),
}
_PROCESS_CONTEXT = {
    "UV 打印": (
        "Opaque surface ink can retain full-colour detail without fabric weave or cloth warping. "
        "Observe source lighting; do not require a textile appearance."
    ),
    "热升华": (
        "Dye colour is influenced by the photographed substrate and its light; no opaque white "
        "underbase is promised. Distinguish material influence from missing requested elements."
    ),
    "丝网印刷": (
        "Use the declared ink-colour limit and visible printed shapes. Do not impose fabric weave "
        "or recolour a design for polish; visible lighting shades are not automatically extra inks."
    ),
    "烫金": (
        "One supplied foil colour may vary in highlights and reflection. Do not demand several "
        "ink colours or turn a requested coloured foil into an invented gold fill."
    ),
    "激光雕刻图案": (
        "The single-colour motif is an engraving mask, not a requested material ink colour. "
        "The preview follows the photographed substrate; do not demand gold or the mask's RGB hue."
    ),
    "激光刻字": (
        "Judge exact text and visible grooves on the declared band or plate. Material colour "
        "comes from the store photo, not a coloured printed text fill."
    ),
    "电脑刺绣": "Observe thread-colour areas and stitches within the declared thread-colour limit.",
    "贴片刺绣": "Observe patch/thread-colour areas within the declared thread-colour limit.",
}


def design_quality_context(
    brief: DesignBrief,
    composition: CompositionInput | None,
    receipt: CompositionReceipt | None = None,
) -> dict[str, JsonValue]:
    """Describe what may be diagnosed, without adding a model call, score or delivery gate."""
    category = _CATEGORIES.get((brief.product_type or "").strip().casefold(), "generic")
    context: dict[str, JsonValue] = {
        "purpose": "Optional visible design-quality diagnosis; no new acceptance threshold.",
        "dimensions": [
            {"id": key, "label": label, "observe": observe} for key, label, observe in _DIMENSIONS
        ],
        "reporting_policy": (
            "Consider all five dimensions. Put concise visible evidence in the existing strengths "
            "or rationale fields. Where useful, pair a specific observation with an optional "
            "action in recommendations, using the readable dimension label. If a dimension cannot "
            "be observed, state that limitation in rationale; do not invent evidence or scores. "
            "Do not add response fields or per-dimension scores. Missing optional diagnosis is "
            "not a hard failure. Quality advice must not populate missing_requirements/violations "
            "or lower hard identity, structure, intent or manufacturing evidence merely for taste. "
            "Only actual hard failures may drive automatic repair; recommendations never do."
        ),
        "user_priority": (
            "Original request, exact text, theme, palette, placement and size take priority. "
            "Respect explicitly complex, colourful, asymmetric/off-centre, repeated or dense "
            "designs. Do not enforce minimalism, symmetry, fewer colours, generic luxury styling "
            "or removal of requested detail. Make optional improvements within those choices. "
            "Hard text, structure, process and explicit-user-constraint rules remain unchanged."
        ),
        "verification_limit": (
            "This image supports visual appearance observations only. Never claim physical "
            "production, colour matching, durability, adhesion, laser depth, manufacturing tests "
            "or real-device acceptance from pixels or the declared process."
        ),
        "category": category,
        "category_observation": _CATEGORY_CONTEXT[category],
        "scope": (
            "Review the requested visible design source, preserving its explicit output scope "
            "and existing hard evidence requirements."
        ),
    }
    if composition is None:
        return context
    zone = composition.zone
    context["scope"] = (
        "ONE design in ONE store-measured zone on the unchanged store photo. Diagnose this "
        "motif or text within that zone only, not a whole-product redesign. Do not request "
        "all-over coverage, a complete keyboard/set, extra panels or views, a different motif "
        "size/position, or a product-native mechanism for an intentionally standalone motif."
    )
    context["zone_limits"] = zone.model_dump(mode="json", exclude={"max_colors"})
    context["size_policy"] = (
        "zone_limits describes store configuration and maximum area, not actual artwork size. "
        "requested_width_cm is a request before fitting. placement, when present, records "
        "deterministic composition geometry, not physical measurements inferred from this image. "
        "Placement width/height are the fitted motif dimensions before rotation; changed_box is "
        "the affected pixel rectangle, including any shadow, not the same physical-size measure. "
        "Zone and changed_box pixel coordinates belong to the original store photo. The review "
        "image may be resized by capture; do not treat preview pixels as centimetres or compare "
        "unscaled source coordinates directly to preview pixels to invent boundary violations."
    )
    context["process"] = composition.process
    context["process_observation"] = _PROCESS_CONTEXT.get(
        composition.process,
        "Observe the requested printed design under source lighting without inventing "
        "material tests.",
    )
    if composition.process in {"UV 打印", "热升华"}:
        context["color_policy"] = (
            "Full-colour design; no configured ink-colour cap for this process."
        )
    if isinstance(zone, AreaZone):
        if composition.process in {"电脑刺绣", "贴片刺绣", "丝网印刷"}:
            context["color_limit"] = zone.max_colors
        elif composition.process in {"烫金", "激光雕刻图案"}:
            context["color_limit"] = 1
    design = composition.text or composition.artwork
    if design is not None and design.width_cm is not None:
        context["requested_width_cm"] = design.width_cm
    if composition.text is not None:
        context["exact_text"] = composition.text.model_dump(mode="json")
    elif composition.lettering is not None:
        context["exact_text"] = composition.lettering.model_dump(mode="json")
    if receipt is not None:
        context["placement"] = {
            "width_cm": receipt.width_cm,
            "height_cm": receipt.height_cm,
            "changed_box_px": list(receipt.changed_box),
        }
    return context
