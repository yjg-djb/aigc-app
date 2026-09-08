from __future__ import annotations

import hashlib
import json
from datetime import UTC, datetime
from enum import StrEnum
from typing import Literal, Self
from uuid import UUID, uuid4

from pydantic import BaseModel, ConfigDict, Field, HttpUrl, field_validator, model_validator

from app.schemas.creative import DesignBrief, ProductIdentityFingerprint

MOBILE_CONTRACT_VERSION = "1.0.0"


def _default_mobile_outputs() -> list[Literal["model_display", "scene", "poster"]]:
    return ["scene", "poster"]


def identity_fingerprint_sha256(fingerprint: ProductIdentityFingerprint) -> str:
    """Return the stable digest used to bind a confirmed design to display work."""

    canonical = json.dumps(
        fingerprint.model_dump(mode="json"),
        ensure_ascii=False,
        separators=(",", ":"),
        sort_keys=True,
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


class MobileAgentOperation(StrEnum):
    CREATE_DESIGN = "create_design"
    REVISE_DESIGN = "revise_design"
    CREATE_DISPLAY = "create_display"


class MobileTaskStatus(StrEnum):
    QUEUED = "queued"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    FAILED = "failed"
    CANCELLING = "cancelling"
    CANCELLED = "cancelled"


class MobileTaskStage(StrEnum):
    ACCEPTED = "accepted"
    UNDERSTANDING = "understanding"
    DESIGNING = "designing"
    DESIGN_RENDERING = "design_rendering"
    VISUAL_REVIEW = "visual_review"
    AWAITING_DESIGN_CONFIRMATION = "awaiting_design_confirmation"
    DISPLAY_PLANNING = "display_planning"
    DISPLAY_RENDERING = "display_rendering"
    DISPLAY_REVIEW = "display_review"
    FINALIZING = "finalizing"


class MobileErrorCode(StrEnum):
    INVALID_REQUEST = "INVALID_REQUEST"
    CAPABILITY_NOT_AVAILABLE = "CAPABILITY_NOT_AVAILABLE"
    REFERENCE_UNDERSTANDING_UNAVAILABLE = "REFERENCE_UNDERSTANDING_UNAVAILABLE"
    DESIGN_NOT_CONFIRMED = "DESIGN_NOT_CONFIRMED"
    IDENTITY_FINGERPRINT_MISSING = "IDENTITY_FINGERPRINT_MISSING"
    IDENTITY_FINGERPRINT_MISMATCH = "IDENTITY_FINGERPRINT_MISMATCH"
    ASSET_REFERENCE_INVALID = "ASSET_REFERENCE_INVALID"
    IDEMPOTENCY_CONFLICT = "IDEMPOTENCY_CONFLICT"
    TASK_NOT_FOUND = "TASK_NOT_FOUND"
    TASK_STATE_CONFLICT = "TASK_STATE_CONFLICT"
    QUOTA_EXCEEDED = "QUOTA_EXCEEDED"
    CREDIT_RESERVATION_FAILED = "CREDIT_RESERVATION_FAILED"
    PROVIDER_TIMEOUT = "PROVIDER_TIMEOUT"
    PROVIDER_FAILED = "PROVIDER_FAILED"
    QUALITY_GATE_FAILED = "QUALITY_GATE_FAILED"
    VISUAL_REVIEW_FAILED = "VISUAL_REVIEW_FAILED"
    PRESENTATION_FIDELITY_FAILED = "PRESENTATION_FIDELITY_FAILED"
    CANCEL_NOT_SUPPORTED = "CANCEL_NOT_SUPPORTED"
    INTERNAL_ERROR = "INTERNAL_ERROR"


class CapabilityLevel(StrEnum):
    CONCEPT_TEST = "concept_test"
    CLOSED_BETA = "closed_beta"
    APP_READY = "app_ready"


class ReferenceUnderstandingMode(StrEnum):
    PRESENCE_SIGNAL_ONLY = "presence_signal_only"
    PROVIDER_RENDER_PASSTHROUGH = "provider_render_passthrough"
    VERIFIED_SEMANTIC_VISION = "verified_semantic_vision"


class FeatureAvailability(StrEnum):
    ACTIVE = "active"
    CONTRACT_ONLY = "contract_only"
    UNAVAILABLE = "unavailable"


class BillingState(StrEnum):
    NOT_RESERVED = "not_reserved"
    RESERVED = "reserved"
    CAPTURED = "captured"
    RELEASED = "released"
    PARTIALLY_REFUNDED = "partially_refunded"


class HttpsAssetReference(BaseModel):
    """Mobile-visible asset handle. Inline data and plain HTTP are forbidden."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    asset_id: UUID = Field(default_factory=uuid4)
    url: HttpUrl
    mime_type: str = Field(pattern=r"^(image|video)/[a-zA-Z0-9.+-]+$")
    sha256: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")
    expires_at: datetime | None = None

    @field_validator("url")
    @classmethod
    def require_https(cls, value: HttpUrl) -> HttpUrl:
        if value.scheme != "https":
            raise ValueError("mobile asset references must use HTTPS")
        return value


class MobileReferenceImage(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    asset: HttpsAssetReference
    purpose: Literal["style", "form", "material", "layout", "identity"] = "style"
    user_annotation: str | None = Field(default=None, max_length=1_000)


class MobileCreativePayload(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    request_text: str = Field(min_length=1, max_length=5_000)
    product_type: str | None = Field(default=None, max_length=120)
    constraints: list[str] = Field(default_factory=list, max_length=30)
    reference_images: list[MobileReferenceImage] = Field(default_factory=list, max_length=4)
    source_task_id: UUID | None = None
    revision_instruction: str | None = Field(default=None, min_length=1, max_length=2_000)


class DesignConfirmationHandle(BaseModel):
    """Opaque public handle; the authoritative design record remains server-side."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    confirmation_id: UUID
    source_task_id: UUID
    source_task_version: int = Field(ge=1)
    identity_fingerprint_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")


class ConfirmedDesignRecord(BaseModel):
    """Internal record that DisplayAgent must resolve from a confirmation handle."""

    model_config = ConfigDict(extra="forbid")

    handle: DesignConfirmationHandle
    design_asset: HttpsAssetReference
    design_brief: DesignBrief
    identity_fingerprint: ProductIdentityFingerprint
    visual_review_passed: Literal[True] = True
    quality_gate_passed: Literal[True] = True
    confirmed_at: datetime = Field(default_factory=lambda: datetime.now(UTC))

    @model_validator(mode="after")
    def validate_identity_binding(self) -> Self:
        brief_fingerprint = self.design_brief.identity_fingerprint
        if brief_fingerprint is None:
            raise ValueError("confirmed design brief must include an identity fingerprint")
        if brief_fingerprint != self.identity_fingerprint:
            raise ValueError("confirmed design fingerprint differs from the design brief")
        digest = identity_fingerprint_sha256(self.identity_fingerprint)
        if digest != self.handle.identity_fingerprint_sha256:
            raise ValueError("confirmed design fingerprint digest mismatch")
        return self


class MobileDisplayPayload(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    confirmed_design: DesignConfirmationHandle
    requested_outputs: list[Literal["model_display", "scene", "poster"]] = Field(
        default_factory=_default_mobile_outputs, min_length=1, max_length=3
    )
    scene_hint: str | None = Field(default=None, max_length=1_000)
    headline: str | None = Field(default=None, max_length=160)


class MobileCreateTaskRequest(BaseModel):
    """Frozen consumer-facing request body; user identity is derived from auth."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    contract_version: Literal["1.0.0"] = "1.0.0"
    request_id: UUID = Field(default_factory=uuid4)
    project_id: UUID
    operation: MobileAgentOperation
    idempotency_key: str = Field(min_length=16, max_length=128, pattern=r"^[A-Za-z0-9._:-]+$")
    creative: MobileCreativePayload | None = None
    display: MobileDisplayPayload | None = None
    max_credit_authorization: int | None = Field(default=None, ge=0)

    @model_validator(mode="after")
    def require_operation_payload(self) -> Self:
        if self.operation in {
            MobileAgentOperation.CREATE_DESIGN,
            MobileAgentOperation.REVISE_DESIGN,
        }:
            if self.creative is None or self.display is not None:
                raise ValueError("design operations require only the creative payload")
            if (
                self.operation is MobileAgentOperation.REVISE_DESIGN
                and self.creative.source_task_id is None
            ):
                raise ValueError("revise_design requires creative.source_task_id")
        elif self.display is None or self.creative is not None:
            raise ValueError("create_display requires only the display payload")
        return self


class MobileConfirmDesignRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    contract_version: Literal["1.0.0"] = "1.0.0"
    request_id: UUID = Field(default_factory=uuid4)
    source_task_id: UUID
    source_task_version: int = Field(ge=1)
    selected_asset_id: UUID
    identity_fingerprint_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    idempotency_key: str = Field(min_length=16, max_length=128, pattern=r"^[A-Za-z0-9._:-]+$")


class MobileCancelTaskRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    contract_version: Literal["1.0.0"] = "1.0.0"
    request_id: UUID = Field(default_factory=uuid4)
    expected_task_version: int = Field(ge=1)
    reason: Literal["user_requested", "superseded", "app_background_timeout"] = "user_requested"


class MobileResumeTaskRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    contract_version: Literal["1.0.0"] = "1.0.0"
    request_id: UUID = Field(default_factory=uuid4)
    project_id: UUID
    source_task_id: UUID
    idempotency_key: str = Field(min_length=16, max_length=128, pattern=r"^[A-Za-z0-9._:-]+$")
    max_credit_authorization: int | None = Field(default=None, ge=0)


class MobileTaskProgress(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    sequence: int = Field(ge=0)
    stage: MobileTaskStage
    percent: int = Field(ge=0, le=100)
    message_key: str = Field(min_length=1, max_length=120)
    updated_at: datetime = Field(default_factory=lambda: datetime.now(UTC))


class MobileTaskError(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    code: MobileErrorCode
    retryable: bool
    user_message_key: str = Field(min_length=1, max_length=120)
    correlation_id: UUID = Field(default_factory=uuid4)
    details: dict[str, str | int | float | bool] = Field(default_factory=dict)


class MobileBillingSummary(BaseModel):
    model_config = ConfigDict(extra="forbid")

    availability: FeatureAvailability = FeatureAvailability.CONTRACT_ONLY
    state: BillingState = BillingState.NOT_RESERVED
    currency: Literal["IDO_CREDIT"] = "IDO_CREDIT"
    estimated_credits: int | None = Field(default=None, ge=0)
    reserved_credits: int | None = Field(default=None, ge=0)
    charged_credits: int | None = Field(default=None, ge=0)
    reservation_id: UUID | None = None


class MobileTaskControls(BaseModel):
    model_config = ConfigDict(extra="forbid")

    cancel_availability: FeatureAvailability = FeatureAvailability.CONTRACT_ONLY
    resume_availability: FeatureAvailability = FeatureAvailability.CONTRACT_ONLY
    can_cancel: bool = False
    can_resume: bool = False
    cancel_mode: Literal["cooperative_checkpoint"] = "cooperative_checkpoint"
    resume_mode: Literal["new_task_from_last_safe_checkpoint"] = (
        "new_task_from_last_safe_checkpoint"
    )


class MobileTaskLinks(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status_url: HttpUrl
    cancel_url: HttpUrl | None = None
    resume_url: HttpUrl | None = None
    result_url: HttpUrl | None = None

    @field_validator("status_url", "cancel_url", "resume_url", "result_url")
    @classmethod
    def require_https(cls, value: HttpUrl | None) -> HttpUrl | None:
        if value is not None and value.scheme != "https":
            raise ValueError("mobile task links must use HTTPS")
        return value


class MobileTaskSnapshot(BaseModel):
    model_config = ConfigDict(extra="forbid")

    contract_version: Literal["1.0.0"] = "1.0.0"
    task_id: UUID
    task_version: int = Field(ge=1)
    request_id: UUID
    operation: MobileAgentOperation
    status: MobileTaskStatus
    progress: MobileTaskProgress
    controls: MobileTaskControls
    billing: MobileBillingSummary
    links: MobileTaskLinks
    result_assets: list[HttpsAssetReference] = Field(default_factory=list)
    confirmation: DesignConfirmationHandle | None = None
    error: MobileTaskError | None = None
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(UTC))

    @model_validator(mode="after")
    def validate_terminal_payload(self) -> Self:
        if self.status is MobileTaskStatus.FAILED and self.error is None:
            raise ValueError("failed task snapshots must include an error")
        if self.status is MobileTaskStatus.SUCCEEDED and self.error is not None:
            raise ValueError("succeeded task snapshots cannot include an error")
        return self


class ClosedBetaCapability(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    category_id: str = Field(pattern=r"^[a-z_]+\.[a-z_]+$")
    level: Literal["closed_beta"] = "closed_beta"
    trial_scope: Literal["visual_concept_only"] = "visual_concept_only"
    exact_fit_or_engineering_claims: Literal[False] = False
    supplier_sample_required: bool = True
    required_gates: list[str] = Field(min_length=1, max_length=20)


class ReferenceUnderstandingDeclaration(BaseModel):
    model_config = ConfigDict(extra="forbid")

    creative_agent_mode: ReferenceUnderstandingMode
    image_agent_mode: ReferenceUnderstandingMode
    verified_semantic_vision_available: bool
    manual_semantic_injection_is_automatic: Literal[False] = False
    limitations: list[str] = Field(min_length=1, max_length=20)


class CategoryCapabilityManifest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    manifest_version: Literal["1.0.0"]
    contract_version: Literal["1.0.0"]
    public_claim_threshold: Literal["app_ready"]
    production_available: Literal[False]
    closed_beta: list[ClosedBetaCapability]
    concept_test_category_ids: list[str]
    app_ready_category_ids: list[str]
    reference_understanding: ReferenceUnderstandingDeclaration

    @model_validator(mode="after")
    def validate_release_partitions(self) -> Self:
        closed = [item.category_id for item in self.closed_beta]
        concept = self.concept_test_category_ids
        app_ready = self.app_ready_category_ids
        if len(closed) != len(set(closed)) or len(concept) != len(set(concept)):
            raise ValueError("capability category ids must be unique")
        if set(closed) & set(concept) or set(closed) & set(app_ready) or set(concept) & set(
            app_ready
        ):
            raise ValueError("capability release partitions must be disjoint")
        return self
