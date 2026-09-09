from uuid import uuid4

import pytest

from app.agents.manager import AgentManager
from app.agents.runtime.framework_agent import FrameworkAgent
from app.models.gateway import ModelGateway
from app.schemas.tasks import CreateTaskRequest, TaskStatus
from app.tasks.orchestrator import TaskOrchestrator
from app.tasks.store import InMemoryTaskStore
from app.workflows.creative_workflow import CREATIVE_AGENT, INTENT_AGENT, VALIDATION_AGENT
from app.workflows.engine import WorkflowEngine


def build_orchestrator() -> TaskOrchestrator:
    gateway = ModelGateway()
    manager = AgentManager()
    manager.register(FrameworkAgent(INTENT_AGENT, "intent", gateway))
    manager.register(FrameworkAgent(CREATIVE_AGENT, "creative", gateway))
    manager.register(FrameworkAgent(VALIDATION_AGENT, "validation", gateway))
    return TaskOrchestrator(WorkflowEngine(manager), InMemoryTaskStore())


@pytest.mark.asyncio
async def test_orchestrator_tracks_task_status_result_and_trace() -> None:
    orchestrator = build_orchestrator()
    task = await orchestrator.submit(
        CreateTaskRequest(
            project_id=uuid4(),
            user_id=uuid4(),
            category="creative",
            input={"request": "build a concept"},
        )
    )

    completed = await orchestrator.execute(task.task_id)
    trace = await orchestrator.trace(task.task_id)

    assert task.status is TaskStatus.QUEUED
    assert completed.status is TaskStatus.COMPLETED
    assert completed.result is not None
    assert [event.node for event in trace.events if event.node] == [
        "intent",
        "creative",
        "validation",
    ]
    assert [event.sequence for event in trace.events] == list(range(1, len(trace.events) + 1))
