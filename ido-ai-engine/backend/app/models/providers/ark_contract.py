"""Bounded Ark wire types; no generic forwarding of Agent parameters."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, JsonValue

from app.schemas.try_on_review import (
    TryOnComponentReview,
    TryOnGarmentReview,
    TryOnVisualReview,
)

Score = Annotated[float, Field(ge=0, le=1, allow_inf_nan=False)]
ReviewText = Annotated[str, Field(max_length=2000)]
ReviewList = Annotated[list[ReviewText], Field(max_length=30)]


class ImageParameters(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    count: Literal[1] = 1
    width: int = Field(ge=256, le=2048)
    height: int = Field(ge=256, le=2048)
    negative_prompt: str = Field(default="", max_length=50000)
    reference_images: list[str] = Field(default_factory=list, max_length=4)
    # Fixed legacy prompt hints have no Ark wire equivalents. Never forward them.
    steps: Literal[30] = 30
    guidance: float = Field(default=7.0, ge=7, le=7)
    draft: Literal[True] = True


class WearableImageParameters(ImageParameters):
    # Only the separately versioned policy may opt into additional references.
    reference_images: list[str] = Field(default_factory=list, max_length=7)


class VisionParameters(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    image_url: str
    requirements: dict[str, JsonValue]


class ArkReview(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    reviewed: bool
    passed: bool
    score: Score
    core_intent_preserved: bool
    product_structure_valid: bool
    aesthetic_coherence: Score
    hard_constraints_satisfied: bool
    concept_translation_valid: bool
    literal_resemblance_score: Score
    semantic_evidence_visible: bool
    creative_mechanism_visible: bool
    product_native_integration_score: Score
    novelty_coherence_score: Score
    interaction_states_valid: bool
    manufacturing_plausible: bool
    user_intent_score: Score
    category_fit_score: Score
    presentation_intent_satisfied: bool
    scene_compliance_score: Score
    product_fidelity_score: Score
    missing_requirements: ReviewList
    violations: ReviewList
    strengths: ReviewList
    recommendations: ReviewList
    rationale: ReviewText


class ArkTryOnReview(ArkReview):
    try_on: TryOnVisualReview


class StructuredGarmentReview(TryOnGarmentReview):
    # v3 receipts retain their original defaults. New structured responses must
    # supply the evidence explicitly, including an empty list for single pieces.
    components: list[TryOnComponentReview] = Field(max_length=2)


class StructuredTryOnVisualReview(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    person_count: int = Field(ge=0, le=20)
    same_person: bool
    person_reference_sufficient: bool
    person_consistency_score: Score
    head_fully_visible: bool
    feet_fully_visible: bool
    garments: list[StructuredGarmentReview] = Field(min_length=1, max_length=3)


class ArkStructuredTryOnReview(ArkReview):
    try_on: StructuredTryOnVisualReview


class ArkModelDisplayReview(ArkReview):
    """A selected person is an independent invariant from product fidelity."""

    same_person: bool
    person_reference_sufficient: bool
    person_count: int = Field(ge=0, le=100)
    person_consistency_score: Score


class ArkVehicleTransferReview(ArkReview):
    """A selected vehicle and a film source are independent review invariants."""

    same_vehicle: bool
    vehicle_reference_sufficient: bool
    film_design_preserved: bool
    film_placement_valid: bool


class ArkWearableItemEvidence(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    item_id: str = Field(
        pattern=r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$"
    )
    slot: Literal[
        "top", "bottom", "outerwear", "one_piece", "outerwear_bottom", "hand", "ear", "neck"
    ]
    present: bool
    correct_placement: bool
    evidence_sufficient: bool
    design_preserved: bool
    fidelity_score: Score


class ArkWearableViewEvidence(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    view: Literal["overall", "hand", "ear", "neck"]
    subject_evidence_sufficient: bool
    subject_consistent: bool
    anchor_evidence_sufficient: bool
    anchor_consistent: bool
    items: list[ArkWearableItemEvidence] = Field(min_length=1, max_length=6)


class ArkWearableReview(ArkReview):
    wearable: ArkWearableViewEvidence


class ArkDesignReview(ArkReview):
    """Record unobservable construction separately from a failed visible requirement."""

    unverified_details: ReviewList


class ImageWireItem(BaseModel):
    b64_json: str | None = None
    size: str = Field(pattern=r"^[1-9][0-9]{0,3}x[1-9][0-9]{0,3}$")
    url: str = Field(min_length=1, max_length=8192)
    error: JsonValue = None


class ImageUsage(BaseModel):
    generated_images: Literal[1]


class ImageWireResponse(BaseModel):
    model_config = ConfigDict(strict=True)
    model: str = Field(min_length=1, max_length=200)
    data: list[ImageWireItem] = Field(min_length=1, max_length=1)
    usage: ImageUsage
    error: JsonValue = None


class ChatMessage(BaseModel):
    role: Literal["assistant"]
    content: str = Field(min_length=2, max_length=100000)
    refusal: str | None = None
    tool_calls: list[JsonValue] | None = None


class ChatChoice(BaseModel):
    finish_reason: Literal["stop"]
    message: ChatMessage


class ChatUsage(BaseModel):
    model_config = ConfigDict(strict=True)
    prompt_tokens: int = Field(ge=0)
    completion_tokens: int = Field(ge=0)


class ChatWireResponse(BaseModel):
    id: str = Field(min_length=1, max_length=200)
    model: str = Field(min_length=1, max_length=200)
    choices: list[ChatChoice] = Field(min_length=1, max_length=1)
    usage: ChatUsage
    error: JsonValue = None
