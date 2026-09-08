from functools import lru_cache

from app.config.settings import get_settings
from app.database.session import SessionFactory
from app.knowledge.dependencies import get_knowledge_service
from app.prompts.manager import PromptManager
from app.prompts.postgres_store import PostgresPromptStore
from app.prompts.store import InMemoryPromptStore, PromptStore


@lru_cache
def get_prompt_manager() -> PromptManager:
    store: PromptStore
    if get_settings().knowledge_store_backend == "postgres":
        store = PostgresPromptStore(SessionFactory)
    else:
        store = InMemoryPromptStore()
    return PromptManager(store, get_knowledge_service())
