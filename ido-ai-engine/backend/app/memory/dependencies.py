from functools import lru_cache

from app.config.settings import get_settings
from app.database.session import SessionFactory
from app.memory.creative_profiles import (
    CreativeProfileService,
    InMemoryCreativeProfileStore,
    PostgresCreativeProfileStore,
)


@lru_cache
def get_creative_profile_service() -> CreativeProfileService:
    settings = get_settings()
    if settings.creative_profile_store_backend == "postgres":
        return CreativeProfileService(PostgresCreativeProfileStore(SessionFactory, migrated=bool(settings.ai_isolated_database_role)))
    return CreativeProfileService(InMemoryCreativeProfileStore())
