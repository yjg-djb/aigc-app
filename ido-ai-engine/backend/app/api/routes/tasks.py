from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Response, status

from app.api.task_access import (
    SubmissionKeyDependency,
    require_task_service,
    schedule_task,
    submit_task,
)
from app.schemas.task_progress import TaskProgressResponse
from app.schemas.tasks import CreateTaskRequest, TaskResponse, TaskTraceResponse
from app.tasks.dependencies import get_task_orchestrator
from app.tasks.orchestrator import TaskOrchestrator
from app.tasks.store import TaskNotFoundError

router = APIRouter(dependencies=[Depends(require_task_service)])
TaskOrchestratorDependency = Annotated[TaskOrchestrator, Depends(get_task_orchestrator)]


@router.post("", response_model=TaskResponse, status_code=status.HTTP_202_ACCEPTED)
async def create_task(
    request: CreateTaskRequest,
    background_tasks: BackgroundTasks,
    orchestrator: TaskOrchestratorDependency,
    submission_key: SubmissionKeyDependency,
) -> TaskResponse:
    task = await submit_task(orchestrator, request, submission_key, "tasks.create")
    schedule_task(background_tasks, orchestrator, task.task_id)
    return task.for_client()


@router.get("/{task_id}", response_model=TaskResponse)
async def get_task(
    task_id: UUID,
    orchestrator: TaskOrchestratorDependency,
) -> TaskResponse:
    try:
        return (await orchestrator.status(task_id)).for_client()
    except TaskNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found") from exc


@router.get("/{task_id}/trace", response_model=TaskTraceResponse)
async def get_task_trace(
    task_id: UUID,
    orchestrator: TaskOrchestratorDependency,
) -> TaskTraceResponse:
    try:
        return await orchestrator.trace(task_id)
    except TaskNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found") from exc


@router.get("/{task_id}/progress", response_model=TaskProgressResponse)
async def get_runtime_progress(
    task_id: UUID,
    response: Response,
    user_id: UUID,
    project_id: UUID,
    orchestrator: TaskOrchestratorDependency,
) -> TaskProgressResponse:
    response.headers["Cache-Control"] = "no-store, private"
    try:
        return await orchestrator.progress(task_id, user_id, project_id)
    except TaskNotFoundError as exc:
        raise HTTPException(404, "Task not found") from exc
