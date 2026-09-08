from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, status

from app.presentation.dependencies import get_presentation_service
from app.presentation.service import PresentationService
from app.presentation.store import PresentationTaskNotFoundError
from app.schemas.presentation import CreatePresentationRequest, PresentationTask

router = APIRouter()
PresentationServiceDependency = Annotated[PresentationService, Depends(get_presentation_service)]


@router.post("", response_model=PresentationTask, status_code=status.HTTP_202_ACCEPTED)
async def create_presentation(
    request: CreatePresentationRequest,
    background_tasks: BackgroundTasks,
    service: PresentationServiceDependency,
) -> PresentationTask:
    task = await service.submit(request)
    background_tasks.add_task(service.execute, task.task_id)
    return task


@router.get("/{task_id}", response_model=PresentationTask)
async def get_presentation(
    task_id: UUID,
    service: PresentationServiceDependency,
) -> PresentationTask:
    try:
        return await service.get(task_id)
    except PresentationTaskNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Presentation task not found"
        ) from exc
