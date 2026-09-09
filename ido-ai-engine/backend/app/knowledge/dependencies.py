from functools import lru_cache

from app.config.settings import get_settings
from app.database.session import SessionFactory
from app.knowledge.postgres_store import PostgresKnowledgeStore
from app.knowledge.service import EmbeddingService, KnowledgeService
from app.knowledge.store import InMemoryKnowledgeStore, KnowledgeStore
from app.models.dependencies import get_model_gateway


@lru_cache
def get_knowledge_service() -> KnowledgeService:
    settings = get_settings()
    store: KnowledgeStore
    if settings.knowledge_store_backend == "postgres":
        store = PostgresKnowledgeStore(SessionFactory, settings.embedding_dimensions)
    else:
        store = InMemoryKnowledgeStore()
    return KnowledgeService(store, EmbeddingService(get_model_gateway()))
