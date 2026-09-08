from datetime import UTC, datetime
from enum import StrEnum
from typing import Literal, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, JsonValue


class AgentContextStatus(StrEnum):
    RECEIVED = "received"
    CONTEXT_LOADED = "context_loaded"
    EXECUTING = "executing"
    COMPLETED = "completed"
    FAILED = "failed"


class AgentContext(BaseModel):
    """Structured state shared by runtime agents and workflow nodes."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    task_id: UUID
    project_id: UUID
    user_id: UUID
    category: str = Field(min_length=1, max_length=120)
    input: dict[str, JsonValue]
    intermediate_results: dict[str, JsonValue] = Field(default_factory=dict)
    status: AgentContextStatus = AgentContextStatus.RECEIVED
    metadata: dict[str, JsonValue] = Field(default_factory=dict)
    updated_at: datetime = Field(default_factory=lambda: datetime.now(UTC))

    def transition(self, status: AgentContextStatus) -> Self:
        return self.model_copy(
            update={"status": status, "updated_at": datetime.now(UTC)}, deep=True
        )

    def with_intermediate_result(self, key: str, value: JsonValue) -> Self:
        results = {**self.intermediate_results, key: value}
        return self.model_copy(
            update={"intermediate_results": results, "updated_at": datetime.now(UTC)},
            deep=True,
        )


class StructuredAgentContext(BaseModel):
    """Base wire protocol for communication between specialized agents."""

    model_config = ConfigDict(extra="forbid")

    project_id: UUID
    data: dict[str, JsonValue]
    metadata: dict[str, JsonValue] = Field(default_factory=dict)


class DesignContext(StructuredAgentContext):
    context_type: Literal["design"] = "design"


class ProductionContext(StructuredAgentContext):
    context_type: Literal["production"] = "production"


class VisualContext(StructuredAgentContext):
    context_type: Literal["visual"] = "visual"
