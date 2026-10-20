"""Customization by composition: the store photo stays unchanged; only a declared zone changes."""

from app.composition.render import (
    CompositionError,
    CompositionResult,
    FontSource,
    compose_artwork,
    engrave_band,
    engrave_plate,
    silhouette,
    typeset,
)
from app.composition.zones import AreaZone, BandZone, Box, DesignZone, PlateZone

__all__ = [
    "AreaZone",
    "BandZone",
    "Box",
    "CompositionError",
    "CompositionResult",
    "DesignZone",
    "FontSource",
    "PlateZone",
    "compose_artwork",
    "engrave_band",
    "engrave_plate",
    "silhouette",
    "typeset",
]
