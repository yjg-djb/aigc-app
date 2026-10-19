from datetime import UTC, datetime
from uuid import UUID, uuid4

from pydantic import JsonValue

from app.agents.context import AgentContext
from app.models.stage_progress import record_model_stages
from app.schemas.task_progress import TaskProgressResponse
from app.schemas.tasks import (
    CreateTaskRequest,
    TaskResponse,
    TaskStatus,
    TaskTraceEvent,
    TaskTraceResponse,
)
from app.tasks.progress import task_progress
from app.tasks.store import (
    TaskNotFoundError,
    TaskStore,
    TaskVersionConflictError,
    fail_interrupted,
)
from app.tasks.submissions import TaskSubmissionKey, TaskSubmissionLookup, submission_for
from app.workflows.engine import WorkflowEngine
from app.workflows.progress import reset_progress_callback, set_progress_callback


class TaskOrchestrator:
    """Creates tasks, runs workflows and owns externally visible execution state."""

    def __init__(self, workflow_engine: WorkflowEngine, store: TaskStore) -> None:
        self._workflow_engine = workflow_engine
        self._store = store

    def _root_error_name(self, error: BaseException) -> str:
        root = error
        seen: set[int] = set()
        while root.__cause__ is not None and id(root) not in seen:
            seen.add(id(root))
            root = root.__cause__
        return type(root).__name__

    async def submit(
        self,
        request: CreateTaskRequest,
        *,
        idempotency_key: str | None = None,
        operation: str = "tasks.create",
        request_sha256: str | None = None,
    ) -> TaskResponse:
        now = datetime.now(UTC)
        task = TaskResponse(
            task_id=uuid4(),
            workflow=self._workflow_engine.workflow_name,
            status=TaskStatus.QUEUED,
            created_at=now,
            updated_at=now,
        )
        task_context = AgentContext(
            task_id=task.task_id,
            project_id=request.project_id,
            user_id=request.user_id,
            category=request.category,
            input=request.input,
            metadata=request.metadata,
        )
        task = task.model_copy(update={"context": task_context})
        submission = (
            submission_for(request, task.workflow, operation, idempotency_key, request_sha256)
            if idempotency_key is not None
            else None
        )
        return await self._store.create(task, submission)

    async def find_submission(self, key: TaskSubmissionKey) -> TaskSubmissionLookup:
        found = await self._store.find_submission(key)
        if found.task.workflow != self._workflow_engine.workflow_name:
            raise TaskNotFoundError("Task workflow not found")
        return found

    async def queued_ids(self, limit: int) -> list[UUID]:
        return await self._store.queued_ids(self._workflow_engine.workflow_name, limit)

    async def fail_interrupted(self, limit: int) -> int:
        return await fail_interrupted(
            self._store, self._workflow_engine.workflow_name, "workflow_failed", limit
        )

    async def execute(self, task_id: UUID) -> TaskResponse:
        task = await self.status(task_id)
        if task.status in {TaskStatus.RUNNING, TaskStatus.COMPLETED, TaskStatus.FAILED}:
            return task
        context = task.context
        if context is None:
            raise RuntimeError(f"Task '{task_id}' has no execution context")

        task = task.model_copy(
            update={"status": TaskStatus.RUNNING, "updated_at": datetime.now(UTC)}
        )
        try:
            task = await self._store.save(
                task, TaskTraceEvent(event_type="workflow_started", status=TaskStatus.RUNNING)
            )
        except TaskVersionConflictError:
            # Another executor claimed this exact task. Never run the graph twice.
            return await self.status(task_id)

        async def record_progress(
            event_type: str,
            node: str,
            agent: str,
            data: dict[str, JsonValue],
        ) -> None:
            await self._store.append_trace(
                task_id,
                TaskTraceEvent(
                    event_type=event_type,
                    status=(
                        TaskStatus.RUNNING
                        if event_type == "node_started"
                        else "failed"
                        if event_type == "node_failed"
                        else TaskStatus.COMPLETED
                    ),
                    node=node if event_type == "node_completed" else None,
                    agent=agent,
                    data={**data, "stage": node},
                ),
            )

        progress_token = set_progress_callback(record_progress)

        try:
            with record_model_stages(
                task_id, lambda event: self._store.append_trace(task_id, event)
            ):
                workflow_result = await self._workflow_engine.run(context, str(task_id))
        except Exception as exc:
            snapshot = await self._workflow_engine.snapshot(str(task_id))
            task = task.model_copy(
                update={
                    "status": TaskStatus.FAILED,
                    "context": snapshot.context if snapshot is not None else task.context,
                    "result": (
                        snapshot.context.intermediate_results
                        if snapshot is not None
                        else task.result
                    ),
                    "error": self._root_error_name(exc),
                    "updated_at": datetime.now(UTC),
                },
                deep=True,
            )
            event = TaskTraceEvent(
                event_type="workflow_failed",
                status=TaskStatus.FAILED,
                data={"error_type": self._root_error_name(exc)},
            )
        else:
            task = task.model_copy(
                update={
                    "status": TaskStatus.COMPLETED,
                    "context": workflow_result.context,
                    "result": workflow_result.context.intermediate_results,
                    "updated_at": datetime.now(UTC),
                },
                deep=True,
            )
            event = TaskTraceEvent(event_type="workflow_completed", status=TaskStatus.COMPLETED)
        finally:
            reset_progress_callback(progress_token)
        # A lost commit acknowledgement is a storage uncertainty, not a failed graph.
        # Commit the terminal snapshot and trace together, outside the workflow catch.
        return await self._store.save(task, event)

    async def status(self, task_id: UUID) -> TaskResponse:
        task = await self._store.get(task_id)
        if task.workflow != self._workflow_engine.workflow_name:
            raise TaskNotFoundError("Task workflow not found")
        return task

    async def progress(
        self, task_id: UUID, user_id: UUID, project_id: UUID
    ) -> TaskProgressResponse:
        task, events = await self._store.observe(task_id)
        if (
            task.workflow != self._workflow_engine.workflow_name
            or task.user_id != user_id
            or task.project_id != project_id
        ):
            raise TaskNotFoundError("Task not found")
        return task_progress(task, events)

    async def trace(self, task_id: UUID) -> TaskTraceResponse:
        await self.status(task_id)
        events = await self._store.trace(task_id)
        return TaskTraceResponse(task_id=task_id, events=events)
