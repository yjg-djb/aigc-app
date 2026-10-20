from datetime import UTC, datetime
from enum import StrEnum
from hashlib import sha256
from typing import Annotated, Any, Literal, Self
from uuid import UUID, uuid4

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    SerializerFunctionWrapHandler,
    model_serializer,
    model_validator,
)

from app.schemas.composition import CompositionInput, CompositionReceipt
from app.schemas.creative import DesignBrief

MAX_INLINE_IMAGE_REFERENCE_LENGTH = 16_800_000
ImageReference = Annotated[
    str,
    Field(min_length=1, max_length=MAX_INLINE_IMAGE_REFERENCE_LENGTH),
]


class GenerationStatus(StrEnum):
    QUEUED = "queued"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"


class ImagePrompt(BaseModel):
    model_config = ConfigDict(extra="forbid")

    prompt: str
    negative_prompt: str
    parameters: dict[str, str | int | float | bool] = Field(default_factory=dict)


class ImageAsset(BaseModel):
    model_config = ConfigDict(extra="forbid")

    asset_id: UUID = Field(default_factory=uuid4)
    url: str = Field(min_length=1, max_length=MAX_INLINE_IMAGE_REFERENCE_LENGTH)
    mime_type: str = "image/png"
    width: int | None = Field(default=None, gt=0)
    height: int | None = Field(default=None, gt=0)
    seed: int | None = Field(default=None, ge=0)
    provider: str
    model: str
    content_sha256: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")
    byte_length: int | None = Field(default=None, ge=1, le=8 * 1024 * 1024)


class ImageQualityReport(BaseModel):
    model_config = ConfigDict(extra="forbid")

    passed: bool
    score: float = Field(ge=0, le=1)
    checks: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)


class VisualDesignReview(BaseModel):
    """Model-based review of the pixels, separate from prompt/asset validation."""

    model_config = ConfigDict(extra="forbid")

    reviewed: bool
    passed: bool
    score: float = Field(ge=0, le=1)
    core_intent_preserved: bool
    product_structure_valid: bool
    aesthetic_coherence: float = Field(ge=0, le=1)
    hard_constraints_satisfied: bool = False
    concept_translation_valid: bool = False
    literal_resemblance_score: float = Field(default=1, ge=0, le=1)
    semantic_evidence_visible: bool = True
    creative_mechanism_visible: bool = True
    product_native_integration_score: float = Field(default=1, ge=0, le=1)
    novelty_coherence_score: float = Field(default=1, ge=0, le=1)
    interaction_states_valid: bool = True
    manufacturing_plausible: bool = False
    user_intent_score: float = Field(default=0, ge=0, le=1)
    category_fit_score: float = Field(default=0, ge=0, le=1)
    missing_requirements: list[str] = Field(default_factory=list, max_length=30)
    unverified_details: list[str] = Field(default_factory=list, max_length=30)
    violations: list[str] = Field(default_factory=list, max_length=30)
    strengths: list[str] = Field(default_factory=list, max_length=20)
    recommendations: list[str] = Field(default_factory=list, max_length=20)
    rationale: str = Field(default="", max_length=2_000)
    provider: str | None = None
    model: str | None = None
    unavailable_reason: str | None = Field(default=None, max_length=500)


class ImageAgentInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    design_brief: DesignBrief
    prompt_id: UUID | None = None
    prompt_version: int | None = Field(default=None, ge=1)
    prompt_variables: dict[str, str | int | float | bool] = Field(default_factory=dict)
    provider: str | None = None
    model: str | None = None
    count: int = Field(default=1, ge=1, le=4)
    width: int = Field(default=1024, ge=256, le=2048)
    height: int = Field(default=1024, ge=256, le=2048)
    max_auto_refine: int = Field(default=1, ge=0, le=2)
    reference_images: list[ImageReference] = Field(default_factory=list, max_length=4)
    # Composition-based creation: keep the store photo, design only the declared zone.
    composition: CompositionInput | None = None


DeviationNote = Annotated[str, Field(min_length=1, max_length=160)]
# A deviating result must still be close: below this the review says the request was not met.
DEVIATION_MIN_INTENT = 0.5
# Findings about exact text (engraving, lettering) block: that text is a production instruction.
TEXT_ACCURACY_TERMS = ("刻字", "文字", "字母", "字样", "拼写", "engrav", "letter", "text")


class ImageAssetReview(BaseModel):
    """One asset's review, with separate reference and optional pixel digests.

    ``delivery`` records the decision for an asset whose review did not pass: it may still be
    delivered, with the review's own findings as ``deviations``, when nothing blocks it
    (2026-10-20: an all-or-nothing review left 4 of 7 creations with no result). The review
    itself is never rewritten to passed.
    """

    model_config = ConfigDict(extra="forbid")

    review_id: UUID = Field(default_factory=uuid4)
    asset_id: UUID
    reference_sha256: str = Field(pattern=r"^[a-f0-9]{64}$")
    content_sha256: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")
    generation_variant: str
    quality: ImageQualityReport
    visual_review: VisualDesignReview
    delivery: Literal["accepted_with_deviations"] | None = None
    deviations: list[DeviationNote] = Field(default_factory=list, max_length=3)

    @property
    def review_passed(self) -> bool:
        return self.quality.passed and self.visual_review.reviewed and self.visual_review.passed

    @property
    def blocking_reasons(self) -> list[str]:
        """What no delivery may carry: unusable, unreviewed, broken, unproducible, far off, text."""
        visual = self.visual_review
        findings = " ".join([*visual.missing_requirements, *visual.violations]).casefold()
        checks = (
            (self.quality.passed, "quality"),
            (visual.reviewed, "unreviewed"),
            (visual.product_structure_valid, "structure"),
            (visual.manufacturing_plausible, "manufacturing"),
            (visual.user_intent_score >= DEVIATION_MIN_INTENT, "intent"),
            (not any(term in findings for term in TEXT_ACCURACY_TERMS), "lettering"),
        )
        return [reason for ok, reason in checks if not ok]

    @property
    def deliverable(self) -> bool:
        return self.review_passed or (
            self.delivery == "accepted_with_deviations" and not self.blocking_reasons
        )

    def rank(self) -> tuple[bool, bool, float, float]:
        """Candidate order: a passed review, then nothing blocking, then intent, then score."""
        visual = self.visual_review
        return (
            self.review_passed,
            not self.blocking_reasons,
            visual.user_intent_score,
            visual.score,
        )

    def decided(self) -> "ImageAssetReview":
        """With its delivery decision: kept when passed or blocked, else accepted as deviating."""
        if self.review_passed or self.blocking_reasons:
            return self
        findings = [*self.visual_review.missing_requirements, *self.visual_review.violations]
        notes = [item.strip()[:160] for item in dict.fromkeys(findings) if item.strip()][:3]
        return self.model_copy(update={"delivery": "accepted_with_deviations", "deviations": notes})

    @model_serializer(mode="wrap")
    def _omit_absent_delivery(self, handler: SerializerFunctionWrapHandler) -> dict[str, Any]:
        # Reviews without a deviation decision stay readable by the previous schema (rollback).
        data: dict[str, Any] = handler(self)
        if data.get("delivery") is None:
            data.pop("delivery", None)
            data.pop("deviations", None)
        return data

    @model_validator(mode="after")
    def deviations_only_when_accepted(self) -> Self:
        if self.delivery is None and self.deviations:
            raise ValueError("deviations require a deviation delivery decision")
        if self.delivery is not None and (self.review_passed or self.blocking_reasons):
            raise ValueError("a deviation delivery needs an unpassed review with nothing blocking")
        return self


class ImageAgentOutput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    prompt: ImagePrompt
    images: list[ImageAsset]
    quality: ImageQualityReport
    visual_review: VisualDesignReview
    auto_refine_count: int = Field(default=0, ge=0, le=2)
    asset_reviews: list[ImageAssetReview] = Field(default_factory=list, max_length=4)
    composition: CompositionReceipt | None = None

    @model_serializer(mode="wrap")
    def _omit_absent_composition(self, handler: SerializerFunctionWrapHandler) -> dict[str, Any]:
        # Results without composition stay readable by the previous output schema (rollback safety).
        data: dict[str, Any] = handler(self)
        if data.get("composition") is None:
            data.pop("composition", None)
        return data

    @model_validator(mode="after")
    def bind_asset_reviews(self) -> Self:
        if self.asset_reviews:
            ids = [asset.asset_id for asset in self.images]
            if len(set(ids)) != len(ids) or len(self.asset_reviews) != len(ids):
                raise ValueError("asset review coverage mismatch")
            if len({item.review_id for item in self.asset_reviews}) != len(ids):
                raise ValueError("asset review IDs must be unique")
            for asset, review in zip(self.images, self.asset_reviews, strict=True):
                if review.content_sha256 != asset.content_sha256 or (
                    (asset.content_sha256 is None) != (asset.byte_length is None)
                ):
                    raise ValueError("reviewed pixel binding mismatch")
                if (
                    review.asset_id != asset.asset_id
                    or review.reference_sha256 != sha256(asset.url.encode("utf-8")).hexdigest()
                ):
                    raise ValueError("asset review binding mismatch")
        return self


class CreateImageGenerationRequest(ImageAgentInput):
    project_id: UUID
    user_id: UUID


class ImageGenerationTask(BaseModel):
    model_config = ConfigDict(extra="forbid")

    task_id: UUID = Field(default_factory=uuid4)
    status: GenerationStatus = GenerationStatus.QUEUED
    request: CreateImageGenerationRequest
    result: ImageAgentOutput | None = None
    error: str | None = None
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
