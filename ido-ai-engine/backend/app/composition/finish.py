"""Artwork keying, in-zone render merge, provenance label and bounded encoding. Pillow only."""

import base64
from io import BytesIO

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageStat

from app.composition.render import CompositionError

# The image model usually stamps an "AI生成" mark in this bottom-right corner; keying blanks it.
MARK_ORIGIN = (0.72, 0.86)
MAX_DELIVERY_BYTES = 420_000  # Keeps the task result well inside the server's 1 MiB bound.
# Of the pixels keyed out, the share at >= 10 levels from the ground colour: a clean white ground
# measured 0.2%, a black gorilla on black 15% (its fur). Above 6% the subject is being cut away.
NEAR_BACKGROUND = 10
MAX_SUBJECT_IN_BACKGROUND = 0.06


def _corner(size: tuple[int, int]) -> tuple[int, int, int, int]:
    width, height = size
    return round(width * MARK_ORIGIN[0]), round(height * MARK_ORIGIN[1]), width, height


def key_out(image: Image.Image, background: str) -> Image.Image:
    """Plain-background artwork to RGBA; the model's corner mark is blanked (never artwork)."""
    rgb = image.convert("RGB")
    points = ((4, 4), (rgb.width - 5, 4), (4, rgb.height - 5))
    corners = [rgb.getpixel(point) for point in points]
    base = tuple(sorted(int(c[i]) for c in corners)[1] for i in range(3))  # type: ignore[index]
    if background == "white" and min(base) < 180 or background == "black" and max(base) > 80:
        raise CompositionError("ARTWORK_BACKGROUND_UNEXPECTED")
    distance = ImageChops.difference(rgb, Image.new("RGB", rgb.size, base)).convert("L")
    ramp = distance.point(lambda v: 0 if v < 28 else min(255, (v - 28) * 4))
    # Background is what touches the frame: eye whites, highlights or a white sheep inside the
    # motif are artwork and stay opaque (keying every near-white pixel cut holes in them).
    near = distance.point(lambda v: 255 if v < 28 else 0)
    framed = Image.new("L", (rgb.width + 2, rgb.height + 2), 255)
    framed.paste(near, (1, 1))
    ImageDraw.floodfill(framed, (0, 0), 128, thresh=0)
    outside = framed.crop((1, 1, rgb.width + 1, rgb.height + 1)).point(
        lambda v: 255 if v == 128 else 0
    )
    edge = outside.filter(ImageFilter.MaxFilter(5))  # The anti-aliased rim next to the background.
    alpha = ImageChops.lighter(ramp, ImageChops.invert(edge))
    # A real background sits within a few levels of its own colour. When much of what would be
    # removed is near it but clearly not it (dark fur on a black ground, 2026-10-19: the face was
    # cut away), the subject touches the ground colour: refuse; the caller uses the drawing whole.
    removed = distance.histogram(mask=outside)
    if sum(removed) and sum(removed[NEAR_BACKGROUND:]) / sum(removed) > MAX_SUBJECT_IN_BACKGROUND:
        raise CompositionError("ARTWORK_BACKGROUND_NOT_FLAT")
    alpha.paste(0, _corner(rgb.size))
    art = rgb.copy()
    art.putalpha(alpha.filter(ImageFilter.MedianFilter(3)))
    box = art.getchannel("A").point(lambda v: 255 if v > 64 else 0).getbbox()
    if box is None:
        raise CompositionError("ARTWORK_EMPTY")
    return art.crop(box)


def as_panel(image: Image.Image) -> Image.Image:
    """Artwork the model drew edge to edge (a scene, not a motif) becomes the design whole.

    It is placed as a printed panel or an embroidered patch; the bottom strip holding the model's
    corner label is cut away.
    """
    rgb = image.convert("RGB")
    panel = rgb.crop((0, 0, rgb.width, round(rgb.height * MARK_ORIGIN[1]))).convert("RGBA")
    radius = max(4, round(min(panel.size) * 0.04))
    mask = Image.new("L", panel.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        (0, 0, panel.width - 1, panel.height - 1), radius=radius, fill=255
    )
    panel.putalpha(mask)
    return panel


def recolor(art: Image.Image, ink: tuple[int, int, int]) -> Image.Image:
    out = Image.new("RGBA", art.size, (*ink, 255))
    out.putalpha(art.getchannel("A"))
    return out


# The image model's own "AI生成" label (alpha only), as stamped on a 1024 px image. Borrowing it
# from each output was unreliable: the model sometimes stamps none, and a motif reaching into the
# corner was then pasted as a grey block (2026-10-19). Every composed delivery carries this label.
STANDARD_LABEL_PNG = (
    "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"
    "sGfs3ihS/h9eEpsHL7ImaQAAAABJRU5ErkJggg=="
)
LABEL_REFERENCE_WIDTH = 1024


# Inside the source label's rounded frame: only the "AI生成" strokes are kept. The framed grey box
# looked like a button and sat under the App's corner controls (user, 2026-10-19).
LABEL_GLYPHS = (6, 6, 156, 56)
LABEL_STROKE_ALPHA = 24  # Frame anti-aliasing below this is dropped.


def standard_label() -> Image.Image:
    """The visible "AI生成" text (no frame) as RGBA, sized for a LABEL_REFERENCE_WIDTH image."""
    alpha = Image.open(BytesIO(base64.b64decode(STANDARD_LABEL_PNG))).convert("L")
    glyphs = alpha.crop(LABEL_GLYPHS).point(lambda a: a if a > LABEL_STROKE_ALPHA else 0)
    glyphs = glyphs.crop(glyphs.getbbox() or (0, 0, *glyphs.size))
    label = Image.new("RGBA", glyphs.size, (255, 255, 255, 0))
    label.putalpha(glyphs)
    return label


def apply_mark(
    image: Image.Image, mark: Image.Image, reference_width: int
) -> tuple[Image.Image, tuple[int, int, int, int]]:
    """Place the label bottom-centre, at the text size it had on the model's image.

    The App draws its own controls in the four corners, so the label sits between them, clear of the
    bottom edge; light, frameless grey text that stays legible on light and dark photos."""
    scale = image.width / reference_width
    size = (max(1, round(mark.width * scale)), max(1, round(mark.height * scale)))
    sized = mark.resize(size, Image.Resampling.LANCZOS)
    margin = max(4, round(image.height * 0.03))
    x, y = (image.width - size[0]) // 2, image.height - size[1] - margin
    out = image.convert("RGB").copy()
    tint = Image.new("RGBA", size, (104, 104, 108, 0))
    tint.putalpha(sized.getchannel("A").point(lambda a: a * 11 // 20))
    out.paste(tint, (x, y), tint)
    return out, (x, y, x + size[0], y + size[1])


def encode_within(image: Image.Image, max_bytes: int = MAX_DELIVERY_BYTES) -> bytes:
    """JPEG at the highest quality (then the largest size) that fits the delivery bound."""
    current = image.convert("RGB")
    while True:
        for quality in (92, 88, 84, 80):
            out = BytesIO()
            current.save(out, format="JPEG", quality=quality, optimize=True, subsampling=0)
            if out.tell() <= max_bytes:
                return out.getvalue()
        if current.width <= 768:
            raise CompositionError("DELIVERY_TOO_LARGE")
        current = current.resize(
            (round(current.width * 0.85), round(current.height * 0.85)), Image.Resampling.LANCZOS
        )


def _count(mask: Image.Image) -> int:
    return sum(mask.histogram()[128:])


def _without_mark(mask: Image.Image) -> Image.Image:
    clean = mask.copy()
    clean.paste(0, _corner(mask.size))
    return clean


def _tone_match(render: Image.Image, target: Image.Image, mask: Image.Image) -> Image.Image:
    outside = _without_mark(ImageChops.invert(mask))
    bands = []
    for src, dst in zip(render.split(), target.split(), strict=True):
        a, b = ImageStat.Stat(src, mask=outside), ImageStat.Stat(dst, mask=outside)
        scale = max(0.6, min(1.6, (b.stddev[0] or 1) / (a.stddev[0] or 1)))
        shift_a, shift_b = a.mean[0], b.mean[0]
        bands.append(
            src.point(
                lambda v, s=scale, ma=shift_a, mb=shift_b: max(
                    0, min(255, round((v - ma) * s + mb))
                )
            )
        )
    return Image.merge("RGB", bands)


def _differs(image: Image.Image, photo: Image.Image) -> Image.Image:
    return ImageChops.difference(image, photo).convert("L").point(lambda v: 255 if v > 24 else 0)


def merge_render(
    photo: Image.Image, composite: Image.Image, render: Image.Image
) -> tuple[Image.Image, dict[str, float | bool]]:
    """Same-size crops. Keep only the design from the render, and only if it held.

    What the model drew is what still differs from the store photo after matching the render's
    tone, judged in a ring wider than we paste, so an enlarged, moved or dropped motif and a re-lit
    surrounding are caught (overlap, area, extent, centre and colour).
    """
    placed = (
        ImageChops.difference(composite, photo).convert("L").point(lambda v: 255 if v > 18 else 0)
    )
    box = placed.getbbox()
    if box is None:
        return composite, {"accepted": False}
    size = max(box[2] - box[0], box[3] - box[1])
    wide = _without_mark(placed.filter(ImageFilter.MaxFilter(max(3, min(size // 4, 61)) | 1)))
    matched = _tone_match(render.convert("RGB"), composite, wide)
    drawn = ImageChops.multiply(_differs(matched, photo), wide)
    ours = ImageChops.multiply(_differs(composite, photo), wide)
    iou = _count(ImageChops.multiply(ours, drawn)) / max(1, _count(ImageChops.lighter(ours, drawn)))
    area = _count(drawn) / max(1, _count(ours))
    a, b = ours.getbbox(), drawn.getbbox()
    extent = max(abs(a[k] - b[k]) for k in range(4)) / max(1, size) if a and b else 1.0
    colour = max(
        abs(x - y)
        for x, y in zip(
            ImageStat.Stat(composite, mask=placed).median,
            ImageStat.Stat(matched, mask=placed).median,
            strict=False,
        )
    )
    centre = (
        max(abs((a[0] + a[2]) - (b[0] + b[2])), abs((a[1] + a[3]) - (b[1] + b[3])))
        / 2
        / max(1, size)
        if a and b
        else 1.0
    )
    held = iou >= 0.45 and 0.6 <= area <= 1.6 and extent <= 0.08 and colour <= 60
    # Small motifs: the model keeps positions but draws them slightly larger. Then take only its
    # texture, cut to the exact placed outline. A moved or different design is refused.
    texture = not held and iou >= 0.45 and area <= 2.0 and extent <= 0.2 and centre <= 0.03
    texture = texture and colour <= 60
    accepted = held or texture
    grow, blur = (5, 1.2) if held else (3, 0.8)
    keep = _without_mark(placed.filter(ImageFilter.MaxFilter(grow))).filter(
        ImageFilter.GaussianBlur(blur)
    )
    merged = Image.composite(matched, composite, keep) if accepted else composite
    return merged, {
        "accepted": accepted,
        "texture_only": texture,
        "centre_drift": round(centre, 3),
        "stroke_iou": round(iou, 3),
        "area_ratio": round(area, 2),
        "extent_drift": round(extent, 3),
        "colour_shift": round(float(colour), 1),
    }


def square_crop(size: tuple[int, int], box: tuple[int, int, int, int]) -> tuple[int, int, int, int]:
    """A square around the design with context, inside the photo (square sizes are proven)."""
    width, height = size
    extent = max(box[2] - box[0], box[3] - box[1])
    margin = max(48, round(extent * 0.35))
    side = min(width, height, extent + 2 * margin)
    cx, cy = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
    left = round(min(max(0, cx - side / 2), width - side))
    top = round(min(max(0, cy - side / 2), height - side))
    return left, top, left + side, top + side
