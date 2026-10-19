import asyncio
from uuid import UUID, uuid4

import pytest
from pydantic import SecretStr

import app.config.settings as settings_module
import app.main as main_module
import app.presentation.dependencies as display_dependencies
import app.tasks.dependencies as creative_dependencies
from app.config.settings import Settings
from app.tasks.queue import TaskQueueWorker, run_task_queues


class ControlledExecutor:
    def __init__(self, count: int = 3) -> None:
        self.pending = [uuid4() for _ in range(count)]
        self.active = 0
        self.peak = 0
        self.started = asyncio.Event()
        self.release = asyncio.Event()
        self.cancelled = asyncio.Event()
        self.calls: list[UUID] = []
        self.interrupted: list[int] = []

    async def queued_ids(self, limit: int) -> list[UUID]:
        return self.pending[:limit]

    async def fail_interrupted(self, limit: int) -> int:
        self.interrupted.append(limit)
        return 0

    async def execute(self, task_id: UUID) -> object:
        self.pending.remove(task_id)
        self.calls.append(task_id)
        self.active += 1
        self.peak = max(self.peak, self.active)
        self.started.set()
        try:
            await self.release.wait()
        except asyncio.CancelledError:
            self.cancelled.set()
            raise
        finally:
            self.active -= 1
        return None


async def test_queue_bounds_concurrency_and_stops_before_claiming_more() -> None:
    executor = ControlledExecutor(5)
    worker = TaskQueueWorker("synthetic", executor, concurrency=2, poll_seconds=0.05)
    async with run_task_queues([worker]):
        await asyncio.wait_for(executor.started.wait(), 2)
        worker.stop()
        executor.release.set()
    assert executor.peak == 2
    assert len(executor.calls) == 2 and len(executor.pending) == 3
    assert (await worker.run_once()).scanned == 0


async def test_shutdown_cancels_inflight_work_without_starting_remaining_tasks() -> None:
    executor = ControlledExecutor()
    worker = TaskQueueWorker("synthetic", executor, poll_seconds=0.05)
    async with run_task_queues([worker], shutdown_seconds=0):
        await asyncio.wait_for(executor.started.wait(), 2)
    assert executor.cancelled.is_set()
    assert len(executor.calls) == 1 and len(executor.pending) == 2


async def test_all_queue_startup_checks_pass_before_any_execution(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    healthy = ControlledExecutor()
    broken = ControlledExecutor()

    async def unavailable(limit: int) -> list[UUID]:
        raise OSError("synthetic database unavailable")

    monkeypatch.setattr(broken, "queued_ids", unavailable)
    with pytest.raises(OSError):
        async with run_task_queues(
            [TaskQueueWorker("creative", healthy), TaskQueueWorker("display", broken)]
        ):
            raise AssertionError("should not start")
    assert not healthy.calls and not broken.calls


async def test_startup_fails_tasks_cut_off_by_a_restart_before_any_execution(
    caplog: pytest.LogCaptureFixture,
) -> None:
    executor = ControlledExecutor(1)
    returned = [32, 3]

    async def fail_interrupted(limit: int) -> int:
        assert not executor.calls  # Before anything new runs.
        executor.interrupted.append(limit)
        return returned.pop(0)

    executor.fail_interrupted = fail_interrupted  # type: ignore[method-assign]
    async with run_task_queues([TaskQueueWorker("creative", executor)], shutdown_seconds=0):
        await asyncio.wait_for(executor.started.wait(), 2)
    assert executor.interrupted == [32, 32]
    assert "task_queue_interrupted_failed queue=creative count=35" in caplog.text


async def test_one_execution_error_does_not_cancel_sibling_and_logs_no_exception_payload(
    caplog: pytest.LogCaptureFixture,
) -> None:
    executor = ControlledExecutor(2)

    async def execute(task_id: UUID) -> object:
        executor.calls.append(task_id)
        if task_id == executor.pending[0]:
            raise OSError("SYNTHETIC_PRIVATE_CONTENT_DO_NOT_LOG")
        return None

    executor.execute = execute
    result = await TaskQueueWorker("synthetic", executor, concurrency=2).run_once()
    assert result.scanned == 2 and result.execution_errors == 1
    assert len(executor.calls) == 2
    assert "OSError" in caplog.text and "SYNTHETIC_PRIVATE_CONTENT_DO_NOT_LOG" not in caplog.text


async def test_fastapi_lifespan_starts_both_configured_queues_and_drains_before_closing_storage(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    creative, display = ControlledExecutor(1), ControlledExecutor(1)
    closed: list[str] = []
    monkeypatch.setattr(
        settings_module,
        "get_settings",
        lambda: Settings(
            _env_file=None,
            task_store_backend="postgres",
            task_queue_enabled=True,
            task_service_token=SecretStr("synthetic-startup-service-token-0001"),
            task_queue_poll_seconds=0.05,
        ),
    )
    monkeypatch.setattr(creative_dependencies, "get_task_orchestrator", lambda: creative)
    monkeypatch.setattr(display_dependencies, "get_presentation_service", lambda: display)

    async def close_cache() -> None:
        assert creative.active == display.active == 0
        closed.append("cache")

    async def close_database() -> None:
        assert creative.active == display.active == 0
        closed.append("database")

    monkeypatch.setattr(main_module, "close_redis", close_cache)
    monkeypatch.setattr(main_module, "close_database", close_database)
    async with main_module.lifespan(main_module.app):
        await asyncio.wait_for(asyncio.gather(creative.started.wait(), display.started.wait()), 2)
        creative.release.set()
        display.release.set()
    assert closed == ["cache", "database"]
    assert len(creative.calls) == len(display.calls) == 1


async def test_enabled_queue_refuses_memory_runtime_before_constructing_agents(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.tasks.queue import configured_task_queues

    monkeypatch.setattr(
        settings_module, "get_settings", lambda: Settings(_env_file=None, task_queue_enabled=True)
    )

    def unexpected() -> None:
        raise AssertionError("must not construct an agent")

    monkeypatch.setattr(creative_dependencies, "get_task_orchestrator", unexpected)
    with pytest.raises(RuntimeError, match="PostgreSQL"):
        async with configured_task_queues():
            raise AssertionError("must not start")
