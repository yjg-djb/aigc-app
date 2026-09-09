import base64
import struct
import zlib
from hashlib import sha256
from io import BytesIO

import httpx
import pytest
from PIL import Image

from app.image_generation.capture import ImageAssetCapture, ImageCaptureError
from app.image_generation.validation import decoded_dimensions
from app.schemas.image_generation import ImageAsset
from tests.image_fixtures import png_bytes


def encoded(format_name: str, *, animated: bool = False) -> bytes:
    with Image.new("RGB", (321, 123), "blue") as first, BytesIO() as output:
        if animated:
            with Image.new("RGB", first.size, "red") as second:
                first.save(output, format_name, save_all=True, append_images=[second], duration=100)
        else:
            first.save(output, format_name)
        return output.getvalue()


def png_chunk(kind: bytes, value: bytes) -> bytes:
    return (
        struct.pack(">I", len(value)) + kind + value + struct.pack(">I", zlib.crc32(kind + value))
    )


@pytest.mark.parametrize("format_name,mime", [("PNG", "png"), ("JPEG", "jpeg"), ("WEBP", "webp")])
async def test_real_decoder_preserves_bytes_and_derives_dimensions(
    format_name: str, mime: str
) -> None:
    data = encoded(format_name)
    inline = f"data:image/{mime};base64," + base64.b64encode(data).decode()
    result = await ImageAssetCapture([]).capture(
        ImageAsset(url=inline, mime_type=f"image/{mime}", provider="synthetic", model="test")
    )
    assert result.review_image.url == inline
    assert (result.review_image.width, result.review_image.height) == (321, 123)
    assert result.content_sha256 == sha256(data).hexdigest()
    assert result.byte_length == len(data)


@pytest.mark.parametrize("format_name,mime", [("PNG", "png"), ("JPEG", "jpeg"), ("WEBP", "webp")])
@pytest.mark.parametrize("width,height", [(123, 321), (321, 124), (320, None), (None, 122)])
async def test_remote_and_partial_receipt_dimensions_must_match_pixels(
    format_name: str, mime: str, width: int | None, height: int | None
) -> None:
    capture = ImageAssetCapture(
        ["https://assets.example"],
        transport=httpx.MockTransport(
            lambda _: httpx.Response(
                200, content=encoded(format_name), headers={"content-type": f"image/{mime}"}
            )
        ),
    )
    with pytest.raises(ImageCaptureError, match="dimensions differ"):
        await capture.capture_remote(
            "https://assets.example/result",
            provider="synthetic",
            model="test",
            width=width,
            height=height,
        )


@pytest.mark.parametrize("format_name,mime", [("PNG", "png"), ("WEBP", "webp")])
def test_multiple_frames_are_not_silently_reviewed_as_a_still(format_name: str, mime: str) -> None:
    with pytest.raises(ValueError, match="failed validation"):
        decoded_dimensions(encoded(format_name, animated=True), f"image/{mime}")


@pytest.mark.parametrize("format_name,mime", [("PNG", "png"), ("JPEG", "jpeg"), ("WEBP", "webp")])
def test_truncated_files_with_a_valid_signature_fail(format_name: str, mime: str) -> None:
    data = encoded(format_name)
    with pytest.raises(ValueError, match="failed validation"):
        decoded_dimensions(data[: len(data) // 2], f"image/{mime}")


@pytest.mark.parametrize("fault", ["crc", "pixels", "zero", "oversize", "mime"])
def test_container_and_pixel_stream_are_both_checked(fault: str) -> None:
    data = png_bytes("fixture", 32, 24)
    mime = "image/png"
    if fault == "crc":
        data = data[:29] + bytes([data[29] ^ 1]) + data[30:]
    elif fault == "pixels":
        data = data[:33] + png_chunk(b"IDAT", b"invalid compressed pixels") + data[-12:]
    elif fault in {"zero", "oversize"}:
        width, height = (0, 24) if fault == "zero" else (4097, 4096)
        data = (
            data[:8]
            + png_chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
            + data[33:]
        )
    else:
        mime = "image/jpeg"
    with pytest.raises(ValueError, match="failed validation"):
        decoded_dimensions(data, mime)


def test_pixel_limit_includes_a_valid_4k_still() -> None:
    assert decoded_dimensions(png_bytes("4k", 4096, 4096), "image/png") == (4096, 4096)
