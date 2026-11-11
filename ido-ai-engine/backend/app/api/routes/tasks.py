import asyncio
import base64
import re
from hashlib import sha256
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, ConfigDict, Field

from app.api.task_access import (
    SubmissionKeyDependency,
    require_ai_submission_binding,
    require_task_service,
    schedule_task,
    submit_task,
)
from app.image_generation.validation import (
    CARD_THUMBNAIL_EDGES,
    CARD_THUMBNAIL_POLICY,
    card_thumbnail,
)
from app.schemas.task_progress import TaskProgressResponse
from app.schemas.tasks import CreateTaskRequest, TaskResponse, TaskTraceResponse
from app.tasks.dependencies import get_task_orchestrator
from app.tasks.orchestrator import TaskOrchestrator
from app.tasks.store import TaskNotFoundError

router = APIRouter(dependencies=[Depends(require_task_service)])
TaskOrchestratorDependency = Annotated[TaskOrchestrator, Depends(get_task_orchestrator)]

# Card thumbnails of bytes the App API already authorized (system-model list cards). Bounded:
# one body in memory, two decodes at a time, off the event loop. Display copies only. This route
# lives here because the running engine image carries no media router (2026-10-20).
CARD_SOURCE_MAX_BYTES = 7_000_000
CARD_SOURCE_TYPES = frozenset({"image/png", "image/jpeg", "image/webp"})
_card_slots = asyncio.Semaphore(2)


class CardThumbnailResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    policy: Literal["card-thumbnail-v1"]
    source_sha256: str = Field(alias="sourceSha256")
    content_type: Literal["image/jpeg"] = Field(alias="contentType")
    width: int = Field(ge=1, le=800)
    height: int = Field(ge=1, le=800)
    byte_length: int = Field(alias="byteLength", ge=16, le=400_000)
    data_base64: str = Field(alias="dataBase64")


def _card_failure(status_code: int, code: str) -> HTTPException:
    return HTTPException(status_code, {"code": f"IMAGE_THUMBNAIL_{code}"})


@router.post("/card-thumbnail", response_model=CardThumbnailResponse)
async def create_card_thumbnail(request: Request, response: Response) -> CardThumbnailResponse:
    response.headers["Cache-Control"] = "no-store"

    def header(name: str) -> str:
        values = request.headers.getlist(name)
        if len(values) != 1:
            raise _card_failure(400, "INPUT_INVALID")
        return values[0]

    if request.query_params or request.headers.getlist("content-encoding"):
        raise _card_failure(400, "INPUT_INVALID")
    content_type, declared, digest, edge = (
        header("content-type"),
        header("content-length"),
        header("x-content-sha256"),
        header("x-thumbnail-edge"),
    )
    if content_type not in CARD_SOURCE_TYPES:
        raise _card_failure(415, "MEDIA_TYPE_UNSUPPORTED")
    if (
        re.fullmatch(r"[1-9][0-9]{0,7}", declared) is None
        or re.fullmatch(r"[a-f0-9]{64}", digest) is None
        or not edge.isdigit()
        or int(edge) not in CARD_THUMBNAIL_EDGES
    ):
        raise _card_failure(400, "INPUT_INVALID")
    size = int(declared)
    if not 16 <= size <= CARD_SOURCE_MAX_BYTES:
        raise _card_failure(413 if size > CARD_SOURCE_MAX_BYTES else 400, "INPUT_INVALID")
    if _card_slots.locked():
        raise _card_failure(429, "BUSY")
    async with _card_slots:
        data = bytearray()
        try:
            async with asyncio.timeout(10):
                async for part in request.stream():
                    if len(data) + len(part) > size:
                        raise _card_failure(400, "INPUT_INVALID")
                    data.extend(part)
        except TimeoutError:
            raise _card_failure(504, "TIMEOUT") from None
        if len(data) != size:
            raise _card_failure(400, "INPUT_INVALID")
        if sha256(data).hexdigest() != digest:
            raise _card_failure(422, "CONTENT_INVALID")
        try:
            async with asyncio.timeout(10):
                jpeg, width, height = await asyncio.to_thread(
                    card_thumbnail, bytes(data), content_type, int(edge)
                )
        except TimeoutError:
            raise _card_failure(504, "TIMEOUT") from None
        except ValueError:
            raise _card_failure(422, "CONTENT_INVALID") from None
    if len(jpeg) > 400_000:
        raise _card_failure(422, "CONTENT_INVALID")
    return CardThumbnailResponse.model_validate(
        {
            "policy": CARD_THUMBNAIL_POLICY,
            "sourceSha256": digest,
            "contentType": "image/jpeg",
            "width": width,
            "height": height,
            "byteLength": len(jpeg),
            "dataBase64": base64.b64encode(jpeg).decode("ascii"),
        }
    )


@router.post(
    "",
    response_model=TaskResponse,
    status_code=status.HTTP_202_ACCEPTED,
    dependencies=[Depends(require_ai_submission_binding)],
)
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
