import asyncio

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.evaluation.engine import EvaluationRuleEngine
from app.schemas.evaluation import CreateEvaluationRuleRequest, EvaluationRule


class PostgresEvaluationRuleEngine(EvaluationRuleEngine):
    def __init__(self, session_factory: async_sessionmaker[AsyncSession]) -> None:
        self._session_factory = session_factory
        self._initialized = False
        self._init_lock = asyncio.Lock()

    async def _initialize(self) -> None:
        if self._initialized:
            return
        async with self._init_lock:
            if self._initialized:
                return
            async with self._session_factory() as session:
                await session.execute(
                    text(
                        """
                        CREATE TABLE IF NOT EXISTS evaluation_rules (
                            id uuid PRIMARY KEY,
                            name varchar(160) NOT NULL,
                            description text NOT NULL DEFAULT '',
                            metric_key varchar(120) NOT NULL,
                            operator varchar(10) NOT NULL,
                            threshold double precision NOT NULL,
                            weight double precision NOT NULL,
                            enabled boolean NOT NULL DEFAULT true
                        )
                        """
                    )
                )
                await session.commit()
            self._initialized = True

    async def create(self, request: CreateEvaluationRuleRequest) -> EvaluationRule:
        await self._initialize()
        rule = EvaluationRule(**request.model_dump())
        async with self._session_factory() as session:
            await session.execute(
                text(
                    """
                    INSERT INTO evaluation_rules (
                        id, name, description, metric_key, operator,
                        threshold, weight, enabled
                    ) VALUES (
                        :id, :name, :description, :metric_key, :operator,
                        :threshold, :weight, :enabled
                    )
                    """
                ),
                {
                    "id": rule.rule_id,
                    "name": rule.name,
                    "description": rule.description,
                    "metric_key": rule.metric_key,
                    "operator": rule.operator.value,
                    "threshold": rule.threshold,
                    "weight": rule.weight,
                    "enabled": rule.enabled,
                },
            )
            await session.commit()
        return rule.model_copy(deep=True)

    async def list(self) -> list[EvaluationRule]:
        await self._initialize()
        async with self._session_factory() as session:
            result = await session.execute(
                text(
                    """
                    SELECT id, name, description, metric_key, operator,
                           threshold, weight, enabled
                    FROM evaluation_rules ORDER BY name, id
                    """
                )
            )
            rows = result.mappings().all()
        return [
            EvaluationRule(
                rule_id=row["id"],
                name=row["name"],
                description=row["description"],
                metric_key=row["metric_key"],
                operator=row["operator"],
                threshold=row["threshold"],
                weight=row["weight"],
                enabled=row["enabled"],
            )
            for row in rows
        ]
