"""Test-only loopback owner; never loads env files, databases or provider clients."""

import asyncio
import json
import os
import socket
import sys
import threading
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path


async def main() -> None:
    os.environ.clear()
    os.environ["SYSTEMROOT"] = r"C:\Windows"
    backend = Path("C:/Users/pp/.codex/worktrees/ce29/app-ui-opt/ido-ai-engine/backend")
    sys.path.insert(0, str(backend))
    from app.config import settings as configuration
    from fastapi import FastAPI
    from PIL import Image
    from pydantic import SecretStr
    from starlette.types import Message, Receive, Scope, Send
    import uvicorn

    token = "synthetic-phase31-loopback-token-00000000000000"
    settings = configuration.Settings(
        _env_file=None, environment="test", task_store_backend="memory",
        task_service_token=SecretStr(token), task_queue_enabled=False,
    )
    configuration.get_settings = lambda: settings
    from app.api.router import api_router
    from app.image_generation.validation import decoded_dimensions
    from app.image_generation.validation_owner import ImageValidationOwner

    directory = Path(__file__).resolve().parent / "image-validation-http-fixtures"
    directory.mkdir(exist_ok=True)
    fixtures = []
    for extension, format_name in (("png", "PNG"), ("jpeg", "JPEG"), ("webp", "WEBP")):
        path = directory / f"synthetic.{extension}"
        with Image.new("RGB", (19, 11), "blue") as image:
            image.save(path, format_name)
        fixtures.append({"path": str(path), "contentType": f"image/{extension}"})

    lock = threading.Lock()
    entered = threading.Event()
    release = threading.Event()
    hold_next = False
    decoder_calls = 0

    def decode(data: bytes, content_type: str) -> tuple[int, int]:
        nonlocal hold_next, decoder_calls
        with lock:
            decoder_calls += 1
            hold = hold_next
            hold_next = False
        if hold:
            entered.set()
            if not release.wait(10):
                raise RuntimeError("synthetic held decoder was not released")
        # Every positive result still comes from the original Pillow decoder.
        return decoded_dimensions(data, content_type)

    owner = ImageValidationOwner(concurrency=1, decode_timeout=5, decoder=decode)
    statuses: list[int] = []
    disconnect_seen = asyncio.Event()
    closing: asyncio.Task[None] | None = None

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        try:
            yield
        finally:
            release.set()
            await owner.close()

    app = FastAPI(lifespan=lifespan)
    app.state.image_validation_owner = owner
    app.include_router(api_router, prefix="/api/v1")

    async def observed_app(scope: Scope, receive: Receive, send: Send) -> None:
        async def observed_send(message: Message) -> None:
            if message["type"] == "http.response.start":
                status = int(message["status"])
                statuses.append(status)
                if status == 499:
                    disconnect_seen.set()
            await send(message)

        await app(scope, receive, observed_send)

    listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    listener.bind(("127.0.0.1", 0))
    listener.listen()
    listener.setblocking(False)
    port = listener.getsockname()[1]
    server = uvicorn.Server(uvicorn.Config(
        observed_app, host="127.0.0.1", port=port, log_level="error", access_log=False,
        lifespan="on", loop="asyncio", http="h11", timeout_graceful_shutdown=15,
    ))
    serving = asyncio.create_task(server.serve(sockets=[listener]))
    try:
        for _ in range(300):
            if server.started:
                break
            if serving.done():
                await serving
                raise RuntimeError("loopback startup failed")
            await asyncio.sleep(0.01)
        if not server.started:
            raise RuntimeError("loopback startup timed out")
        print(json.dumps({"id": 0, "ready": True, "port": port, "fixtures": fixtures}), flush=True)
        while line := await asyncio.to_thread(sys.stdin.readline):
            command = json.loads(line)
            operation = command["operation"]
            if operation == "stop":
                break
            if operation == "hold-next":
                with lock:
                    hold_next = True
                entered.clear()
                release.clear()
                disconnect_seen.clear()
            elif operation == "wait-started":
                if not await asyncio.to_thread(entered.wait, 3):
                    raise RuntimeError("held decoder did not start")
            elif operation == "wait-disconnect":
                await asyncio.wait_for(disconnect_seen.wait(), 3)
            elif operation == "begin-close":
                if closing is None:
                    closing = asyncio.create_task(owner.close())
                await asyncio.sleep(0)
            elif operation == "release":
                release.set()
                if closing is not None:
                    await asyncio.wait_for(asyncio.shield(closing), 3)
            elif operation != "state":
                raise ValueError("unexpected loopback fixture command")
            print(json.dumps({"id": command["id"], "active": owner.active_count,
                              "stopping": owner.stopping, "closeDone": closing is not None and closing.done(),
                              "statuses": statuses[-30:], "decoderCalls": decoder_calls}), flush=True)
    finally:
        release.set()
        server.should_exit = True
        await serving
        await owner.close()
        listener.close()
        print(json.dumps({"id": -1, "event": "stopped", "active": owner.active_count}), flush=True)


if __name__ == "__main__":
    asyncio.run(main())
