from fastapi.testclient import TestClient

from app.main import app


def test_root_reports_running_service() -> None:
    with TestClient(app) as client:
        response = client.get("/")

    assert response.status_code == 200
    assert response.json()["service"] == "IDO AI Creative Engine"
    assert response.json()["status"] == "running"


def test_liveness_does_not_require_dependencies() -> None:
    with TestClient(app) as client:
        response = client.get("/api/v1/health/live")

    assert response.status_code == 200
    assert response.json() == {"status": "ok", "dependencies": []}
