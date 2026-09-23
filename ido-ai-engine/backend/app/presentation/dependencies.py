from functools import lru_cache

from app.agents.manager import AgentManager
from app.agents.presentation import PresentationAgent
from app.config.settings import get_settings
from app.image_generation.capture import ImageAssetCapture, configured_image_capture
from app.models.dependencies import get_model_gateway
from app.presentation.service import PresentationService
from app.presentation.store import RuntimePresentationTaskStore
from app.tasks.dependencies import get_task_store


@lru_cache
def get_presentation_service() -> PresentationService:
    settings = get_settings()
    manager = AgentManager()
    manager.register(
        PresentationAgent(
            get_model_gateway(),
            require_visual_review=settings.presentation_review_required,
            min_fidelity_score=settings.presentation_min_fidelity_score,
            min_aesthetic_score=settings.presentation_min_aesthetic_score,
            asset_capture=configured_image_capture(),
            reference_capture=ImageAssetCapture(settings.direct_ark_reference_origins),
        )
    )
    return PresentationService(manager, RuntimePresentationTaskStore(get_task_store()))
