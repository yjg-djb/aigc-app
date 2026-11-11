from hashlib import sha256
from typing import Annotated
from uuid import UUID

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    HTTPException,
    Path,
    Request,
    Response,
    status,
)

from app.api.task_access import (
    SubmissionKeyDependency,
    require_ai_submission_admission,
    require_ai_submission_binding,
    require_task_service,
    schedule_task,
)
from app.presentation.dependencies import get_presentation_service
from app.presentation.service import PresentationService
from app.presentation.store import PresentationSubmissionLookup, PresentationTaskNotFoundError
from app.schemas.presentation import CreatePresentationRequest, PresentationTask
from app.schemas.task_progress import TaskProgressResponse
from app.tasks.submissions import TaskSubmissionConflictError, TaskSubmissionKey

router = APIRouter(dependencies=[Depends(require_task_service)])
PresentationServiceDependency = Annotated[PresentationService, Depends(get_presentation_service)]


@router.post(
    "",
    response_model=PresentationTask,
    status_code=status.HTTP_202_ACCEPTED,
    dependencies=[Depends(require_ai_submission_binding)],
)
async def create_presentation(
    request: CreatePresentationRequest,
    http_request: Request,
    background_tasks: BackgroundTasks,
    service: PresentationServiceDependency,
    submission_key: SubmissionKeyDependency,
) -> PresentationTask:
    require_ai_submission_admission()
    try:
        task = await service.submit(
            request,
            idempotency_key=submission_key,
            request_sha256=sha256(await http_request.body()).hexdigest(),
        )
    except TaskSubmissionConflictError as exc:
        raise HTTPException(409, "Idempotency-Key is already bound to another request") from exc
    schedule_task(background_tasks, service, task.task_id)
    return task


@router.get("/submissions/{idempotency_key}", response_model=PresentationSubmissionLookup)
async def find_presentation_submission(
    idempotency_key: Annotated[str, Path(pattern=r"^[A-Za-z0-9._:-]{16,128}$")],
    user_id: UUID,
    project_id: UUID,
    service: PresentationServiceDependency,
) -> PresentationSubmissionLookup:
    try:
        return await service.find_submission(
            TaskSubmissionKey(
                user_id=user_id,
                project_id=project_id,
                operation="presentation.create",
                idempotency_key=idempotency_key,
            )
        )
    except PresentationTaskNotFoundError as exc:
        raise HTTPException(404, "Presentation submission not found") from exc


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


@router.get("/{task_id}/progress", response_model=TaskProgressResponse)
async def get_runtime_progress(
    task_id: UUID,
    response: Response,
    user_id: UUID,
    project_id: UUID,
    service: PresentationServiceDependency,
) -> TaskProgressResponse:
    response.headers["Cache-Control"] = "no-store, private"
    try:
        return await service.progress(task_id, user_id, project_id)
    except PresentationTaskNotFoundError as exc:
        raise HTTPException(404, "Task not found") from exc
