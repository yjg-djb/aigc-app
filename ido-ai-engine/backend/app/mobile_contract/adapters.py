from app.schemas.mobile_contract import (
    ConfirmedDesignRecord,
    MobileDisplayPayload,
    MobileTaskProgress,
    MobileTaskStage,
    MobileTaskStatus,
)
from app.schemas.presentation import PresentationAgentInput, PresentationOptions
from app.schemas.tasks import TaskStatus, TaskTraceEvent

_INTERNAL_STATUS_MAP: dict[str, MobileTaskStatus] = {
    TaskStatus.QUEUED.value: MobileTaskStatus.QUEUED,
    TaskStatus.RUNNING.value: MobileTaskStatus.RUNNING,
    TaskStatus.COMPLETED.value: MobileTaskStatus.SUCCEEDED,
    TaskStatus.FAILED.value: MobileTaskStatus.FAILED,
    "cancel_requested": MobileTaskStatus.CANCELLING,
    "cancelling": MobileTaskStatus.CANCELLING,
    "cancelled": MobileTaskStatus.CANCELLED,
}

_NODE_PROGRESS: dict[str, tuple[MobileTaskStage, int, int]] = {
    "intent": (MobileTaskStage.UNDERSTANDING, 5, 15),
    "creative": (MobileTaskStage.DESIGNING, 15, 35),
    "image": (MobileTaskStage.DESIGN_RENDERING, 35, 65),
    "presentation": (MobileTaskStage.DISPLAY_RENDERING, 65, 88),
    "validation": (MobileTaskStage.FINALIZING, 88, 98),
}


def map_internal_task_status(status: TaskStatus | str) -> MobileTaskStatus:
    """Map current and planned engine states onto the existing mobile state model."""

    key = status.value if isinstance(status, TaskStatus) else status
    try:
        return _INTERNAL_STATUS_MAP[key]
    except KeyError as exc:
        raise ValueError(f"unsupported internal task status: {key}") from exc


def progress_from_trace(
    events: list[TaskTraceEvent], status: TaskStatus | str
) -> MobileTaskProgress:
    mobile_status = map_internal_task_status(status)
    if mobile_status is MobileTaskStatus.SUCCEEDED:
        return MobileTaskProgress(
            sequence=len(events),
            stage=MobileTaskStage.FINALIZING,
            percent=100,
            message_key="task.succeeded",
        )
    if mobile_status is MobileTaskStatus.CANCELLED:
        return MobileTaskProgress(
            sequence=len(events),
            stage=MobileTaskStage.FINALIZING,
            percent=_last_known_percent(events),
            message_key="task.cancelled",
        )
    if not events:
        return MobileTaskProgress(
            sequence=0,
            stage=MobileTaskStage.ACCEPTED,
            percent=0,
            message_key=f"task.{mobile_status.value}",
        )
    event = events[-1]
    node = event.node or str(event.data.get("stage") or "")
    stage, started, completed = _NODE_PROGRESS.get(
        node, (MobileTaskStage.ACCEPTED, 0, _last_known_percent(events))
    )
    percent = completed if event.event_type == "node_completed" else started
    message_key = f"task.{mobile_status.value}.{node or 'accepted'}"
    return MobileTaskProgress(
        sequence=event.sequence,
        stage=stage,
        percent=percent,
        message_key=message_key,
        updated_at=event.occurred_at,
    )


def _last_known_percent(events: list[TaskTraceEvent]) -> int:
    percent = 0
    for event in events:
        node = event.node or str(event.data.get("stage") or "")
        _, started, completed = _NODE_PROGRESS.get(node, (MobileTaskStage.ACCEPTED, 0, 0))
        percent = max(percent, completed if event.event_type == "node_completed" else started)
    return percent


def build_presentation_input(
    record: ConfirmedDesignRecord,
    payload: MobileDisplayPayload,
    *,
    provider: str | None = None,
    model: str | None = None,
) -> PresentationAgentInput:
    """Resolve DisplayAgent input from a confirmed server record, never prompt text alone."""

    if payload.confirmed_design != record.handle:
        raise ValueError("display request does not match the confirmed design record")
    requested = set(payload.requested_outputs)
    options = PresentationOptions(
        auto_select_outputs=False,
        generate_model_display="model_display" in requested,
        generate_scene="scene" in requested,
        generate_poster="poster" in requested,
        scene_description=payload.scene_hint or "premium commercial environment",
        headline=payload.headline or "Designed by imagination",
    )
    return PresentationAgentInput(
        design_asset={
            "url": str(record.design_asset.url),
            "mime_type": record.design_asset.mime_type,
            "description": record.design_brief.creative_direction,
        },
        design_brief=record.design_brief,
        options=options,
        provider=provider,
        model=model,
    )
