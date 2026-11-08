from uuid import uuid4

import pytest

from app.agents.context import AgentContext
from app.agents.creative import CreativeAgent
from app.agents.presentation import PresentationAgent
from app.models.gateway import ModelGateway
from app.schemas.creative import CreativeAgentOutput
from app.schemas.presentation import PresentationAgentInput, PresentationAssetKind


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("product_type", "request_text", "is_window"),
    [
        ("汽车贴膜", "设计一套蓝银色汽车车身贴膜", False),
        ("汽车车窗膜", "设计一套车窗隔热膜，保持前挡清晰视野", True),
    ],
)
async def test_vehicle_review_protects_correct_application_area(
    product_type: str, request_text: str, is_window: bool
) -> None:
    creative = await CreativeAgent(ModelGateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="creative",
            input={"text": request_text, "product_type": product_type},
        )
    )
    brief = CreativeAgentOutput.model_validate(creative.output).design_brief
    agent_input = PresentationAgentInput.model_validate(
        {"design_asset": {"url": "https://example.invalid/source.png"}, "design_brief": brief}
    )
    requirements = PresentationAgent(ModelGateway())._review_requirements(
        agent_input, PresentationAssetKind.SCENE
    )
    locks = requirements["must_not_lose"]
    assert "exact vehicle make/model, body panels, wheelbase, wheels, lights and trim" in locks
    assert "exact wrap or window-film mapping on every visible vehicle panel or glass area" in locks
    if is_window:
        assert any("keep the selected film on the intended glass" in item for item in locks)
        assert not any("all glass, lights" in item for item in locks)
    else:
        assert any("all glass, lights" in item for item in locks)
        assert not any("keep the selected film on the intended glass" in item for item in locks)
