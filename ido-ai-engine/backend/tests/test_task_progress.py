from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.api import task_access
from app.config.settings import Settings
from app.main import app
from app.presentation.dependencies import get_presentation_service
from app.presentation.service import PresentationService
from app.presentation.store import InMemoryPresentationTaskStore
from app.schemas.presentation import CreatePresentationRequest
from app.schemas.task_progress import TaskProgressSnapshot
from app.schemas.tasks import CreateTaskRequest, TaskStatus, TaskTraceEvent
from app.tasks.dependencies import get_task_orchestrator
from app.tasks.orchestrator import TaskOrchestrator
from app.tasks.progress import task_progress
from app.tasks.store import InMemoryTaskStore
from app.workflows.creative_workflow import CREATIVE_PRODUCTION_CATEGORY
from tests.test_orchestrator import build_orchestrator
from tests.test_presentation_api import build_service
from tests.test_production_workflow import build_production_engine, production_input


def test_historical_terminal_task_is_frozen_without_fabricated_stages():
    created = datetime(2026, 9, 20, tzinfo=UTC)
    task = TaskProgressSnapshot(
        user_id=uuid4(),
        project_id=uuid4(),
        task_version=3,
        task_id=uuid4(),
        workflow="old",
        status=TaskStatus.FAILED,
        created_at=created,
        updated_at=created + timedelta(seconds=7),
    )
    result = task_progress(task, [])
    assert result.elapsed_ms == 7000
    assert result.finished_at == task.updated_at
    assert result.model_stages == []


def test_unfinished_stage_is_not_changed_into_completed_by_terminal_task():
    task = TaskProgressSnapshot(
        user_id=uuid4(),
        project_id=uuid4(),
        task_version=3,
        task_id=uuid4(),
        workflow="test",
        status=TaskStatus.FAILED,
        created_at=datetime.now(UTC),
        updated_at=datetime.now(UTC),
    )
    event = TaskTraceEvent(
        sequence=1,
        event_type="model_stage_started",
        status="running",
        data={"stage_id": str(uuid4()), "capability": "image"},
    )
    result = task_progress(task, [event])
    assert result.model_stages[0].state == "unfinished"
    assert result.model_stages[0].duration_ms is None
    running = task_progress(task.model_copy(update={"status": TaskStatus.RUNNING}), [event])
    assert running.model_stages[0].state == "open"


async def test_creative_execution_records_image_review_and_get_does_not_execute_again():
    engine, provider = build_production_engine()
    runtime = TaskOrchestrator(engine, InMemoryTaskStore())
    command = CreateTaskRequest(
        user_id=uuid4(),
        project_id=uuid4(),
        category=CREATIVE_PRODUCTION_CATEGORY,
        input=production_input(),
    )
    task = await runtime.submit(command)
    completed = await runtime.execute(task.task_id)
    assert completed.status == TaskStatus.COMPLETED
    calls = len(provider.calls)
    result = await runtime.progress(task.task_id, command.user_id, command.project_id)
    again = await runtime.progress(task.task_id, command.user_id, command.project_id)
    assert {stage.capability for stage in result.model_stages} == {"image", "vision"}
    assert all(stage.state == "completed" for stage in result.model_stages)
    assert all(stage.duration_ms is not None for stage in result.model_stages)
    assert result.model_stages == again.model_stages
    assert result.elapsed_ms == again.elapsed_ms
    assert result.task_version == 3  # stage events never change the design version
    assert len(provider.calls) == calls
    assert "https://" not in result.model_dump_json()


async def test_display_refinement_rounds_are_separate_and_quality_rejection_is_still_failed():
    from app.agents.manager import AgentManager
    from app.agents.presentation import PresentationAgent
    from tests.test_presentation_agent import build_review_sequence_gateway

    gateway, image, vision = build_review_sequence_gateway([False, False])
    manager = AgentManager()
    manager.register(PresentationAgent(gateway))
    service = PresentationService(manager, InMemoryPresentationTaskStore())
    request = CreatePresentationRequest.model_validate(
        {
            "user_id": uuid4(),
            "project_id": uuid4(),
            "design_asset": {"url": "https://assets.example/design.png"},
            "options": {
                "auto_select_outputs": False,
                "generate_model_display": False,
                "generate_scene": True,
                "generate_poster": False,
                "max_auto_refine": 1,
            },
        }
    )
    task = await service.submit(request)
    completed = await service.execute(task.task_id)
    result = await service.progress(task.task_id, request.user_id, request.project_id)
    assert completed.status == "failed"
    assert result.runtime_status == TaskStatus.FAILED
    assert [(stage.capability, stage.generation_variant) for stage in result.model_stages] == [
        ("image", "initial"),
        ("vision", "initial"),
        ("image", "refine-1"),
        ("vision", "refine-1"),
    ]
    assert len(image.calls) == len(vision.calls) == 2
    assert all(stage.state == "completed" for stage in result.model_stages)
    # A completed vision call describes timing, never a passed quality gate.
    assert "passed" not in result.model_dump()


@pytest.mark.parametrize("module", ["tasks", "presentations"])
def test_progress_api_requires_service_auth_owner_project_and_does_not_change_old_contract(
    module,
    monkeypatch,
):
    token = "synthetic-stage-tests-only-1234567890"
    monkeypatch.setattr(
        task_access,
        "get_settings",
        lambda: Settings(
            _env_file=None,
            environment="test",
            task_store_backend="memory",
            task_service_token=SecretStr(token),
        ),
    )
    runtime = build_orchestrator() if module == "tasks" else build_service()
    dependency = get_task_orchestrator if module == "tasks" else get_presentation_service
    app.dependency_overrides[dependency] = lambda: runtime
    user, project = str(uuid4()), str(uuid4())
    payload = {"user_id": user, "project_id": project}
    if module == "tasks":
        payload.update(category="creative", input={"request": "Blue cotton shirt"})
    else:
        payload.update(
            design_asset={"url": "https://assets.example/design.png"},
            options={
                "auto_select_outputs": False,
                "generate_model_display": False,
                "generate_scene": True,
                "generate_poster": False,
            },
        )
    headers = {"Authorization": f"Bearer {token}"}
    try:
        with TestClient(app) as client:
            created = client.post(f"/api/v1/{module}", json=payload, headers=headers)
            assert created.status_code == 202
            task_id = created.json()["task_id"]
            url = f"/api/v1/{module}/{task_id}"
            original = client.get(url, headers=headers).json()
            scope = {"user_id": user, "project_id": project}
            assert client.get(url + "/progress", params=scope).status_code == 401
            assert client.get(url + "/progress", headers=headers).status_code == 422
            for replacement in ({"user_id": str(uuid4())}, {"project_id": str(uuid4())}):
                denied = client.get(
                    url + "/progress", params={**scope, **replacement}, headers=headers
                )
                assert denied.status_code == 404
            result = client.get(url + "/progress", params=scope, headers=headers)
            assert result.status_code == 200
            assert result.headers["Cache-Control"] == "no-store, private"
            assert result.json()["runtime_status"] == "completed"
            assert "context" not in result.json() and "result" not in result.json()
            assert client.get(url, headers=headers).json() == original
            assert (
                client.get(
                    f"/api/v1/{module}/{uuid4()}/progress", params=scope, headers=headers
                ).status_code
                == 404
            )
    finally:
        app.dependency_overrides.clear()


async def test_swallowed_evidence_failure_cannot_produce_success_or_more_model_calls():
    from app.agents.manager import AgentManager
    from app.agents.presentation import PresentationAgent
    from app.presentation.store import RuntimePresentationTaskStore
    from tests.test_presentation_agent import build_presentation_gateway

    class BrokenEvidenceStore(InMemoryTaskStore):
        async def append_trace(self, task_id, event):
            if event.event_type == "model_stage_completed":
                raise RuntimeError("database write failed")
            return await super().append_trace(task_id, event)

    gateway, provider = build_presentation_gateway()
    manager = AgentManager()
    manager.register(PresentationAgent(gateway))
    store = BrokenEvidenceStore()
    service = PresentationService(manager, RuntimePresentationTaskStore(store))
    command = CreatePresentationRequest.model_validate(
        {
            "user_id": uuid4(),
            "project_id": uuid4(),
            "design_asset": {"url": "https://assets.example/design.png"},
            "options": {
                "auto_select_outputs": False,
                "generate_model_display": False,
                "generate_scene": True,
                "generate_poster": True,
            },
        }
    )
    task = await service.submit(command)
    result = await service.execute(task.task_id)
    assert result.status == "failed"
    assert len(provider.calls) == 1
    progress = await service.progress(task.task_id, command.user_id, command.project_id)
    assert [stage.state for stage in progress.model_stages] == ["unfinished"]
