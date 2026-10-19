from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.schemas.task_progress import TaskProgressSnapshot
from app.schemas.tasks import TaskResponse, TaskTraceEvent
from app.tasks.store import TaskNotFoundError, TaskStore, validate_task_update
from app.tasks.submissions import (
    TaskSubmission,
    TaskSubmissionConflictError,
    TaskSubmissionKey,
    TaskSubmissionLookup,
    validate_new_task,
)


class PostgresTaskStore(TaskStore):
    """Durable task snapshots and submission keys; no implicit workflow re-execution."""

    def __init__(self, session_factory: async_sessionmaker[AsyncSession]) -> None:
        self._sessions = session_factory

    async def queued_ids(self, workflow: str, limit: int) -> list[UUID]:
        if not 1 <= limit <= 32:
            raise ValueError("queue limit must be between 1 and 32")
        async with self._sessions() as session:
            rows = await session.execute(
                text("""
                    SELECT id FROM agent_runtime_tasks
                    WHERE status='queued' AND snapshot->>'workflow'=:workflow
                    ORDER BY snapshot->>'created_at', id LIMIT :limit
                """),
                {"workflow": workflow, "limit": limit},
            )
            return list(rows.scalars())

    async def running_ids(self, workflow: str, limit: int) -> list[UUID]:
        if not 1 <= limit <= 32:
            raise ValueError("queue limit must be between 1 and 32")
        async with self._sessions() as session:
            rows = await session.execute(
                text("""
                    SELECT id FROM agent_runtime_tasks
                    WHERE status='running' AND snapshot->>'workflow'=:workflow
                    ORDER BY snapshot->>'created_at', id LIMIT :limit
                """),
                {"workflow": workflow, "limit": limit},
            )
            return list(rows.scalars())

    async def create(
        self, task: TaskResponse, submission: TaskSubmission | None = None
    ) -> TaskResponse:
        validate_new_task(task, submission)
        if task.context is None or task.context.task_id != task.task_id:
            raise ValueError("durable tasks require a complete execution context")
        async with self._sessions() as session, session.begin():
            inserted = await session.execute(
                text("""
                    INSERT INTO agent_runtime_tasks
                        (id, user_id, project_id, operation, idempotency_key, request_sha256,
                         task_version, status, snapshot)
                    VALUES (:id, :user_id, :project_id, :operation, :key, :sha, :version,
                            :status, CAST(:snapshot AS jsonb))
                    ON CONFLICT (user_id, operation, idempotency_key) DO NOTHING
                    RETURNING id
                """),
                {
                    "id": task.task_id,
                    "user_id": task.context.user_id,
                    "project_id": task.context.project_id,
                    "operation": submission.operation if submission else None,
                    "key": submission.idempotency_key if submission else None,
                    "sha": submission.request_sha256 if submission else None,
                    "version": task.task_version,
                    "status": task.status.value,
                    "snapshot": task.model_dump_json(),
                },
            )
            if inserted.scalar_one_or_none() is None:
                assert submission is not None
                existing = (
                    (
                        await session.execute(
                            text("""
                            SELECT project_id, request_sha256, snapshot FROM agent_runtime_tasks
                            WHERE user_id=:user_id AND operation=:operation AND idempotency_key=:key
                        """),
                            {
                                "user_id": submission.user_id,
                                "operation": submission.operation,
                                "key": submission.idempotency_key,
                            },
                        )
                    )
                    .mappings()
                    .one()
                )
                if (
                    existing["project_id"] != submission.project_id
                    or existing["request_sha256"] != submission.request_sha256
                ):
                    raise TaskSubmissionConflictError("submission body differs")
                return TaskResponse.model_validate(existing["snapshot"])
            await self._append(
                session, task.task_id, TaskTraceEvent(event_type="task_received", status="queued")
            )
            return task.model_copy(deep=True)

    async def get(self, task_id: UUID) -> TaskResponse:
        async with self._sessions() as session:
            snapshot = (
                await session.execute(
                    text("SELECT snapshot FROM agent_runtime_tasks WHERE id=:id"), {"id": task_id}
                )
            ).scalar_one_or_none()
            if snapshot is None:
                raise TaskNotFoundError("Task not found")
            return TaskResponse.model_validate(snapshot)

    async def observe(self, task_id: UUID) -> tuple[TaskProgressSnapshot, list[TaskTraceEvent]]:
        async with self._sessions() as session:
            # One statement gives snapshot + traces the same MVCC view, without
            # locking or racing a terminal commit between two independent reads.
            row = (
                (await session.execute(
                    text("""
                        SELECT t.id AS task_id, t.task_version, t.status, t.user_id, t.project_id,
                            t.snapshot->>'workflow' AS workflow,
                            t.snapshot->>'created_at' AS created_at,
                            t.snapshot->>'updated_at' AS updated_at,
                            COALESCE((
                                SELECT jsonb_agg(e.event ORDER BY e.sequence)
                                FROM agent_runtime_task_traces e WHERE e.task_id=t.id
                            ), '[]'::jsonb) AS events
                        FROM agent_runtime_tasks t WHERE t.id=:id
                    """),
                    {"id": task_id},
                ))
                .mappings()
                .one_or_none()
            )
            if row is None:
                raise TaskNotFoundError("Task not found")
            return (
                TaskProgressSnapshot.model_validate({
                    key: row[key] for key in (
                        "task_id", "task_version", "status", "user_id", "project_id",
                        "workflow", "created_at", "updated_at",
                    )
                }),
                [TaskTraceEvent.model_validate(event) for event in row["events"]],
            )

    async def find_submission(self, key: TaskSubmissionKey) -> TaskSubmissionLookup:
        async with self._sessions() as session:
            row = (
                (
                    await session.execute(
                        text("""
                        SELECT snapshot, request_sha256 FROM agent_runtime_tasks
                        WHERE user_id=:user_id AND project_id=:project_id
                            AND operation=:operation AND idempotency_key=:idempotency_key
                    """),
                        key.model_dump(),
                    )
                )
                .mappings()
                .one_or_none()
            )
            if row is None:
                raise TaskNotFoundError("Submission not found")
            return TaskSubmissionLookup(
                **key.model_dump(),
                request_sha256=row["request_sha256"],
                task=TaskResponse.model_validate(row["snapshot"]),
            )

    async def save(self, task: TaskResponse, event: TaskTraceEvent | None = None) -> TaskResponse:
        async with self._sessions() as session, session.begin():
            snapshot = (
                await session.execute(
                    text("SELECT snapshot FROM agent_runtime_tasks WHERE id=:id FOR UPDATE"),
                    {"id": task.task_id},
                )
            ).scalar_one_or_none()
            if snapshot is None:
                raise TaskNotFoundError("Task not found")
            previous = TaskResponse.model_validate(snapshot)
            validate_task_update(previous, task)
            saved = task.model_copy(update={"task_version": previous.task_version + 1}, deep=True)
            await session.execute(
                text("""
                    UPDATE agent_runtime_tasks SET snapshot=CAST(:snapshot AS jsonb),
                        status=:status, task_version=:version WHERE id=:id
                """),
                {
                    "id": task.task_id,
                    "snapshot": saved.model_dump_json(),
                    "status": saved.status.value,
                    "version": saved.task_version,
                },
            )
            if event:
                await self._append(session, task.task_id, event)
            return saved

    async def _append(
        self, session: AsyncSession, task_id: UUID, event: TaskTraceEvent
    ) -> TaskTraceEvent:
        sequence = (
            await session.execute(
                text("""
                    UPDATE agent_runtime_tasks SET trace_sequence=trace_sequence+1
                    WHERE id=:id RETURNING trace_sequence
                """),
                {"id": task_id},
            )
        ).scalar_one_or_none()
        if sequence is None:
            raise TaskNotFoundError("Task not found")
        sequenced = event.model_copy(update={"sequence": sequence}, deep=True)
        await session.execute(
            text("""
                INSERT INTO agent_runtime_task_traces (task_id, sequence, event)
                VALUES (:id, :sequence, CAST(:event AS jsonb))
            """),
            {"id": task_id, "sequence": sequence, "event": sequenced.model_dump_json()},
        )
        return sequenced

    async def append_trace(self, task_id: UUID, event: TaskTraceEvent) -> TaskTraceEvent:
        async with self._sessions() as session, session.begin():
            return await self._append(session, task_id, event)

    async def trace(self, task_id: UUID) -> list[TaskTraceEvent]:
        await self.get(task_id)
        async with self._sessions() as session:
            events = await session.execute(
                text("""
                    SELECT event FROM agent_runtime_task_traces
                    WHERE task_id=:id ORDER BY sequence
                """),
                {"id": task_id},
            )
            return [TaskTraceEvent.model_validate(value) for value in events.scalars()]
