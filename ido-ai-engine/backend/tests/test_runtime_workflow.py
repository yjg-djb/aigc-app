from uuid import uuid4

import pytest

from app.agents.context import AgentContext
from app.agents.manager import AgentManager
from app.agents.runtime.framework_agent import FrameworkAgent
from app.models.gateway import ModelGateway
from app.workflows.creative_workflow import CREATIVE_AGENT, INTENT_AGENT, VALIDATION_AGENT
from app.workflows.engine import WorkflowEngine


def build_engine() -> WorkflowEngine:
    gateway = ModelGateway()
    manager = AgentManager()
    manager.register(FrameworkAgent(INTENT_AGENT, "intent", gateway))
    manager.register(FrameworkAgent(CREATIVE_AGENT, "creative", gateway))
    manager.register(FrameworkAgent(VALIDATION_AGENT, "validation", gateway))
    return WorkflowEngine(manager)


@pytest.mark.asyncio
async def test_runtime_workflow_executes_all_structural_agents() -> None:
    engine = build_engine()
    task_id = uuid4()
    context = AgentContext(
        task_id=task_id,
        project_id=uuid4(),
        user_id=uuid4(),
        category="creative",
        input={"request": "design a structured concept"},
    )

    result = await engine.run(context, str(task_id))
    snapshot = await engine.snapshot(str(task_id))

    assert [entry.node for entry in result.trace] == ["intent", "creative", "validation"]
    assert sorted(result.context.intermediate_results) == [
        CREATIVE_AGENT,
        INTENT_AGENT,
        VALIDATION_AGENT,
    ]
    assert snapshot is not None
    assert snapshot.context.task_id == task_id
