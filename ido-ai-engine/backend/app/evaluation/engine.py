import asyncio

from app.schemas.evaluation import (
    CreateEvaluationRuleRequest,
    EvaluateRequest,
    EvaluationOperator,
    EvaluationResult,
    EvaluationRule,
    EvaluationRuleResult,
)


class EvaluationRuleEngine:
    def __init__(self) -> None:
        self._rules: list[EvaluationRule] = []
        self._lock = asyncio.Lock()

    async def create(self, request: CreateEvaluationRuleRequest) -> EvaluationRule:
        rule = EvaluationRule(**request.model_dump())
        async with self._lock:
            self._rules.append(rule)
        return rule.model_copy(deep=True)

    async def list(self) -> list[EvaluationRule]:
        async with self._lock:
            return [rule.model_copy(deep=True) for rule in self._rules]

    def _passes(self, rule: EvaluationRule, actual: float) -> bool:
        if rule.operator == EvaluationOperator.GREATER_THAN_OR_EQUAL:
            return actual >= rule.threshold
        if rule.operator == EvaluationOperator.LESS_THAN_OR_EQUAL:
            return actual <= rule.threshold
        return actual == rule.threshold

    async def evaluate(self, request: EvaluateRequest) -> EvaluationResult:
        rules = [rule for rule in await self.list() if rule.enabled]
        if not rules:
            return EvaluationResult(passed=False, score=0.0, rules=[])
        results: list[EvaluationRuleResult] = []
        total_weight = sum(rule.weight for rule in rules)
        passed_weight = 0.0
        for rule in rules:
            actual = request.metrics.get(rule.metric_key)
            passed = actual is not None and self._passes(rule, actual)
            if passed:
                passed_weight += rule.weight
            results.append(
                EvaluationRuleResult(
                    rule_id=rule.rule_id,
                    name=rule.name,
                    metric_key=rule.metric_key,
                    actual=actual,
                    passed=passed,
                    weight=rule.weight,
                )
            )
        score = passed_weight / total_weight
        return EvaluationResult(
            passed=all(result.passed for result in results),
            score=score,
            rules=results,
        )
