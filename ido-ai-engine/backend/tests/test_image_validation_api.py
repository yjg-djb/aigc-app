import asyncio
import json
import struct
import threading
import zlib
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from hashlib import sha256
from io import BytesIO

import pytest
from app.api import task_access
from app.api.router import api_router
from app.api.routes import image_validation
from app.config.settings import Settings
from app.image_generation.validation import decoded_dimensions
from app.image_generation.validation_owner import ImageValidationFailure, ImageValidationOwner
from fastapi import FastAPI
from PIL import Image
from starlette.types import Message, Scope

from tests.image_fixtures import png_bytes

TOKEN = "synthetic-image-validation-token-0000000000000000"
PATH = "/api/v1/media/image-validation"
DATA = png_bytes("validation-endpoint", 8, 6)


@pytest.fixture(autouse=True)
def configured_auth(monkeypatch: pytest.MonkeyPatch) -> None:
    settings = Settings(_env_file=None, environment="test", task_service_token=TOKEN)
    monkeypatch.setattr(task_access, "get_settings", lambda: settings)
    monkeypatch.setattr(image_validation, "get_settings", lambda: settings)


@pytest.fixture
async def owner() -> AsyncIterator[ImageValidationOwner]:
    value = ImageValidationOwner()
    yield value
    await value.close()


def headers(data: bytes = DATA, mime: str = "image/png") -> list[tuple[bytes, bytes]]:
    return [
        (b"authorization", f"Bearer {TOKEN}".encode()),
        (b"content-type", mime.encode()),
        (b"content-length", str(len(data)).encode()),
        (b"x-content-sha256", sha256(data).hexdigest().encode()),
    ]


def application(owner: ImageValidationOwner | None) -> FastAPI:
    app = FastAPI()
    app.include_router(api_router, prefix="/api/v1")
    if owner is not None:
        app.state.image_validation_owner = owner
    return app


async def invoke(
    app: FastAPI,
    *,
    data: bytes = DATA,
    request_headers: list[tuple[bytes, bytes]] | None = None,
    chunks: list[bytes] | None = None,
    consumed: list[bytes] | None = None,
    disconnected: asyncio.Event | None = None,
    monitor_waiting: asyncio.Event | None = None,
    query: bytes = b"",
    path: str = PATH,
) -> tuple[int, object]:
    scope: Scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "POST",
        "scheme": "http",
        "path": path,
        "raw_path": path.encode(),
        "query_string": query,
        "root_path": "",
        "server": ("test", 80),
        "client": ("127.0.0.1", 12345),
        "headers": headers(data) if request_headers is None else request_headers,
    }
    pending = list(chunks if chunks is not None else [data])
    closed = disconnected or asyncio.Event()
    messages: list[Message] = []
    completed_body_reads = 0

    async def receive() -> Message:
        nonlocal completed_body_reads
        if pending:
            part = pending.pop(0)
            if consumed is not None:
                consumed.append(part)
            return {"type": "http.request", "body": part, "more_body": bool(pending)}
        completed_body_reads += 1
        if completed_body_reads >= 2 and monitor_waiting is not None:
            monitor_waiting.set()
        await closed.wait()
        return {"type": "http.disconnect"}

    async def send(message: Message) -> None:
        messages.append(message)

    await app(scope, receive, send)
    status = next(
        message["status"] for message in messages if message["type"] == "http.response.start"
    )
    body = b"".join(
        message.get("body", b"") for message in messages if message["type"] == "http.response.body"
    )
    return status, json.loads(body)


def error(code: str) -> object:
    return {"detail": {"code": f"IMAGE_VALIDATION_{code}"}}


def encoded(format_name: str, *, animated: bool = False) -> bytes:
    with Image.new("RGB", (19, 11), "blue") as first, BytesIO() as output:
        if animated:
            with Image.new("RGB", first.size, "red") as second:
                first.save(output, format_name, save_all=True, append_images=[second], duration=100)
        else:
            first.save(output, format_name)
        return output.getvalue()


@pytest.mark.parametrize("format_name,mime", [("PNG", "png"), ("JPEG", "jpeg"), ("WEBP", "webp")])
async def test_binary_endpoint_decodes_original_bytes_and_binds_receipt(
    owner: ImageValidationOwner,
    format_name: str,
    mime: str,
) -> None:
    data = encoded(format_name)
    assert await invoke(
        application(owner), data=data, request_headers=headers(data, f"image/{mime}")
    ) == (
        200,
        {
            "policy": "decoded-still-v1",
            "sha256": sha256(data).hexdigest(),
            "byteLength": len(data),
            "contentType": f"image/{mime}",
            "width": 19,
            "height": 11,
            "frames": 1,
        },
    )
    assert owner.active_count == 0


@pytest.mark.parametrize("fault", ["missing", "wrong", "duplicate", "unconfigured", "short"])
async def test_authentication_rejects_before_consuming_body_even_in_memory_mode(
    owner: ImageValidationOwner,
    monkeypatch: pytest.MonkeyPatch,
    fault: str,
) -> None:
    request_headers = headers()
    status, code = 401, "AUTH_REQUIRED"
    if fault == "missing":
        request_headers = request_headers[1:]
    elif fault == "wrong":
        request_headers[0] = (b"authorization", b"Bearer wrong")
    elif fault == "duplicate":
        request_headers.append(request_headers[0])
    else:
        value = None if fault == "unconfigured" else "short"
        settings = Settings(
            _env_file=None,
            environment="test",
            task_store_backend="memory",
            task_service_token=value,
        )
        monkeypatch.setattr(task_access, "get_settings", lambda: settings)
        monkeypatch.setattr(image_validation, "get_settings", lambda: settings)
        status, code = 503, "AUTH_UNAVAILABLE"
    consumed: list[bytes] = []
    assert await invoke(application(owner), request_headers=request_headers, consumed=consumed) == (
        status,
        error(code),
    )
    assert consumed == []
    assert owner.active_count == 0


@pytest.mark.parametrize(
    "fault",
    [
        "missing-length",
        "missing-digest",
        "duplicate-length",
        "duplicate-digest",
        "duplicate-mime",
        "negative",
        "leading-zero",
        "short",
        "uppercase-hash",
        "query",
        "encoding",
        "oversized",
        "json",
    ],
)
async def test_metadata_limits_reject_before_body_read(
    owner: ImageValidationOwner,
    fault: str,
) -> None:
    values = headers()
    query = b""
    status, code = 400, "INPUT_INVALID"
    if fault.startswith("missing-"):
        field = b"content-length" if fault == "missing-length" else b"x-content-sha256"
        values = [(key, value) for key, value in values if key != field]
    elif fault.startswith("duplicate-"):
        index = {"duplicate-length": 2, "duplicate-digest": 3, "duplicate-mime": 1}[fault]
        values.append(values[index])
    elif fault in {"negative", "leading-zero", "short", "oversized"}:
        value = {"negative": "-1", "leading-zero": "016", "short": "15", "oversized": "7000001"}[
            fault
        ]
        values[2] = (b"content-length", value.encode())
        if fault == "oversized":
            status, code = 413, "TOO_LARGE"
    elif fault == "uppercase-hash":
        values[3] = (b"x-content-sha256", b"A" * 64)
    elif fault == "query":
        query = b"url=https%3A%2F%2Fexample.test%2Fimage"
    elif fault == "encoding":
        values.append((b"content-encoding", b"gzip"))
    else:
        values[1] = (b"content-type", b"application/json")
        status, code = 415, "MEDIA_TYPE_UNSUPPORTED"
    consumed: list[bytes] = []
    assert await invoke(
        application(owner), request_headers=values, query=query, consumed=consumed
    ) == (status, error(code))
    assert consumed == []


@pytest.mark.parametrize(
    "fault",
    ["crc", "pixels", "truncated", "mime", "oversize", "animated-png", "animated-webp", "hash"],
)
async def test_integrity_and_full_still_decode_are_required(
    owner: ImageValidationOwner,
    fault: str,
) -> None:
    data, mime = DATA, "image/png"

    def chunk(kind: bytes, value: bytes) -> bytes:
        return (
            struct.pack(">I", len(value))
            + kind
            + value
            + struct.pack(">I", zlib.crc32(kind + value))
        )

    if fault == "crc":
        data = data[:29] + bytes([data[29] ^ 1]) + data[30:]
    elif fault == "pixels":
        data = data[:33] + chunk(b"IDAT", b"not compressed pixels") + data[-12:]
    elif fault == "truncated":
        data = data[:16]
    elif fault == "mime":
        mime = "image/jpeg"
    elif fault == "oversize":
        data = (
            data[:8]
            + chunk(b"IHDR", struct.pack(">IIBBBBB", 4097, 4096, 8, 2, 0, 0, 0))
            + data[33:]
        )
    elif fault.startswith("animated-"):
        format_name = "PNG" if fault == "animated-png" else "WEBP"
        data = encoded(format_name, animated=True)
        mime = f"image/{format_name.lower()}"
    values = headers(data, mime)
    if fault == "hash":
        values[3] = (b"x-content-sha256", b"0" * 64)
    assert await invoke(application(owner), data=data, request_headers=values) == (
        422,
        error("CONTENT_INVALID"),
    )
    assert owner.active_count == 0


@pytest.mark.parametrize("fault", ["short", "long", "bytes", "chunks"])
async def test_stream_limits_are_enforced_independently_of_headers(
    owner: ImageValidationOwner,
    fault: str,
) -> None:
    data = DATA
    chunks = [DATA]
    status, code = 400, "INPUT_INVALID"
    if fault == "short":
        chunks = [DATA[:-1]]
    elif fault == "long":
        chunks = [DATA + b"x"]
    elif fault == "bytes":
        chunks = [b"x" * 7_000_001]
        status, code = 413, "TOO_LARGE"
    else:
        data = b"x" * 4097
        chunks = [b"x"] * 4097
    assert await invoke(application(owner), data=data, chunks=chunks) == (status, error(code))
    assert owner.active_count == 0


async def test_missing_lifespan_owner_is_unavailable_not_success() -> None:
    assert await invoke(application(None)) == (503, error("UNAVAILABLE"))


class BlockingDecoder:
    def __init__(self) -> None:
        self.started = threading.Event()
        self.release = threading.Event()
        self.calls = 0

    def __call__(self, data: bytes, mime: str) -> tuple[int, int]:
        self.calls += 1
        self.started.set()
        if not self.release.wait(5):
            raise RuntimeError("test decoder was not released")
        return decoded_dimensions(data, mime)

    async def wait_started(self) -> None:
        assert await asyncio.to_thread(self.started.wait, 2)


@pytest.mark.parametrize("ending", ["timeout", "cancel", "disconnect"])
async def test_decoder_keeps_permit_after_http_waiter_ends(ending: str) -> None:
    decoder = BlockingDecoder()
    owner = ImageValidationOwner(concurrency=1, decode_timeout=0.1, decoder=decoder)
    closed = asyncio.Event()
    monitor_waiting = asyncio.Event()
    app = application(owner)
    operation = asyncio.create_task(
        invoke(app, disconnected=closed, monitor_waiting=monitor_waiting)
    )
    try:
        await decoder.wait_started()
        await asyncio.wait_for(monitor_waiting.wait(), 1)
        if ending == "cancel":
            operation.cancel()
            with pytest.raises(asyncio.CancelledError):
                await operation
        elif ending == "disconnect":
            closed.set()
            assert await operation == (499, error("DISCONNECTED"))
        else:
            assert await operation == (504, error("TIMEOUT"))
        assert owner.active_count == 1
        consumed: list[bytes] = []
        assert await invoke(app, consumed=consumed) == (429, error("BUSY"))
        assert consumed == []
        assert decoder.calls == 1
    finally:
        decoder.release.set()
        await owner.close()
    assert owner.active_count == 0


async def test_shutdown_rejects_new_work_and_waits_for_actual_decoder_completion() -> None:
    decoder = BlockingDecoder()
    owner = ImageValidationOwner(concurrency=1, decode_timeout=0.1, decoder=decoder)
    app = application(owner)
    operation = asyncio.create_task(invoke(app))
    closing: asyncio.Task[None] | None = None
    try:
        await decoder.wait_started()
        assert await operation == (504, error("TIMEOUT"))
        closing = asyncio.create_task(owner.close())
        await asyncio.sleep(0)
        assert owner.stopping
        assert not closing.done()
        assert await invoke(app) == (503, error("STOPPING"))
        assert decoder.calls == 1
        assert owner.active_count == 1
    finally:
        decoder.release.set()
        await owner.close()
        if closing is not None:
            await closing
    assert owner.active_count == 0


async def test_read_timeout_releases_lease_without_scheduling_decode() -> None:
    owner = ImageValidationOwner(concurrency=1, read_timeout=0.02)
    never = asyncio.Event()

    async def slow_stream() -> AsyncIterator[bytes]:
        await never.wait()
        yield DATA

    async def connected() -> bool:
        return False

    async def wait_disconnected() -> None:
        await never.wait()

    try:
        with pytest.raises(ImageValidationFailure, match="IMAGE_VALIDATION_TIMEOUT"):
            await owner.validate(
                slow_stream(),
                content_type="image/png",
                byte_length=len(DATA),
                expected_sha256=sha256(DATA).hexdigest(),
                disconnected=connected,
                wait_disconnected=wait_disconnected,
            )
        assert owner.active_count == 0
        assert (await invoke(application(owner)))[0] == 200
    finally:
        await owner.close()


@pytest.mark.parametrize("ending", ["timeout", "cancel"])
async def test_close_during_body_read_is_bounded_and_stops_new_admission(ending: str) -> None:
    owner = ImageValidationOwner(concurrency=1, read_timeout=0.05)
    started = asyncio.Event()
    never = asyncio.Event()

    async def stream() -> AsyncIterator[bytes]:
        started.set()
        await never.wait()
        yield DATA

    async def connected() -> bool:
        return False

    async def wait_disconnected() -> None:
        await never.wait()

    operation = asyncio.create_task(
        owner.validate(
            stream(),
            content_type="image/png",
            byte_length=len(DATA),
            expected_sha256=sha256(DATA).hexdigest(),
            disconnected=connected,
            wait_disconnected=wait_disconnected,
        )
    )
    await started.wait()
    closing = asyncio.create_task(owner.close())
    await asyncio.sleep(0)
    assert owner.stopping
    assert not closing.done()
    assert await invoke(application(owner)) == (503, error("STOPPING"))
    if ending == "cancel":
        operation.cancel()
        with pytest.raises(asyncio.CancelledError):
            await operation
    else:
        with pytest.raises(ImageValidationFailure, match="IMAGE_VALIDATION_TIMEOUT"):
            await operation
    await asyncio.wait_for(closing, 1)
    assert owner.active_count == 0


def test_an_owner_cannot_be_reused_for_admission_on_a_different_event_loop() -> None:
    owner = ImageValidationOwner()
    try:
        assert asyncio.run(invoke(application(owner)))[0] == 200
        assert asyncio.run(invoke(application(owner))) == (503, error("UNAVAILABLE"))
    finally:
        asyncio.run(owner.close())


async def test_failed_app_startup_closes_owner_and_remaining_resources(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app import main

    closed: list[str] = []

    @asynccontextmanager
    async def fail_startup() -> AsyncIterator[None]:
        raise RuntimeError("synthetic startup failure")
        yield

    async def close_redis() -> None:
        closed.append("redis")

    async def close_database() -> None:
        closed.append("database")

    monkeypatch.setattr(main, "configured_task_queues", fail_startup)
    monkeypatch.setattr(main, "close_redis", close_redis)
    monkeypatch.setattr(main, "close_database", close_database)
    with pytest.raises(RuntimeError, match="synthetic startup failure"):
        async with main.lifespan(main.app):
            pytest.fail("startup must not succeed")
    owner = main.app.state.image_validation_owner
    assert isinstance(owner, ImageValidationOwner)
    assert owner.stopping
    assert closed == ["redis", "database"]
    assert await invoke(main.app) == (503, error("STOPPING"))


async def test_real_main_lifespan_owns_route_and_closes_admission(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app import main

    closed: list[str] = []

    @asynccontextmanager
    async def queues() -> AsyncIterator[None]:
        yield

    async def close_redis() -> None:
        closed.append("redis")

    async def close_database() -> None:
        closed.append("database")

    monkeypatch.setattr(main, "configured_task_queues", queues)
    monkeypatch.setattr(main, "close_redis", close_redis)
    monkeypatch.setattr(main, "close_database", close_database)
    async with main.lifespan(main.app):
        assert (await invoke(main.app))[0] == 200
        owner = main.app.state.image_validation_owner
        assert isinstance(owner, ImageValidationOwner)
    assert owner.stopping
    assert closed == ["redis", "database"]
    assert await invoke(main.app) == (503, error("STOPPING"))


THUMBNAIL = "/api/v1/media/image-thumbnail"


async def test_card_thumbnail_is_a_small_jpeg_of_the_exact_bytes(
    owner: ImageValidationOwner,
) -> None:
    # 2026-10-19: a 1.84 MB system model image kept its App card spinning.
    import base64

    source = Image.new("RGBA", (1200, 900), (30, 90, 160, 255))
    buffer = BytesIO()
    source.save(buffer, "PNG")
    data = buffer.getvalue()
    request_headers = [*headers(data), (b"x-thumbnail-edge", b"640")]
    status, body = await invoke(
        application(owner), data=data, request_headers=request_headers, path=THUMBNAIL
    )
    assert status == 200 and isinstance(body, dict)
    assert (
        body["policy"] == "card-thumbnail-v1" and body["sourceSha256"] == sha256(data).hexdigest()
    )
    jpeg = base64.b64decode(body["dataBase64"])
    assert body["byteLength"] == len(jpeg) < len(data) and jpeg[:3] == bytes([0xFF, 0xD8, 0xFF])
    with Image.open(BytesIO(jpeg)) as thumb:
        assert thumb.format == "JPEG" and thumb.size == (640, 480) == (
            body["width"],
            body["height"],
        )
    assert owner.active_count == 0


async def test_card_thumbnail_refuses_bad_edges_bytes_and_callers(
    owner: ImageValidationOwner,
) -> None:
    app = application(owner)
    for edge in (b"", b"1000", b"64"):
        status, body = await invoke(
            app, request_headers=[*headers(), (b"x-thumbnail-edge", edge)], path=THUMBNAIL
        )
        assert (status, body) == (400, error("INPUT_INVALID"))
    status, _ = await invoke(app, request_headers=headers(), path=THUMBNAIL)
    assert status == 400  # No edge.
    changed = [*headers(DATA[:-1] + b"x"), (b"x-thumbnail-edge", b"480")]
    status, body = await invoke(app, data=DATA, request_headers=changed, path=THUMBNAIL)
    assert (status, body) == (422, error("CONTENT_INVALID"))
    anonymous = [item for item in headers() if item[0] != b"authorization"] + [
        (b"x-thumbnail-edge", b"480")
    ]
    status, _ = await invoke(app, request_headers=anonymous, path=THUMBNAIL)
    assert status == 401
    assert owner.active_count == 0
