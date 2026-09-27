"""Record safe model-boundary timings without retaining requests or provider prose."""

from collections.abc import AsyncIterator, Awaitable, Callable, Iterator
from contextlib import asynccontextmanager, contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from time import monotonic_ns
from uuid import UUID, uuid4

from app.models.types import ModelCapability, ModelRequest
from app.schemas.task_progress import ModelStageData
from app.schemas.tasks import TaskTraceEvent

TraceWriter = Callable[[TaskTraceEvent], Awaitable[TaskTraceEvent]]


class StageEvidenceError(ValueError):
    """Durable observation failed; do not start further model work in this execution."""


@dataclass
class ModelStageRecorder:
    task_id: UUID
    write: TraceWriter
    failed: bool = False

    def check(self) -> None:
        if self.failed:
            raise StageEvidenceError("model stage evidence unavailable")

    async def append(self, event: TaskTraceEvent) -> None:
        self.check()
        try:
            await self.write(event)
        except Exception as exc:
            self.failed = True
            raise StageEvidenceError("model stage evidence unavailable") from exc


_recorder: ContextVar[ModelStageRecorder | None] = ContextVar("model_stage_recorder", default=None)


@contextmanager
def record_model_stages(task_id: UUID, write: TraceWriter) -> Iterator[None]:
    recorder = ModelStageRecorder(task_id, write)
    token = _recorder.set(recorder)
    try:
        yield
        # Agents may translate a model failure into a review result. Evidence loss
        # must still prevent that execution from being reported as completed.
        recorder.check()
    finally:
        _recorder.reset(token)


@asynccontextmanager
async def measure_model_stage(request: ModelRequest) -> AsyncIterator[None]:
    recorder = _recorder.get()
    if recorder is not None:
        recorder.check()
    if recorder is None or request.capability not in {
        ModelCapability.IMAGE,
        ModelCapability.VISION,
    }:
        yield
        return
    if request.metadata.get("task_id") != str(recorder.task_id):
        recorder.failed = True
        raise StageEvidenceError("model stage task binding mismatch")
    # Explicit enums only. Never copy arbitrary metadata, prompts, URLs or outputs.
    data = ModelStageData.model_validate(
        {
            "stage_id": uuid4(),
            "capability": request.capability.value,
            "asset_kind": request.metadata.get("asset_kind")
            if request.metadata.get("asset_kind") in {"design", "model_display", "scene", "poster"}
            else None,
            "generation_variant": request.metadata.get("generation_variant")
            if request.metadata.get("generation_variant") in {"initial", "refine-1", "refine-2"}
            else None,
            "asset_index": int(request.metadata["asset_index"])
            if request.metadata.get("asset_index") in {"0", "1", "2", "3"}
            else None,
        }
    )
    await recorder.append(
        TaskTraceEvent(
            event_type="model_stage_started",
            status="running",
            data=data.model_dump(mode="json"),
        )
    )
    started = monotonic_ns()
    try:
        yield
    except Exception:
        await recorder.append(
            TaskTraceEvent(
                event_type="model_stage_failed",
                status="failed",
                data=data.model_copy(
                    update={"duration_ms": (monotonic_ns() - started) // 1_000_000}
                ).model_dump(mode="json"),
            )
        )
        raise
    else:
        await recorder.append(
            TaskTraceEvent(
                event_type="model_stage_completed",
                status="completed",
                data=data.model_copy(
                    update={"duration_ms": (monotonic_ns() - started) // 1_000_000}
                ).model_dump(mode="json"),
            )
        )
