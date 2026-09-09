"""Isolated HTTP fixture using the original two Agents, ASGI routes and durable queues.

Only model/vision outputs and artifact bytes are synthetic. Never loads host env files.
The parent owns the unique test schema, preserving it across explicit process restarts.
"""

import asyncio
import hashlib
import json
import os
import re
import socket
import sys
from contextlib import AsyncExitStack
from pathlib import Path
from urllib.parse import urlsplit

BACKEND = Path(__file__).resolve().parents[2] / "ido-ai-engine" / "backend"


async def main() -> None:
    os.environ.clear()
    os.environ["SYSTEMROOT"] = r"C:\Windows"
    command = json.loads(sys.stdin.readline())
    schema = command["schema"]
    if not re.fullmatch(r"agent_e2e_[a-f0-9]{32}", schema):
        raise ValueError("isolated schema required")
    backend = BACKEND
    sys.path.insert(0, str(backend))
    import httpx
    import uvicorn
    from app.config import settings as settings_module
    from fastapi import Response
    from pydantic import SecretStr
    from sqlalchemy import text
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    settings = settings_module.Settings(
        _env_file=None,
        environment="test",
        task_store_backend="postgres",
        task_service_token=SecretStr("synthetic-service-token-32-characters"),
    )
    settings_module.get_settings = lambda: settings
    from app.agents.creative import CreativeAgent
    from app.agents.image import ImageAgent
    from app.agents.intent import IntentRoutingAgent
    from app.agents.manager import AgentManager
    from app.agents.presentation import PresentationAgent
    from app.agents.validation import DesignValidationAgent
    from app.image_generation.capture import ImageAssetCapture
    from app.main import app
    from app.models.gateway import ModelGateway
    from app.models.types import ModelCapability
    from app.presentation.dependencies import get_presentation_service
    from app.presentation.service import PresentationService
    from app.presentation.store import RuntimePresentationTaskStore
    from app.tasks.dependencies import get_task_orchestrator
    from app.tasks.orchestrator import TaskOrchestrator
    from app.tasks.postgres_store import PostgresTaskStore
    from app.tasks.queue import TaskQueueWorker, run_task_queues
    from app.workflows.engine import WorkflowEngine
    from tests.test_presentation_capture import png_bytes
    from tests.test_production_workflow import (
        ProductionImageProvider,
        ProductionVisionProvider,
    )

    engine = create_async_engine(
        "postgresql+asyncpg://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app",
        poolclass=NullPool,
        connect_args={"server_settings": {"search_path": schema}, "timeout": 5},
    )
    async with engine.begin() as connection:
        await connection.execute(text(f'CREATE SCHEMA IF NOT EXISTS "{schema}"'))
        if not (
            await connection.execute(text("select to_regclass('agent_runtime_tasks')"))
        ).scalar():
            raw = await connection.get_raw_connection()
            for name in ("0003_durable_creative_tasks.sql", "0004_task_queue_index.sql"):
                await raw.driver_connection.execute(
                    (backend / "migrations" / name).read_text(encoding="utf-8")
                )
    capture = ImageAssetCapture(
        ["https://assets.example"],
        transport=httpx.MockTransport(
            lambda request: httpx.Response(
                200, content=png_bytes(str(request.url)), headers={"content-type": "image/png"}
            )
        ),
    )
    media_port = 0
    reference_reads = []

    class ReferenceReadingProvider(ProductionImageProvider):
        async def generate(self, request):
            for reference in request.parameters.get("reference_images", []):
                parsed = urlsplit(reference)
                if (
                    parsed.scheme != "https"
                    or parsed.netloc != "media.synthetic.invalid"
                    or parsed.path != "/api/ai/agent-media/content"
                    or not media_port
                ):
                    raise ValueError("explicit fixture media gateway required")
                # Actual cross-process HTTP; HTTPS-to-loopback mapping is test-only.
                async with httpx.AsyncClient(trust_env=False, follow_redirects=False) as client:
                    response = await client.get(
                        f"http://127.0.0.1:{media_port}{parsed.path}?{parsed.query}", timeout=5
                    )
                    response.raise_for_status()
                    reference_reads.append(hashlib.sha256(response.content).hexdigest())
            return await super().generate(request)

    provider = ReferenceReadingProvider()
    gateway = ModelGateway()
    gateway.register(provider)
    gateway.register(ProductionVisionProvider())
    gateway.route(ModelCapability.IMAGE, provider.provider_id)
    gateway.route(ModelCapability.VISION, "production-vision")
    manager = AgentManager()
    manager.register(IntentRoutingAgent(gateway))
    manager.register(CreativeAgent(gateway))
    manager.register(ImageAgent(gateway, asset_capture=capture))
    manager.register(PresentationAgent(gateway, asset_capture=capture))
    manager.register(DesignValidationAgent(gateway))
    store = PostgresTaskStore(async_sessionmaker(engine, expire_on_commit=False))
    creative = TaskOrchestrator(WorkflowEngine(manager), store)
    display = PresentationService(manager, RuntimePresentationTaskStore(store))
    app.dependency_overrides[get_task_orchestrator] = lambda: creative
    app.dependency_overrides[get_presentation_service] = lambda: display

    @app.get("/_fixture/image")
    async def image(url: str) -> Response:
        if not url.startswith("https://assets.example/"):
            return Response(status_code=400)
        return Response(png_bytes(url), media_type="image/png")

    counters = {"creative_posts": 0, "display_posts": 0}

    @app.middleware("http")
    async def count_requests(request, call_next):
        if request.method == "POST":
            if request.url.path == "/api/v1/production/tasks":
                counters["creative_posts"] += 1
            elif request.url.path == "/api/v1/presentations":
                counters["display_posts"] += 1
        return await call_next(request)

    queues = AsyncExitStack()

    async def start_queues() -> None:
        await queues.enter_async_context(
            run_task_queues(
                [
                    TaskQueueWorker("creative-e2e", creative, poll_seconds=0.05),
                    TaskQueueWorker("display-e2e", display, poll_seconds=0.05),
                ]
            )
        )

    listener = socket.socket()
    listener.bind(("127.0.0.1", 0))
    server = uvicorn.Server(
        uvicorn.Config(app, lifespan="off", access_log=False, log_level="error")
    )
    serving = asyncio.create_task(server.serve(sockets=[listener]))
    try:
        if command.get("queues", True):
            await start_queues()
        while not server.started:
            if serving.done():
                await serving
                raise RuntimeError("fixture HTTP startup failed")
            await asyncio.sleep(0.01)
        print(json.dumps({"id": 0, "ready": True, "port": listener.getsockname()[1]}), flush=True)
        while line := await asyncio.to_thread(sys.stdin.readline):
            item = json.loads(line)
            if item.get("stop"):
                break
            if "media_port" in item:
                media_port = item["media_port"]
                if not isinstance(media_port, int) or not 1 <= media_port <= 65535:
                    raise ValueError("invalid fixture media port")
            if "queues" in item:
                await queues.aclose()
                if item["queues"]:
                    await start_queues()
            print(
                json.dumps(
                    {
                        "id": item["id"],
                        **counters,
                        "provider_calls": len(provider.calls),
                        "reference_reads": reference_reads,
                    }
                ),
                flush=True,
            )
    finally:
        server.should_exit = True
        await serving
        await queues.aclose()
        app.dependency_overrides.clear()
        await engine.dispose()
        listener.close()


if __name__ == "__main__":
    asyncio.run(main())
