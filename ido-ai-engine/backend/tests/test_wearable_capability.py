from fastapi.testclient import TestClient

from app.main import app


def test_wearable_capability_reports_actual_gateway_routes(monkeypatch):
    class Gateway:
        def __init__(self, available):
            self.available = available

        def supports_wearable_display(self):
            return self.available

    for available in (False, True):
        monkeypatch.setattr(
            "app.api.routes.mobile_contract.get_model_gateway", lambda: Gateway(available)
        )
        with TestClient(app) as client:
            response = client.get("/api/v1/mobile-contract/wearable-display")
        assert response.status_code == 200
        assert response.json() == {
            "version": "wearable_display_v1", "available": available,
        }
