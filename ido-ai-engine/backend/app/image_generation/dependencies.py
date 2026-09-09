from functools import lru_cache

from app.agents.image import ImageAgent
from app.agents.manager import AgentManager
from app.image_generation.capture import configured_image_capture
from app.image_generation.service import ImageGenerationService
from app.image_generation.store import InMemoryImageTaskStore
from app.models.dependencies import get_model_gateway
from app.prompts.dependencies import get_prompt_manager


@lru_cache
def get_image_generation_service() -> ImageGenerationService:
    manager = AgentManager()
    manager.register(
        ImageAgent(
            get_model_gateway(), get_prompt_manager(), asset_capture=configured_image_capture()
        )
    )
    return ImageGenerationService(manager, InMemoryImageTaskStore())
