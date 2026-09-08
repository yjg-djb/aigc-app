import asyncio
from abc import ABC, abstractmethod
from uuid import UUID

from app.schemas.presentation import PresentationTask


class PresentationTaskNotFoundError(LookupError):
    pass


class PresentationTaskStore(ABC):
    @abstractmethod
    async def create(self, task: PresentationTask) -> None:
        """Persist a newly queued presentation task."""

    @abstractmethod
    async def get(self, task_id: UUID) -> PresentationTask:
        """Return a task or raise PresentationTaskNotFoundError."""

    @abstractmethod
    async def save(self, task: PresentationTask) -> None:
        """Replace an existing task."""


class InMemoryPresentationTaskStore(PresentationTaskStore):
    def __init__(self) -> None:
        self._tasks: dict[UUID, PresentationTask] = {}
        self._lock = asyncio.Lock()

    async def create(self, task: PresentationTask) -> None:
        async with self._lock:
            if task.task_id in self._tasks:
                raise ValueError(f"Presentation task '{task.task_id}' already exists")
            self._tasks[task.task_id] = task.model_copy(deep=True)

    async def get(self, task_id: UUID) -> PresentationTask:
        async with self._lock:
            try:
                return self._tasks[task_id].model_copy(deep=True)
            except KeyError as exc:
                raise PresentationTaskNotFoundError(
                    f"Presentation task '{task_id}' was not found"
                ) from exc

    async def save(self, task: PresentationTask) -> None:
        async with self._lock:
            if task.task_id not in self._tasks:
                raise PresentationTaskNotFoundError(
                    f"Presentation task '{task.task_id}' was not found"
                )
            self._tasks[task.task_id] = task.model_copy(deep=True)
