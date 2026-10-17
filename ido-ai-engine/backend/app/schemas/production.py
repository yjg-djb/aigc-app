from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.composition import CompositionInput
from app.schemas.creative import CreativeAgentInput
from app.schemas.image_generation import ImageReference
from app.schemas.presentation import PresentationOptions


class ProductionImageOptions(BaseModel):
    model_config = ConfigDict(extra="forbid")

    prompt_id: UUID | None = None
    prompt_version: int | None = Field(default=None, ge=1)
    prompt_variables: dict[str, str | int | float | bool] = Field(default_factory=dict)
    provider: str | None = None
    model: str | None = None
    count: int = Field(default=1, ge=1, le=4)
    width: int = Field(default=1024, ge=256, le=2048)
    height: int = Field(default=1024, ge=256, le=2048)
    reference_images: list[ImageReference] = Field(default_factory=list, max_length=4)
    composition: CompositionInput | None = None


class ProductionPresentationOptions(BaseModel):
    model_config = ConfigDict(extra="forbid")

    options: PresentationOptions = Field(default_factory=PresentationOptions)
    provider: str | None = None
    model: str | None = None


class CreativeProductionInput(BaseModel):
    """One typed request spanning Creative, Image and Presentation agents."""

    model_config = ConfigDict(extra="forbid")

    creative: CreativeAgentInput
    image: ProductionImageOptions = Field(default_factory=ProductionImageOptions)
    presentation: ProductionPresentationOptions = Field(
        default_factory=ProductionPresentationOptions
    )
    skip_presentation: bool = False


class CreateCreativeProductionRequest(CreativeProductionInput):
    project_id: UUID
    user_id: UUID


class CreateCreativeRevisionRequest(BaseModel):
    """A one-sentence adjustment to an already generated production task."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    instruction: str = Field(min_length=1, max_length=2_000)
    image: ProductionImageOptions | None = None
    regenerate_presentation: bool = False
