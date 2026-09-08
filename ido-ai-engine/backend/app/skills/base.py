from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Generic, TypeVar

SkillInputT = TypeVar("SkillInputT")
SkillOutputT = TypeVar("SkillOutputT")


@dataclass(frozen=True, slots=True)
class SkillContext:
    request_id: str
    metadata: dict[str, str] = field(default_factory=dict)


class BaseSkill(ABC, Generic[SkillInputT, SkillOutputT]):
    """Small, testable capability that can be composed by an agent or workflow."""

    @property
    @abstractmethod
    def name(self) -> str:
        """Stable skill identifier."""

    @property
    def version(self) -> str:
        return "1.0.0"

    @abstractmethod
    async def execute(self, skill_input: SkillInputT, context: SkillContext) -> SkillOutputT:
        """Execute the skill without storing request-scoped mutable state."""
