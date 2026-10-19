"""Bounded, stateless image decoding for the authenticated binary endpoint.

The lease covers body buffering and the actual decoder thread. Timing out the
HTTP waiter never returns the lease while Pillow is still running.
"""

import asyncio
from collections.abc import AsyncIterator, Awaitable, Callable
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import dataclass
from hashlib import sha256
from threading import Lock
from typing import TypeVar

from app.image_generation.validation import (
    IMAGE_VALIDATION_POLICY,
    MAX_IMAGE_PIXELS,
    card_thumbnail,
    decoded_dimensions,
)

T = TypeVar("T")

MAX_VALIDATION_BYTES = 7_000_000
MAX_VALIDATION_CHUNKS = 4096
VALIDATION_CONTENT_TYPES = frozenset({"image/png", "image/jpeg", "image/webp"})


class ImageValidationFailure(Exception):
    def __init__(self, code: str, status: int) -> None:
        super().__init__(code)
        self.code = code
        self.status = status


class ImageValidationDisconnected(Exception):
    """No successful result may be emitted after caller disconnect."""


@dataclass(frozen=True)
class ValidatedImage:
    sha256: str
    byte_length: int
    content_type: str
    width: int
    height: int
    policy: str = IMAGE_VALIDATION_POLICY
    frames: int = 1


class ImageValidationOwner:
    def __init__(
        self,
        *,
        concurrency: int = 2,
        read_timeout: float = 10.0,
        decode_timeout: float = 10.0,
        decoder: Callable[[bytes, str], tuple[int, int]] = decoded_dimensions,
    ) -> None:
        if not 1 <= concurrency <= 2 or not 0 < read_timeout <= 10 or not 0 < decode_timeout <= 10:
            raise ValueError("invalid image validation limits")
        self._maximum = concurrency
        self._read_timeout = read_timeout
        self._decode_timeout = decode_timeout
        self._decoder = decoder
        self._executor = ThreadPoolExecutor(
            max_workers=concurrency, thread_name_prefix="image-validation"
        )
        self._lock = Lock()
        self._active = 0
        self._stopping = False
        self._loop: asyncio.AbstractEventLoop | None = None
        self._idle = asyncio.Event()
        self._idle.set()
        self._close_task: asyncio.Task[None] | None = None

    @property
    def active_count(self) -> int:
        with self._lock:
            return self._active

    @property
    def stopping(self) -> bool:
        with self._lock:
            return self._stopping

    def _acquire(self) -> None:
        loop = asyncio.get_running_loop()
        with self._lock:
            if self._stopping:
                raise ImageValidationFailure("IMAGE_VALIDATION_STOPPING", 503)
            if self._loop is not None and self._loop is not loop:
                raise ImageValidationFailure("IMAGE_VALIDATION_UNAVAILABLE", 503)
            if self._active >= self._maximum:
                raise ImageValidationFailure("IMAGE_VALIDATION_BUSY", 429)
            self._loop = loop
            self._active += 1
            self._idle.clear()

    def _notify_idle(self) -> None:
        with self._lock:
            if self._active == 0:
                self._idle.set()

    def _release(self) -> None:
        with self._lock:
            self._active -= 1
            loop = self._loop
        if loop is not None and not loop.is_closed():
            loop.call_soon_threadsafe(self._notify_idle)

    def _leased(self, job: Callable[[bytes, str], T], data: bytes, content_type: str) -> T:
        # The lease is released by the decoder thread itself, after the work really ended.
        try:
            return job(data, content_type)
        finally:
            self._release()

    def _decode(self, data: bytes, content_type: str) -> tuple[int, int]:
        width, height = self._decoder(data, content_type)
        if (
            type(width) is not int
            or type(height) is not int
            or width < 1
            or height < 1
            or width * height > MAX_IMAGE_PIXELS
        ):
            raise ValueError("invalid decoded dimensions")
        return width, height

    async def _await_decode(
        self,
        future: Future[T],
        wait_disconnected: Callable[[], Awaitable[None]],
    ) -> T:
        original = asyncio.wrap_future(future)
        # Observe late exceptions after timeout/cancellation without cancelling
        # the real decoder or prematurely releasing its thread-owned lease.
        original.add_done_callback(lambda item: None if item.cancelled() else item.exception())
        waiter = asyncio.ensure_future(asyncio.shield(original))

        disconnect: asyncio.Future[None] = asyncio.ensure_future(wait_disconnected())
        try:
            done, _ = await asyncio.wait(
                (waiter, disconnect),
                timeout=self._decode_timeout,
                return_when=asyncio.FIRST_COMPLETED,
            )
            if disconnect in done:
                await disconnect
                raise ImageValidationDisconnected()
            if waiter not in done:
                raise ImageValidationFailure("IMAGE_VALIDATION_TIMEOUT", 504)
            return await waiter
        finally:
            waiter.cancel()
            disconnect.cancel()
            await asyncio.gather(waiter, disconnect, return_exceptions=True)

    async def validate(
        self,
        stream: AsyncIterator[bytes],
        *,
        content_type: str,
        byte_length: int,
        expected_sha256: str,
        disconnected: Callable[[], Awaitable[bool]],
        wait_disconnected: Callable[[], Awaitable[None]],
    ) -> ValidatedImage:
        digest, (width, height) = await self._run(
            stream,
            self._decode,
            content_type=content_type,
            byte_length=byte_length,
            expected_sha256=expected_sha256,
            disconnected=disconnected,
            wait_disconnected=wait_disconnected,
        )
        return ValidatedImage(digest, byte_length, content_type, width, height)

    async def thumbnail(
        self,
        stream: AsyncIterator[bytes],
        *,
        content_type: str,
        byte_length: int,
        expected_sha256: str,
        edge: int,
        disconnected: Callable[[], Awaitable[bool]],
        wait_disconnected: Callable[[], Awaitable[None]],
    ) -> tuple[bytes, int, int]:
        def job(data: bytes, mime: str) -> tuple[bytes, int, int]:
            return card_thumbnail(data, mime, edge)

        _digest, result = await self._run(
            stream,
            job,
            content_type=content_type,
            byte_length=byte_length,
            expected_sha256=expected_sha256,
            disconnected=disconnected,
            wait_disconnected=wait_disconnected,
        )
        return result

    async def _run(
        self,
        stream: AsyncIterator[bytes],
        work: Callable[[bytes, str], T],
        *,
        content_type: str,
        byte_length: int,
        expected_sha256: str,
        disconnected: Callable[[], Awaitable[bool]],
        wait_disconnected: Callable[[], Awaitable[None]],
    ) -> tuple[str, T]:
        self._acquire()
        submitted = False
        try:
            data = bytearray()
            chunks = 0
            try:
                async with asyncio.timeout(self._read_timeout):
                    async for part in stream:
                        if not part:
                            continue
                        chunks += 1
                        if chunks > MAX_VALIDATION_CHUNKS:
                            raise ImageValidationFailure("IMAGE_VALIDATION_INPUT_INVALID", 400)
                        if len(data) + len(part) > MAX_VALIDATION_BYTES:
                            raise ImageValidationFailure("IMAGE_VALIDATION_TOO_LARGE", 413)
                        if len(data) + len(part) > byte_length:
                            raise ImageValidationFailure("IMAGE_VALIDATION_INPUT_INVALID", 400)
                        data.extend(part)
            except TimeoutError as exc:
                raise ImageValidationFailure("IMAGE_VALIDATION_TIMEOUT", 504) from exc
            if len(data) != byte_length:
                raise ImageValidationFailure("IMAGE_VALIDATION_INPUT_INVALID", 400)
            digest = sha256(data).hexdigest()
            if digest != expected_sha256:
                raise ImageValidationFailure("IMAGE_VALIDATION_CONTENT_INVALID", 422)
            if await disconnected():
                raise ImageValidationDisconnected()
            captured = bytes(data)
            with self._lock:
                if self._stopping:
                    raise ImageValidationFailure("IMAGE_VALIDATION_STOPPING", 503)
                future = self._executor.submit(self._leased, work, captured, content_type)
                submitted = True
            try:
                result = await self._await_decode(future, wait_disconnected)
            except ValueError as exc:
                raise ImageValidationFailure("IMAGE_VALIDATION_CONTENT_INVALID", 422) from exc
            if await disconnected():
                raise ImageValidationDisconnected()
            return digest, result
        finally:
            if not submitted:
                self._release()

    async def close(self) -> None:
        with self._lock:
            self._stopping = True
        if self._close_task is None:
            self._close_task = asyncio.create_task(self._finish_close())
        await asyncio.shield(self._close_task)

    async def _finish_close(self) -> None:
        while self.active_count:
            await self._idle.wait()
        await asyncio.to_thread(self._executor.shutdown, wait=True, cancel_futures=False)
