from enum import StrEnum
from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class ModelCapability(StrEnum):
    TEXT = "text"
    IMAGE = "image"
    VISION = "vision"
    VIDEO = "video"
    EMBEDDING = "embedding"


class ModelRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    capability: ModelCapability
    prompt: str = Field(min_length=1, max_length=50_000)
    provider: str | None = None
    model: str | None = None
    parameters: dict[str, Any] = Field(default_factory=dict)
    metadata: dict[str, str] = Field(default_factory=dict)


class ModelUsage(BaseModel):
    input_units: int | None = Field(default=None, ge=0)
    output_units: int | None = Field(default=None, ge=0)


class ModelResponse(BaseModel):
    provider: str
    model: str
    capability: ModelCapability
    output: str | dict[str, Any] | list[Any]
    usage: ModelUsage | None = None
    raw_id: str | None = None


class ProviderHealth(BaseModel):
    provider: str
    status: str
    detail: str | None = None
