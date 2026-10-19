import asyncio
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from typing import Protocol
from uuid import UUID

logger = logging.getLogger(__name__)


class QueueExecutor(Protocol):
    async def queued_ids(self, limit: int) -> list[UUID]: ...

    async def fail_interrupted(self, limit: int) -> int: ...

    async def execute(self, task_id: UUID) -> object: ...


@dataclass(frozen=True)
class QueueTick:
    scanned: int
    execution_errors: int


class TaskQueueWorker:
    """Bounded queued-only recovery; running tasks are never automatically retried."""

    def __init__(
        self, name: str, executor: QueueExecutor, *, concurrency: int = 1, poll_seconds: float = 1
    ) -> None:
        if not 1 <= concurrency <= 8 or not 0.05 <= poll_seconds <= 30:
            raise ValueError("invalid task queue bounds")
        self.name = name
        self._executor = executor
        self._concurrency = concurrency
        self._poll_seconds = poll_seconds
        self._stop = asyncio.Event()
        self._tick_lock = asyncio.Lock()

    def stop(self) -> None:
        self._stop.set()

    async def check(self) -> None:
        # Startup checks schema and connectivity before scheduling any model calls.
        await self._executor.queued_ids(1)
        # Nothing runs in this process yet: a running task was cut off by a restart.
        # Fail it, never re-run it.
        interrupted = 0
        for _ in range(32):
            failed = await self._executor.fail_interrupted(32)
            interrupted += failed
            if failed < 32:
                break
        if interrupted:
            logger.warning(
                "task_queue_interrupted_failed queue=%s count=%d", self.name, interrupted
            )

    async def run_once(self) -> QueueTick:
        async with self._tick_lock:
            if self._stop.is_set():
                return QueueTick(0, 0)
            ids = await self._executor.queued_ids(self._concurrency)
            if self._stop.is_set():
                return QueueTick(0, 0)
            results = await asyncio.gather(
                *(self._executor.execute(task_id) for task_id in ids), return_exceptions=True
            )
            errors = 0
            for result in results:
                if isinstance(result, BaseException):
                    errors += 1
                    # Never log task input, model output, signed URLs or exception messages.
                    logger.error(
                        "task_queue_execution_failed queue=%s type=%s",
                        self.name,
                        type(result).__name__,
                    )
            return QueueTick(len(ids), errors)

    async def run(self) -> None:
        failures = 0
        while not self._stop.is_set():
            try:
                result = await self.run_once()
                failures = min(failures + 1, 5) if result.execution_errors else 0
            except Exception as exc:
                failures = min(failures + 1, 5)
                logger.error(
                    "task_queue_poll_failed queue=%s type=%s", self.name, type(exc).__name__
                )
            delay = min(30.0, self._poll_seconds * (2**failures))
            try:
                await asyncio.wait_for(self._stop.wait(), timeout=delay)
            except TimeoutError:
                continue


@asynccontextmanager
async def run_task_queues(
    workers: list[TaskQueueWorker], *, shutdown_seconds: float = 10
) -> AsyncIterator[None]:
    if not 0 <= shutdown_seconds <= 30:
        raise ValueError("invalid queue shutdown bound")
    for worker in workers:
        await worker.check()
    tasks = [
        asyncio.create_task(worker.run(), name=f"agent-queue-{worker.name}") for worker in workers
    ]
    try:
        yield
    finally:
        for worker in workers:
            worker.stop()
        if tasks:
            _, pending = await asyncio.wait(tasks, timeout=shutdown_seconds)
            for task in pending:
                task.cancel()
            # Cancellation propagates into model requests. Already claimed tasks stay running;
            # their external outcome needs reconciliation, never automatic requeue.
            await asyncio.gather(*tasks, return_exceptions=True)


@asynccontextmanager
async def configured_task_queues() -> AsyncIterator[None]:
    from app.config.settings import get_settings
    from app.presentation.dependencies import get_presentation_service
    from app.tasks.dependencies import get_task_orchestrator

    settings = get_settings()
    if not settings.task_queue_enabled:
        yield
        return
    token = settings.task_service_token
    if (
        settings.task_store_backend != "postgres"
        or token is None
        or len(token.get_secret_value()) < 32
    ):
        raise RuntimeError("durable task queues require PostgreSQL and service authentication")
    executors: list[tuple[str, QueueExecutor]] = [
        ("creative", get_task_orchestrator()),
        ("display", get_presentation_service()),
    ]
    workers = [
        TaskQueueWorker(
            name,
            executor,
            concurrency=settings.task_queue_concurrency,
            poll_seconds=settings.task_queue_poll_seconds,
        )
        for name, executor in executors
    ]
    async with run_task_queues(workers, shutdown_seconds=settings.task_queue_shutdown_seconds):
        yield
