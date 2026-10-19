import asyncio
import os
from collections.abc import AsyncIterator
from hashlib import sha256
from pathlib import Path
from uuid import uuid4

import httpx
import pytest
from pydantic import SecretStr
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.api import task_access
from app.config.settings import Settings
from app.main import app
from app.schemas.tasks import CreateTaskRequest, TaskResponse, TaskStatus, TaskTraceEvent
from app.tasks.dependencies import get_task_orchestrator
from app.tasks.orchestrator import TaskOrchestrator
from app.tasks.postgres_store import PostgresTaskStore
from app.tasks.queue import TaskQueueWorker
from app.tasks.store import TaskNotFoundError, TaskVersionConflictError
from app.tasks.submissions import TaskSubmissionConflictError, TaskSubmissionKey
from tests.test_orchestrator import build_orchestrator
from tests.test_production_workflow import build_production_engine

TEST_URL = "postgresql+asyncpg://agent_test:synthetic_only@127.0.0.1:56434/agent_durable"
configured = os.environ.get("AGENT_DURABLE_TEST_DATABASE_URL")
if configured is not None and configured != TEST_URL:
    raise RuntimeError("Only the task-owned isolated PostgreSQL test database is allowed")
pytestmark = pytest.mark.skipif(configured is None, reason="isolated PostgreSQL not configured")
MIGRATION_SQL = "\n".join(
    (Path(__file__).parents[1] / "migrations" / name).read_text(encoding="utf-8")
    for name in ("0003_durable_creative_tasks.sql", "0004_task_queue_index.sql")
)


@pytest.fixture
async def database() -> AsyncIterator[AsyncEngine]:
    schema = "task_test_" + uuid4().hex
    engine = create_async_engine(
        TEST_URL,
        poolclass=NullPool,
        connect_args={"server_settings": {"search_path": schema}, "timeout": 5},
    )
    async with engine.begin() as connection:
        await connection.execute(text(f'CREATE SCHEMA "{schema}"'))
        raw = await connection.get_raw_connection()
        await raw.driver_connection.execute(MIGRATION_SQL)
    try:
        yield engine
    finally:
        async with engine.begin() as connection:
            # A generated identifier in a fixed test database; never a user schema.
            assert schema.startswith("task_test_") and len(schema) == 42
            await connection.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
        await engine.dispose()


def store(engine: AsyncEngine) -> PostgresTaskStore:
    return PostgresTaskStore(async_sessionmaker(engine, expire_on_commit=False))


def orchestrator(engine: AsyncEngine) -> TaskOrchestrator:
    runtime = build_orchestrator()
    return TaskOrchestrator(runtime._workflow_engine, store(engine))


def request() -> CreateTaskRequest:
    return CreateTaskRequest(
        user_id=uuid4(), project_id=uuid4(), category="creative", input={"request": "Blue jacket"}
    )


def key_for(value: CreateTaskRequest, key: str) -> TaskSubmissionKey:
    return TaskSubmissionKey(
        user_id=value.user_id,
        project_id=value.project_id,
        operation="tasks.create",
        idempotency_key=key,
    )


async def test_concurrent_retries_create_one_task_with_complete_context(
    database: AsyncEngine,
) -> None:
    value, key = request(), str(uuid4())
    results = await asyncio.gather(
        *(orchestrator(database).submit(value, idempotency_key=key) for _ in range(8))
    )
    assert len({task.task_id for task in results}) == 1
    assert all(task.context is not None and task.context.input == value.input for task in results)
    assert all(task.task_version == 1 for task in results)
    assert len(await store(database).trace(results[0].task_id)) == 1
    changed = value.model_copy(update={"input": {"request": "Different jacket"}})
    with pytest.raises(TaskSubmissionConflictError):
        await orchestrator(database).submit(changed, idempotency_key=key)


async def test_submission_lookup_is_owner_project_and_operation_scoped(
    database: AsyncEngine,
) -> None:
    value, key = request(), str(uuid4())
    original = await orchestrator(database).submit(value, idempotency_key=key)
    for replacement in (
        {"user_id": uuid4()},
        {"project_id": uuid4()},
        {"operation": "production.create"},
    ):
        with pytest.raises(TaskNotFoundError):
            await store(database).find_submission(
                key_for(value, key).model_copy(update=replacement)
            )
    with pytest.raises(TaskSubmissionConflictError):
        await orchestrator(database).submit(
            value.model_copy(update={"project_id": uuid4()}), idempotency_key=key
        )
    other = await orchestrator(database).submit(
        value.model_copy(update={"user_id": uuid4()}), idempotency_key=key
    )
    assert other.task_id != original.task_id


async def test_recreated_runtime_recovers_queued_task_and_executes_only_once(
    database: AsyncEngine,
) -> None:
    value, key = request(), str(uuid4())
    task = await orchestrator(database).submit(value, idempotency_key=key)
    await database.dispose()
    runtimes = [orchestrator(database) for _ in range(6)]
    await asyncio.gather(*(runtime.execute(task.task_id) for runtime in runtimes))
    latest = (await orchestrator(database).find_submission(key_for(value, key))).task
    assert latest.status is TaskStatus.COMPLETED
    assert latest.task_version == 3
    assert latest.result is not None
    events = await store(database).trace(task.task_id)
    assert sum(event.event_type == "workflow_started" for event in events) == 1
    assert sum(event.event_type == "workflow_completed" for event in events) == 1
    assert [event.sequence for event in events] == list(range(1, len(events) + 1))
    replay = await orchestrator(database).submit(value, idempotency_key=key)
    assert replay == latest
    assert await orchestrator(database).execute(task.task_id) == latest
    assert await store(database).trace(task.task_id) == events


async def test_running_task_survives_restart_without_automatic_reexecution(
    database: AsyncEngine,
) -> None:
    runtime = orchestrator(database)
    value, key = request(), str(uuid4())
    task = await runtime.submit(value, idempotency_key=key)
    started = asyncio.Event()

    async def interrupted_run(*args: object, **kwargs: object) -> None:
        started.set()
        await asyncio.Event().wait()

    runtime._workflow_engine.run = interrupted_run  # type: ignore[method-assign, assignment]
    running = asyncio.create_task(runtime.execute(task.task_id))
    await asyncio.wait_for(started.wait(), 5)
    running.cancel()
    with pytest.raises(asyncio.CancelledError):
        await running
    await database.dispose()
    recovered = (await orchestrator(database).find_submission(key_for(value, key))).task
    assert recovered.status is TaskStatus.RUNNING
    assert recovered.task_version == 2
    assert await orchestrator(database).execute(task.task_id) == recovered
    assert len(await store(database).trace(task.task_id)) == 2


async def test_queue_startup_fails_a_task_cut_off_by_a_restart_and_never_reruns_it(
    database: AsyncEngine,
) -> None:
    # 2026-10-19: a task left running by a restart stayed running for hours and blocked a release.
    from app.tasks.queue import run_task_queues
    from app.tasks.store import INTERRUPTED_ERROR

    runtime = orchestrator(database)
    task = await runtime.submit(request(), idempotency_key=str(uuid4()))
    started = asyncio.Event()

    async def interrupted_run(*args: object, **kwargs: object) -> None:
        started.set()
        await asyncio.Event().wait()

    runtime._workflow_engine.run = interrupted_run  # type: ignore[method-assign, assignment]
    running = asyncio.create_task(runtime.execute(task.task_id))
    await asyncio.wait_for(started.wait(), 5)
    running.cancel()
    with pytest.raises(asyncio.CancelledError):
        await running
    restarted = orchestrator(database)
    calls: list[object] = []

    async def never(*args: object, **kwargs: object) -> None:
        calls.append(args)

    restarted._workflow_engine.run = never  # type: ignore[method-assign, assignment]
    async with run_task_queues([TaskQueueWorker("creative", restarted)], shutdown_seconds=0):
        pass
    failed = await store(database).get(task.task_id)
    assert failed.status is TaskStatus.FAILED and failed.error == INTERRUPTED_ERROR
    assert failed.task_version == 3 and not calls
    events = await store(database).trace(task.task_id)
    assert events[-1].event_type == "workflow_failed"
    assert events[-1].data == {"error_type": INTERRUPTED_ERROR}


async def test_terminal_write_and_trace_rollback_together(database: AsyncEngine) -> None:
    task = await orchestrator(database).submit(request(), idempotency_key=str(uuid4()))
    async with database.begin() as connection:
        raw = await connection.get_raw_connection()
        await raw.driver_connection.execute("""
            CREATE FUNCTION fail_terminal_trace() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                IF NEW.event->>'event_type' = 'workflow_completed' THEN
                    RAISE EXCEPTION 'SYNTHETIC_TRACE_FAILURE';
                END IF;
                RETURN NEW;
            END; $$;
            CREATE TRIGGER fail_terminal_trace BEFORE INSERT ON agent_runtime_task_traces
                FOR EACH ROW EXECUTE FUNCTION fail_terminal_trace();
        """)
    with pytest.raises(Exception, match="SYNTHETIC_TRACE_FAILURE"):
        await orchestrator(database).execute(task.task_id)
    current = await store(database).get(task.task_id)
    assert current.status is TaskStatus.RUNNING
    assert current.task_version == 2
    assert current.error is None
    events = await store(database).trace(task.task_id)
    assert not any(
        event.event_type in {"workflow_completed", "workflow_failed"} for event in events
    )
    assert await orchestrator(database).execute(task.task_id) == current


async def test_compare_and_save_guards_stale_and_terminal_writes(database: AsyncEngine) -> None:
    task = await orchestrator(database).submit(request(), idempotency_key=str(uuid4()))
    running = task.model_copy(update={"status": TaskStatus.RUNNING})
    results = await asyncio.gather(
        store(database).save(running), store(database).save(running), return_exceptions=True
    )
    assert sum(isinstance(result, TaskVersionConflictError) for result in results) == 1
    current = await store(database).get(task.task_id)
    with pytest.raises(TaskVersionConflictError, match="transition"):
        await store(database).save(current.model_copy(update={"status": TaskStatus.QUEUED}))
    final = await store(database).save(current.model_copy(update={"status": TaskStatus.FAILED}))
    with pytest.raises(TaskVersionConflictError, match="terminal"):
        await store(database).save(final)
    async with database.begin() as connection:
        with pytest.raises(Exception, match="AGENT_TASK_VERSION_CONFLICT"):
            await connection.execute(
                text("UPDATE agent_runtime_tasks SET task_version=task_version+1 WHERE id=:id"),
                {"id": task.task_id},
            )


async def test_progress_trace_sequence_is_atomic(database: AsyncEngine) -> None:
    task = await orchestrator(database).submit(request(), idempotency_key=str(uuid4()))
    events = await asyncio.gather(
        *(
            store(database).append_trace(
                task.task_id, TaskTraceEvent(event_type=f"synthetic_{i}", status="queued")
            )
            for i in range(12)
        )
    )
    assert sorted(event.sequence for event in events) == list(range(2, 14))
    assert len(await store(database).trace(task.task_id)) == 13
    assert (await store(database).get(task.task_id)).task_version == 1


async def test_initial_trace_failure_leaves_no_half_created_task(
    database: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    persistence = store(database)
    runtime = TaskOrchestrator(build_orchestrator()._workflow_engine, persistence)
    value, key = request(), str(uuid4())
    original_append = persistence._append

    async def append_then_fail(*args: object, **kwargs: object) -> TaskTraceEvent:
        await original_append(*args, **kwargs)  # type: ignore[arg-type]
        raise OSError("synthetic initial trace failure")

    monkeypatch.setattr(persistence, "_append", append_then_fail)
    with pytest.raises(OSError, match="initial trace"):
        await runtime.submit(value, idempotency_key=key)
    with pytest.raises(TaskNotFoundError):
        await store(database).find_submission(key_for(value, key))
    async with database.connect() as connection:
        assert (
            await connection.execute(text("SELECT count(*) FROM agent_runtime_tasks"))
        ).scalar_one() == 0
        assert (
            await connection.execute(text("SELECT count(*) FROM agent_runtime_task_traces"))
        ).scalar_one() == 0


async def test_lost_terminal_ack_does_not_rewrite_committed_success(
    database: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    persistence = store(database)
    runtime = TaskOrchestrator(build_orchestrator()._workflow_engine, persistence)
    value, key = request(), str(uuid4())
    task = await runtime.submit(value, idempotency_key=key)
    original_save = persistence.save

    async def save_then_lose_ack(
        task: TaskResponse, event: TaskTraceEvent | None = None
    ) -> TaskResponse:
        saved = await original_save(task, event)
        if saved.status is TaskStatus.COMPLETED:
            raise OSError("synthetic lost commit acknowledgement")
        return saved

    monkeypatch.setattr(persistence, "save", save_then_lose_ack)
    with pytest.raises(OSError, match="lost commit"):
        await runtime.execute(task.task_id)
    recovered = (await orchestrator(database).find_submission(key_for(value, key))).task
    assert recovered.status is TaskStatus.COMPLETED and recovered.error is None
    assert await orchestrator(database).execute(task.task_id) == recovered
    events = await store(database).trace(task.task_id)
    assert sum(event.event_type == "workflow_started" for event in events) == 1
    assert sum(event.event_type == "workflow_completed" for event in events) == 1
    assert not any(event.event_type == "workflow_failed" for event in events)


async def test_production_http_auth_replay_lookup_and_conflict(
    database: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    engine, provider = build_production_engine()
    runtime = TaskOrchestrator(engine, store(database))
    token = "synthetic-only-agent-service-token-0001"
    monkeypatch.setattr(
        task_access,
        "get_settings",
        lambda: Settings(
            _env_file=None, task_store_backend="postgres", task_service_token=SecretStr(token)
        ),
    )
    app.dependency_overrides[get_task_orchestrator] = lambda: runtime
    payload = {
        "user_id": str(uuid4()),
        "project_id": str(uuid4()),
        "creative": {"text": "Blue ski jacket"},
        "skip_presentation": True,
    }
    key = str(uuid4())
    headers = {"Authorization": f"Bearer {token}", "Idempotency-Key": key}
    try:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app), base_url="https://synthetic.invalid"
        ) as client:
            assert (await client.post("/api/v1/production/tasks", json=payload)).status_code == 401
            assert (
                await client.post(
                    "/api/v1/production/tasks",
                    json=payload,
                    headers={"Authorization": headers["Authorization"]},
                )
            ).status_code == 422
            created = await client.post("/api/v1/production/tasks", json=payload, headers=headers)
            assert created.status_code == 202
            assert created.json()["status"] == "queued" and len(provider.calls) == 0
            await TaskQueueWorker("creative-test", runtime).run_once()
            assert len(provider.calls) == 1
            replay = await client.post("/api/v1/production/tasks", json=payload, headers=headers)
            assert replay.status_code == 202
            assert replay.json()["task_id"] == created.json()["task_id"]
            assert len(provider.calls) == 1
            params = {"user_id": payload["user_id"], "project_id": payload["project_id"]}
            found = await client.get(
                f"/api/v1/production/submissions/{key}", params=params, headers=headers
            )
            assert found.status_code == 200 and found.json()["task"]["status"] == "completed"
            assert found.json()["idempotency_key"] == key
            assert found.json()["request_sha256"] == sha256(created.request.content).hexdigest()
            assert (
                await client.get(
                    f"/api/v1/production/submissions/{key}",
                    params={**params, "user_id": str(uuid4())},
                    headers=headers,
                )
            ).status_code == 404
            assert (
                await client.get(f"/api/v1/production/submissions/{key}", params=params)
            ).status_code == 401
            changed = {**payload, "creative": {"text": "Red jacket"}}
            assert (
                await client.post("/api/v1/production/tasks", json=changed, headers=headers)
            ).status_code == 409
            assert len(provider.calls) == 1
    finally:
        app.dependency_overrides.clear()


async def test_progress_observation_is_atomic_during_terminal_commit(database: AsyncEngine) -> None:
    runtime, value = orchestrator(database), request()
    task = await runtime.submit(value)
    repository = store(database)
    running = await repository.save(
        task.model_copy(update={"status": TaskStatus.RUNNING}),
        TaskTraceEvent(event_type="workflow_started", status="running"),
    )
    observations = []

    async def read_repeatedly():
        for _ in range(12):
            observations.append(await repository.observe(task.task_id))

    await asyncio.gather(
        read_repeatedly(),
        repository.save(
            running.model_copy(update={"status": TaskStatus.COMPLETED}),
            TaskTraceEvent(event_type="workflow_completed", status="completed"),
        ),
    )
    observations.append(await repository.observe(task.task_id))
    for snapshot, events in observations:
        terminal_events = [event for event in events if event.event_type == "workflow_completed"]
        assert (snapshot.status == TaskStatus.COMPLETED) == bool(terminal_events)
        assert snapshot.task_version == (3 if terminal_events else 2)
    with pytest.raises(TaskNotFoundError):
        await repository.observe(uuid4())


async def test_production_progress_survives_repository_recreation(database: AsyncEngine) -> None:
    from app.workflows.creative_workflow import CREATIVE_PRODUCTION_CATEGORY
    from tests.test_production_workflow import production_input

    engine, provider = build_production_engine()
    command = request().model_copy(update={
        "category": CREATIVE_PRODUCTION_CATEGORY, "input": production_input(),
    })
    runtime = TaskOrchestrator(engine, store(database))
    task = await runtime.submit(command)
    finished = await runtime.execute(task.task_id)
    assert finished.status == TaskStatus.COMPLETED
    calls = len(provider.calls)
    recovered = TaskOrchestrator(engine, store(database))
    progress = await recovered.progress(task.task_id, command.user_id, command.project_id)
    assert {stage.capability for stage in progress.model_stages} == {"image", "vision"}
    assert all(stage.duration_ms is not None for stage in progress.model_stages)
    assert progress.task_version == 3
    snapshot, _ = await store(database).observe(task.task_id)
    assert "https://" not in snapshot.model_dump_json()
    assert "result" not in snapshot.model_dump()
    assert "context" not in snapshot.model_dump()
    assert len(provider.calls) == calls
    assert "https://" not in progress.model_dump_json()
