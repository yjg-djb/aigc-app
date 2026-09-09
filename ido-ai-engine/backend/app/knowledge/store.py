import asyncio
from abc import ABC, abstractmethod
from uuid import UUID

from app.schemas.knowledge import KnowledgeCategory, StoredKnowledge


class KnowledgeNotFoundError(LookupError):
    pass


class KnowledgeStore(ABC):
    @abstractmethod
    async def create(self, knowledge: StoredKnowledge) -> None:
        """Store a knowledge item and its embedding."""

    @abstractmethod
    async def get(self, knowledge_id: UUID) -> StoredKnowledge:
        """Load an item or raise KnowledgeNotFoundError."""

    @abstractmethod
    async def search(
        self,
        embedding: list[float],
        *,
        project_id: UUID | None,
        categories: list[KnowledgeCategory],
        limit: int,
    ) -> list[tuple[StoredKnowledge, float]]:
        """Return the closest items and cosine scores."""


class InMemoryKnowledgeStore(KnowledgeStore):
    def __init__(self) -> None:
        self._items: dict[UUID, StoredKnowledge] = {}
        self._lock = asyncio.Lock()

    async def create(self, knowledge: StoredKnowledge) -> None:
        async with self._lock:
            knowledge_id = knowledge.item.knowledge_id
            if knowledge_id in self._items:
                raise ValueError(f"Knowledge item '{knowledge_id}' already exists")
            self._items[knowledge_id] = knowledge.model_copy(deep=True)

    async def get(self, knowledge_id: UUID) -> StoredKnowledge:
        async with self._lock:
            try:
                return self._items[knowledge_id].model_copy(deep=True)
            except KeyError as exc:
                raise KnowledgeNotFoundError(
                    f"Knowledge item '{knowledge_id}' was not found"
                ) from exc

    async def search(
        self,
        embedding: list[float],
        *,
        project_id: UUID | None,
        categories: list[KnowledgeCategory],
        limit: int,
    ) -> list[tuple[StoredKnowledge, float]]:
        category_set = set(categories)
        async with self._lock:
            matches: list[tuple[StoredKnowledge, float]] = []
            for stored in self._items.values():
                item = stored.item
                # Global searches may only read global knowledge. A project-scoped
                # search may additionally inherit global knowledge.
                if item.project_id is not None and item.project_id != project_id:
                    continue
                if category_set and item.category not in category_set:
                    continue
                score = sum(
                    left * right for left, right in zip(embedding, stored.embedding, strict=True)
                )
                matches.append((stored.model_copy(deep=True), score))
        matches.sort(key=lambda pair: pair[1], reverse=True)
        return matches[:limit]
