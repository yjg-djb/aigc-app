import pytest

from app.evaluation.engine import EvaluationRuleEngine
from app.schemas.evaluation import CreateEvaluationRuleRequest, EvaluateRequest


@pytest.mark.asyncio
async def test_evaluation_without_enabled_rules_fails_closed() -> None:
    result = await EvaluationRuleEngine().evaluate(EvaluateRequest(metrics={}))

    assert result.passed is False
    assert result.score == 0.0
    assert result.rules == []


@pytest.mark.asyncio
async def test_evaluation_rule_engine_returns_weighted_result() -> None:
    engine = EvaluationRuleEngine()
    await engine.create(
        CreateEvaluationRuleRequest(
            name="Image quality",
            metric_key="image.quality",
            operator="gte",
            threshold=0.8,
            weight=2,
        )
    )
    await engine.create(
        CreateEvaluationRuleRequest(
            name="Artifact count",
            metric_key="asset.count",
            operator="gte",
            threshold=3,
            weight=1,
        )
    )

    result = await engine.evaluate(
        EvaluateRequest(metrics={"image.quality": 0.9, "asset.count": 2})
    )

    assert result.passed is False
    assert result.score == pytest.approx(2 / 3)
