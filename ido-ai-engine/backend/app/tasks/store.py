import asyncio
from abc import ABC, abstractmethod
from datetime import UTC, datetime
from uuid import UUID

from app.schemas.task_progress import TaskProgressSnapshot
from app.schemas.tasks import TaskResponse, TaskStatus, TaskTraceEvent
from app.tasks.submissions import (
    TaskSubmission,
    TaskSubmissionConflictError,
    TaskSubmissionKey,
    TaskSubmissionLookup,
    validate_new_task,
)


class TaskNotFoundError(LookupError):
    pass


class TaskVersionConflictError(ValueError):
    pass


def validate_task_update(previous: TaskResponse, task: TaskResponse) -> None:
    if task.task_version != previous.task_version:
        raise TaskVersionConflictError("stale task version")
    if previous.status in {TaskStatus.COMPLETED, TaskStatus.FAILED}:
        raise TaskVersionConflictError("terminal task is immutable")
    allowed = {
        TaskStatus.QUEUED: {TaskStatus.QUEUED, TaskStatus.RUNNING},
        TaskStatus.RUNNING: {TaskStatus.COMPLETED, TaskStatus.FAILED},
    }
    if task.status not in allowed[previous.status]:
        raise TaskVersionConflictError("invalid task transition")
    if task.workflow != previous.workflow or task.created_at != previous.created_at:
        raise TaskVersionConflictError("task identity is immutable")
    if previous.context and (
        task.context is None
        or any(
            getattr(previous.context, key) != getattr(task.context, key)
            for key in ("task_id", "user_id", "project_id", "category")
        )
    ):
        raise TaskVersionConflictError("task owner is immutable")


class TaskStore(ABC):
    @abstractmethod
    async def queued_ids(self, workflow: str, limit: int) -> list[UUID]:
        """List bounded queued candidates for exactly one workflow; execution must CAS claim."""

    @abstractmethod
    async def running_ids(self, workflow: str, limit: int) -> list[UUID]:
        """List bounded running tasks of exactly one workflow (startup interruption only)."""

    @abstractmethod
    async def create(
        self, task: TaskResponse, submission: TaskSubmission | None = None
    ) -> TaskResponse:
        """Atomically create context, submission binding and initial trace, or replay."""

    @abstractmethod
    async def find_submission(self, key: TaskSubmissionKey) -> TaskSubmissionLookup:
        """Look up an existing scoped submission without running it."""

    @abstractmethod
    async def get(self, task_id: UUID) -> TaskResponse:
        """Load a task record or raise TaskNotFoundError."""

    @abstractmethod
    async def observe(self, task_id: UUID) -> tuple[TaskProgressSnapshot, list[TaskTraceEvent]]:
        """Read snapshot and traces from the same committed storage observation."""

    @abstractmethod
    async def save(self, task: TaskResponse, event: TaskTraceEvent | None = None) -> TaskResponse:
        """Compare version and atomically save snapshot and optional transition trace."""

    @abstractmethod
    async def append_trace(self, task_id: UUID, event: TaskTraceEvent) -> TaskTraceEvent:
        """Append and sequence an immutable trace event."""

    @abstractmethod
    async def trace(self, task_id: UUID) -> list[TaskTraceEvent]:
        """Return ordered task trace events."""


# The engine runs one task process per deployment, and a switch stops the old engine before
# starting the new one. At queue startup no task can be running in this process: a `running` task
# was cut off by a restart. It is failed, never re-run (its paid model call may already have
# happened); the App API then settles it under its undelivered policy. On 2026-10-19 such a task
# stayed `running` for hours and blocked a release.
INTERRUPTED_ERROR = "TaskInterruptedByRestart"


async def fail_interrupted(
    store: TaskStore, workflow: str, event_type: str, limit: int = 32
) -> int:
    failed = 0
    for task_id in await store.running_ids(workflow, limit):
        task = await store.get(task_id)
        if task.status is not TaskStatus.RUNNING:
            continue
        interrupted = task.model_copy(
            update={
                "status": TaskStatus.FAILED,
                "error": INTERRUPTED_ERROR,
                "updated_at": datetime.now(UTC),
            }
        )
        event = TaskTraceEvent(
            event_type=event_type, status=TaskStatus.FAILED, data={"error_type": INTERRUPTED_ERROR}
        )
        try:
            await store.save(interrupted, event)
        except TaskVersionConflictError:
            continue
        failed += 1
    return failed


class InMemoryTaskStore(TaskStore):
    """Process-local Phase 1 store behind a durable-store-compatible interface."""

    def __init__(self) -> None:
        self._tasks: dict[UUID, TaskResponse] = {}
        self._traces: dict[UUID, list[TaskTraceEvent]] = {}
        self._submissions: dict[tuple[UUID, str, str], tuple[TaskSubmission, UUID]] = {}
        self._lock = asyncio.Lock()

    async def queued_ids(self, workflow: str, limit: int) -> list[UUID]:
        if not 1 <= limit <= 32:
            raise ValueError("queue limit must be between 1 and 32")
        async with self._lock:
            candidates = sorted(
                (
                    task
                    for task in self._tasks.values()
                    if task.workflow == workflow and task.status is TaskStatus.QUEUED
                ),
                key=lambda task: (task.created_at, task.task_id),
            )
            return [task.task_id for task in candidates[:limit]]

    async def running_ids(self, workflow: str, limit: int) -> list[UUID]:
        if not 1 <= limit <= 32:
            raise ValueError("queue limit must be between 1 and 32")
        async with self._lock:
            return [
                task.task_id
                for task in sorted(self._tasks.values(), key=lambda t: (t.created_at, t.task_id))
                if task.workflow == workflow and task.status is TaskStatus.RUNNING
            ][:limit]

    async def create(
        self, task: TaskResponse, submission: TaskSubmission | None = None
    ) -> TaskResponse:
        validate_new_task(task, submission)
        async with self._lock:
            if submission:
                key = (submission.user_id, submission.operation, submission.idempotency_key)
                existing = self._submissions.get(key)
                if existing:
                    if existing[0] != submission:
                        raise TaskSubmissionConflictError("submission body differs")
                    return self._tasks[existing[1]].model_copy(deep=True)
            if task.task_id in self._tasks:
                raise ValueError(f"Task '{task.task_id}' already exists")
            self._tasks[task.task_id] = task.model_copy(deep=True)
            self._traces[task.task_id] = [
                TaskTraceEvent(sequence=1, event_type="task_received", status=TaskStatus.QUEUED)
            ]
            if submission:
                self._submissions[key] = (submission, task.task_id)
            return task.model_copy(deep=True)

    async def find_submission(self, key: TaskSubmissionKey) -> TaskSubmissionLookup:
        async with self._lock:
            existing = self._submissions.get((key.user_id, key.operation, key.idempotency_key))
            if existing is None or existing[0].project_id != key.project_id:
                raise TaskNotFoundError("Submission not found")
            return TaskSubmissionLookup(
                **existing[0].model_dump(), task=self._tasks[existing[1]].model_copy(deep=True)
            )

    async def get(self, task_id: UUID) -> TaskResponse:
        async with self._lock:
            try:
                return self._tasks[task_id].model_copy(deep=True)
            except KeyError as exc:
                raise TaskNotFoundError(f"Task '{task_id}' was not found") from exc

    async def observe(self, task_id: UUID) -> tuple[TaskProgressSnapshot, list[TaskTraceEvent]]:
        async with self._lock:
            try:
                task = self._tasks[task_id]
                return (
                    TaskProgressSnapshot(
                        task_id=task.task_id, task_version=task.task_version,
                        workflow=task.workflow, status=task.status,
                        user_id=task.context.user_id if task.context else None,
                        project_id=task.context.project_id if task.context else None,
                        created_at=task.created_at, updated_at=task.updated_at,
                    ),
                    [event.model_copy(deep=True) for event in self._traces[task_id]],
                )
            except KeyError as exc:
                raise TaskNotFoundError("Task not found") from exc

    async def save(self, task: TaskResponse, event: TaskTraceEvent | None = None) -> TaskResponse:
        async with self._lock:
            if task.task_id not in self._tasks:
                raise TaskNotFoundError(f"Task '{task.task_id}' was not found")
            previous = self._tasks[task.task_id]
            validate_task_update(previous, task)
            saved = task.model_copy(update={"task_version": previous.task_version + 1}, deep=True)
            self._tasks[task.task_id] = saved
            if event:
                events = self._traces[task.task_id]
                events.append(event.model_copy(update={"sequence": len(events) + 1}, deep=True))
            return saved.model_copy(deep=True)

    async def append_trace(self, task_id: UUID, event: TaskTraceEvent) -> TaskTraceEvent:
        async with self._lock:
            try:
                events = self._traces[task_id]
            except KeyError as exc:
                raise TaskNotFoundError(f"Task '{task_id}' was not found") from exc
            sequenced = event.model_copy(update={"sequence": len(events) + 1}, deep=True)
            events.append(sequenced)
            return sequenced.model_copy(deep=True)

    async def trace(self, task_id: UUID) -> list[TaskTraceEvent]:
        async with self._lock:
            try:
                return [event.model_copy(deep=True) for event in self._traces[task_id]]
            except KeyError as exc:
                raise TaskNotFoundError(f"Task '{task_id}' was not found") from exc
