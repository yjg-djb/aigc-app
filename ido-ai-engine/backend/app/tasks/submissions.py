import json
from hashlib import sha256
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.tasks import CreateTaskRequest, TaskResponse, TaskStatus


class TaskSubmissionConflictError(ValueError):
    pass


class TaskSubmissionKey(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    user_id: UUID
    project_id: UUID
    operation: str = Field(min_length=1, max_length=120, pattern=r"^[a-z0-9._:-]+$")
    idempotency_key: str = Field(min_length=16, max_length=128, pattern=r"^[A-Za-z0-9._:-]+$")


class TaskSubmission(TaskSubmissionKey):
    request_sha256: str = Field(pattern=r"^[a-f0-9]{64}$")


class TaskSubmissionLookup(TaskSubmission):
    task: TaskResponse


def submission_for(
    request: CreateTaskRequest,
    workflow: str,
    operation: str,
    key: str,
    request_sha256: str | None = None,
) -> TaskSubmission:
    # Hash validated semantic input, before any task IDs or timestamps are added.
    serialized = json.dumps(
        {"workflow": workflow, "request": request.model_dump(mode="json")},
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
        allow_nan=False,
    )
    return TaskSubmission(
        user_id=request.user_id,
        project_id=request.project_id,
        operation=operation,
        idempotency_key=key,
        request_sha256=(
            request_sha256
            if request_sha256 is not None
            else sha256(serialized.encode()).hexdigest()
        ),
    )


def validate_new_task(task: TaskResponse, submission: TaskSubmission | None) -> None:
    if task.task_version != 1 or task.status is not TaskStatus.QUEUED:
        raise ValueError("new task must start queued at version 1")
    if submission and (
        task.context is None
        or task.context.task_id != task.task_id
        or task.context.user_id != submission.user_id
        or task.context.project_id != submission.project_id
    ):
        raise TaskSubmissionConflictError("submission owner mismatch")
