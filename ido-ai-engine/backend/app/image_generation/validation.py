"""Decode bounded still images without transforming the reviewed bytes."""

from io import BytesIO

from PIL import Image

MAX_IMAGE_PIXELS = 16_777_216
IMAGE_VALIDATION_POLICY = "decoded-still-v1"
CARD_THUMBNAIL_POLICY = "card-thumbnail-v1"
CARD_THUMBNAIL_EDGES = frozenset({480, 640, 800})
_FORMATS = {"image/png": "PNG", "image/jpeg": "JPEG", "image/webp": "WEBP"}


def decoded_dimensions(data: bytes, mime: str) -> tuple[int, int]:
    """Return encoded pixel dimensions after structural and full decode checks.

    Check size before loading pixels. Do not change Pillow's process-wide limits,
    enable truncated loading, rotate EXIF, or re-encode the source image.
    """
    expected = _FORMATS.get(mime)
    if expected is None:
        raise ValueError("unsupported image MIME")
    try:
        with Image.open(BytesIO(data), formats=[expected]) as image:
            width, height = image.size
            if (
                image.format != expected
                or width < 1
                or height < 1
                or width * height > MAX_IMAGE_PIXELS
                or getattr(image, "n_frames", 1) != 1
            ):
                raise ValueError("invalid bounded still image")
            image.verify()
        # verify() checks the container; load() also detects invalid pixel streams.
        with Image.open(BytesIO(data), formats=[expected]) as image:
            image.load()
        return width, height
    except (OSError, SyntaxError, ValueError, OverflowError, Image.DecompressionBombError):
        raise ValueError("image file failed validation") from None


def card_thumbnail(data: bytes, mime: str, edge: int) -> tuple[bytes, int, int]:
    """A small JPEG of a validated still image for list cards: longest side <= edge, alpha on white.

    The source is checked exactly as decoded_dimensions checks it; the thumbnail is a display copy
    only (2026-10-19: a 1.84 MB system model image kept its card spinning on phones).
    """
    if edge not in CARD_THUMBNAIL_EDGES:
        raise ValueError("unsupported thumbnail edge")
    decoded_dimensions(data, mime)
    try:
        with Image.open(BytesIO(data), formats=[_FORMATS[mime]]) as image:
            image.draft("RGB", (edge, edge))  # JPEG sources decode at a reduced scale.
            rgba = image.convert("RGBA")
        flat = Image.new("RGB", rgba.size, (255, 255, 255))
        flat.paste(rgba, mask=rgba.getchannel("A"))
        flat.thumbnail((edge, edge), Image.Resampling.LANCZOS)
        out = BytesIO()
        flat.save(out, "JPEG", quality=82, optimize=True, progressive=True)
        return out.getvalue(), flat.width, flat.height
    except (OSError, SyntaxError, ValueError, OverflowError, Image.DecompressionBombError):
        raise ValueError("image file failed thumbnailing") from None
