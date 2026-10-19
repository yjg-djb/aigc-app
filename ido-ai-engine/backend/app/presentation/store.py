from abc import ABC, abstractmethod
from uuid import UUID

from app.agents.context import AgentContext
from app.presentation.diagnostics import PresentationFailureDiagnostic
from app.schemas.presentation import (
    CreatePresentationRequest,
    PresentationAgentOutput,
    PresentationStatus,
    PresentationTask,
)
from app.schemas.task_progress import TaskProgressSnapshot
from app.schemas.tasks import TaskResponse, TaskStatus, TaskTraceEvent
from app.tasks.store import (
    InMemoryTaskStore,
    TaskNotFoundError,
    TaskStore,
    TaskVersionConflictError,
    fail_interrupted,
)
from app.tasks.submissions import TaskSubmission, TaskSubmissionKey

PRESENTATION_WORKFLOW = "presentation_runtime_v1"


class PresentationTaskNotFoundError(LookupError):
    pass


class PresentationSubmissionLookup(TaskSubmission):
    task: PresentationTask


def runtime_task(task: PresentationTask) -> TaskResponse:
    return TaskResponse(
        task_id=task.task_id,
        task_version=task.task_version,
        workflow=PRESENTATION_WORKFLOW,
        status=TaskStatus(task.status.value),
        created_at=task.created_at,
        updated_at=task.updated_at,
        error=task.error,
        result=task.result.model_dump(mode="json") if task.result else None,
        context=AgentContext(
            task_id=task.task_id,
            user_id=task.request.user_id,
            project_id=task.request.project_id,
            category="presentation_generation",
            input=task.request.model_dump(mode="json", exclude={"user_id", "project_id"}),
        ),
    )


def presentation_task(task: TaskResponse) -> PresentationTask:
    if task.workflow != PRESENTATION_WORKFLOW or task.context is None:
        raise PresentationTaskNotFoundError("Presentation workflow not found")
    return PresentationTask(
        task_id=task.task_id,
        task_version=task.task_version,
        status=PresentationStatus(task.status.value),
        created_at=task.created_at,
        updated_at=task.updated_at,
        error=task.error,
        request=CreatePresentationRequest.model_validate(
            {
                **task.context.input,
                "user_id": task.context.user_id,
                "project_id": task.context.project_id,
            }
        ),
        result=PresentationAgentOutput.model_validate(task.result)
        if task.result is not None
        else None,
    )


class PresentationTaskStore(ABC):
    @abstractmethod
    async def create(
        self, task: PresentationTask, submission: TaskSubmission | None = None
    ) -> PresentationTask: ...

    @abstractmethod
    async def get(self, task_id: UUID) -> PresentationTask: ...

    @abstractmethod
    async def save(
        self, task: PresentationTask, *, failure: PresentationFailureDiagnostic | None = None
    ) -> PresentationTask: ...

    @abstractmethod
    async def append_trace(self, task_id: UUID, event: TaskTraceEvent) -> TaskTraceEvent: ...

    @abstractmethod
    async def observe(self, task_id: UUID) -> tuple[TaskProgressSnapshot, list[TaskTraceEvent]]: ...

    @abstractmethod
    async def queued_ids(self, limit: int) -> list[UUID]: ...

    @abstractmethod
    async def fail_interrupted(self, limit: int) -> int: ...

    @abstractmethod
    async def find_submission(self, key: TaskSubmissionKey) -> PresentationSubmissionLookup: ...


class RuntimePresentationTaskStore(PresentationTaskStore):
    """Shared durable mechanics, distinct display workflow and task DTO."""

    def __init__(self, store: TaskStore) -> None:
        self._runtime = store

    async def create(
        self, task: PresentationTask, submission: TaskSubmission | None = None
    ) -> PresentationTask:
        if submission and submission.operation != "presentation.create":
            raise ValueError("invalid presentation operation")
        return presentation_task(await self._runtime.create(runtime_task(task), submission))

    async def get(self, task_id: UUID) -> PresentationTask:
        try:
            return presentation_task(await self._runtime.get(task_id))
        except TaskNotFoundError as exc:
            raise PresentationTaskNotFoundError("Presentation task not found") from exc

    async def save(
        self, task: PresentationTask, *, failure: PresentationFailureDiagnostic | None = None
    ) -> PresentationTask:
        if failure is not None and task.status is not PresentationStatus.FAILED:
            raise ValueError("failure evidence requires a failed task")
        previous = await self.get(task.task_id)
        if previous.request != task.request:
            raise TaskVersionConflictError("presentation input is immutable")
        saved = await self._runtime.save(
            runtime_task(task),
            TaskTraceEvent(
                event_type=f"presentation_{task.status.value}", status=task.status.value,
                data={"diagnostic": failure.model_dump(mode="json")} if failure else {},
            ),
        )
        return presentation_task(saved)

    async def append_trace(self, task_id: UUID, event: TaskTraceEvent) -> TaskTraceEvent:
        # Internal writer for the task already claimed by PresentationService.
        return await self._runtime.append_trace(task_id, event)

    async def observe(self, task_id: UUID) -> tuple[TaskProgressSnapshot, list[TaskTraceEvent]]:
        try:
            task, events = await self._runtime.observe(task_id)
        except TaskNotFoundError as exc:
            raise PresentationTaskNotFoundError("Presentation task not found") from exc
        if task.workflow != PRESENTATION_WORKFLOW:
            raise PresentationTaskNotFoundError("Presentation workflow not found")
        return task, events

    async def queued_ids(self, limit: int) -> list[UUID]:
        return await self._runtime.queued_ids(PRESENTATION_WORKFLOW, limit)

    async def fail_interrupted(self, limit: int) -> int:
        return await fail_interrupted(
            self._runtime, PRESENTATION_WORKFLOW, "presentation_failed", limit
        )

    async def find_submission(self, key: TaskSubmissionKey) -> PresentationSubmissionLookup:
        if key.operation != "presentation.create":
            raise PresentationTaskNotFoundError("Presentation submission not found")
        try:
            found = await self._runtime.find_submission(key)
        except TaskNotFoundError as exc:
            raise PresentationTaskNotFoundError("Presentation submission not found") from exc
        return PresentationSubmissionLookup(
            **found.model_dump(exclude={"task"}), task=presentation_task(found.task)
        )


class InMemoryPresentationTaskStore(RuntimePresentationTaskStore):
    def __init__(self) -> None:
        super().__init__(InMemoryTaskStore())
