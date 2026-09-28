"""Separate runtime-only read contract; completion does not assert App delivery."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.tasks import TaskStatus


class ModelStageData(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    stage_id: UUID
    capability: Literal["image", "vision"]
    asset_kind: Literal["design", "model_display", "scene", "poster"] | None = None
    generation_variant: Literal["initial", "refine-1", "refine-2"] | None = None
    asset_index: int | None = Field(default=None, ge=0, le=3)
    duration_ms: int | None = Field(default=None, ge=0)


class ModelStageProgress(ModelStageData):
    state: Literal["open", "completed", "failed", "unfinished"]
    started_at: datetime
    finished_at: datetime | None


class TaskProgressSnapshot(BaseModel):
    """Storage projection deliberately excludes task input, output and image payloads."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    task_id: UUID
    task_version: int
    workflow: str
    user_id: UUID | None
    project_id: UUID | None
    status: TaskStatus
    created_at: datetime
    updated_at: datetime


class TaskProgressResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    task_id: UUID
    task_version: int
    protocol_version: Literal[1] = 1
    runtime_status: TaskStatus
    observed_at: datetime
    created_at: datetime
    finished_at: datetime | None
    elapsed_ms: int = Field(ge=0)
    last_sequence: int = Field(ge=0)
    # "open" means a recorded start without a recorded end, not a worker heartbeat.
    model_stages: list[ModelStageProgress]


class AssetStageData(BaseModel):
    """Internal trace only; does not extend the strict v1 progress response."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    stage_id: UUID
    role: Literal[
        "source_design", "selected_person", "garment", "generated_download", "review_capture"
    ]
    asset_kind: Literal["design", "model_display", "scene", "poster"] | None = None
    generation_variant: Literal["initial", "refine-1", "refine-2"] | None = None
    asset_index: int | None = Field(default=None, ge=0, le=3)
    duration_ms: int | None = Field(default=None, ge=0)
