"""A finished composition must fit the server's 1 MiB task read: results travel once, not twice."""

import base64
from uuid import uuid4

from fastapi.testclient import TestClient

from app.agents.context import AgentContext
from app.agents.image_composition import MOTIF_BUDGET_CHARS
from app.composition.finish import MAX_DELIVERY_BYTES
from app.main import app
from app.schemas.tasks import TaskResponse, TaskStatus
from app.tasks.dependencies import get_task_orchestrator
from tests.test_tasks_api import build_orchestrator

SERVER_TASK_READ = 1_048_576  # server/integrations/creative-agent-http.ts MAX_RESPONSE_BYTES


def worst_case_results() -> dict[str, object]:
    """A composed design at both caps: the delivered JPEG and the keyed motif reference."""
    jpeg = "data:image/jpeg;base64," + "A" * len(base64.b64encode(b"\0" * MAX_DELIVERY_BYTES))
    return {
        "creative_agent": {"title": "x" * 2_000},
        "image_agent": {
            "images": [{"url": jpeg}],
            "composition": {"artwork_png_base64": "B" * MOTIF_BUDGET_CHARS},
        },
        "validation_agent": {"passed": True},
    }


def finished_task(workflow: str) -> TaskResponse:
    results = worst_case_results()
    context = AgentContext(
        task_id=uuid4(),
        project_id=uuid4(),
        user_id=uuid4(),
        category="creative_production",
        input={"request": "x"},
        intermediate_results=results,
    )
    return TaskResponse(
        task_id=context.task_id,
        task_version=3,
        workflow=workflow,
        status=TaskStatus.COMPLETED,
        context=context,
        result=results,
    )


def test_the_budgets_leave_room_inside_the_server_read() -> None:
    once = len(base64.b64encode(b"\0" * MAX_DELIVERY_BYTES)) + MOTIF_BUDGET_CHARS
    assert once + 128_000 < SERVER_TASK_READ  # Room for the brief, review and envelope.
    assert 2 * once > SERVER_TASK_READ  # Why the duplicate had to go: twice never fits.


def test_a_worst_case_composition_task_is_read_once_within_the_bound() -> None:
    orchestrator = build_orchestrator()
    task = finished_task(orchestrator._workflow_engine.workflow_name)
    assert len(task.model_dump_json()) > SERVER_TASK_READ  # The stored snapshot keeps both copies.
    orchestrator._store._tasks[task.task_id] = task  # type: ignore[attr-defined]
    app.dependency_overrides[get_task_orchestrator] = lambda: orchestrator
    try:
        with TestClient(app) as client:
            response = client.get(f"/api/v1/tasks/{task.task_id}")
    finally:
        app.dependency_overrides.clear()
    assert response.status_code == 200
    assert len(response.content) < SERVER_TASK_READ
    body = response.json()
    assert body["result"] == task.result  # Nothing the server reads is lost.
    assert body["context"]["intermediate_results"] == {}
    assert (body["context"]["task_id"], body["context"]["user_id"]) == (
        str(task.task_id),
        str(task.context.user_id),
    )


def test_only_a_task_with_a_result_drops_the_context_copy() -> None:
    task = finished_task("creative")
    assert task.context is not None
    running = task.model_copy(update={"result": None, "status": TaskStatus.RUNNING})
    assert running.for_client() is running  # While running the context is the only copy.
    assert task.for_client().context.intermediate_results == {}  # type: ignore[union-attr]
    assert task.context.intermediate_results  # The original is not mutated.
