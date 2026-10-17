"""Composition guarantees: the photo is untouched outside the zone; the zone's limits hold."""

import time

import pytest
from PIL import Image, ImageChops, ImageDraw

from app.composition import (
    AreaZone,
    BandZone,
    Box,
    CompositionError,
    FontSource,
    PlateZone,
    compose_artwork,
    engrave_band,
    engrave_plate,
    silhouette,
)

LATIN = FontSource("builtin-latin")


def tee(color: tuple[int, int, int] = (236, 234, 228)) -> Image.Image:
    """A synthetic studio photo: shirt shape with folds on a grey backdrop."""
    photo = Image.new("RGB", (800, 800), (219, 219, 221))
    draw = ImageDraw.Draw(photo)
    draw.polygon(
        [
            (200, 120),
            (600, 120),
            (720, 260),
            (640, 320),
            (600, 280),
            (600, 720),
            (200, 720),
            (200, 280),
            (160, 320),
            (80, 260),
        ],
        fill=color,
    )
    for x in range(260, 560, 60):  # folds
        draw.line([(x, 300), (x + 30, 700)], fill=tuple(max(0, c - 14) for c in color), width=6)
    return photo


def ring() -> Image.Image:
    photo = Image.new("RGB", (800, 800), (232, 233, 236))
    draw = ImageDraw.Draw(photo)
    draw.ellipse([150, 250, 650, 610], fill=(214, 214, 218))
    draw.ellipse([210, 270, 590, 520], fill=(232, 233, 236))
    return photo


def artwork(colors: int = 3) -> Image.Image:
    art = Image.new("RGBA", (600, 400), (0, 0, 0, 0))
    draw = ImageDraw.Draw(art)
    palette = [
        (27, 52, 84),
        (190, 40, 40),
        (40, 140, 70),
        (230, 180, 30),
        (90, 30, 140),
        (20, 20, 20),
        (240, 120, 160),
        (0, 160, 200),
    ]
    for k in range(colors):  # One horizontal band per colour; always wider than tall.
        draw.rectangle([40, 40 + k * 40, 560, 74 + k * 40], fill=palette[k] + (255,))
    return art


CHEST = AreaZone(
    option="左胸",
    view="front",
    center_x=480,
    center_y=330,
    max_width_cm=8,
    max_height_cm=6,
    px_per_cm=14,
    processes=("数码直喷", "电脑刺绣"),
)


def changed_box(before: Image.Image, after: Image.Image) -> tuple[int, int, int, int] | None:
    return ImageChops.difference(before, after).getbbox()


def inside(inner: tuple[int, int, int, int], outer: tuple[int, int, int, int]) -> bool:
    return (
        inner[0] >= outer[0]
        and inner[1] >= outer[1]
        and inner[2] <= outer[2]
        and inner[3] <= outer[3]
    )


@pytest.mark.parametrize("process", ["数码直喷", "电脑刺绣"])
def test_product_outside_the_zone_is_pixel_identical(process: str) -> None:
    photo = tee()
    result = compose_artwork(photo, artwork(), CHEST, process)
    changed = changed_box(photo, result.image)
    assert changed is not None and inside(changed, result.changed_box)
    assert result.changed_box[2] - result.changed_box[0] <= 8 * 14 + 10  # zone width plus shadow


def test_size_never_exceeds_the_zone_and_follows_the_request() -> None:
    full = compose_artwork(tee(), artwork(), CHEST, "数码直喷")
    small = compose_artwork(tee(), artwork(), CHEST, "数码直喷", width_cm=4)
    huge = compose_artwork(tee(), artwork(), CHEST, "数码直喷", width_cm=40)
    assert (
        full.width_cm is not None
        and full.width_cm <= 8
        and full.height_cm is not None
        and full.height_cm <= 6
    )
    assert small.width_cm == pytest.approx(4, abs=0.1)
    assert (
        huge.width_cm == full.width_cm
    )  # A request beyond the store limit is capped, never honoured.


def test_print_file_is_300_dpi_at_real_size() -> None:
    result = compose_artwork(tee(), artwork(), CHEST, "数码直喷", width_cm=6)
    file = result.production["file"]
    assert isinstance(file, Image.Image) and file.mode == "RGBA"
    assert file.width == pytest.approx(6 * 300 / 2.54, abs=2)


def test_embroidery_respects_the_thread_colour_limit() -> None:
    zone = CHEST.model_copy(update={"max_colors": 4})
    result = compose_artwork(tee(), artwork(colors=8), zone, "电脑刺绣")
    file = result.production["file"]
    assert isinstance(file, Image.Image)
    raw = file.tobytes()
    opaque = [raw[i : i + 3] for i in range(0, len(raw), 4) if raw[i + 3] > 200]
    assert len(set(opaque)) <= 4 and result.production["thread_colors"] == 4


def test_process_must_be_declared_for_the_zone() -> None:
    with pytest.raises(CompositionError, match="PROCESS_NOT_ALLOWED_IN_ZONE"):
        compose_artwork(tee(), artwork(), CHEST, "热转印")


def test_structure_to_avoid_refuses_instead_of_covering_it() -> None:
    pocket = CHEST.model_copy(update={"avoid": (Box(left=440, top=300, right=520, bottom=380),)})
    with pytest.raises(CompositionError, match="ZONE_OVERLAPS_STRUCTURE"):
        compose_artwork(tee(), artwork(), pocket, "数码直喷")


def test_clip_keeps_the_design_off_the_garment_edge() -> None:
    photo = tee()
    edge = CHEST.model_copy(update={"center_x": 598, "max_width_cm": 6})
    result = compose_artwork(
        photo, artwork(), edge, "数码直喷", clip=silhouette(photo, margin_px=6)
    )
    for y in range(result.changed_box[1], result.changed_box[3]):
        for x in range(606, min(result.changed_box[2], 800)):
            assert result.image.getpixel((x, y)) == photo.getpixel((x, y))


def test_dark_fabric_keeps_a_light_ink_light() -> None:
    photo = tee((30, 30, 32))
    white = Image.new("RGBA", (300, 200), (245, 245, 245, 255))
    result = compose_artwork(photo, white, CHEST, "数码直喷")
    r, g, b = result.image.getpixel((480, 330))  # type: ignore[misc]
    assert min(r, g, b) > 150  # Underbase: white stays white instead of vanishing into black cloth.


def test_composition_is_deterministic_and_fast() -> None:
    photo = tee()
    started = time.monotonic()
    first = compose_artwork(photo, artwork(), CHEST, "电脑刺绣")
    elapsed = time.monotonic() - started
    second = compose_artwork(photo, artwork(), CHEST, "电脑刺绣")
    assert first.png() == second.png() and elapsed < 3


BAND = BandZone(
    option="外侧",
    side="outer",
    center_x=400,
    center_y=430,
    radius_x=240,
    radius_y=170,
    letter_height_px=26,
    letter_height_mm=2,
    max_arc_degrees=60,
    max_characters=12,
    processes=("激光刻字",),
)


def test_band_lettering_stays_on_the_band_and_records_the_exact_text() -> None:
    photo = ring()
    result = engrave_band(photo, "Ruby", LATIN, BAND)
    changed = changed_box(photo, result.image)
    assert changed is not None and inside(changed, result.changed_box)
    assert result.production == {
        "kind": "lettering",
        "process": "激光刻字",
        "option": "外侧",
        "side": "outer",
        "text": "Ruby",
        "font": "builtin-latin",
        "letter_height_mm": 2,
    }


def test_inner_wall_lettering_uses_the_upper_arc() -> None:
    photo = ring()
    inner = BAND.model_copy(update={"side": "inner", "option": "内侧", "center_y": 400})
    result = engrave_band(photo, "L&M", LATIN, inner)
    assert (
        result.changed_box[3] < 400 + 30
    )  # Far wall: above the ellipse centre, not on the front face.


@pytest.mark.parametrize(("text", "code"), [("", "TEXT_EMPTY"), ("A" * 13, "TEXT_TOO_LONG")])
def test_lettering_limits_are_enforced(text: str, code: str) -> None:
    with pytest.raises(CompositionError, match=code):
        engrave_band(ring(), text, LATIN, BAND)


def test_text_wider_than_the_band_allows_is_refused() -> None:
    narrow = BAND.model_copy(update={"max_arc_degrees": 10})
    with pytest.raises(CompositionError, match="TEXT_TOO_WIDE_FOR_BAND"):
        engrave_band(ring(), "Forever", LATIN, narrow)


def test_missing_glyph_is_refused_never_drawn_as_a_box() -> None:
    with pytest.raises(CompositionError, match="FONT_MISSING_GLYPH"):
        engrave_band(ring(), "爱", LATIN, BAND)  # The built-in face has no CJK glyphs.


def test_plate_lettering_is_centred_and_bounded() -> None:
    photo = Image.new("RGB", (600, 600), (232, 233, 236))
    ImageDraw.Draw(photo).ellipse([220, 220, 380, 380], fill=(210, 210, 214))
    zone = PlateZone(
        option="吊坠背面",
        view="pendant_back",
        center_x=300,
        center_y=300,
        width_px=120,
        height_px=60,
        letter_height_mm=1.5,
        max_characters=6,
        processes=("激光刻字",),
    )
    result = engrave_plate(photo, "2026", LATIN, zone)
    left, top, right, bottom = result.changed_box
    assert right - left <= 120 and bottom - top <= 60 and abs((left + right) / 2 - 300) <= 2
