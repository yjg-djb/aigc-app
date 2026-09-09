from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, JsonValue

from app.agents.context import AgentContext


class WorkflowTraceEntry(BaseModel):
    model_config = ConfigDict(extra="forbid")

    node: str
    agent: str
    status: Literal["completed", "failed"]
    details: dict[str, JsonValue] = Field(default_factory=dict)


class WorkflowRunResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    workflow: str
    context: AgentContext
    trace: list[WorkflowTraceEntry]
