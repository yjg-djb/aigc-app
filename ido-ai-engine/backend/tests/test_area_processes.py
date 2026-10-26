"""Local contracts for the ten area processes; no model, network or physical acceptance."""

import pytest
from PIL import Image, ImageChops, ImageDraw
from pydantic import ValidationError

from app.composition import AreaZone, Box, CompositionError, compose_artwork
from app.composition.render import validate_artwork_colors
from app.composition.zones import AREA_PROCESSES
from tests.test_composition import BAND, CHEST, artwork, inside, tee
from tests.test_image_composition import composition, tee_photo

NEW_PROCESSES = ("UV 打印", "热升华", "丝网印刷", "烫金", "激光雕刻图案")


def zone_for(process: str, **updates: object) -> AreaZone:
    return AreaZone.model_validate({**CHEST.model_dump(), "processes": [process], **updates})


@pytest.mark.parametrize("process", NEW_PROCESSES)
def test_new_process_has_real_bounded_output_and_print_size(process: str) -> None:
    photo = tee()
    zone = zone_for(process)
    result = compose_artwork(photo, artwork(1), zone, process, width_cm=5)
    changed = ImageChops.difference(photo, result.image).getbbox()
    assert changed is not None and inside(changed, result.changed_box)
    assert result.width_cm == pytest.approx(5, abs=0.1)
    assert result.production["process"] == process
    file = result.production["file"]
    assert isinstance(file, Image.Image) and file.mode == "RGBA"
    assert file.width == pytest.approx(5 * 300 / 2.54, abs=2)


def test_all_ten_area_processes_are_supported_without_aliases() -> None:
    assert len(AREA_PROCESSES) == 10
    value = AreaZone.model_validate({**CHEST.model_dump(), "processes": sorted(AREA_PROCESSES)})
    assert len(value.processes) == 10
    for invalid in ("UV打印", "unknown", "激光刻字"):
        with pytest.raises(ValidationError):
            zone_for(invalid)
    with pytest.raises(ValidationError, match="duplicate processes"):
        AreaZone.model_validate({**CHEST.model_dump(), "processes": ["烫金", "烫金"]})


@pytest.mark.parametrize("process", NEW_PROCESSES)
def test_lettering_zones_refuse_every_new_area_process(process: str) -> None:
    from app.composition import BandZone, PlateZone

    with pytest.raises(ValidationError, match="process not allowed for zone kind"):
        BandZone.model_validate({**BAND.model_dump(), "processes": [process]})
    plate = {
        "option": "背面",
        "view": "front",
        "center_x": 300,
        "center_y": 300,
        "width_px": 120,
        "height_px": 60,
        "letter_height_mm": 1.5,
        "max_characters": 6,
        "processes": [process],
    }
    with pytest.raises(ValidationError, match="process not allowed for zone kind"):
        PlateZone.model_validate(plate)


def test_lettering_zone_refuses_duplicate_process_separately() -> None:
    from app.composition import BandZone

    with pytest.raises(ValidationError, match="duplicate processes"):
        BandZone.model_validate({**BAND.model_dump(), "processes": ["激光刻字", "激光刻字"]})


@pytest.mark.parametrize("process", ["UV 打印", "热升华"])
def test_full_color_process_keeps_every_original_source_color(process: str) -> None:
    original = artwork(8)
    result = compose_artwork(tee(), original, zone_for(process, max_colors=1), process)
    file = result.production["file"]
    assert isinstance(file, Image.Image)
    colors = {rgba[:3] for rgba in file.get_flattened_data() if rgba[3] == 255}
    source = {rgba[:3] for rgba in original.get_flattened_data() if rgba[3] == 255}
    assert source <= colors
    assert "ink_colors" not in result.production


def test_sublimation_does_not_invent_a_white_underbase_on_dark_material() -> None:
    photo = Image.new("RGB", (800, 800), (30, 30, 30))
    white = Image.new("RGBA", (100, 100), (255, 255, 255, 255))
    dye = compose_artwork(photo, white, zone_for("热升华"), "热升华")
    opaque = compose_artwork(photo, white, zone_for("UV 打印"), "UV 打印")
    assert dye.image.getpixel((480, 330)) == photo.getpixel((480, 330))
    assert min(opaque.image.getpixel((480, 330))) > 200


def test_screen_print_counts_distinct_source_colors_without_reduction() -> None:
    zone = zone_for("丝网印刷", max_colors=3)
    result = compose_artwork(tee(), artwork(3), zone, "丝网印刷")
    assert result.production["ink_colors"] == 3
    with pytest.raises(CompositionError, match="ARTWORK_TOO_MANY_COLORS"):
        compose_artwork(tee(), artwork(4), zone, "丝网印刷")


@pytest.mark.parametrize("process", ["烫金", "激光雕刻图案"])
def test_single_color_process_rejects_multicolor_and_small_colored_details(process: str) -> None:
    zone = zone_for(process)
    with pytest.raises(CompositionError, match="ARTWORK_REQUIRES_SINGLE_COLOR"):
        compose_artwork(tee(), artwork(2), zone, process)
    art = Image.new("RGBA", (100, 100), (20, 20, 20, 255))
    art.putpixel((50, 50), (210, 30, 30, 255))
    with pytest.raises(CompositionError, match="ARTWORK_REQUIRES_SINGLE_COLOR"):
        validate_artwork_colors(art, zone, process)


@pytest.mark.parametrize("process", ["烫金", "激光雕刻图案"])
def test_alpha_antialias_and_export_rounding_do_not_create_extra_materials(process: str) -> None:
    art = Image.new("RGBA", (100, 100), (30, 80, 160, 255))
    draw = ImageDraw.Draw(art)
    draw.rectangle((0, 0, 99, 1), fill=(31, 81, 161, 80))
    draw.rectangle((25, 25, 35, 35), fill=(31, 81, 161, 255))
    assert validate_artwork_colors(art, zone_for(process), process) == 1


def test_foil_keeps_the_supplied_color_and_laser_keeps_material_color() -> None:
    photo = Image.new("RGB", (800, 800), (180, 180, 180))
    blue = Image.new("RGBA", (100, 100), (20, 60, 190, 255))
    foil = compose_artwork(photo, blue, zone_for("烫金"), "烫金")
    assert foil.image.getpixel((480, 330))[2] > foil.image.getpixel((480, 330))[0] * 3
    laser = compose_artwork(photo, blue, zone_for("激光雕刻图案"), "激光雕刻图案")
    r, g, b = laser.image.getpixel((480, 330))
    assert r == g == b and r < 180
    assert laser.production["file_role"] == "engraving_mask"
    assert laser.production["color_is_material"] is False
    assert (
        laser.png() == compose_artwork(photo, blue, zone_for("激光雕刻图案"), "激光雕刻图案").png()
    )


@pytest.mark.parametrize("process", NEW_PROCESSES)
def test_new_process_obeys_avoidance_photo_bounds_and_rotation(process: str) -> None:
    avoid = Box(left=440, top=300, right=520, bottom=380)
    with pytest.raises(CompositionError, match="ZONE_OVERLAPS_STRUCTURE"):
        compose_artwork(tee(), artwork(1), zone_for(process, avoid=[avoid]), process)
    with pytest.raises(CompositionError, match="ZONE_OUTSIDE_PHOTO"):
        compose_artwork(tee(), artwork(1), zone_for(process, center_x=2), process)
    zone = zone_for(process, rotate_degrees=45, max_width_cm=8, max_height_cm=3)
    result = compose_artwork(tee(), Image.new("RGBA", (100, 100), (20, 20, 20, 255)), zone, process)
    assert result.changed_box[2] - result.changed_box[0] <= 8 * zone.px_per_cm
    assert result.changed_box[3] - result.changed_box[1] <= 3 * zone.px_per_cm


@pytest.mark.parametrize("process", NEW_PROCESSES)
def test_new_process_respects_an_explicit_clip_mask(process: str) -> None:
    photo = tee()
    clip = Image.new("L", photo.size, 255)
    ImageDraw.Draw(clip).rectangle((480, 0, 799, 799), fill=0)
    result = compose_artwork(photo, artwork(1), zone_for(process), process, clip=clip)
    assert (
        ImageChops.difference(
            photo.crop((480, 0, 800, 800)), result.image.crop((480, 0, 800, 800))
        ).getbbox()
        is None
    )


@pytest.mark.parametrize("process", ["烫金", "激光雕刻图案"])
@pytest.mark.parametrize("effect", ["offset", "outline"])
def test_single_color_text_effect_is_rejected_before_model_calls(process: str, effect: str) -> None:
    from app.schemas.composition import CompositionInput

    spec = composition(
        tee_photo(),
        process=process,
        zone=zone_for(process).model_dump(),
        artwork=None,
        text={"text": "77", "font": "inter", "color": [20, 20, 20], "effect": effect},
    )
    with pytest.raises(ValidationError, match="TEXT_PROCESS_REQUIRES_SINGLE_COLOR"):
        CompositionInput.model_validate(spec)


@pytest.mark.parametrize("process", ["丝网印刷", "烫金", "激光雕刻图案"])
def test_explicit_ink_cannot_hide_a_source_color_violation(process: str) -> None:
    from uuid import uuid4

    from app.agents.context import AgentContext
    from app.agents.image_composition import _place_artwork
    from app.schemas.composition import CompositionInput

    photo = tee_photo()
    zone = zone_for(process, max_colors=1)
    raw = Image.new("RGB", (200, 200), (255, 255, 255))
    draw = ImageDraw.Draw(raw)
    draw.rectangle((30, 30, 70, 90), fill=(20, 40, 190))
    draw.rectangle((90, 30, 130, 90), fill=(190, 30, 30))
    spec = CompositionInput.model_validate(
        composition(
            photo,
            process=process,
            zone=zone.model_dump(),
            artwork={"prompt": "Two distinct colors", "background": "white", "ink": [10, 10, 10]},
        )
    )
    context = AgentContext(
        task_id=uuid4(), project_id=uuid4(), user_id=uuid4(), category="image", input={}
    )
    with pytest.raises(CompositionError, match="ARTWORK_(REQUIRES_SINGLE_COLOR|TOO_MANY_COLORS)"):
        _place_artwork(context, raw, photo, zone, spec)


@pytest.mark.parametrize("process", ["丝网印刷", "烫金", "激光雕刻图案"])
def test_translucent_distinct_color_is_not_ignored(process: str) -> None:
    art = Image.new("RGBA", (100, 100), (20, 20, 20, 255))
    ImageDraw.Draw(art).rectangle((20, 20, 25, 25), fill=(210, 30, 30, 80))
    with pytest.raises(CompositionError, match="ARTWORK_(REQUIRES_SINGLE_COLOR|TOO_MANY_COLORS)"):
        validate_artwork_colors(art, zone_for(process, max_colors=1), process)


@pytest.mark.parametrize("process", ["数码直喷", "热转印", "电脑刺绣", "UV 打印", "烫金"])
def test_rotated_preview_and_production_file_share_motif_dimensions(process: str) -> None:
    art = Image.new("RGBA", (160, 80), (20, 20, 20, 255))
    zone = zone_for(process, rotate_degrees=35, max_width_cm=8, max_height_cm=4)
    result = compose_artwork(tee(), art, zone, process)
    file = result.production["file"]
    assert isinstance(file, Image.Image)
    assert file.width / file.height == pytest.approx(2, abs=0.04)
    assert file.width == pytest.approx(result.width_cm * 300 / 2.54, abs=2)
    assert file.height == pytest.approx(result.height_cm * 300 / 2.54, abs=2)
    assert result.production["width_cm"] == result.width_cm
    assert result.production["height_cm"] == result.height_cm


@pytest.mark.parametrize("process", NEW_PROCESSES)
async def test_new_process_runs_through_image_agent_and_preserves_receipt(process: str) -> None:
    from app.workflows.creative_workflow import ensure_image_output_deliverable
    from tests.test_image_composition import FakeImages, PassingVision, run

    photo = tee_photo()
    images, vision = FakeImages(), PassingVision()
    output = await run(
        images,
        vision,
        photo,
        composition(photo, process=process, zone=zone_for(process).model_dump()),
    )
    ensure_image_output_deliverable(output)
    assert output.composition is not None and output.composition.process == process
    assert output.composition.artwork_png_base64
    assert len(images.requests) == 1 and len(vision.requests) == 1


def test_large_export_palette_is_streamed_without_skipping_a_small_late_color() -> None:
    from itertools import product

    art = Image.new("RGBA", (100, 50), (128, 128, 128, 255))
    for index, rgb in enumerate(product(range(120, 137), repeat=3), start=1):
        art.putpixel((index % art.width, index // art.width), (*rgb, 255))
    assert art.getcolors(4096) is None
    zone = zone_for("烫金")
    assert validate_artwork_colors(art, zone, "烫金") == 1
    art.putpixel((99, 49), (220, 30, 30, 80))
    with pytest.raises(CompositionError, match="ARTWORK_REQUIRES_SINGLE_COLOR"):
        validate_artwork_colors(art, zone, "烫金")


def test_high_noise_artwork_refuses_without_an_unbounded_palette() -> None:
    art = Image.new("RGBA", (130, 130))
    for y in range(130):
        for x in range(130):
            art.putpixel((x, y), (x, y, (x + y) % 256, 255))
    assert art.getcolors(4096) is None
    with pytest.raises(CompositionError, match="ARTWORK_TOO_MANY_COLORS"):
        validate_artwork_colors(art, zone_for("丝网印刷"), "丝网印刷")


def _keyed_drawing(colors: tuple[tuple[int, int, int], ...], *, jpeg: bool = False) -> Image.Image:
    """A model-like motif on white: drawn at 4x and downsampled, so every edge is anti-aliased."""
    from io import BytesIO

    big = Image.new("RGB", (1600, 1600), "white")
    draw = ImageDraw.Draw(big)
    draw.ellipse((160, 160, 1440, 1440), outline=colors[0], width=120)
    draw.polygon([(800, 400), (1200, 1150), (400, 1150)], fill=colors[-1])
    raw = big.resize((400, 400), Image.LANCZOS)
    if jpeg:
        out = BytesIO()
        raw.save(out, "JPEG", quality=92)
        raw = Image.open(BytesIO(out.getvalue())).convert("RGB")
    return raw


def _place(process: str, raw: Image.Image, **artwork_extra: object):
    from uuid import uuid4

    from app.agents.context import AgentContext
    from app.agents.image_composition import _place_artwork
    from app.schemas.composition import CompositionInput

    photo = tee_photo()
    zone = zone_for(process, max_colors=2)
    spec = CompositionInput.model_validate(
        composition(
            photo,
            process=process,
            zone=zone.model_dump(),
            artwork={"prompt": "motif", "background": "white", **artwork_extra},
        )
    )
    context = AgentContext(
        task_id=uuid4(), project_id=uuid4(), user_id=uuid4(), category="image", input={}
    )
    return _place_artwork(context, raw, photo, zone, spec)


@pytest.mark.parametrize("process", ["烫金", "激光雕刻图案", "丝网印刷"])
@pytest.mark.parametrize("jpeg", [False, True])
def test_keyed_one_colour_drawing_with_antialiased_edges_is_placed(
    process: str, jpeg: bool
) -> None:
    # 2026-10-26: the keyed rim of a clean one-colour drawing counted as a second colour, so every
    # foil and engraving refused. The rim's blends now become clean ink edges.
    result, motif = _place(process, _keyed_drawing(((30, 30, 30),), jpeg=jpeg))
    assert motif is not None
    if process in ("烫金", "激光雕刻图案"):
        assert result.production.get("ink_colors", 1) == 1


@pytest.mark.parametrize("process", ["烫金", "激光雕刻图案"])
def test_keyed_two_colour_drawing_is_still_refused_for_one_colour_processes(process: str) -> None:
    with pytest.raises(CompositionError, match="ARTWORK_REQUIRES_SINGLE_COLOR"):
        _place(process, _keyed_drawing(((20, 40, 190), (190, 30, 30))))


def test_screen_print_keeps_two_keyed_inks_and_refuses_a_third() -> None:
    result, _ = _place("丝网印刷", _keyed_drawing(((20, 40, 190), (190, 30, 30))))
    assert result.production["ink_colors"] == 2
    raw = _keyed_drawing(((20, 40, 190), (190, 30, 30)))
    ImageDraw.Draw(raw).rectangle((180, 180, 220, 220), fill=(30, 160, 40))
    with pytest.raises(CompositionError, match="ARTWORK_TOO_MANY_COLORS"):
        _place("丝网印刷", raw)


def test_keyed_negative_space_stays_open_and_is_never_filled_with_ink() -> None:
    # The ring's white centre is the ground colour: it must stay empty after snapping, not foil.
    result, motif = _place("烫金", _keyed_drawing(((30, 30, 30),)))
    assert motif is not None
    import base64
    from io import BytesIO

    art = Image.open(BytesIO(base64.b64decode(motif))).convert("RGBA")
    w, h = art.size
    assert (
        art.getpixel((round(w * 0.25), round(h * 0.3)))[3] == 0
    )  # Inside the ring, beside the triangle.
    assert art.getpixel((w // 2, round(h * 0.6)))[3] == 255  # Inside the solid triangle.
