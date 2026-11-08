"""Versioned, independently authorized inputs for apparel and jewelry display."""

from collections.abc import Sequence
from typing import Any, Literal, Self
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    SerializerFunctionWrapHandler,
    model_serializer,
    model_validator,
)

from app.schemas.creative import DesignBrief
from app.schemas.image_generation import MAX_INLINE_IMAGE_REFERENCE_LENGTH

WearableSlot = Literal[
    "top", "bottom", "outerwear", "one_piece", "outerwear_bottom", "hand", "ear", "neck"
]
WearableView = Literal["overall", "hand", "ear", "neck"]
_DETAILS: tuple[Literal["hand", "ear", "neck"], ...] = ("hand", "ear", "neck")
MAX_WEARABLE_REFERENCE_BYTES = 24 * 1024 * 1024


class WearableImage(BaseModel):
    """A server-resolved image. The caller must authorize the actual bytes."""

    model_config = ConfigDict(extra="forbid", frozen=True, str_strip_whitespace=True)

    url: str = Field(min_length=1, max_length=MAX_INLINE_IMAGE_REFERENCE_LENGTH)
    mime_type: Literal["image/jpeg", "image/png", "image/webp"]
    content_sha256: str = Field(pattern=r"^[a-f0-9]{64}$")


class WearableItem(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    item_id: UUID
    slot: WearableSlot
    image: WearableImage
    design_brief: DesignBrief | None = None

    @model_serializer(mode="wrap")
    def omit_empty_brief(self, handler: SerializerFunctionWrapHandler) -> dict[str, Any]:
        value: dict[str, Any] = handler(self)
        if self.design_brief is None:
            value.pop("design_brief", None)
        return value


class WearableDisplayInput(BaseModel):
    """A view is authorized against one immutable person and selected-product snapshot."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    contract_version: Literal["wearable_display_v1"]
    person: WearableImage
    items: tuple[WearableItem, ...] = Field(min_length=1, max_length=6)
    view: WearableView
    scene: str = Field(min_length=1, max_length=1000)
    overall_anchor: WearableImage | None = None

    @model_validator(mode="after")
    def validate_view_and_selection(self) -> Self:
        slots = [item.slot for item in self.items]
        if len(set(slots)) != len(slots) or len({item.item_id for item in self.items}) != len(
            slots
        ):
            raise ValueError("each selected item and position must be unique")
        if "one_piece" in slots and ({"top", "bottom", "outerwear_bottom"} & set(slots)):
            raise ValueError("one-piece and overlapping clothing cannot be combined")
        if "outerwear_bottom" in slots and ({"outerwear", "bottom"} & set(slots)):
            raise ValueError("the two-piece set already occupies outerwear and bottom")
        single_jewelry = len(slots) == 1 and slots[0] in _DETAILS
        if single_jewelry:
            if self.view != slots[0] or self.overall_anchor is not None:
                raise ValueError("one jewelry item uses its own wearing-area view")
        elif self.view == "overall":
            if self.overall_anchor is not None:
                raise ValueError("the first overall view does not accept a prior anchor")
        elif self.view not in slots or self.overall_anchor is None:
            raise ValueError("a mixed-outfit detail requires its selected item and overall anchor")
        return self


def wearable_views(items: Sequence[WearableItem]) -> tuple[WearableView, tuple[WearableView, ...]]:
    """Single jewelry opens close; mixed selections open overall and offer relevant details."""
    slots = {item.slot for item in items}
    if not items:
        raise ValueError("at least one selected item is required")
    details: tuple[WearableView, ...] = tuple(view for view in _DETAILS if view in slots)
    if len(items) == 1 and details:
        return details[0], ()
    return "overall", details
