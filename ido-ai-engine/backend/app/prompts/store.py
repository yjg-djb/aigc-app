import asyncio
from abc import ABC, abstractmethod
from uuid import UUID

from app.schemas.prompts import PromptDefinition


class PromptNotFoundError(LookupError):
    pass


class PromptKeyConflictError(ValueError):
    pass


class PromptStore(ABC):
    @abstractmethod
    async def create(self, prompt: PromptDefinition) -> None:
        """Persist a new prompt definition."""

    @abstractmethod
    async def get(self, prompt_id: UUID) -> PromptDefinition:
        """Load a prompt definition."""

    @abstractmethod
    async def save(self, prompt: PromptDefinition) -> None:
        """Replace a prompt definition."""


class InMemoryPromptStore(PromptStore):
    def __init__(self) -> None:
        self._prompts: dict[UUID, PromptDefinition] = {}
        self._keys: dict[tuple[UUID | None, str], UUID] = {}
        self._lock = asyncio.Lock()

    async def create(self, prompt: PromptDefinition) -> None:
        async with self._lock:
            key = (prompt.project_id, prompt.key)
            if key in self._keys:
                raise PromptKeyConflictError(f"Prompt key '{prompt.key}' already exists")
            self._prompts[prompt.prompt_id] = prompt.model_copy(deep=True)
            self._keys[key] = prompt.prompt_id

    async def get(self, prompt_id: UUID) -> PromptDefinition:
        async with self._lock:
            try:
                return self._prompts[prompt_id].model_copy(deep=True)
            except KeyError as exc:
                raise PromptNotFoundError(f"Prompt '{prompt_id}' was not found") from exc

    async def save(self, prompt: PromptDefinition) -> None:
        async with self._lock:
            if prompt.prompt_id not in self._prompts:
                raise PromptNotFoundError(f"Prompt '{prompt.prompt_id}' was not found")
            self._prompts[prompt.prompt_id] = prompt.model_copy(deep=True)
