from uuid import uuid4

import pytest

from app.agents.context import AgentContext, AgentContextStatus
from app.agents.manager import AgentManager
from app.agents.runtime.framework_agent import FrameworkAgent
from app.agents.runtime.state import AgentRuntimeStatus
from app.models.gateway import ModelGateway


@pytest.mark.asyncio
async def test_agent_manager_runs_full_lifecycle_and_tracks_state() -> None:
    manager = AgentManager()
    manager.register(FrameworkAgent("intent_agent", "intent", ModelGateway()))
    context = AgentContext(
        task_id=uuid4(),
        project_id=uuid4(),
        user_id=uuid4(),
        category="creative",
        input={"request": "structured test"},
    )

    result = await manager.execute("intent_agent", context)
    snapshot = await manager.status("intent_agent")

    assert result.status is AgentContextStatus.COMPLETED
    assert result.output["stage"] == "intent"
    assert result.context.intermediate_results["intent_agent"] == result.output
    assert snapshot.status is AgentRuntimeStatus.COMPLETED
    assert snapshot.active_tasks == 0
    assert snapshot.total_executions == 1
