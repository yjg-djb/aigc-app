from uuid import uuid4

from fastapi.testclient import TestClient

from app.agents.image import ImageAgent
from app.agents.manager import AgentManager
from app.image_generation.dependencies import get_image_generation_service
from app.image_generation.service import ImageGenerationService
from app.image_generation.store import InMemoryImageTaskStore
from app.main import app
from app.models.gateway import ModelGateway
from app.models.providers.base import ModelProvider
from app.models.types import ModelCapability, ModelRequest, ModelResponse
from tests.test_image_agent import FakeVisionProvider, build_image_gateway


def build_service() -> ImageGenerationService:
    gateway = build_image_gateway()
    vision = FakeVisionProvider()
    gateway.register(vision)
    gateway.route(ModelCapability.VISION, vision.provider_id)
    manager = AgentManager()
    manager.register(ImageAgent(gateway))
    return ImageGenerationService(manager, InMemoryImageTaskStore())


def build_unreviewed_image_service() -> ImageGenerationService:
    manager = AgentManager()
    manager.register(ImageAgent(build_image_gateway()))
    return ImageGenerationService(manager, InMemoryImageTaskStore())


class EmptyImageProvider(ModelProvider):
    @property
    def provider_id(self) -> str:
        return "empty-image"

    @property
    def capabilities(self) -> frozenset[ModelCapability]:
        return frozenset({ModelCapability.IMAGE})

    async def generate(self, request: ModelRequest) -> ModelResponse:
        return ModelResponse(
            provider=self.provider_id,
            model="empty-test",
            capability=request.capability,
            output={"images": []},
        )


def build_empty_image_service() -> ImageGenerationService:
    gateway = ModelGateway()
    provider = EmptyImageProvider()
    gateway.register(provider)
    gateway.route(ModelCapability.IMAGE, provider.provider_id)
    manager = AgentManager()
    manager.register(ImageAgent(gateway))
    return ImageGenerationService(manager, InMemoryImageTaskStore())


def test_image_generation_api_runs_async_task_and_returns_result() -> None:
    service = build_service()
    app.dependency_overrides[get_image_generation_service] = lambda: service
    payload = {
        "project_id": str(uuid4()),
        "user_id": str(uuid4()),
        "design_brief": {
            "title": "Product",
            "user_request": "Create a clean product concept",
            "style_keywords": ["minimal"],
            "color_palette": ["white"],
            "materials": ["metal"],
            "design_elements": ["soft radius"],
            "scenes": ["studio"],
        },
    }

    try:
        with TestClient(app) as client:
            created = client.post("/api/v1/images/generations", json=payload)
            task_id = created.json()["task_id"]
            current = client.get(f"/api/v1/images/generations/{task_id}")
    finally:
        app.dependency_overrides.clear()

    assert created.status_code == 202
    assert created.json()["status"] == "queued"
    assert current.status_code == 200
    assert current.json()["status"] == "completed"
    assert current.json()["result"]["images"][0]["model"] == "flux-test"


def test_image_generation_api_returns_404() -> None:
    service = build_service()
    app.dependency_overrides[get_image_generation_service] = lambda: service
    try:
        with TestClient(app) as client:
            response = client.get(f"/api/v1/images/generations/{uuid4()}")
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 404


def test_image_generation_fails_closed_when_visual_review_is_unavailable() -> None:
    service = build_unreviewed_image_service()
    app.dependency_overrides[get_image_generation_service] = lambda: service
    payload = {
        "project_id": str(uuid4()),
        "user_id": str(uuid4()),
        "design_brief": {
            "title": "Product",
            "user_request": "Create a clean product concept",
            "style_keywords": ["minimal"],
        },
    }

    try:
        with TestClient(app) as client:
            created = client.post("/api/v1/images/generations", json=payload)
            current = client.get(f"/api/v1/images/generations/{created.json()['task_id']}")
    finally:
        app.dependency_overrides.clear()

    assert current.json()["status"] == "failed"
    assert current.json()["error"] == "ImageVisualReviewRequired"


def test_image_generation_with_no_assets_fails_instead_of_completing() -> None:
    service = build_empty_image_service()
    app.dependency_overrides[get_image_generation_service] = lambda: service
    payload = {
        "project_id": str(uuid4()),
        "user_id": str(uuid4()),
        "design_brief": {
            "title": "Product",
            "user_request": "Create a clean product concept",
            "style_keywords": ["minimal"],
        },
    }

    try:
        with TestClient(app) as client:
            created = client.post("/api/v1/images/generations", json=payload)
            current = client.get(f"/api/v1/images/generations/{created.json()['task_id']}")
    finally:
        app.dependency_overrides.clear()

    assert current.status_code == 200
    assert current.json()["status"] == "failed"
    assert current.json()["error"] == "ImageGenerationEmptyResult"
    assert current.json()["result"]["images"] == []
