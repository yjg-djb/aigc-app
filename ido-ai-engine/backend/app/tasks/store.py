import asyncio
from abc import ABC, abstractmethod
from uuid import UUID

from app.schemas.tasks import TaskResponse, TaskTraceEvent


class TaskNotFoundError(LookupError):
    pass


class TaskStore(ABC):
    @abstractmethod
    async def create(self, task: TaskResponse) -> None:
        """Create a task record."""

    @abstractmethod
    async def get(self, task_id: UUID) -> TaskResponse:
        """Load a task record or raise TaskNotFoundError."""

    @abstractmethod
    async def save(self, task: TaskResponse) -> None:
        """Replace a task record."""

    @abstractmethod
    async def append_trace(self, task_id: UUID, event: TaskTraceEvent) -> TaskTraceEvent:
        """Append and sequence an immutable trace event."""

    @abstractmethod
    async def trace(self, task_id: UUID) -> list[TaskTraceEvent]:
        """Return ordered task trace events."""


class InMemoryTaskStore(TaskStore):
    """Process-local Phase 1 store behind a durable-store-compatible interface."""

    def __init__(self) -> None:
        self._tasks: dict[UUID, TaskResponse] = {}
        self._traces: dict[UUID, list[TaskTraceEvent]] = {}
        self._lock = asyncio.Lock()

    async def create(self, task: TaskResponse) -> None:
        async with self._lock:
            if task.task_id in self._tasks:
                raise ValueError(f"Task '{task.task_id}' already exists")
            self._tasks[task.task_id] = task.model_copy(deep=True)
            self._traces[task.task_id] = []

    async def get(self, task_id: UUID) -> TaskResponse:
        async with self._lock:
            try:
                return self._tasks[task_id].model_copy(deep=True)
            except KeyError as exc:
                raise TaskNotFoundError(f"Task '{task_id}' was not found") from exc

    async def save(self, task: TaskResponse) -> None:
        async with self._lock:
            if task.task_id not in self._tasks:
                raise TaskNotFoundError(f"Task '{task.task_id}' was not found")
            self._tasks[task.task_id] = task.model_copy(deep=True)

    async def append_trace(self, task_id: UUID, event: TaskTraceEvent) -> TaskTraceEvent:
        async with self._lock:
            try:
                events = self._traces[task_id]
            except KeyError as exc:
                raise TaskNotFoundError(f"Task '{task_id}' was not found") from exc
            sequenced = event.model_copy(update={"sequence": len(events) + 1}, deep=True)
            events.append(sequenced)
            return sequenced.model_copy(deep=True)

    async def trace(self, task_id: UUID) -> list[TaskTraceEvent]:
        async with self._lock:
            try:
                return [event.model_copy(deep=True) for event in self._traces[task_id]]
            except KeyError as exc:
                raise TaskNotFoundError(f"Task '{task_id}' was not found") from exc
