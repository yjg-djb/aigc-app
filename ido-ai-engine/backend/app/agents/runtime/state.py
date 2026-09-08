from datetime import UTC, datetime
from enum import StrEnum

from pydantic import BaseModel, ConfigDict, Field


class AgentRuntimeStatus(StrEnum):
    IDLE = "idle"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"


class AgentRuntimeSnapshot(BaseModel):
    model_config = ConfigDict(extra="forbid")

    agent_name: str
    status: AgentRuntimeStatus = AgentRuntimeStatus.IDLE
    active_tasks: int = Field(default=0, ge=0)
    total_executions: int = Field(default=0, ge=0)
    last_error: str | None = None
    updated_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
