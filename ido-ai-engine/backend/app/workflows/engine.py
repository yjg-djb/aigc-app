from typing import cast

from langgraph.checkpoint.memory import InMemorySaver

from app.agents.context import AgentContext
from app.agents.manager import AgentManager
from app.workflows.creative_workflow import CreativeRuntimeWorkflow, CreativeWorkflowState
from app.workflows.types import WorkflowRunResult


class WorkflowEngine:
    """Compiles and executes the runtime graph with process-local checkpoints."""

    workflow_name = "creative_runtime_v3"

    def __init__(
        self,
        agent_manager: AgentManager,
        checkpointer: InMemorySaver | None = None,
    ) -> None:
        self._checkpointer = checkpointer or InMemorySaver()
        self._compiled = (
            CreativeRuntimeWorkflow(agent_manager).build().compile(checkpointer=self._checkpointer)
        )

    async def run(self, context: AgentContext, thread_id: str) -> WorkflowRunResult:
        raw_state = await self._compiled.ainvoke(
            {"context": context, "trace": []},
            config={"configurable": {"thread_id": thread_id}},
        )
        state = cast(CreativeWorkflowState, raw_state)
        return WorkflowRunResult(
            workflow=self.workflow_name,
            context=state["context"],
            trace=state["trace"],
        )

    async def snapshot(self, thread_id: str) -> WorkflowRunResult | None:
        snapshot = await self._compiled.aget_state(
            config={"configurable": {"thread_id": thread_id}}
        )
        if not snapshot.values:
            return None
        state = cast(CreativeWorkflowState, snapshot.values)
        return WorkflowRunResult(
            workflow=self.workflow_name,
            context=state["context"],
            trace=state.get("trace", []),
        )
