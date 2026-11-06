import base64
from hashlib import sha256
from uuid import uuid4

import pytest

from app.agents.base import AgentExecutionError
from app.agents.context import AgentContext
from app.agents.presentation import PresentationAgent
from app.models.gateway import ModelGateway
from app.models.types import ModelCapability
from app.schemas.presentation import PresentationAgentOutput
from tests.image_fixtures import png_bytes
from tests.test_presentation_agent import (
    TrackingPresentationProvider,
    TrackingPresentationVisionProvider,
)


class WearableImage(TrackingPresentationProvider):
    @property
    def supports_wearable_display(self):
        return True


class WearableVision(TrackingPresentationVisionProvider):
    def __init__(self, *, good: bool = True):
        super().__init__()
        self.good = good

    @property
    def supports_wearable_display(self):
        return True

    async def generate(self, request):
        response = await super().generate(request)
        value = request.parameters["requirements"]["wearable_references"]
        response.output["wearable"] = {
            "view": value["view"], "subject_evidence_sufficient": True,
            "subject_consistent": True, "anchor_evidence_sufficient": True,
            "anchor_consistent": True,
            "items": [{"item_id": item["item_id"], "slot": item["slot"], "present": True,
                       "correct_placement": True, "evidence_sufficient": True,
                       "design_preserved": self.good, "fidelity_score": 0.95}
                      for item in value["items"]
                      if value["view"] == "overall" or item["slot"] == value["view"]],
        }
        return response


def setup(*, detail: bool = False, good: bool = True):
    data = png_bytes("wearable-agent", 128, 128)
    image = {"url": "data:image/png;base64," + base64.b64encode(data).decode(),
             "mime_type": "image/png", "content_sha256": sha256(data).hexdigest()}
    wearable = {"contract_version": "wearable_display_v1", "person": image,
                "items": [{"item_id": str(uuid4()), "slot": slot, "image": image}
                          for slot in ("top", "hand")],
                "view": "hand" if detail else "overall", "scene": "自然光",
                **({"overall_anchor": image} if detail else {})}
    images, vision = WearableImage(), WearableVision(good=good)
    gateway = ModelGateway()
    for provider in (images, vision):
        gateway.register(provider)
    gateway.route(ModelCapability.IMAGE, images.provider_id)
    gateway.route(ModelCapability.VISION, vision.provider_id)
    context = AgentContext(task_id=uuid4(), project_id=uuid4(), user_id=uuid4(),
                           category="presentation", input={"wearable": wearable,
                           "options": {"max_auto_refine": 0}})
    return PresentationAgent(gateway), context, images, vision


@pytest.mark.asyncio
@pytest.mark.parametrize("detail", [False, True])
async def test_wearable_output_requires_matching_product_and_person_review(detail: bool) -> None:
    agent, context, images, vision = setup(detail=detail)
    result = PresentationAgentOutput.model_validate((await agent.execute(context)).output)
    assert result.wearable is not None
    assert result.wearable.view == ("hand" if detail else "overall")
    assert result.reviews[0].wearable is not None
    assert result.reviews[0].passed
    assert len(images.calls) == len(vision.calls) == 1
    assert len(images.calls[0].parameters["reference_images"]) == 3
    assert vision.calls[0].parameters["requirements"]["review_mode"] == "wearable_v1"


@pytest.mark.asyncio
async def test_changed_product_is_never_delivered_even_if_generic_review_passes() -> None:
    agent, context, images, vision = setup(good=False)
    with pytest.raises(AgentExecutionError):
        await agent.execute(context)
    assert len(images.calls) == len(vision.calls) == 1


@pytest.mark.asyncio
async def test_single_ring_starts_with_hand_closeup() -> None:
    agent, context, images, _ = setup()
    context.input["wearable"]["items"] = [context.input["wearable"]["items"][1]]
    context.input["wearable"]["view"] = "hand"
    output = PresentationAgentOutput.model_validate((await agent.execute(context)).output)
    assert output.wearable is not None and output.wearable.view == "hand"
    assert len(images.calls[0].parameters["reference_images"]) == 2
    assert "natural hand" in images.calls[0].prompt


@pytest.mark.asyncio
async def test_missing_wearable_provider_capability_fails_before_model_calls() -> None:
    _, context, images, vision = setup()
    gateway = ModelGateway()
    gateway.register(images)
    gateway.route(ModelCapability.IMAGE, images.provider_id)
    with pytest.raises(AgentExecutionError):
        await PresentationAgent(gateway).execute(context)
    assert not images.calls and not vision.calls


@pytest.mark.asyncio
async def test_work_preserves_locked_design_and_uses_stricter_item_fidelity() -> None:
    agent, context, images, vision = setup()
    context.input["wearable"]["items"][0]["design_brief"] = {
        "title": "protected work", "user_request": "wear the exact top",
        "identity_fingerprint": {"specialist_skill_id": "category.apparel.top",
                                 "product_form": "shirt", "locked_requirements": ["gold bird"]},
        "category_capability": {"family": "apparel", "product_form": "shirt",
            "professional_contract": {"presentation": {"profile_id": "presentation.apparel.top"},
                                      "review": {"min_presentation_fidelity": 0.97}}},
    }
    with pytest.raises(AgentExecutionError):
        await agent.execute(context)
    assert len(images.calls) == 3
    assert "gold bird" in images.calls[0].prompt
    requirements = vision.calls[0].parameters["requirements"]["wearable_item_requirements"]
    assert "gold bird" in str(requirements)
