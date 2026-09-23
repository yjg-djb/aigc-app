from pydantic import BaseModel, ConfigDict, Field

from app.models.types import ModelRequest
from app.schemas.presentation import (
    PresentationAgentInput,
    PresentationAgentOutput,
    PresentationAssetKind,
)


class PresentationAcceptanceCase(BaseModel):
    model_config = ConfigDict(extra="forbid")

    case_id: str = Field(min_length=1, max_length=120)
    input: PresentationAgentInput
    expected_family: str = Field(min_length=1, max_length=120)
    expected_kinds: list[PresentationAssetKind] = Field(min_length=1, max_length=3)
    expected_primary_kind: PresentationAssetKind


class PresentationAcceptanceCheck(BaseModel):
    model_config = ConfigDict(extra="forbid")

    key: str
    passed: bool
    weight: float = Field(gt=0)
    detail: str = ""


class PresentationAcceptanceResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    case_id: str
    passed: bool
    score: float = Field(ge=0, le=1)
    checks: list[PresentationAcceptanceCheck]


class PresentationAcceptanceReport(BaseModel):
    model_config = ConfigDict(extra="forbid")

    passed: bool
    case_pass_rate: float = Field(ge=0, le=1)
    average_score: float = Field(ge=0, le=1)
    source_reference_rate: float = Field(ge=0, le=1)
    visual_review_pass_rate: float = Field(ge=0, le=1)
    results: list[PresentationAcceptanceResult]
    thresholds: dict[str, float]


def evaluate_presentation_case(
    case: PresentationAcceptanceCase,
    output: PresentationAgentOutput,
    image_requests: list[ModelRequest],
    vision_requests: list[ModelRequest],
) -> PresentationAcceptanceResult:
    kinds = [asset.kind for asset in output.generated_assets]
    if case.input.try_on is not None:
        raise ValueError("try_on requires outfit-aware acceptance, not single-product checks")
    source_url = case.input.source_asset.url
    checks = [
        PresentationAcceptanceCheck(
            key="product_family",
            passed=output.plan.product_family == case.expected_family,
            weight=1,
            detail=output.plan.product_family,
        ),
        PresentationAcceptanceCheck(
            key="automatic_output_selection",
            passed=kinds == case.expected_kinds,
            weight=2,
            detail=", ".join(kind.value for kind in kinds),
        ),
        PresentationAcceptanceCheck(
            key="primary_display_choice",
            passed=output.plan.primary_kind == case.expected_primary_kind,
            weight=2,
            detail=output.plan.primary_kind.value,
        ),
        PresentationAcceptanceCheck(
            key="source_image_is_first_reference",
            passed=bool(image_requests)
            and all(
                request.parameters.get("reference_images", [None])[0] == source_url
                for request in image_requests
            ),
            weight=3,
        ),
        PresentationAcceptanceCheck(
            key="immutable_product_instructions",
            passed=bool(image_requests)
            and all(
                "SOURCE OF TRUTH" in request.prompt
                and "Do not add, remove, duplicate, redesign or restyle the product."
                in request.prompt
                for request in image_requests
            ),
            weight=3,
        ),
        PresentationAcceptanceCheck(
            key="source_comparison_reviewed",
            passed=len(vision_requests) == len(output.generated_assets)
            and all(
                request.parameters.get("requirements", {}).get("reference_image_url") == source_url
                for request in vision_requests
            ),
            weight=3,
        ),
        PresentationAcceptanceCheck(
            key="all_visual_reviews_passed",
            passed=len(output.reviews) == len(output.generated_assets)
            and all(review.passed for review in output.reviews),
            weight=3,
        ),
        PresentationAcceptanceCheck(
            key="single_primary_recommendation",
            passed=sum(
                asset.asset_id == output.decision.primary_asset_id
                for asset in output.generated_assets
            )
            == 1,
            weight=1,
        ),
        PresentationAcceptanceCheck(
            key="preview_boundary_notice",
            passed="产品设计以已确认设计图为准" in output.decision.user_notice,
            weight=2,
        ),
    ]
    total_weight = sum(check.weight for check in checks)
    score = sum(check.weight for check in checks if check.passed) / total_weight
    return PresentationAcceptanceResult(
        case_id=case.case_id,
        passed=score >= 0.95,
        score=score,
        checks=checks,
    )


def summarize_presentation_acceptance(
    results: list[PresentationAcceptanceResult],
) -> PresentationAcceptanceReport:
    thresholds = {
        "case_pass_rate": 0.95,
        "average_score": 0.95,
        "source_reference_rate": 1.0,
        "visual_review_pass_rate": 1.0,
    }
    count = len(results)
    case_pass_rate = sum(result.passed for result in results) / count if count else 0
    average_score = sum(result.score for result in results) / count if count else 0

    def check_rate(key: str) -> float:
        checks = [check for result in results for check in result.checks if check.key == key]
        return sum(check.passed for check in checks) / len(checks) if checks else 0

    source_reference_rate = check_rate("source_image_is_first_reference")
    visual_review_pass_rate = check_rate("all_visual_reviews_passed")
    passed = (
        case_pass_rate >= thresholds["case_pass_rate"]
        and average_score >= thresholds["average_score"]
        and source_reference_rate >= thresholds["source_reference_rate"]
        and visual_review_pass_rate >= thresholds["visual_review_pass_rate"]
    )
    return PresentationAcceptanceReport(
        passed=passed,
        case_pass_rate=case_pass_rate,
        average_score=average_score,
        source_reference_rate=source_reference_rate,
        visual_review_pass_rate=visual_review_pass_rate,
        results=results,
        thresholds=thresholds,
    )
