from datetime import UTC, datetime
from enum import StrEnum
from uuid import UUID, uuid4

from pydantic import BaseModel, ConfigDict, Field, JsonValue


class KnowledgeCategory(StrEnum):
    CATEGORY = "category"
    DESIGN_RULE = "design_rule"
    MATERIAL = "material"
    PROCESS = "process"
    BRAND_VISUAL = "brand_visual"


class CreateKnowledgeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    project_id: UUID | None = None
    category: KnowledgeCategory
    title: str = Field(min_length=1, max_length=200)
    content: str = Field(min_length=1, max_length=50_000)
    tags: list[str] = Field(default_factory=list, max_length=50)
    metadata: dict[str, JsonValue] = Field(default_factory=dict)


class KnowledgeItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    knowledge_id: UUID = Field(default_factory=uuid4)
    project_id: UUID | None = None
    category: KnowledgeCategory
    title: str
    content: str
    tags: list[str]
    metadata: dict[str, JsonValue]
    version: int = Field(default=1, ge=1)
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(UTC))


class StoredKnowledge(BaseModel):
    model_config = ConfigDict(extra="forbid")

    item: KnowledgeItem
    embedding: list[float]


class KnowledgeSearchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    query: str = Field(min_length=1, max_length=5_000)
    project_id: UUID | None = None
    categories: list[KnowledgeCategory] = Field(default_factory=list)
    limit: int = Field(default=5, ge=1, le=50)


class KnowledgeSearchHit(BaseModel):
    model_config = ConfigDict(extra="forbid")

    item: KnowledgeItem
    score: float = Field(ge=-1, le=1)


class KnowledgeSearchResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    query: str
    hits: list[KnowledgeSearchHit]
