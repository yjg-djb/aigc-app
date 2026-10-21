"""Design zones: where on one store photo a customization may go, in pixels and real centimetres.

A zone is store data, not model output. Positions come from the product template's editable options
(for example "图案位置: 左胸"), so a design can only land where the store said it can be made.
"""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

Process = Literal[
    "数码直喷",
    "热转印",
    "电脑刺绣",
    "贴片刺绣",
    "反光贴膜",
    "UV 打印",
    "热升华",
    "丝网印刷",
    "烫金",
    "激光雕刻图案",
    "激光刻字",
]
PRINT_PROCESSES: frozenset[str] = frozenset(
    {"数码直喷", "热转印", "反光贴膜", "UV 打印", "热升华", "丝网印刷"}
)
SINGLE_COLOR_PROCESSES: frozenset[str] = frozenset({"烫金", "激光雕刻图案"})
EMBROIDERY_PROCESSES: frozenset[str] = frozenset({"电脑刺绣", "贴片刺绣"})
AREA_PROCESSES = PRINT_PROCESSES | EMBROIDERY_PROCESSES | SINGLE_COLOR_PROCESSES


def _validate_processes(processes: tuple[Process, ...], allowed: frozenset[str]) -> None:
    if len(processes) != len(set(processes)):
        raise ValueError("duplicate processes")
    if not set(processes) <= allowed:
        raise ValueError("process not allowed for zone kind")


class Box(BaseModel):
    """A pixel rectangle on the photo a design must stay clear of (pocket, seam, zip)."""

    model_config = ConfigDict(extra="forbid", frozen=True)
    left: int = Field(ge=0)
    top: int = Field(ge=0)
    right: int = Field(gt=0)
    bottom: int = Field(gt=0)

    @model_validator(mode="after")
    def ordered(self) -> "Box":
        if self.right <= self.left or self.bottom <= self.top:
            raise ValueError("empty box")
        return self


class AreaZone(BaseModel):
    """A store-measured flat or gently curved area for an explicitly supported process."""

    model_config = ConfigDict(extra="forbid", frozen=True)
    kind: Literal["area"] = "area"
    option: str = Field(min_length=1, max_length=40)
    view: Literal["front", "back"]
    center_x: float = Field(ge=0)
    center_y: float = Field(ge=0)
    max_width_cm: float = Field(gt=0, le=60)
    max_height_cm: float = Field(gt=0, le=60)
    px_per_cm: float = Field(gt=1, le=200)
    rotate_degrees: float = Field(default=0, ge=-45, le=45)
    processes: tuple[Process, ...] = Field(min_length=1, max_length=10)
    avoid: tuple[Box, ...] = Field(default=(), max_length=12)
    max_colors: int = Field(default=6, ge=1, le=12)  # Embroidery threads or screen-print inks.

    @model_validator(mode="after")
    def allowed_processes(self) -> "AreaZone":
        _validate_processes(self.processes, AREA_PROCESSES)
        return self


class BandZone(BaseModel):
    """Lettering or line art on a ring or bangle band: a horizontal circle seen in perspective.

    The circle at the lettering's mid-height projects to an ellipse (center, radius_x,
    radius_y). side=inner is the far wall seen through the opening.
    """

    model_config = ConfigDict(extra="forbid", frozen=True)
    kind: Literal["band"] = "band"
    option: str = Field(min_length=1, max_length=40)
    view: Literal["front"] = "front"
    side: Literal["outer", "inner"]
    center_x: float = Field(ge=0)
    center_y: float = Field(ge=0)
    radius_x: float = Field(gt=4)
    radius_y: float = Field(gt=0)
    letter_height_px: float = Field(gt=4, le=200)
    letter_height_mm: float = Field(gt=0.3, le=20)
    max_arc_degrees: float = Field(gt=5, le=160)
    max_characters: int = Field(ge=1, le=40)
    processes: tuple[Process, ...] = Field(min_length=1, max_length=2)

    @model_validator(mode="after")
    def allowed_processes(self) -> "BandZone":
        _validate_processes(self.processes, frozenset({"激光刻字"}))
        return self


class PlateZone(BaseModel):
    """A small flat metal face (tag, pendant, bar): lettering inside a rotated rectangle."""

    model_config = ConfigDict(extra="forbid", frozen=True)
    kind: Literal["plate"] = "plate"
    option: str = Field(min_length=1, max_length=40)
    view: Literal["front", "pendant_back"]
    center_x: float = Field(ge=0)
    center_y: float = Field(ge=0)
    width_px: float = Field(gt=4)
    height_px: float = Field(gt=4)
    rotate_degrees: float = Field(default=0, ge=-90, le=90)
    letter_height_mm: float = Field(gt=0.3, le=20)
    max_characters: int = Field(ge=1, le=40)
    processes: tuple[Process, ...] = Field(min_length=1, max_length=2)

    @model_validator(mode="after")
    def allowed_processes(self) -> "PlateZone":
        _validate_processes(self.processes, frozenset({"激光刻字"}))
        return self


DesignZone = Annotated[AreaZone | BandZone | PlateZone, Field(discriminator="kind")]
