"""Record safe model-boundary timings without retaining requests or provider prose."""

from __future__ import annotations

from collections.abc import AsyncIterator, Awaitable, Callable, Iterator
from contextlib import asynccontextmanager, contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from time import monotonic_ns
from typing import TYPE_CHECKING
from uuid import UUID, uuid4

from app.models.types import ModelCapability, ModelRequest

if TYPE_CHECKING:
    from app.schemas.task_progress import AssetStageData, ModelStageData
    from app.schemas.tasks import TaskTraceEvent

TraceWriter = Callable[["TaskTraceEvent"], Awaitable["TaskTraceEvent"]]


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
    from app.schemas.task_progress import ModelStageData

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
    async with _measure_stage(recorder, data, "model_stage"):
        yield


@asynccontextmanager
async def measure_asset_stage(
    task_id: UUID | str | None,
    role: str,
    *,
    asset_kind: str | None = None,
    generation_variant: str | None = None,
    asset_index: int | None = None,
) -> AsyncIterator[None]:
    recorder = _recorder.get()
    if recorder is None:
        yield
        return
    recorder.check()
    if str(task_id) != str(recorder.task_id):
        recorder.failed = True
        raise StageEvidenceError("asset stage task binding mismatch")
    from app.schemas.task_progress import AssetStageData

    data = AssetStageData.model_validate({
        "stage_id": uuid4(), "role": role, "asset_kind": asset_kind,
        "generation_variant": generation_variant, "asset_index": asset_index,
    })
    async with _measure_stage(recorder, data, "asset_stage"):
        yield


@asynccontextmanager
async def _measure_stage(
    recorder: ModelStageRecorder, data: ModelStageData | AssetStageData, prefix: str,
) -> AsyncIterator[None]:
    from app.schemas.tasks import TaskTraceEvent

    await recorder.append(
        TaskTraceEvent(
            event_type=f"{prefix}_started",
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
                event_type=f"{prefix}_failed",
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
                event_type=f"{prefix}_completed",
                status="completed",
                data=data.model_copy(
                    update={"duration_ms": (monotonic_ns() - started) // 1_000_000}
                ).model_dump(mode="json"),
            )
        )
