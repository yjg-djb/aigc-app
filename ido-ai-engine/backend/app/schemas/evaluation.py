from enum import StrEnum
from uuid import UUID, uuid4

from pydantic import BaseModel, ConfigDict, Field


class EvaluationOperator(StrEnum):
    GREATER_THAN_OR_EQUAL = "gte"
    LESS_THAN_OR_EQUAL = "lte"
    EQUAL = "eq"


class CreateEvaluationRuleRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=160)
    description: str = Field(default="", max_length=1_000)
    metric_key: str = Field(pattern=r"^[a-z][a-z0-9_.-]{1,119}$")
    operator: EvaluationOperator
    threshold: float
    weight: float = Field(default=1, gt=0, le=100)
    enabled: bool = True


class EvaluationRule(CreateEvaluationRuleRequest):
    rule_id: UUID = Field(default_factory=uuid4)


class EvaluateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    metrics: dict[str, float]


class EvaluationRuleResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    rule_id: UUID
    name: str
    metric_key: str
    actual: float | None
    passed: bool
    weight: float


class EvaluationResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    passed: bool
    score: float = Field(ge=0, le=1)
    rules: list[EvaluationRuleResult]
