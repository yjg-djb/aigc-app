"""Small, typed failure evidence. Never retain prompts, provider text or URLs."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.agents.presentation import PresentationQualityError
from app.schemas.presentation import PresentationAssetKind

FailureCode = Literal[
    "MODEL_ALLOWANCE_EXHAUSTED",
    "MODEL_CALL_UNRESOLVED",
    "MODEL_ALLOWANCE_UNAVAILABLE",
    "IMAGE_CAPTURE_FAILED",
    "MODEL_PROVIDER_FAILED",
    "PRESENTATION_OUTPUT_INVALID",
    "PRESENTATION_GENERATION_FAILED",
    "PRESENTATION_QUALITY_GATE_REJECTED",
    "PRESENTATION_REVIEW_UNAVAILABLE",
]
GENERATION_CODES = frozenset(
    {
        "MODEL_ALLOWANCE_EXHAUSTED",
        "MODEL_CALL_UNRESOLVED",
        "MODEL_ALLOWANCE_UNAVAILABLE",
        "IMAGE_CAPTURE_FAILED",
        "MODEL_PROVIDER_FAILED",
        "PRESENTATION_OUTPUT_INVALID",
        "PRESENTATION_GENERATION_FAILED",
    }
)


class AssetFailureDiagnostic(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    kind: PresentationAssetKind
    stage: Literal["generation", "review"]
    code: FailureCode
    attempts: int = Field(ge=1, le=3)


class ReviewDiagnostic(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    kind: PresentationAssetKind
    reviewed: bool
    passed: bool
    score: float = Field(ge=0, le=1)
    product_fidelity_score: float = Field(ge=0, le=1)
    aesthetic_coherence: float = Field(ge=0, le=1)
    presentation_intent_satisfied: bool


class PresentationFailureDiagnostic(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    code: Literal["PRESENTATION_NO_DELIVERABLE", "PRESENTATION_EXECUTION_FAILED"]
    failures: list[AssetFailureDiagnostic] = Field(default_factory=list, max_length=3)
    reviews: list[ReviewDiagnostic] = Field(default_factory=list, max_length=3)


def failure_diagnostic(error: Exception) -> PresentationFailureDiagnostic:
    if not isinstance(error, PresentationQualityError):
        return PresentationFailureDiagnostic(code="PRESENTATION_EXECUTION_FAILED")
    failures = []
    for failure in error.failures[:3]:
        unavailable = any(
            review.kind == failure.kind and not review.reviewed for review in error.rejected_reviews
        )
        code = (
            (
                "PRESENTATION_REVIEW_UNAVAILABLE"
                if unavailable
                else "PRESENTATION_QUALITY_GATE_REJECTED"
            )
            if failure.stage == "review"
            else failure.reason
            if failure.reason in GENERATION_CODES
            else "PRESENTATION_GENERATION_FAILED"
        )
        failures.append(
            AssetFailureDiagnostic.model_validate(
                {
                    "kind": failure.kind,
                    "stage": failure.stage,
                    "code": code,
                    "attempts": failure.attempts,
                }
            )
        )
    reviews = [
        ReviewDiagnostic.model_validate(
            review.model_dump(
                include={
                    "kind",
                    "reviewed",
                    "passed",
                    "score",
                    "product_fidelity_score",
                    "aesthetic_coherence",
                    "presentation_intent_satisfied",
                }
            )
        )
        for review in error.rejected_reviews[:3]
    ]
    return PresentationFailureDiagnostic(
        code="PRESENTATION_NO_DELIVERABLE",
        failures=failures,
        reviews=reviews,
    )
