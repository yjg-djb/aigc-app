"""Deterministic synthetic files whose pixels match their declared dimensions."""

import re
import struct
import zlib
from hashlib import sha256
from urllib.parse import urlsplit


def png_bytes(name: str, width: int = 2, height: int = 2) -> bytes:
    def chunk(kind: bytes, value: bytes) -> bytes:
        return (
            struct.pack(">I", len(value))
            + kind
            + value
            + struct.pack(">I", zlib.crc32(kind + value))
        )

    color = sha256(name.encode()).digest()[:3]
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress((b"\x00" + color * width) * height))
        + chunk(b"IEND", b"")
    )


def generated_png_bytes(url: str, *, content_name: str | None = None) -> bytes:
    match = re.match(r"^/([1-9][0-9]{0,3})x([1-9][0-9]{0,3})/", urlsplit(url).path)
    width, height = (int(value) for value in match.groups()) if match else (2, 2)
    assert width * height <= 16_777_216
    return png_bytes(content_name or url, width, height)
