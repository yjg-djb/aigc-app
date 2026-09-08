import asyncio
from datetime import UTC, datetime

from app.agents.base import AgentExecutionError, AgentExecutionResult, BaseAgent
from app.agents.context import AgentContext
from app.agents.runtime.registry import AgentRegistry
from app.agents.runtime.state import AgentRuntimeSnapshot, AgentRuntimeStatus


class AgentManager:
    """Coordinates registration, loading, execution and observable runtime state."""

    def __init__(self, registry: AgentRegistry | None = None) -> None:
        self._registry = registry or AgentRegistry()
        self._snapshots: dict[str, AgentRuntimeSnapshot] = {}
        self._lock = asyncio.Lock()

    def register(self, agent: BaseAgent, *, replace: bool = False) -> None:
        self._registry.register(agent, replace=replace)
        self._snapshots[agent.name] = AgentRuntimeSnapshot(agent_name=agent.name)

    def load(self, name: str) -> BaseAgent:
        return self._registry.load(name)

    async def execute(self, name: str, context: AgentContext) -> AgentExecutionResult:
        agent = self.load(name)
        await self._mark_started(name)
        try:
            result = await agent.execute(context)
        except AgentExecutionError as exc:
            await self._mark_finished(name, AgentRuntimeStatus.FAILED, type(exc.__cause__).__name__)
            raise
        await self._mark_finished(name, AgentRuntimeStatus.COMPLETED)
        return result

    async def status(self, name: str) -> AgentRuntimeSnapshot:
        self.load(name)
        async with self._lock:
            return self._snapshots[name].model_copy(deep=True)

    def registered_agents(self) -> tuple[str, ...]:
        return self._registry.names()

    async def _mark_started(self, name: str) -> None:
        async with self._lock:
            current = self._snapshots[name]
            self._snapshots[name] = current.model_copy(
                update={
                    "status": AgentRuntimeStatus.RUNNING,
                    "active_tasks": current.active_tasks + 1,
                    "last_error": None,
                    "updated_at": datetime.now(UTC),
                }
            )

    async def _mark_finished(
        self,
        name: str,
        status: AgentRuntimeStatus,
        error: str | None = None,
    ) -> None:
        async with self._lock:
            current = self._snapshots[name]
            self._snapshots[name] = current.model_copy(
                update={
                    "status": status,
                    "active_tasks": max(0, current.active_tasks - 1),
                    "total_executions": current.total_executions + 1,
                    "last_error": error,
                    "updated_at": datetime.now(UTC),
                }
            )
