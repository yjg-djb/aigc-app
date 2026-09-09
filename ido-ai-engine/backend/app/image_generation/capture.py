import asyncio
import base64
import binascii
from dataclasses import dataclass
from hashlib import sha256
from urllib.parse import urlsplit

import httpx

from app.schemas.image_generation import ImageAsset

MAX_IMAGE_BYTES = 8 * 1024 * 1024


class ImageCaptureError(ValueError):
    pass


def origin(value: str) -> str:
    try:
        parsed = urlsplit(value)
        if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
            raise ImageCaptureError("image source must use HTTPS without credentials")
        if parsed.fragment:
            raise ImageCaptureError("image fragments are not allowed")
        return f"https://{parsed.hostname.lower()}:{parsed.port or 443}"
    except ValueError as exc:
        raise ImageCaptureError("invalid image source") from exc


@dataclass(frozen=True)
class CapturedImage:
    review_image: ImageAsset
    content_sha256: str
    byte_length: int


class ImageAssetCapture:
    """Snapshot pixels before review, using explicitly trusted provider origins.

    A later download must match the digest; the source URL alone is not evidence
    that the same bytes were reviewed. No upstream credentials are forwarded.
    """

    def __init__(
        self, allowed_origins: list[str], *, transport: httpx.AsyncBaseTransport | None = None
    ) -> None:
        for value in allowed_origins:
            parts = urlsplit(value)
            if parts.path not in {"", "/"} or parts.query:
                raise ImageCaptureError("configure origins, not asset URLs")
        self._origins = frozenset(origin(value) for value in allowed_origins)
        self._transport = transport

    async def _download(self, url: str, expected_mime: str | None = None) -> tuple[bytes, str]:
        if len(url) > 8192 or origin(url) not in self._origins:
            raise ImageCaptureError("image source origin is not authorized")
        async with (
            asyncio.timeout(15),
            httpx.AsyncClient(
                transport=self._transport, timeout=10, trust_env=False, follow_redirects=False
            ) as client,
            client.stream("GET", url) as response,
        ):
            if response.status_code != 200:
                raise ImageCaptureError("image download failed")
            mime = response.headers.get("content-type", "").split(";")[0].strip()
            if mime not in {"image/png", "image/jpeg", "image/webp"} or (
                expected_mime is not None and mime != expected_mime
            ):
                raise ImageCaptureError("downloaded image MIME mismatch")
            declared = response.headers.get("content-length")
            if declared is not None and (
                not declared.isdecimal() or int(declared) > MAX_IMAGE_BYTES
            ):
                raise ImageCaptureError("invalid image length")
            buffer = bytearray()
            chunks = 0
            async for chunk in response.aiter_bytes(65536):
                chunks += 1
                if chunks > 4096 or len(buffer) + len(chunk) > MAX_IMAGE_BYTES:
                    raise ImageCaptureError("image exceeds byte limit")
                buffer.extend(chunk)
            return bytes(buffer), mime

    async def capture_remote(self, url: str, *, provider: str, model: str) -> CapturedImage:
        data, mime = await self._download(url)
        return await self.capture(
            ImageAsset(
                url=f"data:{mime};base64," + base64.b64encode(data).decode("ascii"),
                mime_type=mime,
                provider=provider,
                model=model,
            )
        )

    async def capture(self, image: ImageAsset) -> CapturedImage:
        if image.mime_type not in {"image/png", "image/jpeg", "image/webp"}:
            raise ImageCaptureError("unsupported image MIME")
        prefix = f"data:{image.mime_type};base64,"
        if image.url.startswith("data:"):
            if not image.url.startswith(prefix):
                raise ImageCaptureError("inline image MIME mismatch")
            encoded = image.url[len(prefix) :]
            if len(encoded) > ((MAX_IMAGE_BYTES + 2) // 3) * 4:
                raise ImageCaptureError("image exceeds byte limit")
            try:
                data = base64.b64decode(encoded, validate=True)
            except (ValueError, binascii.Error) as exc:
                raise ImageCaptureError("invalid inline image") from exc
        else:
            data, _mime = await self._download(image.url, image.mime_type)
        if not data or len(data) > MAX_IMAGE_BYTES:
            raise ImageCaptureError("invalid image length")
        valid = (
            image.mime_type == "image/png"
            and data.startswith(b"\x89PNG\r\n\x1a\n")
            or image.mime_type == "image/jpeg"
            and data.startswith(b"\xff\xd8\xff")
            or image.mime_type == "image/webp"
            and data.startswith(b"RIFF")
            and data[8:12] == b"WEBP"
        )
        if not valid:
            raise ImageCaptureError("image signature mismatch")
        content_hash = sha256(data).hexdigest()
        if (image.content_sha256 is not None and image.content_sha256 != content_hash) or (
            image.byte_length is not None and image.byte_length != len(data)
        ):
            raise ImageCaptureError("image bytes differ from the model receipt")
        return CapturedImage(
            review_image=image.model_copy(
                update={
                    "url": prefix + base64.b64encode(data).decode("ascii"),
                    "content_sha256": content_hash,
                    "byte_length": len(data),
                }
            ),
            content_sha256=content_hash,
            byte_length=len(data),
        )


def configured_image_capture() -> ImageAssetCapture | None:
    from app.config.settings import get_settings

    settings = get_settings()
    return (
        ImageAssetCapture(settings.image_capture_allowed_origins)
        if settings.image_capture_enabled
        else None
    )
