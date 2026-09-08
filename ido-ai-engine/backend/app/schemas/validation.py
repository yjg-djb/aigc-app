from pydantic import BaseModel, ConfigDict, Field


class DesignValidationCheck(BaseModel):
    model_config = ConfigDict(extra="forbid")

    key: str
    passed: bool
    severity: str
    message: str


class DesignValidationReport(BaseModel):
    model_config = ConfigDict(extra="forbid")

    passed: bool
    score: float = Field(ge=0, le=1)
    checks: list[DesignValidationCheck] = Field(default_factory=list)
    blockers: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    recommendations: list[str] = Field(default_factory=list)
    requires_visual_review: bool = True
    outcome: str
