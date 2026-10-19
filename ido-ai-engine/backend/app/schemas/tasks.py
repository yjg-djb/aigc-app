from datetime import UTC, datetime
from enum import StrEnum
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, JsonValue

from app.agents.context import AgentContext


class TaskStatus(StrEnum):
    QUEUED = "queued"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"


class CreateTaskRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    project_id: UUID
    user_id: UUID
    category: str = Field(min_length=1, max_length=120)
    input: dict[str, JsonValue]
    metadata: dict[str, JsonValue] = Field(default_factory=dict)


class TaskResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    task_id: UUID
    task_version: int = Field(default=1, ge=1)
    workflow: str
    status: TaskStatus
    context: AgentContext | None = None
    result: dict[str, JsonValue] | None = None
    error: str | None = None
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(UTC))

    def for_client(self) -> "TaskResponse":
        """The HTTP view: once `result` is set it carries the intermediate results; drop the copy.

        A composed design travels inline (JPEG up to 420 KB plus its motif); sent twice it
        exceeded the server's 1 MiB task read (2026-10-18). No client reads the context copy.
        The stored snapshot keeps both for resume and revisions.
        """
        if self.context is None or self.result is None or not self.context.intermediate_results:
            return self
        return self.model_copy(
            update={"context": self.context.model_copy(update={"intermediate_results": {}})}
        )


class TaskTraceEvent(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sequence: int = Field(default=0, ge=0)
    event_type: str
    status: str
    node: str | None = None
    agent: str | None = None
    data: dict[str, JsonValue] = Field(default_factory=dict)
    occurred_at: datetime = Field(default_factory=lambda: datetime.now(UTC))


class TaskTraceResponse(BaseModel):
    task_id: UUID
    events: list[TaskTraceEvent]
