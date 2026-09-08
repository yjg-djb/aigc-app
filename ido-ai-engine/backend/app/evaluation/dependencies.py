from functools import lru_cache

from app.config.settings import get_settings
from app.database.session import SessionFactory
from app.evaluation.engine import EvaluationRuleEngine
from app.evaluation.postgres_engine import PostgresEvaluationRuleEngine


@lru_cache
def get_evaluation_engine() -> EvaluationRuleEngine:
    if get_settings().knowledge_store_backend == "postgres":
        return PostgresEvaluationRuleEngine(SessionFactory)
    return EvaluationRuleEngine()
