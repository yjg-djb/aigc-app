from abc import ABC, abstractmethod
from datetime import UTC, datetime

from pydantic import BaseModel, ConfigDict, JsonValue

from app.agents.context import AgentContext, AgentContextStatus
from app.models.gateway import ModelGateway
from app.models.types import ModelRequest, ModelResponse


class AgentExecutionResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    agent_name: str
    status: AgentContextStatus
    output: dict[str, JsonValue]
    context: AgentContext
    started_at: datetime
    completed_at: datetime


class AgentExecutionError(RuntimeError):
    def __init__(self, agent_name: str, context: AgentContext) -> None:
        super().__init__(f"Agent '{agent_name}' execution failed")
        self.agent_name = agent_name
        self.context = context


class BaseAgent(ABC):
    """Lifecycle contract for all IDO agents.

    A gateway is injected at construction time so subclasses cannot own provider
    credentials or couple themselves to a third-party SDK.
    """

    def __init__(self, gateway: ModelGateway) -> None:
        self._gateway = gateway

    @property
    @abstractmethod
    def name(self) -> str:
        """Stable agent name used in logs and workflow definitions."""

    async def execute(self, context: AgentContext) -> AgentExecutionResult:
        """Run Receive -> Load -> Skills -> Update -> Return lifecycle."""

        started_at = datetime.now(UTC)
        received = self.receive_task(context)
        try:
            loaded = await self.load_context(received)
            executing = loaded.transition(AgentContextStatus.EXECUTING)
            output = await self.execute_skills(executing)
            updated = await self.update_context(executing, output)
            completed = updated.transition(AgentContextStatus.COMPLETED)
        except Exception as exc:
            failed = received.transition(AgentContextStatus.FAILED)
            raise AgentExecutionError(self.name, failed) from exc

        completed_at = datetime.now(UTC)
        return AgentExecutionResult(
            agent_name=self.name,
            status=AgentContextStatus.COMPLETED,
            output=output,
            context=completed,
            started_at=started_at,
            completed_at=completed_at,
        )

    def receive_task(self, context: AgentContext) -> AgentContext:
        return context.transition(AgentContextStatus.RECEIVED)

    async def load_context(self, context: AgentContext) -> AgentContext:
        return context.transition(AgentContextStatus.CONTEXT_LOADED)

    @abstractmethod
    async def execute_skills(self, context: AgentContext) -> dict[str, JsonValue]:
        """Execute structured skills without bypassing the model gateway."""

    async def update_context(
        self, context: AgentContext, output: dict[str, JsonValue]
    ) -> AgentContext:
        return context.with_intermediate_result(self.name, output)

    async def invoke_model(self, request: ModelRequest) -> ModelResponse:
        """Protected helper that preserves the mandatory gateway boundary."""

        return await self._gateway.generate(request)
