from uuid import uuid4

from fastapi.testclient import TestClient

from app.agents.manager import AgentManager
from app.agents.presentation import PresentationAgent
from app.main import app
from app.presentation.dependencies import get_presentation_service
from app.presentation.service import PresentationService
from app.presentation.store import InMemoryPresentationTaskStore
from tests.test_presentation_agent import build_presentation_gateway


def build_service() -> PresentationService:
    gateway, _ = build_presentation_gateway()
    manager = AgentManager()
    manager.register(PresentationAgent(gateway))
    return PresentationService(manager, InMemoryPresentationTaskStore())


def test_presentation_api_returns_generated_asset_manifest() -> None:
    service = build_service()
    app.dependency_overrides[get_presentation_service] = lambda: service
    payload = {
        "project_id": str(uuid4()),
        "user_id": str(uuid4()),
        "design_asset": {"url": "https://assets.example/design.png"},
        "options": {
            "auto_select_outputs": False,
            "generate_model_display": False,
            "generate_scene": True,
            "generate_poster": True,
        },
    }

    try:
        with TestClient(app) as client:
            created = client.post("/api/v1/presentations", json=payload)
            task_id = created.json()["task_id"]
            current = client.get(f"/api/v1/presentations/{task_id}")
    finally:
        app.dependency_overrides.clear()

    assert created.status_code == 202
    assert current.status_code == 200
    assert current.json()["status"] == "completed"
    assert [asset["kind"] for asset in current.json()["result"]["generated_assets"]] == [
        "scene",
        "poster",
    ]


def test_presentation_api_rejects_empty_output_selection() -> None:
    service = build_service()
    app.dependency_overrides[get_presentation_service] = lambda: service
    payload = {
        "project_id": str(uuid4()),
        "user_id": str(uuid4()),
        "design_asset": {"url": "https://assets.example/design.png"},
        "options": {
            "auto_select_outputs": False,
            "generate_model_display": False,
            "generate_scene": False,
            "generate_poster": False,
        },
    }

    try:
        with TestClient(app) as client:
            response = client.post("/api/v1/presentations", json=payload)
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 422
