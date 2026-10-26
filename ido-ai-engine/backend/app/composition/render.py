"""Compose a customization onto the unchanged store photo. Pillow only; deterministic.

Invariant: every pixel outside the returned changed box equals the store photo, verified before
returning. Size, position, colour count and character count come from the zone, never a model.
"""

import heapq
import math
from dataclasses import dataclass
from io import BytesIO

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont, ImageStat

from app.composition.zones import (
    AREA_PROCESSES,
    EMBROIDERY_PROCESSES,
    SINGLE_COLOR_PROCESSES,
    AreaZone,
    BandZone,
    PlateZone,
)

PRINT_DPI = 300
PX_PER_CM_AT_PRINT = PRINT_DPI / 2.54


class CompositionError(ValueError):
    """Fixed codes only; the caller maps them to a user-facing reason."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class FontSource:
    """A lettering face. path=None is Pillow's built-in Latin face (tests only).

    Production passes font files licensed for embedding."""

    name: str
    path: str | None = None
    # Axis values of a variable face, in the face's axis order (for example optical size, weight).
    variation: tuple[float, ...] | None = None

    def load(self, size: int) -> ImageFont.FreeTypeFont:
        if self.path is None:
            font = ImageFont.load_default(size=size)
            if not isinstance(font, ImageFont.FreeTypeFont):
                raise CompositionError("FONT_UNAVAILABLE")
            return font
        font = ImageFont.truetype(self.path, size=size)
        if self.variation is not None:
            font.set_variation_by_axes(list(self.variation))
        return font


@dataclass(frozen=True)
class CompositionResult:
    image: Image.Image
    changed_box: tuple[int, int, int, int]
    width_cm: float | None
    height_cm: float | None
    production: dict[str, object]

    def png(self) -> bytes:
        out = BytesIO()
        self.image.save(out, format="PNG", optimize=True)
        return out.getvalue()


def _verify_untouched(
    photo: Image.Image, result: Image.Image, box: tuple[int, int, int, int]
) -> None:
    changed = ImageChops.difference(photo, result).getbbox()
    if changed is not None and not (
        changed[0] >= box[0]
        and changed[1] >= box[1]
        and changed[2] <= box[2]
        and changed[3] <= box[3]
    ):
        raise CompositionError("COMPOSITION_TOUCHED_PRODUCT")


def silhouette(photo: Image.Image, margin_px: int = 4) -> Image.Image:
    """The product area against the studio background, shrunk so designs never reach an edge."""
    grey = photo.convert("L")
    corners = [
        grey.getpixel(point) for point in ((2, 2), (grey.width - 3, 2), (2, grey.height - 3))
    ]
    background = sorted(int(value) for value in corners)[1]  # type: ignore[arg-type]
    mask = grey.point(lambda value: 255 if abs(value - background) > 18 else 0)
    size = max(3, margin_px * 2 + 1)
    return mask.filter(ImageFilter.MinFilter(size if size % 2 else size + 1))


def _fit(art: Image.Image, width_px: float, height_px: float) -> Image.Image:
    box = art.getchannel("A").getbbox()
    if box is None:
        raise CompositionError("ARTWORK_EMPTY")
    art = art.crop(box)
    scale = min(width_px / art.width, height_px / art.height)
    size = (max(1, round(art.width * scale)), max(1, round(art.height * scale)))
    return art.resize(size, Image.Resampling.LANCZOS)


def _light(
    photo: Image.Image, box: tuple[int, int, int, int]
) -> tuple[Image.Image, Image.Image, float]:
    region = photo.crop(box).convert("L")
    mean = ImageStat.Stat(region).mean[0] or 1.0
    # Relative shading, with a floor so the few grey levels of dark cloth are not amplified into
    # blotches on light ink (black tee: 255/mean would turn a 10-level fold into 40% shade).
    floor = 60.0
    light = region.filter(ImageFilter.GaussianBlur(6)).point(
        lambda v: max(0, min(255, round((v + floor) * 255 / (mean + floor))))
    )
    weave = ImageChops.subtract(
        region, region.filter(ImageFilter.GaussianBlur(2)), scale=1, offset=128
    )
    return light, weave, mean


def _warp(art: Image.Image, light: Image.Image, strength: float) -> Image.Image:
    """Follow the cloth: offset the design locally by the gradient of the photo's own shading."""
    if strength <= 0:
        return art
    w, h = art.size
    field = light.resize((w, h)).filter(ImageFilter.GaussianBlur(4))
    step = 8

    def offset(x: int, y: int) -> tuple[float, float]:
        x0, x1, y0, y1 = max(0, x - 2), min(w - 1, x + 2), max(0, y - 2), min(h - 1, y + 2)
        gx = (float(field.getpixel((x1, y))) - float(field.getpixel((x0, y)))) / 255  # type: ignore[arg-type]
        gy = (float(field.getpixel((x, y1))) - float(field.getpixel((x, y0)))) / 255  # type: ignore[arg-type]
        return gx * strength, gy * strength

    mesh = []
    for y in range(0, h, step):
        for x in range(0, w, step):
            x2, y2 = min(w, x + step), min(h, y + step)
            quad: list[float] = []
            for cx, cy in ((x, y), (x, y2), (x2, y2), (x2, y)):
                dx, dy = offset(min(cx, w - 1), min(cy, h - 1))
                quad += [cx + dx, cy + dy]
            mesh.append(((x, y, x2, y2), quad))
    return art.transform((w, h), Image.Transform.MESH, mesh, Image.Resampling.BICUBIC)


def _ink(
    art: Image.Image, fabric: Image.Image, light: Image.Image, weave: Image.Image, mean: float
) -> Image.Image:
    """Light cloth: ink multiplies with it (weave and folds survive).

    Dark cloth: opaque ink on a white underbase, still lit by the folds."""
    rgb, alpha = art.convert("RGB"), art.getchannel("A")
    if mean > 128:
        white = max(1.0, mean)
        cloth = fabric.convert("RGB").point(lambda v: min(255, round(v * 255 / white)))
        shaded = ImageChops.multiply(rgb, cloth)
    else:
        shaded = ImageChops.multiply(rgb, Image.merge("RGB", [light] * 3))
        texture = weave.point(lambda v: 128 + (v - 128) // 2)
        shaded = ImageChops.add(shaded, Image.merge("RGB", [texture] * 3), scale=1, offset=-128)
    return Image.merge("RGBA", (*shaded.split(), alpha.filter(ImageFilter.GaussianBlur(0.35))))


HUE_WEIGHT = 4  # Thread choice: a different hue matters more than a lighter or darker shade.


def _lab(rgb: list[float]) -> tuple[float, float, float]:
    """sRGB (0-255) to CIE L*a*b* (D65)."""

    def linear(v: float) -> float:
        v /= 255
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4

    def f(v: float) -> float:
        return v ** (1 / 3) if v > 0.008856 else 7.787 * v + 16 / 116

    r, g, b = (linear(v) for v in rgb)
    x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.9505
    y = 0.2126 * r + 0.7152 * g + 0.0722 * b
    z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.089
    return 116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))


def _thread_colours(art: Image.Image, colors: int) -> Image.Image:
    """The motif in `colors` thread colours that keep every distinct colour it has.

    Area-weighted quantising gave all threads to a meadow's many greens and stitched its small
    brown and black cows in green (2026-10-19). Start from many colours, fold specks into their
    nearest colour, then merge only the two most alike as people see them (shades of one hue
    first, a different hue last) until `colors` remain.
    """
    rgb = art.convert("RGB")
    opaque = art.getchannel("A").point(lambda a: 255 if a > 96 else 0)
    fine = rgb.quantize(colors=256, method=Image.Quantize.MEDIANCUT)
    palette, counts = fine.getpalette() or [], fine.histogram(mask=opaque)
    # Clusters are keyed by their first fine colour; key order is list order, so every choice (the
    # lightest speck, the nearest colour, the closest pair) breaks ties as a list scan would.
    alive = [i for i, n in enumerate(counts[: len(palette) // 3]) if n]
    centres = {i: [float(v) for v in palette[i * 3 : i * 3 + 3]] for i in alive}
    weights = {i: float(counts[i]) for i in alive}
    members = {i: [i] for i in alive}  # Which fine colours each thread stitches.
    if not alive:
        return rgb
    # Lab once per colour, not per comparison: recomputing it for every pair of every step took
    # 6-20 s per motif on the server (2026-10-19).
    labs = {i: _lab(centres[i]) for i in alive}

    def distance(a: int, b: int) -> float:
        (la, aa, ba), (lb, ab, bb) = labs[a], labs[b]
        return (la - lb) ** 2 + HUE_WEIGHT * ((aa - ab) ** 2 + (ba - bb) ** 2)

    def merge(a: int, b: int) -> None:  # b after a
        wa, wb = weights[a], weights[b]
        centres[a] = [
            (x * wa + y * wb) / (wa + wb) for x, y in zip(centres[a], centres[b], strict=True)
        ]
        labs[a] = _lab(centres[a])
        weights[a] = wa + wb
        members[a] += members[b]
        alive.remove(b)
        del centres[b], weights[b], members[b], labs[b]

    total = sum(weights.values())
    while len(alive) > 1 and min(weights.values()) < total * 0.001:  # Specks, not threads.
        k = min(alive, key=weights.__getitem__)
        nearest = min((c for c in alive if c != k), key=lambda c: distance(c, k))
        merge(min(k, nearest), max(k, nearest))
    # The closest pair, from a heap of pair distances; an entry is stale once either side merged.
    version = dict.fromkeys(alive, 0)
    heap = [(distance(a, b), a, b, 0, 0) for x, a in enumerate(alive) for b in alive[x + 1 :]]
    heapq.heapify(heap)
    while len(alive) > colors:
        _, a, b, va, vb = heapq.heappop(heap)
        if a not in version or b not in version or version[a] != va or version[b] != vb:
            continue
        merge(a, b)
        del version[b]
        version[a] += 1
        for c in alive:
            if c != a:
                low, high = min(a, c), max(a, c)
                heapq.heappush(heap, (distance(low, high), low, high, version[low], version[high]))
    # Each pixel takes the thread its own colour was merged into; re-matching by RGB distance would
    # undo the perceptual choice (it stitched green hills in tan).
    # Colours only outside the motif: any thread.
    table = [round(v) for v in centres[alive[0]]] * 256
    for key in alive:
        for index in members[key]:
            table[index * 3 : index * 3 + 3] = [round(v) for v in centres[key]]
    fine.putpalette(table)
    return fine.convert("RGB")


def _threaded(art: Image.Image, colors: int) -> Image.Image:
    threaded = _thread_colours(art, colors).convert("RGBA")
    threaded.putalpha(art.getchannel("A"))
    return threaded


def _thread(art: Image.Image, light: Image.Image, colors: int) -> Image.Image:
    """Embroidery (threads already chosen): satin direction and breaks, raised edge."""
    alpha = art.getchannel("A").point(lambda a: 255 if a > 96 else 0)
    flat = art.convert("RGB")
    w, h = art.size
    stitches = Image.new("L", (w, h), 112)
    draw = ImageDraw.Draw(stitches)
    pitch = max(2, round(min(w, h) / 22))
    for k in range(-h, w + h, pitch):
        draw.line([(k, 0), (k + h, h)], fill=176, width=max(1, pitch // 2))
    for k in range(-w, h + w, pitch * 5):
        draw.line([(0, k), (w, k - w)], fill=96, width=1)
    stitches = stitches.filter(ImageFilter.GaussianBlur(0.5))
    flat = ImageChops.add(flat, Image.merge("RGB", [stitches] * 3), scale=1, offset=-128)
    relief = alpha.filter(ImageFilter.GaussianBlur(1.6))
    bevel = ImageChops.subtract(relief, ImageChops.offset(relief, 1, 1), scale=1, offset=128)
    flat = ImageChops.add(
        flat,
        Image.merge("RGB", [bevel.filter(ImageFilter.GaussianBlur(0.8))] * 3),
        scale=1,
        offset=-128,
    )
    lit = light.point(lambda v: 255 - (255 - v) // 2)
    flat = ImageChops.multiply(flat, Image.merge("RGB", [lit] * 3))
    return Image.merge("RGBA", (*flat.split(), alpha))


# A small channel tolerance absorbs export rounding, without discarding small coloured details.
# Every nontransparent colour counts, even a tiny or translucent detail.
COLOR_CHANNEL_TOLERANCE = 12
# Keyed artwork only: a pixel within this of the plain ground is a keying remnant, and one lying on
# the line between two inks, or an ink and the ground, is that edge's anti-aliasing (2026-10-26: a
# clean one-colour drawing was refused for foil because its keyed rim counted as a second colour).
GROUND_TOLERANCE = 40
BLEND_TOLERANCE = 18
# Resampling and sharpening overshoot an edge past its ink (a 30-grey stroke rims at 6-17).
BLEND_OVERSHOOT = 0.25


def _blend(rgb: tuple[int, int, int], a: tuple[int, int, int], b: tuple[int, int, int]) -> bool:
    delta = [a[i] - b[i] for i in range(3)]
    norm = sum(value * value for value in delta)
    if norm == 0:
        return False
    t = sum((rgb[i] - b[i]) * delta[i] for i in range(3)) / norm
    return -BLEND_OVERSHOOT <= t <= 1 + BLEND_OVERSHOOT and all(
        abs(rgb[i] - (b[i] + t * delta[i])) <= BLEND_TOLERANCE for i in range(3)
    )


def artwork_palette(
    artwork: Image.Image,
    zone: AreaZone,
    process: str,
    *,
    ground: tuple[int, int, int] | None = None,
) -> list[tuple[int, int, int]] | None:
    """The limited process's inks, most-covering first. `ground` (keyed artwork only) lets the keyed
    rim's remnants and blends go uncounted; any colour they cannot explain still counts."""
    if process not in SINGLE_COLOR_PROCESSES and process != "丝网印刷":
        return None
    limit = 1 if process in SINGLE_COLOR_PROCESSES else zone.max_colors
    art = artwork.convert("RGBA")
    palette: list[tuple[int, int, int]] = []

    def edge(rgb: tuple[int, int, int]) -> bool:
        if ground is None:
            return False
        # Ground colour inside the motif (a ring's centre) is negative space, not an ink.
        if max(abs(a - b) for a, b in zip(rgb, ground, strict=True)) <= GROUND_TOLERANCE:
            return True
        if not palette:
            return False
        ends = [*palette, ground]
        if any(
            _blend(rgb, ends[i], ends[j]) for i in range(len(ends)) for j in range(i + 1, len(ends))
        ):
            return True
        # Where two inks meet the ground, a rim pixel mixes all three.
        mixes = [
            tuple(round(a + (b - a) * k / 4) for a, b in zip(palette[i], palette[j], strict=True))
            for i in range(len(palette))
            for j in range(i + 1, len(palette))
            for k in (1, 2, 3)
        ]
        return any(_blend(rgb, mix, ground) for mix in mixes)  # type: ignore[arg-type]

    def include(rgba: object) -> None:
        if (
            not isinstance(rgba, tuple)
            or len(rgba) != 4
            or not all(isinstance(channel, int) for channel in rgba)
        ):
            raise CompositionError("ARTWORK_INVALID_PIXELS")
        if rgba[3] == 0:
            return
        rgb = (rgba[0], rgba[1], rgba[2])
        if any(
            max(abs(a - b) for a, b in zip(rgb, ink, strict=True)) <= COLOR_CHANNEL_TOLERANCE
            for ink in palette
        ) or edge(rgb):
            return
        palette.append(rgb)
        if len(palette) > limit:
            code = (
                "ARTWORK_REQUIRES_SINGLE_COLOR"
                if process in SINGLE_COLOR_PROCESSES
                else "ARTWORK_TOO_MANY_COLORS"
            )
            raise CompositionError(code)

    # Flat artwork uses a small counted palette. High-noise inputs must not allocate a tuple
    # per distinct pixel: scan every pixel with only the <= 12 permitted inks in memory.
    colors = art.getcolors(4096)
    if colors is None:
        pixels = art.load()
        assert pixels is not None
        for y in range(art.height):
            for x in range(art.width):
                include(pixels[x, y])
    else:
        for _, rgba in sorted(colors, reverse=True):
            include(rgba)
    if not palette:
        raise CompositionError("ARTWORK_EMPTY")
    return palette


def validate_artwork_colors(
    artwork: Image.Image,
    zone: AreaZone,
    process: str,
    *,
    ground: tuple[int, int, int] | None = None,
) -> int | None:
    """Check the source before resizing, warping or any optional recolouring; never reduce it."""
    palette = artwork_palette(artwork, zone, process, ground=ground)
    return None if palette is None else len(palette)


def snap_to_palette(
    artwork: Image.Image,
    palette: list[tuple[int, int, int]],
    ground: tuple[int, int, int] | None = None,
) -> Image.Image:
    """Every visible pixel takes its nearest validated ink (alpha kept): the keyed rim's blends
    become clean ink edges, as a separation for foil, engraving or screens needs. With `ground`,
    pixels nearest the ground become transparent negative space (never filled with ink)."""
    art = artwork.convert("RGBA")
    choices = [*palette, *([ground] if ground is not None else [])]
    inks = Image.new("P", (1, 1))
    flat = [channel for ink in choices for channel in ink]
    inks.putpalette(flat + flat[:3] * (256 - len(choices)))
    indexed = art.convert("RGB").quantize(palette=inks, dither=Image.Dither.NONE)
    snapped = indexed.convert("RGB")
    alpha = art.getchannel("A")
    if ground is not None:
        space = len(palette)
        # The ink index of each pixel (a "P" image's point() would remap the palette instead).
        indices = Image.frombytes("L", indexed.size, indexed.tobytes())
        keep = indices.point(lambda value: 0 if value == space else 255)
        alpha = ImageChops.multiply(alpha, keep)
    snapped.putalpha(alpha)
    return snapped


def _surface_ink(art: Image.Image, light: Image.Image) -> Image.Image:
    """A surface ink film that keeps the supplied colour and the photo's existing light."""
    shaded = ImageChops.multiply(art.convert("RGB"), Image.merge("RGB", [light] * 3))
    return Image.merge("RGBA", (*shaded.split(), art.getchannel("A")))


def _sublimation(art: Image.Image, surface: Image.Image) -> Image.Image:
    """Dye follows the source material; unlike opaque ink it cannot create a white underbase."""
    dyed = ImageChops.multiply(art.convert("RGB"), surface.convert("RGB"))
    return Image.merge("RGBA", (*dyed.split(), art.getchannel("A")))


def _foil(art: Image.Image, light: Image.Image) -> Image.Image:
    """A single supplied foil colour with directional reflectance, never an invented gold fill."""
    alpha = art.getchannel("A")
    relief = alpha.filter(ImageFilter.GaussianBlur(0.8))
    edge = ImageChops.subtract(relief, ImageChops.offset(relief, 1, 1), offset=128)
    lit = _surface_ink(art, light).convert("RGB")
    sheen = edge.point(lambda v: 128 + (v - 128) // 3)
    lit = ImageChops.add(lit, Image.merge("RGB", [sheen] * 3), offset=-128)
    return Image.merge("RGBA", (*lit.split(), alpha))


def _engraved_pattern(art: Image.Image, surface: Image.Image) -> Image.Image:
    """An illustrative etch of the photographed material, clipped to the exact motif alpha.

    RGB in the single-colour motif defines a mask, not a material colour. Surface texture remains
    from the store photo. This preview is neither a depth map nor a machine-ready laser program.
    """
    mask = art.getchannel("A")
    region = surface.convert("RGB")
    cut = ImageChops.multiply(region, Image.new("RGB", region.size, (145, 145, 145)))
    lower = ImageChops.subtract(mask, ImageChops.offset(mask, 0, -1))
    highlight = ImageChops.screen(region, Image.new("RGB", region.size, (60, 60, 60)))
    cut = Image.composite(highlight, cut, lower)
    return Image.merge("RGBA", (*cut.split(), mask))


def _fit_area(
    art: Image.Image, width_px: float, height_px: float, rotation: float
) -> tuple[Image.Image, tuple[int, int]]:
    """Fit both the original motif and its rotated bounding box inside the declared area."""
    fitted = _fit(art, width_px, height_px)
    if not rotation:
        return fitted, fitted.size
    while True:
        rotated = fitted.rotate(-rotation, resample=Image.Resampling.BICUBIC, expand=True)
        if rotated.width <= width_px and rotated.height <= height_px:
            return rotated, fitted.size
        scale = min(width_px / rotated.width, height_px / rotated.height)
        width = max(1, min(fitted.width - 1, math.floor(fitted.width * scale)))
        height = max(1, min(fitted.height - 1, math.floor(fitted.height * scale)))
        if (width, height) == fitted.size:
            raise CompositionError("ZONE_TOO_SMALL_FOR_ROTATION")
        fitted = fitted.resize((width, height), Image.Resampling.LANCZOS)


def compose_artwork(
    photo: Image.Image,
    artwork: Image.Image,
    zone: AreaZone,
    process: str,
    *,
    width_cm: float | None = None,
    clip: Image.Image | None = None,
) -> CompositionResult:
    """Place artwork in an area zone; width_cm is the requested size, capped by the zone."""
    if process not in zone.processes:
        raise CompositionError("PROCESS_NOT_ALLOWED_IN_ZONE")
    if process not in AREA_PROCESSES:
        raise CompositionError("PROCESS_NOT_AREA")
    photo = photo.convert("RGB")
    art = artwork.convert("RGBA")
    color_count = validate_artwork_colors(art, zone, process)
    max_w = min(zone.max_width_cm, width_cm or zone.max_width_cm) * zone.px_per_cm
    fitted, motif_size = _fit_area(
        art, max_w, zone.max_height_cm * zone.px_per_cm, zone.rotate_degrees
    )
    x0, y0 = round(zone.center_x - fitted.width / 2), round(zone.center_y - fitted.height / 2)
    box = (x0, y0, x0 + fitted.width, y0 + fitted.height)
    if x0 < 0 or y0 < 0 or box[2] > photo.width or box[3] > photo.height:
        raise CompositionError("ZONE_OUTSIDE_PHOTO")
    for avoid in zone.avoid:
        if not (
            box[2] <= avoid.left
            or box[0] >= avoid.right
            or box[3] <= avoid.top
            or box[1] >= avoid.bottom
        ):
            raise CompositionError("ZONE_OVERLAPS_STRUCTURE")
    light, weave, mean = _light(photo, box)
    embroidered = process in EMBROIDERY_PROCESSES
    if (
        embroidered
    ):  # Threads are chosen on the clean motif: the warp blends edges into extra shades.
        fitted = _threaded(fitted, zone.max_colors)
    if embroidered:
        fitted = _warp(fitted, light, 1.5)
        layer = _thread(fitted, light, zone.max_colors)
    elif process in {"UV 打印", "丝网印刷"}:
        layer = _surface_ink(fitted, light)
    elif process == "热升华":
        layer = _sublimation(fitted, photo.crop(box))
    elif process == "烫金":
        layer = _foil(fitted, light)
    elif process == "激光雕刻图案":
        layer = _engraved_pattern(fitted, photo.crop(box))
    else:
        fitted = _warp(fitted, light, 3.0)
        layer = _ink(fitted, photo.crop(box), light, weave, mean)
    if clip is not None:
        layer.putalpha(ImageChops.multiply(layer.getchannel("A"), clip.crop(box)))
    out = photo.copy()
    changed = box
    if embroidered:  # Raised thread casts a faint shadow just below and right.
        shadow = Image.new("RGBA", layer.size, (0, 0, 0, 0))
        shadow.putalpha(
            layer.getchannel("A")
            .filter(ImageFilter.GaussianBlur(1.8))
            .point(lambda a: a * 70 // 255)
        )
        out.paste(shadow, (x0 + 2, y0 + 3), shadow)
        changed = (box[0], box[1], min(photo.width, box[2] + 8), min(photo.height, box[3] + 10))
    out.paste(layer, (x0, y0), layer)
    _verify_untouched(photo, out, changed)
    width, height = motif_size[0] / zone.px_per_cm, motif_size[1] / zone.px_per_cm
    print_file = _fit(art, width * PX_PER_CM_AT_PRINT, height * PX_PER_CM_AT_PRINT)
    if embroidered:  # The production file uses the same thread choice as the preview.
        print_file = _threaded(print_file, zone.max_colors)
    return CompositionResult(
        out,
        changed,
        round(width, 2),
        round(height, 2),
        {
            "kind": "artwork",
            "process": process,
            "option": zone.option,
            "view": zone.view,
            "width_cm": round(width, 2),
            "height_cm": round(height, 2),
            "dpi": PRINT_DPI,
            "file": print_file,
            **({"thread_colors": zone.max_colors} if embroidered else {}),
            **({"ink_colors": color_count} if color_count is not None else {}),
            **(
                {"file_role": "engraving_mask", "color_is_material": False}
                if process == "激光雕刻图案"
                else {}
            ),
        },
    )


def _groove(photo: Image.Image, mask: Image.Image, origin: tuple[int, int]) -> Image.Image:
    """Laser-cut metal: matte, darker than the mirror finish, fine grain.

    The upper wall is in shadow and the lower wall catches the light."""
    x0, y0 = origin
    region = photo.crop((x0, y0, x0 + mask.width, y0 + mask.height))
    groove = ImageChops.multiply(
        region.filter(ImageFilter.GaussianBlur(6)), Image.new("RGB", region.size, (132, 132, 138))
    )
    grain = Image.effect_noise(region.size, 22).convert("RGB")
    groove = ImageChops.add(groove, grain, scale=1, offset=-128)
    upper = ImageChops.subtract(mask, ImageChops.offset(mask, 0, 2)).filter(
        ImageFilter.GaussianBlur(0.5)
    )
    lower = ImageChops.subtract(mask, ImageChops.offset(mask, 0, -2)).filter(
        ImageFilter.GaussianBlur(0.5)
    )
    cut = Image.composite(groove, region, mask)
    cut = Image.composite(
        ImageChops.multiply(region, Image.new("RGB", region.size, (84, 84, 90))),
        cut,
        upper.point(lambda a: a * 4 // 5),
    )
    return Image.composite(
        ImageChops.screen(region, Image.new("RGB", region.size, (150, 150, 150))),
        cut,
        lower.point(lambda a: a * 3 // 5),
    )


def _glyph(
    font: ImageFont.FreeTypeFont, char: str
) -> tuple[tuple[int, int, int, int] | None, bytes]:
    mask = font.getmask(char)
    return mask.getbbox(), bytes(mask)


def _missing(font: ImageFont.FreeTypeFont, char: str) -> bool:
    """A character the face lacks renders as nothing or as .notdef; both are refused."""
    box, pixels = _glyph(font, char)
    if box is None:
        return True
    notdef = _glyph(font, "􏿽")  # Private-use plane: no face maps it, so this is .notdef.
    return (box, pixels) == notdef


TEXT_SIZE = 360


def _text_lines(text: str) -> str:
    """One line, or two balanced lines at the space nearest the middle for a long phrase."""
    if "\n" in text or len(text) < 10 or " " not in text:
        return text
    middle = len(text) / 2
    split = min((i for i, ch in enumerate(text) if ch == " "), key=lambda i: abs(i - middle))
    return text[:split].rstrip() + "\n" + text[split + 1 :].lstrip()


def typeset(
    text: str,
    face: FontSource,
    color: tuple[int, int, int],
    effect: str = "none",
    effect_color: tuple[int, int, int] | None = None,
) -> Image.Image:
    """Text set in a real face on a transparent ground, cropped tight; the same artwork path
    then places it. A character the face lacks is refused, never drawn as a box."""
    font = face.load(TEXT_SIZE)
    if any(not ch.isspace() and _missing(font, ch) for ch in text):
        raise CompositionError("FONT_LACKS_GLYPH")
    lines = _text_lines(text.strip())
    second = effect_color or tuple(min(255, round(c + (255 - c) * 0.6)) for c in color)
    stroke = max(6, TEXT_SIZE // 16) if effect == "outline" else 0
    shift = (round(TEXT_SIZE * 0.07), round(TEXT_SIZE * 0.05)) if effect == "offset" else (0, 0)
    probe = ImageDraw.Draw(Image.new("L", (1, 1)))
    spacing = TEXT_SIZE // 6
    bounds = probe.multiline_textbbox(
        (0, 0), lines, font=font, spacing=spacing, align="center", stroke_width=stroke
    )
    left, top = math.floor(bounds[0]), math.floor(bounds[1])
    right, bottom = math.ceil(bounds[2]), math.ceil(bounds[3])
    pad = TEXT_SIZE // 4
    canvas = Image.new(
        "RGBA", (right - left + shift[0] + 2 * pad, bottom - top + shift[1] + 2 * pad), (0, 0, 0, 0)
    )
    draw = ImageDraw.Draw(canvas)
    origin = (pad - left, pad - top)
    if effect == "offset":  # The staggered echo sits behind, lighter (or the brief's colour).
        draw.multiline_text(
            (origin[0] + shift[0], origin[1] + shift[1]),
            lines,
            font=font,
            fill=(*second, 255),
            spacing=spacing,
            align="center",
        )
    draw.multiline_text(
        origin,
        lines,
        font=font,
        fill=(*color, 255),
        spacing=spacing,
        align="center",
        stroke_width=stroke,
        stroke_fill=(*second, 255),
    )
    box = canvas.getchannel("A").getbbox()
    if box is None:
        raise CompositionError("TEXT_EMPTY")
    return canvas.crop(box)


def _letters(text: str, font: ImageFont.FreeTypeFont, max_characters: int) -> Image.Image:
    text = text.strip()
    if not text:
        raise CompositionError("TEXT_EMPTY")
    if len(text) > max_characters:
        raise CompositionError("TEXT_TOO_LONG")
    if any(not char.isspace() and _missing(font, char) for char in text):
        raise CompositionError("FONT_MISSING_GLYPH")  # Never draw a tofu box on a customer's ring.
    left, top, right, bottom = font.getbbox(text)
    pad = max(4, int(font.size) // 10)
    strip = Image.new("L", (int(right - left) + 2 * pad, int(bottom - top) + 2 * pad), 0)
    ImageDraw.Draw(strip).text((pad - left, pad - top), text, font=font, fill=255)
    return strip


def engrave_band(
    photo: Image.Image, text: str, face: FontSource, zone: BandZone
) -> CompositionResult:
    """Lettering wrapped onto a band's projected circle (outer front face or inner far wall)."""
    photo = photo.convert("RGB")
    supersample = 4
    font = face.load(max(8, round(zone.letter_height_px * supersample)))
    strip = _letters(text, font, zone.max_characters)
    sw, sh = strip.size
    height = sh / supersample
    span = (sw / supersample) / zone.radius_x
    if math.degrees(span) > zone.max_arc_degrees:
        raise CompositionError("TEXT_TOO_WIDE_FOR_BAND")
    cx, cy, rx, ry = zone.center_x, zone.center_y, zone.radius_x, zone.radius_y
    sign = 1 if zone.side == "outer" else -1  # The inner far wall is the upper arc.
    xs = [cx + rx * math.sin(a) for a in (-span / 2, span / 2)]
    arc_y = [cy + sign * ry * math.cos(a) for a in (-span / 2, 0.0, span / 2)]
    x0, x1 = math.floor(min(xs)) - 2, math.ceil(max(xs)) + 2
    y0, y1 = math.floor(min(arc_y) - height / 2) - 2, math.ceil(max(arc_y) + height / 2) + 2
    if x0 < 0 or y0 < 0 or x1 > photo.width or y1 > photo.height:
        raise CompositionError("ZONE_OUTSIDE_PHOTO")
    mask = Image.new("L", (x1 - x0, y1 - y0), 0)
    target, source = mask.load(), strip.load()
    assert target is not None and source is not None
    for y in range(y0, y1):
        for x in range(x0, x1):
            s = (x - cx) / rx
            if not -1 < s < 1:
                continue
            angle = math.asin(s)
            u = (angle + span / 2) / span
            v = 0.5 + (y - (cy + sign * ry * math.cos(angle))) / height
            if 0 <= u < 1 and 0 <= v < 1:
                target[x - x0, y - y0] = source[min(sw - 1, int(u * sw)), min(sh - 1, int(v * sh))]
    mask = mask.filter(ImageFilter.GaussianBlur(0.5))
    out = photo.copy()
    out.paste(_groove(photo, mask, (x0, y0)), (x0, y0))
    box = (x0, y0, x1, y1)
    _verify_untouched(photo, out, box)
    return CompositionResult(
        out,
        box,
        None,
        None,
        {
            "kind": "lettering",
            "process": "激光刻字",
            "option": zone.option,
            "side": zone.side,
            "text": text.strip(),
            "font": face.name,
            "letter_height_mm": zone.letter_height_mm,
        },
    )


def engrave_plate(
    photo: Image.Image, text: str, face: FontSource, zone: PlateZone
) -> CompositionResult:
    """Lettering laid flat and centred on a small metal face (tag, bar, pendant back)."""
    photo = photo.convert("RGB")
    supersample = 4
    probe = face.load(100 * supersample)
    strip = _letters(text, probe, zone.max_characters)
    scale = min(
        zone.width_px * 0.86 / (strip.width / supersample),
        zone.height_px * 0.7 / (strip.height / supersample),
    )
    size = (
        max(1, round(strip.width / supersample * scale)),
        max(1, round(strip.height / supersample * scale)),
    )
    mask = strip.resize(size, Image.Resampling.LANCZOS)
    if zone.rotate_degrees:
        mask = mask.rotate(-zone.rotate_degrees, resample=Image.Resampling.BICUBIC, expand=True)
    x0, y0 = round(zone.center_x - mask.width / 2), round(zone.center_y - mask.height / 2)
    if x0 < 0 or y0 < 0 or x0 + mask.width > photo.width or y0 + mask.height > photo.height:
        raise CompositionError("ZONE_OUTSIDE_PHOTO")
    out = photo.copy()
    out.paste(_groove(photo, mask.filter(ImageFilter.GaussianBlur(0.4)), (x0, y0)), (x0, y0))
    box = (x0, y0, x0 + mask.width, y0 + mask.height)
    _verify_untouched(photo, out, box)
    return CompositionResult(
        out,
        box,
        None,
        None,
        {
            "kind": "lettering",
            "process": "激光刻字",
            "option": zone.option,
            "text": text.strip(),
            "font": face.name,
            "letter_height_mm": zone.letter_height_mm,
        },
    )
