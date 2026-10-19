from datetime import UTC, datetime
from uuid import UUID

from app.agents.base import AgentExecutionError
from app.agents.context import AgentContext
from app.agents.manager import AgentManager
from app.agents.presentation import PRESENTATION_AGENT_NAME
from app.models.stage_progress import record_model_stages
from app.presentation.diagnostics import failure_diagnostic
from app.presentation.store import (
    PRESENTATION_WORKFLOW,
    PresentationSubmissionLookup,
    PresentationTaskNotFoundError,
    PresentationTaskStore,
)
from app.schemas.presentation import (
    CreatePresentationRequest,
    PresentationAgentOutput,
    PresentationStatus,
    PresentationTask,
)
from app.schemas.task_progress import TaskProgressResponse
from app.schemas.tasks import CreateTaskRequest
from app.tasks.progress import task_progress
from app.tasks.store import TaskVersionConflictError
from app.tasks.submissions import TaskSubmissionKey, submission_for


class PresentationService:
    def __init__(self, agent_manager: AgentManager, store: PresentationTaskStore) -> None:
        self._agent_manager = agent_manager
        self._store = store

    async def submit(
        self,
        request: CreatePresentationRequest,
        *,
        idempotency_key: str | None = None,
        request_sha256: str | None = None,
    ) -> PresentationTask:
        task = PresentationTask(request=request)
        submission = None
        if idempotency_key is not None:
            submission = submission_for(
                CreateTaskRequest(
                    user_id=request.user_id,
                    project_id=request.project_id,
                    category="presentation_generation",
                    input=request.model_dump(mode="json", exclude={"user_id", "project_id"}),
                ),
                PRESENTATION_WORKFLOW,
                "presentation.create",
                idempotency_key,
                request_sha256,
            )
        return await self._store.create(task, submission)

    async def queued_ids(self, limit: int) -> list[UUID]:
        return await self._store.queued_ids(limit)

    async def fail_interrupted(self, limit: int) -> int:
        return await self._store.fail_interrupted(limit)

    async def find_submission(self, key: TaskSubmissionKey) -> PresentationSubmissionLookup:
        return await self._store.find_submission(key)

    async def execute(self, task_id: UUID) -> PresentationTask:
        task = await self._store.get(task_id)
        if task.status in {
            PresentationStatus.RUNNING,
            PresentationStatus.COMPLETED,
            PresentationStatus.FAILED,
        }:
            return task
        task = task.model_copy(
            update={"status": PresentationStatus.RUNNING, "updated_at": datetime.now(UTC)}
        )
        try:
            task = await self._store.save(task)
        except TaskVersionConflictError:
            return await self._store.get(task_id)
        request = task.request
        context = AgentContext(
            task_id=task.task_id,
            project_id=request.project_id,
            user_id=request.user_id,
            category="presentation_generation",
            input=request.model_dump(
                mode="json", exclude={"project_id", "user_id"}, exclude_none=True
            ),
            metadata={"phase": 4},
        )
        failure = None
        try:
            with record_model_stages(
                task_id, lambda event: self._store.append_trace(task_id, event)
            ):
                execution = await self._agent_manager.execute(PRESENTATION_AGENT_NAME, context)
            result = PresentationAgentOutput.model_validate(execution.output)
            task = task.model_copy(
                update={
                    "status": PresentationStatus.COMPLETED,
                    "result": result,
                    "updated_at": datetime.now(UTC),
                },
                deep=True,
            )
        except (AgentExecutionError, ValueError) as exc:
            cause = exc.__cause__
            failure = failure_diagnostic(cause if isinstance(cause, Exception) else exc)
            task = task.model_copy(
                update={
                    "status": PresentationStatus.FAILED,
                    "error": type(cause).__name__ if cause else type(exc).__name__,
                    "updated_at": datetime.now(UTC),
                }
            )
        return await self._store.save(task, failure=failure)

    async def progress(
        self, task_id: UUID, user_id: UUID, project_id: UUID
    ) -> TaskProgressResponse:
        task, events = await self._store.observe(task_id)
        if task.user_id != user_id or task.project_id != project_id:
            raise PresentationTaskNotFoundError("Presentation task not found")
        return task_progress(task, events)

    async def get(self, task_id: UUID) -> PresentationTask:
        return await self._store.get(task_id)
