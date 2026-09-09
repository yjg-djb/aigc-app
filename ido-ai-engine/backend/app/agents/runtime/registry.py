from app.agents.base import BaseAgent


class AgentRegistryError(RuntimeError):
    pass


class AgentAlreadyRegisteredError(AgentRegistryError):
    pass


class AgentNotFoundError(AgentRegistryError):
    pass


class AgentRegistry:
    """Process-local registry; factories can replace instances in a later phase."""

    def __init__(self) -> None:
        self._agents: dict[str, BaseAgent] = {}

    def register(self, agent: BaseAgent, *, replace: bool = False) -> None:
        if agent.name in self._agents and not replace:
            raise AgentAlreadyRegisteredError(f"Agent '{agent.name}' is already registered")
        self._agents[agent.name] = agent

    def load(self, name: str) -> BaseAgent:
        try:
            return self._agents[name]
        except KeyError as exc:
            raise AgentNotFoundError(f"Agent '{name}' is not registered") from exc

    def names(self) -> tuple[str, ...]:
        return tuple(sorted(self._agents))
