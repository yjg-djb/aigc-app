import re
from secrets import compare_digest
from typing import Annotated
from uuid import UUID

from fastapi import BackgroundTasks, Depends, Header, HTTPException

from app.config.ai_service_admission import PublicAiAdmissionError, current_ai_service_admission
from app.config.settings import get_settings
from app.schemas.tasks import CreateTaskRequest, TaskResponse
from app.tasks.orchestrator import TaskOrchestrator
from app.tasks.queue import QueueExecutor
from app.tasks.submissions import TaskSubmissionConflictError


def require_task_service(authorization: Annotated[str | None, Header()] = None) -> None:
    """Server-to-server only in durable/deployed mode; user IDs come from the App server."""
    settings = get_settings()
    secret = settings.task_service_token
    if secret is None:
        if settings.task_store_backend == "memory" and settings.environment in {
            "development",
            "test",
        }:
            return
        raise HTTPException(503, "Task service authentication is not configured")
    expected = secret.get_secret_value()
    if len(expected) < 32:
        raise HTTPException(503, "Task service authentication is not configured")
    if not compare_digest((authorization or "").encode(), f"Bearer {expected}".encode()):
        raise HTTPException(401, "Task service authentication required")


def require_ai_submission_admission() -> None:
    try:
        current_ai_service_admission()
    except PublicAiAdmissionError as exc:
        raise HTTPException(
            503, {"code": str(exc), "message": "Public AI admission requirements are not satisfied"}
        ) from exc


def require_ai_submission_binding(
    readiness_sha256: Annotated[str | None, Header(alias="X-IDO-AI-Readiness-SHA256")] = None,
) -> None:
    try:
        value = current_ai_service_admission()
        expected = value.get("readiness_sha256")
        if (value["mode"] == "public" and readiness_sha256 != expected) or (
            value["mode"] == "internal-test" and readiness_sha256 is not None
        ):
            raise PublicAiAdmissionError("AI_PUBLIC_ENGINE_CONTRACT_MISMATCH")
    except PublicAiAdmissionError as exc:
        raise HTTPException(
            503, {"code": str(exc), "message": "Public AI admission requirements are not satisfied"}
        ) from exc


def require_submission_key(
    idempotency_key: Annotated[str | None, Header()] = None,
) -> str | None:
    if idempotency_key is None:
        if get_settings().task_store_backend == "postgres":
            raise HTTPException(422, "Idempotency-Key is required")
        return None
    if re.fullmatch(r"[A-Za-z0-9._:-]{16,128}", idempotency_key) is None:
        raise HTTPException(422, "Invalid Idempotency-Key")
    return idempotency_key


SubmissionKeyDependency = Annotated[str | None, Depends(require_submission_key)]


def schedule_task(
    background_tasks: BackgroundTasks, executor: QueueExecutor, task_id: UUID
) -> None:
    if get_settings().task_store_backend == "postgres":
        # Durable mode is enqueue-only; process-local callbacks must not bypass queue bounds.
        return
    background_tasks.add_task(executor.execute, task_id)


async def submit_task(
    orchestrator: TaskOrchestrator,
    request: CreateTaskRequest,
    key: str | None,
    operation: str,
    request_sha256: str | None = None,
) -> TaskResponse:
    require_ai_submission_admission()
    try:
        return await orchestrator.submit(
            request, idempotency_key=key, operation=operation, request_sha256=request_sha256
        )
    except TaskSubmissionConflictError as exc:
        raise HTTPException(409, "Idempotency-Key is already bound to another request") from exc
