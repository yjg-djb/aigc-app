from pydantic import BaseModel, ConfigDict, Field

from app.schemas.creative import CreativeAgentOutput


class CreativeAcceptanceCase(BaseModel):
    """One stable, user-shaped case for Creative Agent regression evaluation."""

    model_config = ConfigDict(extra="forbid")

    case_id: str = Field(min_length=1, max_length=120)
    input: dict[str, object]
    expected_product_type: str | None = None
    required_anchors: list[str] = Field(default_factory=list)
    expected_avoid: list[str] = Field(default_factory=list)
    expected_functional: list[str] = Field(default_factory=list)
    expected_strategy: str = "auto_delegate"
    expected_direction_count: int = Field(default=3, ge=1, le=4)


class CreativeAcceptanceCheck(BaseModel):
    model_config = ConfigDict(extra="forbid")

    key: str
    passed: bool
    weight: float = Field(default=1, gt=0)
    detail: str = ""


class CreativeAcceptanceResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    case_id: str
    passed: bool
    score: float = Field(ge=0, le=1)
    checks: list[CreativeAcceptanceCheck]


class CreativeAcceptanceReport(BaseModel):
    model_config = ConfigDict(extra="forbid")

    passed: bool
    case_pass_rate: float = Field(ge=0, le=1)
    average_score: float = Field(ge=0, le=1)
    core_anchor_retention_rate: float = Field(ge=0, le=1)
    zero_forced_question_rate: float = Field(ge=0, le=1)
    results: list[CreativeAcceptanceResult]
    thresholds: dict[str, float]


def _contains_all(values: list[str], expected: list[str]) -> bool:
    normalized = "\n".join(values).casefold()
    return all(item.casefold() in normalized for item in expected)


def evaluate_creative_case(
    case: CreativeAcceptanceCase, output: CreativeAgentOutput
) -> CreativeAcceptanceResult:
    prompt = output.prompt_preparation.prompt.casefold()
    spec = output.design_spec
    checks = [
        CreativeAcceptanceCheck(
            key="zero_forced_questions",
            passed=output.interaction_policy.question_budget == 0,
            weight=2,
            detail=f"question_budget={output.interaction_policy.question_budget}",
        ),
        CreativeAcceptanceCheck(
            key="interaction_strategy",
            passed=output.interaction_policy.strategy == case.expected_strategy,
            detail=str(output.interaction_policy.strategy),
        ),
        CreativeAcceptanceCheck(
            key="original_request_lossless",
            passed=spec.original_request == str(case.input.get("text", ""))
            and spec.original_request.casefold() in prompt,
            weight=2,
        ),
        CreativeAcceptanceCheck(
            key="product_type",
            passed=(
                case.expected_product_type is None
                or spec.product_type == case.expected_product_type
            ),
            detail=spec.product_type,
        ),
        CreativeAcceptanceCheck(
            key="core_anchor_retention",
            passed=_contains_all(spec.must_not_lose, case.required_anchors)
            and all(item.casefold() in prompt for item in case.required_anchors),
            weight=3,
            detail=", ".join(spec.must_not_lose),
        ),
        CreativeAcceptanceCheck(
            key="avoid_classification",
            passed=_contains_all(spec.must_avoid, case.expected_avoid)
            and all(item.casefold() in prompt for item in case.expected_avoid),
            weight=2,
            detail=", ".join(spec.must_avoid),
        ),
        CreativeAcceptanceCheck(
            key="functional_classification",
            passed=_contains_all(spec.functional_requirements, case.expected_functional),
            weight=2,
            detail=", ".join(spec.functional_requirements),
        ),
        CreativeAcceptanceCheck(
            key="candidate_count",
            passed=len(output.directions) == case.expected_direction_count,
            detail=str(len(output.directions)),
        ),
        CreativeAcceptanceCheck(
            key="single_recommendation",
            passed=sum(direction.recommended for direction in output.directions) == 1
            and output.direction.recommended,
        ),
        CreativeAcceptanceCheck(
            key="directions_are_actionable",
            passed=all(
                direction.concept
                and direction.composition
                and direction.visual_language
                and direction.design_moves
                and direction.manufacturing_notes
                for direction in output.directions
            ),
            weight=2,
        ),
        CreativeAcceptanceCheck(
            key="requirement_trace_complete",
            passed=all(
                item in output.prompt_preparation.requirement_trace
                for item in [*spec.must_have, *spec.must_not_lose, *spec.must_avoid]
            ),
            weight=2,
        ),
    ]
    weight = sum(check.weight for check in checks)
    score = sum(check.weight for check in checks if check.passed) / weight
    return CreativeAcceptanceResult(
        case_id=case.case_id,
        passed=all(check.passed for check in checks),
        score=score,
        checks=checks,
    )


def summarize_creative_acceptance(
    results: list[CreativeAcceptanceResult],
    *,
    minimum_case_pass_rate: float = 0.95,
    minimum_average_score: float = 0.95,
    minimum_anchor_retention_rate: float = 0.95,
    minimum_zero_question_rate: float = 1.0,
) -> CreativeAcceptanceReport:
    if not results:
        raise ValueError("at least one acceptance result is required")

    def rate(key: str) -> float:
        selected = [
            check.passed for result in results for check in result.checks if check.key == key
        ]
        return sum(selected) / len(selected) if selected else 0

    case_pass_rate = sum(result.passed for result in results) / len(results)
    average_score = sum(result.score for result in results) / len(results)
    anchor_rate = rate("core_anchor_retention")
    zero_question_rate = rate("zero_forced_questions")
    thresholds = {
        "case_pass_rate": minimum_case_pass_rate,
        "average_score": minimum_average_score,
        "core_anchor_retention_rate": minimum_anchor_retention_rate,
        "zero_forced_question_rate": minimum_zero_question_rate,
    }
    passed = (
        case_pass_rate >= minimum_case_pass_rate
        and average_score >= minimum_average_score
        and anchor_rate >= minimum_anchor_retention_rate
        and zero_question_rate >= minimum_zero_question_rate
    )
    return CreativeAcceptanceReport(
        passed=passed,
        case_pass_rate=case_pass_rate,
        average_score=average_score,
        core_anchor_retention_rate=anchor_rate,
        zero_forced_question_rate=zero_question_rate,
        results=results,
        thresholds=thresholds,
    )
