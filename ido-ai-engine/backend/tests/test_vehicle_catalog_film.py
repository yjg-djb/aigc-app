"""Catalog film and creative works use the same reviewed vehicle transfer behavior."""

import base64
import hashlib
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.agents.base import AgentExecutionError
from app.agents.context import AgentContext
from app.agents.presentation import PresentationAgent
from app.models.gateway import ModelGateway
from app.models.types import ModelCapability
from app.main import app
from app.schemas.presentation import PresentationAgentInput
from tests.test_vehicle_transfer import VehicleImage, VehicleVision, vehicle_input


def test_catalog_capability_requires_available_vehicle_providers(monkeypatch):
    class Gateway:
        def __init__(self, available):
            self.available = available

        def supports_vehicle_transfer(self):
            return self.available

    for available in (False, True):
        monkeypatch.setattr("app.api.routes.mobile_contract.get_model_gateway", lambda: Gateway(available))
        with TestClient(app) as client:
            response = client.get("/api/v1/mobile-contract/vehicle-catalog-film")
        assert response.status_code == 200
        assert response.json() == {"version": "vehicle_catalog_film_v1", "available": available}


async def catalog_input():
    original = await vehicle_input()
    design = original.pop("design_asset")
    original.pop("design_brief")
    image_bytes = base64.b64decode(design["url"].split(",", 1)[1])
    original["vehicle_catalog_film"] = {
        "contract_version": "vehicle_catalog_film_v1", "item_id": str(uuid4()),
        "image": design, "content_sha256": hashlib.sha256(image_bytes).hexdigest(),
    }
    return original


def gateway(verified=True):
    image, vision = VehicleImage(), VehicleVision(verified)
    result = ModelGateway()
    result.register(image)
    result.register(vision)
    result.route(ModelCapability.IMAGE, image.provider_id)
    result.route(ModelCapability.VISION, vision.provider_id)
    return result, image, vision


@pytest.mark.asyncio
async def test_catalog_film_uses_selected_vehicle_and_existing_review():
    body = await catalog_input()
    model, image, vision = gateway()
    output = await PresentationAgent(model).execute(AgentContext(
        task_id=uuid4(), project_id=uuid4(), user_id=uuid4(), category="presentation", input=body,
    ))
    assert output.output["plan"]["product_family"] == "vehicle_wrap"
    assert output.output["plan"]["subcategory"] == "body_wrap"
    refs = image.calls[0].parameters["reference_images"]
    assert refs[1] == body["vehicle_catalog_film"]["image"]["url"]
    requirements = vision.calls[0].parameters["requirements"]
    assert requirements["review_mode"] == "vehicle_transfer_v1"
    assert requirements["film_type"] == "body_wrap"
    assert requirements["vehicle_reference_url"] == refs[0]
    assert requirements["reference_image_url"] == refs[1]
    assert output.output["reviews"][0]["vehicle_transfer"]["same_vehicle"] is True
    film = output.output["vehicle_catalog_film"]
    assert film["item_id"] == body["vehicle_catalog_film"]["item_id"]
    assert film["content_sha256"] == body["vehicle_catalog_film"]["content_sha256"]
    assert film["image"]["url"] == body["vehicle_catalog_film"]["image"]["url"]
    assert output.output["vehicle_transfer"]["content_sha256"] == body["vehicle_transfer"]["content_sha256"]
    assert output.output["vehicle_transfer"]["asset"]["url"] == body["vehicle_transfer"]["asset"]["url"]


@pytest.mark.asyncio
async def test_catalog_requires_one_vehicle_and_never_accepts_an_invented_creative_brief():
    body = await catalog_input()
    del body["vehicle_transfer"]
    with pytest.raises(ValidationError):
        PresentationAgentInput.model_validate(body)
    body = await catalog_input()
    body["design_asset"] = body["vehicle_catalog_film"]["image"]
    with pytest.raises(ValidationError):
        PresentationAgentInput.model_validate(body)
    body = await catalog_input()
    body["vehicle_catalog_film"]["film_type"] = "window_film"
    with pytest.raises(ValidationError):
        PresentationAgentInput.model_validate(body)


@pytest.mark.asyncio
async def test_changed_product_bytes_are_rejected_before_paid_generation():
    body = await catalog_input()
    body["vehicle_catalog_film"]["content_sha256"] = "0" * 64
    model, image, _ = gateway()
    with pytest.raises(AgentExecutionError):
        await PresentationAgent(model).execute(AgentContext(
            task_id=uuid4(), project_id=uuid4(), user_id=uuid4(), category="presentation", input=body,
        ))
    assert image.calls == []


@pytest.mark.asyncio
async def test_catalog_rejects_an_unverified_vehicle():
    model, _, _ = gateway(verified=False)
    with pytest.raises(AgentExecutionError):
        await PresentationAgent(model, require_visual_review=False).execute(AgentContext(
            task_id=uuid4(), project_id=uuid4(), user_id=uuid4(), category="presentation", input=await catalog_input(),
        ))
