import asyncio
import os
from hashlib import sha256
from uuid import uuid4

import httpx
import pytest
from pydantic import SecretStr
from sqlalchemy.ext.asyncio import AsyncEngine

from app.agents.manager import AgentManager
from app.agents.presentation import PresentationAgent
from app.api import task_access
from app.config.settings import Settings
from app.main import app
from app.presentation.dependencies import get_presentation_service
from app.presentation.service import PresentationService
from app.presentation.store import PresentationTaskNotFoundError, RuntimePresentationTaskStore
from app.schemas.presentation import CreatePresentationRequest, PresentationStatus
from app.schemas.tasks import CreateTaskRequest, TaskStatus
from app.tasks.queue import TaskQueueWorker, run_task_queues
from app.tasks.store import TaskNotFoundError, TaskVersionConflictError
from app.tasks.submissions import TaskSubmissionConflictError, TaskSubmissionKey
from tests.test_durable_tasks import database as database
from tests.test_durable_tasks import orchestrator, store
from tests.test_presentation_agent import TrackingPresentationProvider, build_presentation_gateway

pytestmark = pytest.mark.skipif(
    os.environ.get("AGENT_DURABLE_TEST_DATABASE_URL") is None,
    reason="isolated PostgreSQL not configured",
)


def display(database: AsyncEngine) -> tuple[PresentationService, TrackingPresentationProvider]:
    gateway, provider = build_presentation_gateway()
    manager = AgentManager()
    manager.register(PresentationAgent(gateway))
    return PresentationService(manager, RuntimePresentationTaskStore(store(database))), provider


def request() -> CreatePresentationRequest:
    return CreatePresentationRequest.model_validate(
        {
            "user_id": str(uuid4()),
            "project_id": str(uuid4()),
            "design_asset": {"url": "https://synthetic.invalid/confirmed-design"},
            "options": {
                "auto_select_outputs": False,
                "generate_model_display": False,
                "generate_scene": True,
                "generate_poster": True,
            },
        }
    )


async def test_two_agent_queues_recover_separately_and_claim_each_task_once(
    database: AsyncEngine,
) -> None:
    service, provider = display(database)
    value, key = request(), str(uuid4())
    presentations = await asyncio.gather(
        *(service.submit(value, idempotency_key=key) for _ in range(6))
    )
    assert len({task.task_id for task in presentations}) == 1
    shown = presentations[0]
    creative = orchestrator(database)
    design = await creative.submit(
        CreateTaskRequest(
            user_id=value.user_id,
            project_id=value.project_id,
            category="creative",
            input={"request": "Blue jacket"},
        ),
        idempotency_key=key,
    )
    assert design.task_id != shown.task_id
    assert await creative.queued_ids(8) == [design.task_id]
    assert await service.queued_ids(8) == [shown.task_id]
    with pytest.raises(TaskNotFoundError):
        await creative.execute(shown.task_id)
    with pytest.raises(PresentationTaskNotFoundError):
        await service.execute(design.task_id)
    await database.dispose()
    await asyncio.gather(
        TaskQueueWorker("creative-a", orchestrator(database)).run_once(),
        TaskQueueWorker("creative-b", orchestrator(database)).run_once(),
        TaskQueueWorker("display-a", service).run_once(),
        TaskQueueWorker("display-b", service).run_once(),
    )
    assert (await creative.status(design.task_id)).status is TaskStatus.COMPLETED
    completed = await service.get(shown.task_id)
    assert completed.status is PresentationStatus.COMPLETED and completed.task_version == 3
    assert len(provider.calls) == 2  # One scene and one poster, never a duplicate workflow.
    restarted, fresh_provider = display(database)
    assert await restarted.get(shown.task_id) == completed
    assert await restarted.execute(shown.task_id) == completed and not fresh_provider.calls
    assert (await TaskQueueWorker("restarted", restarted).run_once()).scanned == 0


async def test_display_request_binding_and_terminal_failure_are_immutable(
    database: AsyncEngine,
) -> None:
    service, provider = display(database)
    value, key = request(), str(uuid4())
    task = await service.submit(value, idempotency_key=key)
    with pytest.raises(TaskSubmissionConflictError):
        await service.submit(value.model_copy(update={"model": "different"}), idempotency_key=key)
    persistence = RuntimePresentationTaskStore(store(database))
    with pytest.raises(TaskVersionConflictError, match="input"):
        await persistence.save(
            task.model_copy(update={"request": value.model_copy(update={"user_id": uuid4()})})
        )
    running = await persistence.save(task.model_copy(update={"status": PresentationStatus.RUNNING}))
    failed = await persistence.save(
        running.model_copy(
            update={"status": PresentationStatus.FAILED, "error": "SyntheticFailure"}
        )
    )
    assert await service.execute(task.task_id) == failed and not provider.calls
    with pytest.raises(TaskVersionConflictError, match="terminal"):
        await persistence.save(failed)
    lookup_key = TaskSubmissionKey(
        user_id=value.user_id,
        project_id=value.project_id,
        operation="presentation.create",
        idempotency_key=key,
    )
    with pytest.raises(PresentationTaskNotFoundError):
        await service.find_submission(lookup_key.model_copy(update={"user_id": uuid4()}))


async def test_shutdown_keeps_inflight_display_running_and_later_restart_does_not_replay(
    database: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    service, provider = display(database)
    task = await service.submit(request(), idempotency_key=str(uuid4()))
    started = asyncio.Event()

    async def wait_forever(*args: object, **kwargs: object) -> None:
        started.set()
        await asyncio.Event().wait()

    monkeypatch.setattr(service._agent_manager, "execute", wait_forever)
    async with run_task_queues([TaskQueueWorker("display", service)], shutdown_seconds=0):
        await asyncio.wait_for(started.wait(), 5)
    current = await service.get(task.task_id)
    assert current.status is PresentationStatus.RUNNING and current.task_version == 2
    restarted, provider = display(database)
    assert (await TaskQueueWorker("display-restarted", restarted).run_once()).scanned == 0
    assert await restarted.execute(task.task_id) == current and not provider.calls
    # A queue start fails it as interrupted (never replays it), so it cannot block the next release.
    async with run_task_queues([TaskQueueWorker("display", restarted)], shutdown_seconds=0):
        pass
    failed = await restarted.get(task.task_id)
    assert failed.status is PresentationStatus.FAILED and failed.error == "TaskInterruptedByRestart"
    assert not provider.calls
    events = await store(database).trace(task.task_id)
    assert events[-1].event_type == "presentation_failed"


async def test_durable_display_http_enqueues_then_queries_original_key(
    database: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    service, provider = display(database)
    value = request()
    token, key = "synthetic-display-service-token-0001", str(uuid4())
    monkeypatch.setattr(
        task_access,
        "get_settings",
        lambda: Settings(
            _env_file=None, task_store_backend="postgres", task_service_token=SecretStr(token)
        ),
    )
    app.dependency_overrides[get_presentation_service] = lambda: service
    headers = {"Authorization": f"Bearer {token}", "Idempotency-Key": key}
    try:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app), base_url="https://synthetic.invalid"
        ) as client:
            body = value.model_dump(mode="json")
            assert (await client.post("/api/v1/presentations", json=body)).status_code == 401
            created = await client.post("/api/v1/presentations", json=body, headers=headers)
            assert created.status_code == 202 and created.json()["status"] == "queued"
            assert not provider.calls
            await TaskQueueWorker("display", service).run_once()
            repeated = await client.post("/api/v1/presentations", json=body, headers=headers)
            assert repeated.json()["task_id"] == created.json()["task_id"]
            found = await client.get(
                f"/api/v1/presentations/submissions/{key}",
                headers=headers,
                params={"user_id": str(value.user_id), "project_id": str(value.project_id)},
            )
            assert found.status_code == 200 and found.json()["task"]["status"] == "completed"
            assert found.json()["request_sha256"] == sha256(created.request.content).hexdigest()
            assert len(provider.calls) == 2
    finally:
        app.dependency_overrides.clear()


async def test_display_progress_survives_repository_recreation(database: AsyncEngine) -> None:
    service, provider = display(database)
    command = request()
    task = await service.submit(command, idempotency_key=str(uuid4()))
    await service.execute(task.task_id)
    calls = len(provider.calls)
    recovered, unused_provider = display(database)
    progress = await recovered.progress(task.task_id, command.user_id, command.project_id)
    assert progress.runtime_status == TaskStatus.COMPLETED
    assert {stage.capability for stage in progress.model_stages} == {"image", "vision"}
    assert all(stage.duration_ms is not None for stage in progress.model_stages)
    assert progress.task_version == 3
    assert len(provider.calls) == calls and unused_provider.calls == []
    with pytest.raises(PresentationTaskNotFoundError):
        await recovered.progress(task.task_id, uuid4(), command.project_id)
    with pytest.raises(TaskNotFoundError):
        await orchestrator(database).progress(task.task_id, command.user_id, command.project_id)
