from typing import Literal

from pydantic import BaseModel, Field


class ServiceStatus(BaseModel):
    service: str
    version: str
    environment: str
    status: Literal["running"]


class DependencyHealth(BaseModel):
    name: str
    status: Literal["ok", "error"]
    detail: str | None = None


class HealthReport(BaseModel):
    status: Literal["ok", "degraded"]
    dependencies: list[DependencyHealth] = Field(default_factory=list)
