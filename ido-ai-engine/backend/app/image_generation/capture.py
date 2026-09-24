import asyncio
import base64
import binascii
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from hashlib import sha256
from time import monotonic
from urllib.parse import urlsplit

import httpx

from app.image_generation.validation import decoded_dimensions
from app.schemas.image_generation import ImageAsset

MAX_IMAGE_BYTES = 8 * 1024 * 1024
MAX_HANDOFF_BYTES = 32 * 1024 * 1024
MAX_HANDOFF_IMAGES = 4
HANDOFF_SECONDS = 60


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


def _receipt_key(image: ImageAsset) -> tuple[str | int, ...] | None:
    if any(
        value is None
        for value in (image.content_sha256, image.byte_length, image.width, image.height)
    ):
        return None
    return (
        image.url,
        image.provider,
        image.model,
        image.mime_type,
        image.content_sha256 or "",
        image.byte_length or 0,
        image.width or 0,
        image.height or 0,
    )


class _GeneratedImageHandoff:
    """One-use, bounded pixels for the current execution, never a URL cache."""

    def __init__(self) -> None:
        self.entries: dict[tuple[str | int, ...], tuple[float, CapturedImage]] = {}

    def prune(self) -> None:
        now = monotonic()
        for key, (deadline, _) in list(self.entries.items()):
            if deadline <= now:
                del self.entries[key]

    def put(self, source: ImageAsset, captured: CapturedImage) -> None:
        self.prune()
        key = _receipt_key(source)
        if key is None:
            return
        size = len(captured.review_image.url)
        if size > MAX_HANDOFF_BYTES:
            return
        while self.entries and (
            len(self.entries) >= MAX_HANDOFF_IMAGES
            or sum(len(value[1].review_image.url) for value in self.entries.values()) + size
            > MAX_HANDOFF_BYTES
        ):
            del self.entries[next(iter(self.entries))]
        self.entries[key] = (monotonic() + HANDOFF_SECONDS, captured)

    def take(self, image: ImageAsset) -> CapturedImage | None:
        self.prune()
        key = _receipt_key(image)
        entry = self.entries.pop(key, None) if key is not None else None
        if entry is None:
            return None
        captured = entry[1]
        return CapturedImage(
            # Asset IDs and seeds belong to the caller's receipt, not the download helper.
            review_image=image.model_copy(update={"url": captured.review_image.url}),
            content_sha256=captured.content_sha256,
            byte_length=captured.byte_length,
        )


_handoff: ContextVar[_GeneratedImageHandoff | None] = ContextVar(
    "generated_image_handoff", default=None
)


@contextmanager
def generated_image_handoff() -> Iterator[None]:
    """Carry validated output pixels from provider to review in one agent execution.

    Independent requests/replays receive a fresh scope. Only freshly generated
    outputs are offered; reference downloads and persisted receipts are unchanged.
    """
    values = _GeneratedImageHandoff()
    token = _handoff.set(values)
    try:
        yield
    finally:
        values.entries.clear()
        _handoff.reset(token)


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

    async def capture_remote(
        self,
        url: str,
        *,
        provider: str,
        model: str,
        width: int | None = None,
        height: int | None = None,
    ) -> CapturedImage:
        data, mime = await self._download(url)
        return await self.capture(
            ImageAsset(
                url=f"data:{mime};base64," + base64.b64encode(data).decode("ascii"),
                mime_type=mime,
                provider=provider,
                model=model,
                width=width,
                height=height,
            )
        )

    async def capture_generated_remote(
        self, url: str, *, provider: str, model: str, width: int, height: int
    ) -> CapturedImage:
        captured = await self.capture_remote(
            url, provider=provider, model=model, width=width, height=height
        )
        handoff = _handoff.get()
        if handoff is not None:
            handoff.put(captured.review_image.model_copy(update={"url": url}), captured)
        return captured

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
            # Check this consumer's trust policy before considering a verified handoff.
            if len(image.url) > 8192 or origin(image.url) not in self._origins:
                raise ImageCaptureError("image source origin is not authorized")
            handoff = _handoff.get()
            captured = handoff.take(image) if handoff is not None else None
            if captured is not None:
                return captured
            data, _mime = await self._download(image.url, image.mime_type)
        if not data or len(data) > MAX_IMAGE_BYTES:
            raise ImageCaptureError("invalid image length")
        content_hash = sha256(data).hexdigest()
        if (image.content_sha256 is not None and image.content_sha256 != content_hash) or (
            image.byte_length is not None and image.byte_length != len(data)
        ):
            raise ImageCaptureError("image bytes differ from the model receipt")
        try:
            width, height = await asyncio.to_thread(decoded_dimensions, data, image.mime_type)
        except ValueError:
            raise ImageCaptureError("image file failed validation") from None
        if (image.width is not None and image.width != width) or (
            image.height is not None and image.height != height
        ):
            raise ImageCaptureError("image dimensions differ from the model receipt")
        return CapturedImage(
            review_image=image.model_copy(
                update={
                    "url": prefix + base64.b64encode(data).decode("ascii"),
                    "content_sha256": content_hash,
                    "byte_length": len(data),
                    "width": width,
                    "height": height,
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
