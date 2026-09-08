from functools import lru_cache

from app.agents.creative import CreativeAgent
from app.agents.manager import AgentManager
from app.memory.dependencies import get_creative_profile_service
from app.models.dependencies import get_model_gateway
from app.services.creative import CreativeService


@lru_cache
def get_creative_service() -> CreativeService:
    manager = AgentManager()
    manager.register(CreativeAgent(get_model_gateway(), get_creative_profile_service()))
    return CreativeService(manager)
