import asyncio
from abc import ABC, abstractmethod
from uuid import UUID

from app.schemas.image_generation import ImageGenerationTask


class ImageTaskNotFoundError(LookupError):
    pass


class ImageTaskStore(ABC):
    @abstractmethod
    async def create(self, task: ImageGenerationTask) -> None:
        """Persist a newly queued image task."""

    @abstractmethod
    async def get(self, task_id: UUID) -> ImageGenerationTask:
        """Return a task or raise ImageTaskNotFoundError."""

    @abstractmethod
    async def save(self, task: ImageGenerationTask) -> None:
        """Replace an existing task."""


class InMemoryImageTaskStore(ImageTaskStore):
    def __init__(self) -> None:
        self._tasks: dict[UUID, ImageGenerationTask] = {}
        self._lock = asyncio.Lock()

    async def create(self, task: ImageGenerationTask) -> None:
        async with self._lock:
            if task.task_id in self._tasks:
                raise ValueError(f"Image task '{task.task_id}' already exists")
            self._tasks[task.task_id] = task.model_copy(deep=True)

    async def get(self, task_id: UUID) -> ImageGenerationTask:
        async with self._lock:
            try:
                return self._tasks[task_id].model_copy(deep=True)
            except KeyError as exc:
                raise ImageTaskNotFoundError(f"Image task '{task_id}' was not found") from exc

    async def save(self, task: ImageGenerationTask) -> None:
        async with self._lock:
            if task.task_id not in self._tasks:
                raise ImageTaskNotFoundError(f"Image task '{task.task_id}' was not found")
            self._tasks[task.task_id] = task.model_copy(deep=True)
