from datetime import UTC, datetime
from enum import StrEnum
from uuid import UUID, uuid4

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.knowledge import KnowledgeSearchHit


class PromptVersionStatus(StrEnum):
    DRAFT = "draft"
    ACTIVE = "active"
    ARCHIVED = "archived"


class CreatePromptRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    project_id: UUID | None = None
    key: str = Field(pattern=r"^[a-z][a-z0-9_.-]{2,79}$")
    name: str = Field(min_length=1, max_length=160)
    description: str = Field(default="", max_length=1_000)
    template: str = Field(min_length=1, max_length=50_000)
    variables: list[str] = Field(default_factory=list, max_length=100)
    tags: list[str] = Field(default_factory=list, max_length=50)


class CreatePromptVersionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    template: str = Field(min_length=1, max_length=50_000)
    variables: list[str] = Field(default_factory=list, max_length=100)
    change_note: str = Field(default="", max_length=1_000)


class PromptVersion(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version: int = Field(ge=1)
    template: str
    variables: list[str]
    status: PromptVersionStatus = PromptVersionStatus.DRAFT
    change_note: str = ""
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))


class PromptDefinition(BaseModel):
    model_config = ConfigDict(extra="forbid")

    prompt_id: UUID = Field(default_factory=uuid4)
    project_id: UUID | None = None
    key: str
    name: str
    description: str
    tags: list[str]
    versions: list[PromptVersion]
    active_version: int | None = None
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(UTC))


class RenderPromptRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version: int | None = Field(default=None, ge=1)
    variables: dict[str, str | int | float | bool] = Field(default_factory=dict)
    knowledge_query: str | None = Field(default=None, min_length=1, max_length=5_000)
    knowledge_limit: int = Field(default=3, ge=1, le=10)


class RenderedPrompt(BaseModel):
    model_config = ConfigDict(extra="forbid")

    prompt_id: UUID
    version: int
    content: str
    knowledge_hits: list[KnowledgeSearchHit] = Field(default_factory=list)
