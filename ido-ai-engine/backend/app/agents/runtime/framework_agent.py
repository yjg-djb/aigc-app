from pydantic import JsonValue

from app.agents.base import BaseAgent
from app.agents.context import AgentContext
from app.models.gateway import ModelGateway


class FrameworkAgent(BaseAgent):
    """Phase 1 structural agent that performs no category-specific generation."""

    def __init__(self, name: str, stage: str, gateway: ModelGateway) -> None:
        super().__init__(gateway)
        self._name = name
        self._stage = stage

    @property
    def name(self) -> str:
        return self._name

    async def execute_skills(self, context: AgentContext) -> dict[str, JsonValue]:
        input_fields: list[JsonValue] = [key for key in sorted(context.input)]
        prior_results: list[JsonValue] = [key for key in sorted(context.intermediate_results)]
        return {
            "stage": self._stage,
            "outcome": "framework_ready",
            "input_fields": input_fields,
            "prior_results": prior_results,
        }
