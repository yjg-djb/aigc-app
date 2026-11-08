from datetime import UTC, datetime
from enum import StrEnum
from typing import Any, Literal, Self
from uuid import UUID, uuid4

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    SerializerFunctionWrapHandler,
    model_serializer,
    model_validator,
)

from app.schemas.creative import DesignBrief
from app.schemas.image_generation import MAX_INLINE_IMAGE_REFERENCE_LENGTH
from app.schemas.try_on_review import TryOnVisualReview
from app.schemas.wearable_display import WearableDisplayInput
from app.schemas.wearable_review import WearableViewReview, wearable_review_violations


class PresentationStatus(StrEnum):
    QUEUED = "queued"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"


class PresentationAssetKind(StrEnum):
    DESIGN_IMAGE = "design_image"
    MODEL_DISPLAY = "model_display"
    SCENE = "scene"
    POSTER = "poster"


class PresentationCompletionState(StrEnum):
    COMPLETE = "complete"
    PARTIAL = "partial"


class DesignAssetInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    url: str = Field(min_length=1, max_length=MAX_INLINE_IMAGE_REFERENCE_LENGTH)
    mime_type: str = "image/png"
    description: str | None = Field(default=None, max_length=1_000)


class TryOnPersonInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    asset: DesignAssetInput
    content_sha256: str = Field(pattern=r"^[a-f0-9]{64}$")


class TryOnGarmentInput(TryOnPersonInput):
    item_id: UUID
    slot: Literal["top", "bottom", "outerwear", "one_piece", "outerwear_bottom"]
    design_brief: DesignBrief | None = None


class VehicleTransferInput(BaseModel):
    """Server-authorized target vehicle; never interpreted as a person reference."""

    model_config = ConfigDict(extra="forbid")

    contract_version: Literal["vehicle_transfer_v1"]
    asset: DesignAssetInput
    content_sha256: str = Field(pattern=r"^[a-f0-9]{64}$")


class VehicleCatalogFilmInput(BaseModel):
    """Independently authorized body-film image from a product catalog."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    contract_version: Literal["vehicle_catalog_film_v1"]
    item_id: UUID
    image: DesignAssetInput
    content_sha256: str = Field(pattern=r"^[a-f0-9]{64}$")


class TryOnInput(BaseModel):
    """Only server-resolved references enter this contract; provenance is not authorization."""

    model_config = ConfigDict(extra="forbid")

    contract_version: Literal["try_on_v1", "try_on_v2"] = "try_on_v1"
    person: TryOnPersonInput
    garments: list[TryOnGarmentInput] = Field(min_length=1, max_length=3)

    @model_validator(mode="after")
    def unique_items_and_compatible_slots(self) -> Self:
        slots = [item.slot for item in self.garments]
        if len(set(slots)) != len(slots) or len({x.item_id for x in self.garments}) != len(slots):
            raise ValueError("try_on requires unique item IDs and garment slots")
        if "one_piece" in slots and {"top", "bottom"}.intersection(slots):
            raise ValueError("one_piece cannot be combined with top or bottom")
        if "outerwear_bottom" in slots:
            if self.contract_version != "try_on_v2":
                raise ValueError("two-piece references require try_on_v2")
            if {"outerwear", "bottom", "one_piece"}.intersection(slots):
                raise ValueError("two-piece outerwear and bottom cannot overlap another item")
        return self


class PresentationOptions(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    generate_model_display: bool = True
    generate_scene: bool = True
    generate_poster: bool = True
    auto_select_outputs: bool = True
    model_reference_url: str | None = Field(
        default=None, max_length=MAX_INLINE_IMAGE_REFERENCE_LENGTH
    )
    scene_description: str = Field(default="premium commercial environment", max_length=1_000)
    headline: str = Field(default="Designed by imagination", max_length=160)
    call_to_action: str = Field(default="Discover the concept", max_length=160)
    max_auto_refine: int = Field(default=1, ge=0, le=2)

    @model_validator(mode="after")
    def require_output(self) -> Self:
        if not self.auto_select_outputs and not any(
            (self.generate_model_display, self.generate_scene, self.generate_poster)
        ):
            raise ValueError("At least one presentation output must be enabled")
        return self


class PresentationPrompt(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: PresentationAssetKind
    prompt: str
    negative_prompt: str
    reference_urls: list[str] = Field(default_factory=list)
    width: int = Field(default=1024, gt=0)
    height: int = Field(default=1024, gt=0)


class PresentationPlan(BaseModel):
    """Server-selected display package; users never need to choose a mode."""

    model_config = ConfigDict(extra="forbid")

    product_family: str = Field(min_length=1, max_length=120)
    subcategory: str | None = Field(default=None, max_length=120)
    specialist_profile_id: str | None = Field(default=None, max_length=180)
    output_kinds: list[PresentationAssetKind] = Field(min_length=1, max_length=3)
    primary_kind: PresentationAssetKind
    required_views: list[str] = Field(default_factory=list, max_length=12)
    protected_zones: list[str] = Field(default_factory=list, max_length=30)
    min_product_fidelity: float = Field(default=0.80, ge=0, le=1)
    scene_direction: str = Field(min_length=1, max_length=1_000)
    model_display_direction: str = Field(min_length=1, max_length=1_000)
    poster_direction: str = Field(min_length=1, max_length=1_000)
    fidelity_rules: list[str] = Field(min_length=1, max_length=20)

    @model_validator(mode="after")
    def validate_primary_kind(self) -> Self:
        if self.primary_kind not in self.output_kinds:
            raise ValueError("primary_kind must be included in output_kinds")
        if len(set(self.output_kinds)) != len(self.output_kinds):
            raise ValueError("output_kinds must be unique")
        return self


class PresentationAsset(BaseModel):
    model_config = ConfigDict(extra="forbid")

    asset_id: UUID = Field(default_factory=uuid4)
    kind: PresentationAssetKind
    url: str
    mime_type: str = "image/png"
    width: int | None = Field(default=None, gt=0)
    height: int | None = Field(default=None, gt=0)
    provider: str
    model: str
    content_sha256: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")
    byte_length: int | None = Field(default=None, ge=1, le=8 * 1024 * 1024)


# Fixed vocabulary of failed review checks. Diagnostics keep only these codes, never
# reviewer prose, prompts or image references.
PresentationFailedCheck = Literal[
    "review_unavailable",
    "product_fidelity",
    "presentation_intent",
    "scene_compliance",
    "core_design",
    "product_structure",
    "missing_requirements",
    "violations",
    "person_identity",
    "person_count",
    "person_reference_insufficient",
    "try_on_outfit",
    "wearable_outfit",
    "wearable_reference_insufficient",
]
# A person photo that cannot evidence the selected person is not repaired by drawing again.
UNREPAIRABLE_PRESENTATION_CHECKS: frozenset[str] = frozenset({
    "person_reference_insufficient", "wearable_reference_insufficient"
})


class VehicleTransferReview(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    same_vehicle: bool
    vehicle_reference_sufficient: bool
    film_design_preserved: bool
    film_placement_valid: bool


class PresentationAssetReview(BaseModel):
    model_config = ConfigDict(extra="forbid")

    asset_id: UUID
    review_id: UUID = Field(default_factory=uuid4)
    reference_sha256: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")
    content_sha256: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")
    kind: PresentationAssetKind
    reviewed: bool
    passed: bool
    score: float = Field(ge=0, le=1)
    core_design_preserved: bool
    product_structure_valid: bool
    aesthetic_coherence: float = Field(ge=0, le=1)
    presentation_intent_satisfied: bool = False
    scene_compliance_score: float = Field(default=0, ge=0, le=1)
    product_fidelity_score: float = Field(default=0, ge=0, le=1)
    missing_requirements: list[str] = Field(default_factory=list, max_length=30)
    violations: list[str] = Field(default_factory=list, max_length=30)
    recommendations: list[str] = Field(default_factory=list, max_length=20)
    rationale: str = Field(default="", max_length=2_000)
    provider: str | None = None
    model: str | None = None
    unavailable_reason: str | None = Field(default=None, max_length=500)
    auto_refine_count: int = Field(default=0, ge=0, le=2)
    try_on: TryOnVisualReview | None = None
    vehicle_transfer: VehicleTransferReview | None = None
    wearable: WearableViewReview | None = None
    failed_checks: list[PresentationFailedCheck] = Field(default_factory=list, max_length=12)

    @model_serializer(mode="wrap")
    def omit_legacy_try_on(self, handler: SerializerFunctionWrapHandler) -> dict[str, Any]:
        value: dict[str, Any] = handler(self)
        if self.try_on is None:
            value.pop("try_on", None)
        if self.vehicle_transfer is None:
            value.pop("vehicle_transfer", None)
        if self.wearable is None:
            value.pop("wearable", None)
        # Passing reviews serialize exactly as before; only failures carry the codes.
        if not self.failed_checks:
            value.pop("failed_checks", None)
        return value


class PresentationAssetFailure(BaseModel):
    """One omitted output. Failed images are never mixed into deliverable assets."""

    model_config = ConfigDict(extra="forbid")

    kind: PresentationAssetKind
    stage: str = Field(pattern="^(generation|review)$")
    reason: str = Field(min_length=1, max_length=500)
    attempts: int = Field(ge=1, le=3)


class LayoutSlot(BaseModel):
    model_config = ConfigDict(extra="forbid")

    role: str
    asset_id: UUID
    order: int = Field(ge=0)


class CommercialLayout(BaseModel):
    model_config = ConfigDict(extra="forbid")

    headline: str
    call_to_action: str
    aspect_ratio: str
    slots: list[LayoutSlot]


class PresentationDecisionSummary(BaseModel):
    model_config = ConfigDict(extra="forbid")

    primary_asset_id: UUID
    supporting_asset_ids: list[UUID] = Field(default_factory=list, max_length=2)
    rationale: str = Field(min_length=1, max_length=1_000)
    user_notice: str = Field(min_length=1, max_length=500)


class PresentationAgentInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    design_asset: DesignAssetInput | None = None
    design_brief: DesignBrief | None = None
    try_on: TryOnInput | None = None
    vehicle_transfer: VehicleTransferInput | None = None
    vehicle_catalog_film: VehicleCatalogFilmInput | None = None
    wearable: WearableDisplayInput | None = None
    options: PresentationOptions = Field(default_factory=PresentationOptions)
    provider: str | None = None
    model: str | None = None

    @model_validator(mode="after")
    def require_one_source(self) -> Self:
        if self.vehicle_catalog_film is not None:
            if (self.wearable is not None or self.try_on is not None
                or self.design_asset is not None or self.design_brief is not None
                or self.vehicle_transfer is None):
                raise ValueError("catalog film requires one product image and one selected vehicle")
        elif self.wearable is not None:
            if (self.try_on is not None or self.vehicle_transfer is not None
                or self.design_asset is not None or self.design_brief is not None
                or self.options.model_reference_url is not None):
                raise ValueError("wearable references are the only presentation source")
        elif self.try_on is None:
            if self.design_asset is None:
                raise ValueError("presentation requires a design_asset or try_on")
        elif self.design_asset is not None or self.design_brief is not None:
            raise ValueError("try_on and legacy design source are mutually exclusive")
        elif self.options.model_reference_url is not None:
            raise ValueError("try_on person is the only person reference")
        if self.vehicle_transfer is not None:
            capability = self.design_brief.category_capability if self.design_brief else None
            if (
                self.try_on is not None
                or (self.vehicle_catalog_film is None and (
                    not capability or capability.family != "vehicle_wrap"
                    or capability.subcategory not in {"body_wrap", "window_film"}))
                or self.options.auto_select_outputs
                or not self.options.generate_scene
                or self.options.generate_model_display
                or self.options.generate_poster
                or self.options.model_reference_url is not None
            ):
                raise ValueError("vehicle transfer requires one verified vehicle-wrap scene")
        return self

    @property
    def source_asset(self) -> DesignAssetInput:
        if self.vehicle_catalog_film is not None:
            return self.vehicle_catalog_film.image
        if self.wearable is not None:
            image = self.wearable.items[0].image
            return DesignAssetInput(url=image.url, mime_type=image.mime_type)
        if self.try_on is not None:
            return self.try_on.garments[0].asset
        assert self.design_asset is not None
        return self.design_asset

    @property
    def source_brief(self) -> DesignBrief | None:
        if self.wearable is not None:
            return None
        return self.try_on.garments[0].design_brief if self.try_on else self.design_brief

    @model_serializer(mode="wrap")
    def omit_legacy_try_on(self, handler: SerializerFunctionWrapHandler) -> dict[str, Any]:
        value: dict[str, Any] = handler(self)
        if self.try_on is None:
            value.pop("try_on", None)
        if self.vehicle_transfer is None:
            value.pop("vehicle_transfer", None)
        if self.vehicle_catalog_film is None:
            value.pop("vehicle_catalog_film", None)
        if self.wearable is None:
            value.pop("wearable", None)
        return value


class PresentationAgentOutput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source: DesignAssetInput
    try_on: TryOnInput | None = None
    wearable: WearableDisplayInput | None = None
    vehicle_catalog_film: VehicleCatalogFilmInput | None = None
    vehicle_transfer: VehicleTransferInput | None = None
    plan: PresentationPlan
    completion_state: PresentationCompletionState
    generated_assets: list[PresentationAsset]
    reviews: list[PresentationAssetReview]
    failed_assets: list[PresentationAssetFailure] = Field(default_factory=list)
    layout: CommercialLayout
    decision: PresentationDecisionSummary
    warnings: list[str] = Field(default_factory=list)

    @model_validator(mode="after")
    def require_complete_try_on(self) -> Self:
        if self.vehicle_catalog_film is not None:
            if (self.vehicle_transfer is None or self.try_on is not None or self.wearable is not None
                or self.source != self.vehicle_catalog_film.image
                or self.plan.product_family != "vehicle_wrap" or self.plan.subcategory != "body_wrap"
                or self.plan.output_kinds != [PresentationAssetKind.SCENE]
                or self.plan.primary_kind != PresentationAssetKind.SCENE
                or self.completion_state != PresentationCompletionState.COMPLETE or self.failed_assets
                or len(self.generated_assets) != 1 or len(self.reviews) != 1):
                raise ValueError("catalog film requires one complete vehicle scene")
            asset, review = self.generated_assets[0], self.reviews[0]
            proof = review.vehicle_transfer
            if (asset.kind != PresentationAssetKind.SCENE or review.kind != asset.kind
                or review.asset_id != asset.asset_id or not review.reviewed or not review.passed
                or proof is None or not all((proof.same_vehicle, proof.vehicle_reference_sufficient,
                                             proof.film_design_preserved, proof.film_placement_valid))):
                raise ValueError("catalog film requires complete vehicle and film evidence")
            return self
        if self.vehicle_transfer is not None:
            raise ValueError("catalog output must bind film and vehicle together")
        if self.wearable is not None:
            if (self.try_on is not None
                or self.source.url != self.wearable.items[0].image.url
                or self.source.mime_type != self.wearable.items[0].image.mime_type
                or self.plan.output_kinds != [PresentationAssetKind.MODEL_DISPLAY]
                or self.plan.primary_kind != PresentationAssetKind.MODEL_DISPLAY
                or self.completion_state != PresentationCompletionState.COMPLETE
                or self.failed_assets
                or len(self.generated_assets) != 1 or len(self.reviews) != 1):
                raise ValueError("wearable requires one complete model display")
            asset, review = self.generated_assets[0], self.reviews[0]
            if (asset.kind != PresentationAssetKind.MODEL_DISPLAY or review.kind != asset.kind
                or review.asset_id != asset.asset_id or not review.reviewed or not review.passed
                or review.wearable is None
                or wearable_review_violations(
                    self.wearable, review.wearable, self.plan.min_product_fidelity
                )):
                raise ValueError("wearable requires complete matching review evidence")
            return self
        if self.try_on is None:
            return self
        if (
            self.source != self.try_on.garments[0].asset
            or self.plan.output_kinds != [PresentationAssetKind.MODEL_DISPLAY]
            or self.plan.primary_kind != PresentationAssetKind.MODEL_DISPLAY
            or self.completion_state != PresentationCompletionState.COMPLETE
            or self.failed_assets
            or len(self.generated_assets) != 1
            or len(self.reviews) != 1
        ):
            raise ValueError("try_on requires one complete model display, never a substitute")
        asset, review = self.generated_assets[0], self.reviews[0]
        if (
            asset.kind != PresentationAssetKind.MODEL_DISPLAY
            or review.kind != asset.kind
            or review.asset_id != asset.asset_id
            or not review.reviewed
            or not review.passed
            or review.try_on is None
        ):
            raise ValueError("try_on requires its matching passed outfit review")
        observed = review.try_on
        expected = {(str(x.item_id), x.slot) for x in self.try_on.garments}
        if (
            observed.person_count != 1
            or not observed.same_person
            or not observed.person_reference_sufficient
            or observed.person_consistency_score < self.plan.min_product_fidelity
            or len(observed.garments) != len(expected)
            or {(x.item_id, x.slot) for x in observed.garments} != expected
            or any(
                not x.present
                or not x.correct_slot
                or not x.sufficiently_visible
                or not x.design_preserved
                or x.fidelity_score < self.plan.min_product_fidelity
                for x in observed.garments
            )
        ):
            raise ValueError("try_on review must preserve the person and every selected garment")
        return self

    @model_serializer(mode="wrap")
    def omit_legacy_try_on(self, handler: SerializerFunctionWrapHandler) -> dict[str, Any]:
        value: dict[str, Any] = handler(self)
        if self.try_on is None:
            value.pop("try_on", None)
        if self.wearable is None:
            value.pop("wearable", None)
        if self.vehicle_catalog_film is None:
            value.pop("vehicle_catalog_film", None)
        if self.vehicle_transfer is None:
            value.pop("vehicle_transfer", None)
        return value


class CreatePresentationRequest(PresentationAgentInput):
    project_id: UUID
    user_id: UUID


class PresentationTask(BaseModel):
    model_config = ConfigDict(extra="forbid")

    task_id: UUID = Field(default_factory=uuid4)
    task_version: int = Field(default=1, ge=1)
    status: PresentationStatus = PresentationStatus.QUEUED
    request: CreatePresentationRequest
    result: PresentationAgentOutput | None = None
    error: str | None = None
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
