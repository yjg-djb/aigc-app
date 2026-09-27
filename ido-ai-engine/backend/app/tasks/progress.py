"""Project atomic runtime snapshots into a safe, separately versioned read API."""

from datetime import UTC, datetime

from app.schemas.task_progress import (
    ModelStageData,
    ModelStageProgress,
    TaskProgressResponse,
    TaskProgressSnapshot,
)
from app.schemas.tasks import TaskStatus, TaskTraceEvent


def task_progress(task: TaskProgressSnapshot, events: list[TaskTraceEvent]) -> TaskProgressResponse:
    observed = datetime.now(UTC)
    terminal = task.status in {TaskStatus.COMPLETED, TaskStatus.FAILED}
    stages: dict[str, ModelStageProgress] = {}
    for event in events:
        if event.event_type not in {
            "model_stage_started",
            "model_stage_completed",
            "model_stage_failed",
        }:
            continue
        data = ModelStageData.model_validate(event.data)
        key = str(data.stage_id)
        if event.event_type == "model_stage_started":
            if key in stages or data.duration_ms is not None:
                raise ValueError("invalid model stage start evidence")
            stages[key] = ModelStageProgress(
                **data.model_dump(),
                state="unfinished" if terminal else "open",
                started_at=event.occurred_at,
                finished_at=None,
            )
        else:
            previous = stages.get(key)
            if (
                previous is None
                or previous.finished_at is not None
                or data.duration_ms is None
                or any(
                    getattr(previous, field) != getattr(data, field)
                    for field in (
                        "capability",
                        "asset_kind",
                        "generation_variant",
                        "asset_index",
                    )
                )
            ):
                raise ValueError("invalid model stage completion evidence")
            stages[key] = previous.model_copy(
                update={
                    "state": "completed"
                    if event.event_type == "model_stage_completed"
                    else "failed",
                    "finished_at": event.occurred_at,
                    "duration_ms": data.duration_ms,
                }
            )
    return TaskProgressResponse(
        task_id=task.task_id,
        task_version=task.task_version,
        runtime_status=task.status,
        observed_at=observed,
        created_at=task.created_at,
        finished_at=task.updated_at if terminal else None,
        elapsed_ms=max(
            0,
            int(
                ((task.updated_at if terminal else observed) - task.created_at).total_seconds()
                * 1000
            ),
        ),
        last_sequence=events[-1].sequence if events else 0,
        model_stages=list(stages.values()),
    )
