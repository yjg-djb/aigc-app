from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, status

from app.config.settings import get_settings
from app.image_generation.dependencies import get_image_generation_service
from app.image_generation.service import ImageGenerationService
from app.image_generation.store import ImageTaskNotFoundError
from app.schemas.image_generation import CreateImageGenerationRequest, ImageGenerationTask


def require_legacy_image_mode() -> None:
    if get_settings().direct_ark_enabled:
        raise HTTPException(409, "Direct models require durable production tasks")


router = APIRouter(dependencies=[Depends(require_legacy_image_mode)])
ImageGenerationServiceDependency = Annotated[
    ImageGenerationService, Depends(get_image_generation_service)
]


@router.post(
    "/generations",
    response_model=ImageGenerationTask,
    status_code=status.HTTP_202_ACCEPTED,
)
async def create_image_generation(
    request: CreateImageGenerationRequest,
    background_tasks: BackgroundTasks,
    service: ImageGenerationServiceDependency,
) -> ImageGenerationTask:
    task = await service.submit(request)
    background_tasks.add_task(service.execute, task.task_id)
    return task


@router.get("/generations/{task_id}", response_model=ImageGenerationTask)
async def get_image_generation(
    task_id: UUID,
    service: ImageGenerationServiceDependency,
) -> ImageGenerationTask:
    try:
        return await service.get(task_id)
    except ImageTaskNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Image generation task not found"
        ) from exc
