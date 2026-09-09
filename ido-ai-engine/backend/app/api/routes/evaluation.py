from typing import Annotated

from fastapi import APIRouter, Depends, status

from app.evaluation.dependencies import get_evaluation_engine
from app.evaluation.engine import EvaluationRuleEngine
from app.schemas.evaluation import (
    CreateEvaluationRuleRequest,
    EvaluateRequest,
    EvaluationResult,
    EvaluationRule,
)

router = APIRouter()
EvaluationEngineDependency = Annotated[EvaluationRuleEngine, Depends(get_evaluation_engine)]


@router.post("/rules", response_model=EvaluationRule, status_code=status.HTTP_201_CREATED)
async def create_evaluation_rule(
    request: CreateEvaluationRuleRequest,
    engine: EvaluationEngineDependency,
) -> EvaluationRule:
    return await engine.create(request)


@router.get("/rules", response_model=list[EvaluationRule])
async def list_evaluation_rules(
    engine: EvaluationEngineDependency,
) -> list[EvaluationRule]:
    return await engine.list()


@router.post("/evaluate", response_model=EvaluationResult)
async def evaluate_metrics(
    request: EvaluateRequest,
    engine: EvaluationEngineDependency,
) -> EvaluationResult:
    return await engine.evaluate(request)
