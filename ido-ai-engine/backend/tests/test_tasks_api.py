from uuid import uuid4

from fastapi.testclient import TestClient

from app.agents.manager import AgentManager
from app.agents.runtime.framework_agent import FrameworkAgent
from app.main import app
from app.models.gateway import ModelGateway
from app.tasks.dependencies import get_task_orchestrator
from app.tasks.orchestrator import TaskOrchestrator
from app.tasks.store import InMemoryTaskStore
from app.workflows.creative_workflow import CREATIVE_AGENT, INTENT_AGENT, VALIDATION_AGENT
from app.workflows.engine import WorkflowEngine


def build_orchestrator() -> TaskOrchestrator:
    gateway = ModelGateway()
    manager = AgentManager()
    manager.register(FrameworkAgent(INTENT_AGENT, "intent", gateway))
    manager.register(FrameworkAgent(CREATIVE_AGENT, "creative", gateway))
    manager.register(FrameworkAgent(VALIDATION_AGENT, "validation", gateway))
    return TaskOrchestrator(WorkflowEngine(manager), InMemoryTaskStore())


def test_task_api_creates_executes_and_exposes_trace() -> None:
    orchestrator = build_orchestrator()
    app.dependency_overrides[get_task_orchestrator] = lambda: orchestrator
    payload = {
        "project_id": str(uuid4()),
        "user_id": str(uuid4()),
        "category": "creative",
        "input": {"request": "create a structured direction"},
        "metadata": {"source": "test"},
    }

    try:
        with TestClient(app) as client:
            created = client.post("/api/v1/tasks", json=payload)
            task_id = created.json()["task_id"]
            current = client.get(f"/api/v1/tasks/{task_id}")
            trace = client.get(f"/api/v1/tasks/{task_id}/trace")
    finally:
        app.dependency_overrides.clear()

    assert created.status_code == 202
    assert current.status_code == 200
    assert current.json()["status"] == "completed"
    assert trace.status_code == 200
    assert [event["node"] for event in trace.json()["events"] if event["node"]] == [
        "intent",
        "creative",
        "validation",
    ]


def test_task_api_returns_404_for_unknown_task() -> None:
    orchestrator = build_orchestrator()
    app.dependency_overrides[get_task_orchestrator] = lambda: orchestrator
    try:
        with TestClient(app) as client:
            response = client.get(f"/api/v1/tasks/{uuid4()}")
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 404
