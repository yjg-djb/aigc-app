from uuid import uuid4

from fastapi.testclient import TestClient

from app.agents.creative import CreativeAgent
from app.agents.manager import AgentManager
from app.main import app
from app.models.gateway import ModelGateway
from app.services.creative import CreativeService
from app.services.dependencies import get_creative_service


def test_creative_brief_api_returns_structured_output() -> None:
    manager = AgentManager()
    manager.register(CreativeAgent(ModelGateway()))
    app.dependency_overrides[get_creative_service] = lambda: CreativeService(manager)
    payload = {
        "project_id": str(uuid4()),
        "user_id": str(uuid4()),
        "text": "未来感蓝色智能首饰，面向城市通勤人群",
        "preferences": {"materials": ["titanium"]},
    }

    try:
        with TestClient(app) as client:
            response = client.post("/api/v1/creative/briefs", json=payload)
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 200
    body = response.json()
    assert body["output"]["intent"]["product_type"] == "jewelry"
    assert body["output"]["style"]["style_keywords"] == ["futuristic"]
    assert body["output"]["design_brief"]["materials"] == ["titanium"]
