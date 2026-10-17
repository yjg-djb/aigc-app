from functools import lru_cache

from app.agents.creative import CreativeAgent
from app.agents.image import ImageAgent
from app.agents.intent import IntentRoutingAgent
from app.agents.manager import AgentManager
from app.agents.presentation import PresentationAgent
from app.agents.validation import DesignValidationAgent
from app.config.settings import get_settings
from app.database.session import SessionFactory
from app.image_generation.capture import ImageAssetCapture, configured_image_capture
from app.memory.dependencies import get_creative_profile_service
from app.models.dependencies import get_model_gateway
from app.prompts.dependencies import get_prompt_manager
from app.tasks.orchestrator import TaskOrchestrator
from app.tasks.postgres_store import PostgresTaskStore
from app.tasks.store import InMemoryTaskStore, TaskStore
from app.workflows.engine import WorkflowEngine


@lru_cache
def get_task_store() -> TaskStore:
    settings = get_settings()
    if settings.task_store_backend == "postgres":
        return PostgresTaskStore(SessionFactory)
    if settings.environment not in {"development", "test"}:
        raise RuntimeError("deployed creative tasks require PostgreSQL storage")
    return InMemoryTaskStore()


@lru_cache
def get_task_orchestrator() -> TaskOrchestrator:
    settings = get_settings()
    gateway = get_model_gateway()
    manager = AgentManager()
    manager.register(IntentRoutingAgent(gateway))
    manager.register(CreativeAgent(gateway, get_creative_profile_service()))
    manager.register(
        ImageAgent(
            gateway,
            get_prompt_manager(),
            asset_capture=configured_image_capture(),
            # Composition fetches the pinned store photo from the same origins as reference images.
            reference_capture=ImageAssetCapture(settings.direct_ark_reference_origins),
        )
    )
    manager.register(
        PresentationAgent(
            gateway,
            require_visual_review=settings.presentation_review_required,
            min_fidelity_score=settings.presentation_min_fidelity_score,
            min_aesthetic_score=settings.presentation_min_aesthetic_score,
            asset_capture=configured_image_capture(),
            reference_capture=ImageAssetCapture(settings.direct_ark_reference_origins),
        )
    )
    manager.register(
        DesignValidationAgent(
            gateway,
            require_visual_review=settings.visual_review_required,
            min_visual_score=settings.visual_review_min_score,
            min_aesthetic_score=settings.visual_review_min_aesthetic,
        )
    )
    engine = WorkflowEngine(manager)
    return TaskOrchestrator(engine, get_task_store())
