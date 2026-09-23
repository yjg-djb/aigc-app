from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, SerializerFunctionWrapHandler, model_serializer

Score = Annotated[float, Field(ge=0, le=1, allow_inf_nan=False)]


class TryOnComponentReview(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    slot: Literal["outerwear", "bottom"]
    present: bool
    correct_slot: bool
    sufficiently_visible: bool
    design_preserved: bool
    fidelity_score: Score


class TryOnGarmentReview(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    item_id: str = Field(pattern=r"^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$")
    slot: Literal["top", "bottom", "outerwear", "one_piece", "outerwear_bottom"]
    present: bool
    correct_slot: bool
    sufficiently_visible: bool
    design_preserved: bool
    fidelity_score: Score
    components: list[TryOnComponentReview] = Field(default_factory=list, max_length=2)

    @model_serializer(mode="wrap")
    def serialize_compatible(self, handler: SerializerFunctionWrapHandler) -> dict[str, object]:
        result: dict[str, object] = handler(self)
        if "components" not in self.model_fields_set:
            result.pop("components", None)
        return result


class TryOnVisualReview(BaseModel):
    """Independent evidence for every selected garment and the supplied person."""

    model_config = ConfigDict(extra="forbid", strict=True)

    person_count: int = Field(ge=0, le=20)
    same_person: bool
    person_reference_sufficient: bool
    person_consistency_score: Score
    head_fully_visible: bool = False
    feet_fully_visible: bool = False
    garments: list[TryOnGarmentReview] = Field(min_length=1, max_length=3)

    @model_serializer(mode="wrap")
    def serialize_compatible(self, handler: SerializerFunctionWrapHandler) -> dict[str, object]:
        result: dict[str, object] = handler(self)
        for field in ("head_fully_visible", "feet_fully_visible"):
            if field not in self.model_fields_set:
                result.pop(field, None)
        return result
