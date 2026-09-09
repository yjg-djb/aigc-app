"""Decode bounded still images without transforming the reviewed bytes."""

from io import BytesIO

from PIL import Image

MAX_IMAGE_PIXELS = 16_777_216
IMAGE_VALIDATION_POLICY = "decoded-still-v1"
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
