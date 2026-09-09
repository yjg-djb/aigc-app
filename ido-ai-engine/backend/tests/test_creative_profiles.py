from uuid import uuid4

import pytest

from app.agents.context import AgentContext
from app.agents.creative import CreativeAgent
from app.memory.creative_profiles import (
    CreativeProfileService,
    InMemoryCreativeProfileStore,
)
from app.models.gateway import ModelGateway
from app.schemas.creative import CreativeAgentOutput


@pytest.mark.asyncio
async def test_agent_silently_reuses_explicit_preferences_on_next_creation() -> None:
    profile_service = CreativeProfileService(InMemoryCreativeProfileStore())
    agent = CreativeAgent(ModelGateway(), profile_service)
    user_id = uuid4()

    first = await agent.execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=user_id,
            category="creative_brief",
            input={
                "text": "设计一个通勤包",
                "preferences": {
                    "styles": ["极简"],
                    "colors": ["黑金"],
                },
            },
        )
    )
    second = await agent.execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=user_id,
            category="creative_brief",
            input={"text": "再做一款通勤首饰"},
        )
    )

    first_output = CreativeAgentOutput.model_validate(first.output)
    second_output = CreativeAgentOutput.model_validate(second.output)
    assert first_output.profile_used.collaboration_tendency == "delegate"
    assert "极简" in second_output.profile_used.preferred_styles
    assert "黑金" in second_output.profile_used.preferred_colors
    assert second_output.style.style_keywords[0] == "极简"
