"""Contract for composition-based creation: the store photo is kept; only the zone gets the design.

The server compiles this from the product template (zone, photo, process) and the designer's brief
(what to draw, or the lettering). Nothing here is free model output; every limit is store data.
"""

from typing import Annotated, Any, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    SerializerFunctionWrapHandler,
    field_validator,
    model_serializer,
    model_validator,
)

from app.composition.zones import SINGLE_COLOR_PROCESSES, DesignZone, Process

Sha256 = Field(pattern=r"^[a-f0-9]{64}$")


class CompositionPhoto(BaseModel):
    """The store photo the zone was measured on; from an allowed origin, pinned by digest."""

    model_config = ConfigDict(extra="forbid", frozen=True)
    url: str = Field(min_length=9, max_length=2048, pattern=r"^https://")
    sha256: str = Sha256
    mime_type: Literal["image/png", "image/jpeg", "image/webp"] = "image/png"
    # The photo itself is AI-generated and already carries the "AI生成" label (for example a
    # generated back view): the delivered composite keeps that label and gets no second one.
    provenance_marked: bool = False


class CompositionArtwork(BaseModel):
    """What the image model draws: only the motif, flat, on a plain background code keys out."""

    model_config = ConfigDict(extra="forbid", frozen=True)
    prompt: str = Field(min_length=4, max_length=2000)
    negative_prompt: str = Field(default="", max_length=1000)
    background: Literal["white", "black"]
    ink: tuple[int, int, int] | None = (
        None  # Recolour to one ink (for example white on dark cloth).
    )
    width_cm: float | None = Field(default=None, gt=0, le=60)


class CompositionLettering(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    text: str = Field(min_length=1, max_length=40)
    font: str = Field(min_length=1, max_length=60, pattern=r"^[a-z0-9-]+$")


Channel = Annotated[int, Field(ge=0, le=255)]


class CompositionText(BaseModel):
    """Text, numbers or a name for an area zone, set in a licensed face by code (2026-10-20: the
    image model drew two staggered 7s with an 8 among them). Exact by construction."""

    model_config = ConfigDict(extra="forbid", frozen=True)
    text: str = Field(min_length=1, max_length=24)
    font: str = Field(min_length=1, max_length=60, pattern=r"^[a-z0-9-]+$")
    color: tuple[Channel, Channel, Channel]
    effect: Literal["none", "offset", "outline"] = "none"
    effect_color: tuple[Channel, Channel, Channel] | None = None
    width_cm: float | None = Field(default=None, gt=0, le=60)

    @field_validator("text")
    @classmethod
    def printable(cls, value: str) -> str:
        if not value.strip() or any(ord(ch) < 32 or ord(ch) == 127 for ch in value):
            raise ValueError("text must be printable")
        return value.strip()


class CompositionRender(BaseModel):
    """Optional in-zone realism pass; kept only when the merge check holds."""

    model_config = ConfigDict(extra="forbid", frozen=True)
    prompt: str = Field(min_length=4, max_length=2000)


class CompositionInput(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    zone: DesignZone
    photo: CompositionPhoto
    process: Process
    artwork: CompositionArtwork | None = None
    lettering: CompositionLettering | None = None
    text: CompositionText | None = None
    render: CompositionRender | None = None

    @model_serializer(mode="wrap")
    def _omit_text(self, handler: SerializerFunctionWrapHandler) -> dict[str, Any]:
        # Inputs without text stay readable by the previous schema (rollback).
        return _omit_absent_text(handler(self))

    @model_validator(mode="after")
    def one_design(self) -> "CompositionInput":
        if sum(item is not None for item in (self.artwork, self.lettering, self.text)) != 1:
            raise ValueError("exactly one of artwork, lettering or text")
        if self.process not in self.zone.processes:
            raise ValueError("process not allowed in zone")
        if self.process in SINGLE_COLOR_PROCESSES and self.text is not None:
            if self.text.effect != "none":
                raise ValueError("TEXT_PROCESS_REQUIRES_SINGLE_COLOR")
        lettering_zone = self.zone.kind in ("band", "plate")
        if lettering_zone != (self.lettering is not None):
            raise ValueError("lettering belongs to band or plate zones")
        return self


def _omit_absent_text(data: dict[str, Any]) -> dict[str, Any]:
    if data.get("text") is None:
        data.pop("text", None)
    return data


class CompositionReceipt(BaseModel):
    """What actually happened, for the order, the store and audits. No secret, no vendor prose."""

    model_config = ConfigDict(extra="forbid")
    format: Literal["ido-composition-v1"] = "ido-composition-v1"
    option: str
    view: str
    process: str
    photo_sha256: str = Sha256
    artwork_prompt: str | None = None
    artwork_png_base64: str | None = Field(
        default=None, max_length=600_000
    )  # Keyed motif for print files.
    lettering: CompositionLettering | None = None
    text: CompositionText | None = None
    width_cm: float | None = None
    height_cm: float | None = None
    changed_box: tuple[int, int, int, int]
    render: Literal["not_requested", "accepted", "rejected", "failed"]
    render_metrics: dict[str, float | bool | str] = Field(default_factory=dict)
    provenance_label: bool

    @model_serializer(mode="wrap")
    def _omit_text(self, handler: SerializerFunctionWrapHandler) -> dict[str, Any]:
        # Receipts without text stay readable by the previous schema (rollback).
        return _omit_absent_text(handler(self))
