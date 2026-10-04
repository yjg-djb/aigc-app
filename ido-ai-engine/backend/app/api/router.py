from fastapi import APIRouter

from app.api.routes.creative import router as creative_router
from app.api.routes.evaluation import router as evaluation_router
from app.api.routes.health import router as health_router
from app.api.routes.image_validation import router as image_validation_router
from app.api.routes.images import router as images_router
from app.api.routes.knowledge import router as knowledge_router
from app.api.routes.mobile_contract import router as mobile_contract_router
from app.api.routes.presentations import router as presentations_router
from app.api.routes.production import router as production_router
from app.api.routes.prompts import router as prompts_router
from app.api.routes.tasks import router as tasks_router

api_router = APIRouter()
api_router.include_router(health_router, prefix="/health", tags=["health"])
api_router.include_router(creative_router, prefix="/creative", tags=["creative"])
api_router.include_router(evaluation_router, prefix="/evaluation", tags=["evaluation"])
api_router.include_router(images_router, prefix="/images", tags=["images"])
api_router.include_router(image_validation_router, prefix="/media", tags=["media"])
api_router.include_router(knowledge_router, prefix="/knowledge", tags=["knowledge"])
api_router.include_router(
    mobile_contract_router, prefix="/mobile-contract", tags=["mobile-contract"]
)
api_router.include_router(presentations_router, prefix="/presentations", tags=["presentations"])
api_router.include_router(production_router, prefix="/production", tags=["production"])
api_router.include_router(prompts_router, prefix="/prompts", tags=["prompts"])
api_router.include_router(tasks_router, prefix="/tasks", tags=["tasks"])
