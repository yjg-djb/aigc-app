from abc import ABC, abstractmethod
from datetime import UTC, datetime

from pydantic import BaseModel, ConfigDict, Field, JsonValue


class MemoryRecord(BaseModel):
    model_config = ConfigDict(extra="forbid")

    namespace: str
    key: str
    value: JsonValue
    metadata: dict[str, JsonValue] = Field(default_factory=dict)
    updated_at: datetime = Field(default_factory=lambda: datetime.now(UTC))


class MemoryInterface(ABC):
    """Provider-neutral contract for preference, project and knowledge memory."""

    @abstractmethod
    async def load(self, namespace: str, key: str) -> MemoryRecord | None:
        """Load one structured memory value."""

    @abstractmethod
    async def save(self, record: MemoryRecord) -> None:
        """Persist one structured memory value."""

    @abstractmethod
    async def delete(self, namespace: str, key: str) -> None:
        """Delete one memory value."""
