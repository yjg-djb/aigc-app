import base64
import hashlib
import json
from io import BytesIO
from typing import cast
from uuid import uuid4

import pytest
from PIL import Image
from pydantic import ValidationError

from app.agents.base import AgentExecutionError
from app.agents.context import AgentContext
from app.agents.creative import CreativeAgent
from app.agents.presentation import PresentationAgent
from app.config.settings import Settings
from app.mobile_contract.manifest import build_mobile_integration_manifest
from app.models.allowance_plan import parse_manifest, prepare_allowance
from app.models.gateway import ModelGateway
from app.models.invocations import PostgresModelJournal
from app.models.providers.ark import ArkModelProvider, ArkProviderError
from app.models.providers.ark_policy import ark_policy
from app.models.types import ModelCapability, ModelRequest
from app.schemas.creative import CreativeAgentOutput
from app.schemas.presentation import PresentationAgentInput
from tests.test_model_allowance_operations import payload as allowance_payload
from tests.test_presentation_agent import (
    TrackingPresentationProvider,
    TrackingPresentationVisionProvider,
)


class VehicleImage(TrackingPresentationProvider):
    @property
    def supports_vehicle_transfer(self):
        return True


def test_vehicle_policy_is_versioned_and_does_not_change_v4():
    options = {
        "image_model": "image-test", "vision_model": "vision-test",
        "reference_origins": ["https://assets.example"],
        "image_origins": ["https://assets.example"],
    }
    old = ark_policy(**options, version=4)
    new = ark_policy(**options, version=5)
    assert "ArkVehicleTransferReview" not in old["review_formats"]
    assert "ArkVehicleTransferReview" in new["review_formats"]
    assert old["adapter"] == "ark-direct-v4"
    assert new["adapter"] == "ark-direct-v5"
    old_value = allowance_payload()
    old_manifest = parse_manifest(json.dumps(old_value).encode())
    new_value = {**old_value, "version": 5}
    new_manifest = parse_manifest(json.dumps(new_value).encode())
    assert prepare_allowance(new_manifest)["can_provision_new"] is True
    assert new_manifest.policy_sha256 != old_manifest.policy_sha256


@pytest.mark.parametrize(
    ("enabled", "version", "expected"), [(False, 5, False), (True, 4, False), (True, 5, True)]
)
def test_vehicle_manifest_requires_explicit_enabled_v5(monkeypatch, enabled, version, expected):
    settings = Settings(
        _env_file=None, direct_ark_enabled=enabled, direct_ark_policy_version=version
    )
    monkeypatch.setattr("app.mobile_contract.manifest.get_settings", lambda: settings)
    assert build_mobile_integration_manifest()["vehicle_transfer"] == {
        "version": "vehicle_transfer_v1", "available": expected,
    }


class VehicleVision(TrackingPresentationVisionProvider):
    @property
    def supports_vehicle_transfer(self):
        return True

    def __init__(self, vehicle_ok: bool) -> None:
        super().__init__()
        self.vehicle_ok = vehicle_ok

    async def generate(self, request):
        response = await super().generate(request)
        response.output.update({
            "same_vehicle": self.vehicle_ok,
            "vehicle_reference_sufficient": True,
            "film_design_preserved": True,
            "film_placement_valid": True,
        })
        return response


async def vehicle_input():
    creative = await CreativeAgent(ModelGateway()).execute(AgentContext(
        task_id=uuid4(), project_id=uuid4(), user_id=uuid4(), category="creative",
        input={"text": "设计蓝银色流线汽车车身贴膜", "product_type": "汽车贴膜"},
    ))
    brief = CreativeAgentOutput.model_validate(creative.output).design_brief
    buffer = BytesIO()
    Image.new("RGB", (128, 128), "silver").save(buffer, format="PNG")
    data = buffer.getvalue()
    film_buffer = BytesIO()
    Image.new("RGB", (128, 128), "blue").save(film_buffer, format="PNG")
    return {
        "design_asset": {"url": "data:image/png;base64," +
                         base64.b64encode(film_buffer.getvalue()).decode()},
        "design_brief": brief.model_dump(mode="json"),
        "vehicle_transfer": {
            "contract_version": "vehicle_transfer_v1",
            "asset": {"url": "data:image/png;base64," + base64.b64encode(data).decode()},
            "content_sha256": hashlib.sha256(data).hexdigest(),
        },
        "options": {"auto_select_outputs": False, "generate_model_display": False,
                    "generate_scene": True, "generate_poster": False, "max_auto_refine": 0},
    }


@pytest.mark.asyncio
async def test_vehicle_switch_uses_two_references_and_review_evidence():
    image, vision = VehicleImage(), VehicleVision(True)
    gateway = ModelGateway()
    gateway.register(image)
    gateway.register(vision)
    gateway.route(ModelCapability.IMAGE, image.provider_id)
    gateway.route(ModelCapability.VISION, vision.provider_id)
    body = await vehicle_input()
    execution = await PresentationAgent(gateway).execute(AgentContext(
        task_id=uuid4(), project_id=uuid4(), user_id=uuid4(), category="presentation", input=body,
    ))
    refs = image.calls[0].parameters["reference_images"]
    assert refs[0].startswith("data:image/png;base64,")
    assert refs[1] == body["design_asset"]["url"]
    assert "Reference 1 is the selected target" in image.calls[0].prompt
    requirements = vision.calls[0].parameters["requirements"]
    assert requirements["review_mode"] == "vehicle_transfer_v1"
    assert requirements["vehicle_reference_url"] == refs[0]
    assert requirements["reference_image_url"] == refs[1]
    assert execution.output["reviews"][0]["vehicle_transfer"] == {
        "same_vehicle": True, "vehicle_reference_sufficient": True,
        "film_design_preserved": True, "film_placement_valid": True,
    }


@pytest.mark.asyncio
async def test_vehicle_switch_rejects_wrong_vehicle_even_if_review_disabled():
    image, vision = VehicleImage(), VehicleVision(False)
    gateway = ModelGateway()
    gateway.register(image)
    gateway.register(vision)
    gateway.route(ModelCapability.IMAGE, image.provider_id)
    gateway.route(ModelCapability.VISION, vision.provider_id)
    with pytest.raises(AgentExecutionError):
        await PresentationAgent(gateway, require_visual_review=False).execute(AgentContext(
            task_id=uuid4(), project_id=uuid4(), user_id=uuid4(), category="presentation",
            input=await vehicle_input(),
        ))


@pytest.mark.asyncio
async def test_vehicle_switch_fails_before_generation_if_provider_is_not_enabled():
    image, vision = TrackingPresentationProvider(), VehicleVision(True)
    gateway = ModelGateway()
    gateway.register(image)
    gateway.register(vision)
    gateway.route(ModelCapability.IMAGE, image.provider_id)
    gateway.route(ModelCapability.VISION, vision.provider_id)
    with pytest.raises(AgentExecutionError):
        await PresentationAgent(gateway).execute(AgentContext(
            task_id=uuid4(), project_id=uuid4(), user_id=uuid4(), category="presentation",
            input=await vehicle_input(),
        ))
    assert image.calls == []


@pytest.mark.asyncio
async def test_vehicle_switch_rejects_changed_vehicle_bytes_before_generation():
    image, vision = VehicleImage(), VehicleVision(True)
    gateway = ModelGateway()
    gateway.register(image)
    gateway.register(vision)
    gateway.route(ModelCapability.IMAGE, image.provider_id)
    gateway.route(ModelCapability.VISION, vision.provider_id)
    body = await vehicle_input()
    body["vehicle_transfer"]["content_sha256"] = "0" * 64
    with pytest.raises(AgentExecutionError):
        await PresentationAgent(gateway).execute(AgentContext(
            task_id=uuid4(), project_id=uuid4(), user_id=uuid4(), category="presentation",
            input=body,
        ))
    assert image.calls == []


@pytest.mark.asyncio
async def test_vehicle_switch_rejects_ambiguous_output_and_bad_hash():
    value = await vehicle_input()
    value["options"]["generate_poster"] = True
    with pytest.raises(ValidationError):
        PresentationAgentInput.model_validate(value)
    value = await vehicle_input()
    value["vehicle_transfer"]["content_sha256"] = "not-a-hash"
    with pytest.raises(ValidationError):
        PresentationAgentInput.model_validate(value)


@pytest.mark.asyncio
async def test_ark_review_receives_both_images_and_requires_vehicle_evidence():
    provider = ArkModelProvider(
        api_key="synthetic-key", image_model="image-test", vision_model="vision-test",
        journal=cast(PostgresModelJournal, object()),
        reference_origins=["https://assets.example"], image_origins=["https://assets.example"],
        policy_version=5,
    )
    requirements = {
        "review_mode": "vehicle_transfer_v1", "output_stage": "approved_product_presentation",
        "reference_image_url": "https://assets.example/source.png",
        "vehicle_reference_url": "https://assets.example/vehicle.png",
    }
    request = ModelRequest(capability=ModelCapability.VISION, prompt="review", parameters={
        "image_url": "https://assets.example/result.png", "requirements": requirements,
    })
    _, encoded = await provider._prepare(request)
    body = json.loads(encoded)
    content = body["messages"][1]["content"]
    assert [x["image_url"]["url"] for x in content if x["type"] == "image_url"] == [
        "https://assets.example/result.png", "https://assets.example/source.png",
        "https://assets.example/vehicle.png",
    ]
    assert "vehicle_reference_sufficient" in body["messages"][0]["content"]
    assert "not this requested presentation" not in body["messages"][0]["content"]
    del requirements["vehicle_reference_url"]
    with pytest.raises(ArkProviderError):
        await provider._prepare(ModelRequest(
            capability=ModelCapability.VISION, prompt="review",
            parameters={"image_url": "https://assets.example/result.png",
                        "requirements": requirements},
        ))
