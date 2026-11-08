"""Test-only pipe transport to the original Python ASGI app and isolated PostgreSQL.

No listener, credentials from the host, or live model provider is used.
"""

import asyncio
import base64
import json
import os
import sys
from pathlib import Path
from uuid import uuid4


async def main() -> None:
    os.environ.clear()
    os.environ["SYSTEMROOT"] = r"C:\Windows"
    backend = Path(__file__).resolve().parents[2] / "ido-ai-engine" / "backend"
    sys.path.insert(0, str(backend))
    import httpx
    from app.config import settings as settings_module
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

    from app.agents.manager import AgentManager
    from app.agents.presentation import PresentationAgent
    from app.image_generation.capture import ImageAssetCapture
    from app.main import app
    from app.presentation.dependencies import get_presentation_service
    from app.presentation.service import PresentationService
    from app.presentation.store import RuntimePresentationTaskStore
    from app.tasks.postgres_store import PostgresTaskStore
    from app.tasks.queue import TaskQueueWorker
    from tests.test_presentation_agent import build_presentation_gateway
    # Moved here in 2b13ed2a0 (2026-09-09); captured assets must decode to the size their URL declares.
    from tests.image_fixtures import generated_png_bytes, png_bytes

    schema = "display_bridge_" + uuid4().hex
    engine = create_async_engine(
        "postgresql+asyncpg://display_test:synthetic_only@127.0.0.1:56435/display_dispatch",
        poolclass=NullPool,
        connect_args={"server_settings": {"search_path": schema}, "timeout": 5},
    )
    async with engine.begin() as connection:
        await connection.execute(text(f'CREATE SCHEMA "{schema}"'))
        raw = await connection.get_raw_connection()
        for name in ("0003_durable_creative_tasks.sql", "0004_task_queue_index.sql"):
            await raw.driver_connection.execute(
                (backend / "migrations" / name).read_text(encoding="utf-8")
            )

    gateway, provider = build_presentation_gateway()
    manager = AgentManager()
    capture = ImageAssetCapture(
        ["https://assets.example"],
        transport=httpx.MockTransport(
            lambda request: httpx.Response(
                200,
                content=generated_png_bytes(str(request.url)),
                headers={"content-type": "image/png"},
            )
        ),
    )
    # The Agent captures the platform's reference images itself (reference_capture), limited to the reference
    # origins (live: the platform domain). Here the platform is https://synthetic.invalid (design tickets, model).
    reference = ImageAssetCapture(
        ["https://synthetic.invalid"],
        transport=httpx.MockTransport(
            lambda request: httpx.Response(
                200, content=png_bytes(str(request.url)), headers={"content-type": "image/png"}
            )
        ),
    )
    manager.register(PresentationAgent(gateway, asset_capture=capture, reference_capture=reference))

    def service() -> PresentationService:
        store = PostgresTaskStore(async_sessionmaker(engine, expire_on_commit=False))
        return PresentationService(manager, RuntimePresentationTaskStore(store))

    app.dependency_overrides[get_presentation_service] = service
    try:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app),
            base_url="https://display.synthetic.invalid",
        ) as client:
            print(json.dumps({"ready": True}), flush=True)
            while line := await asyncio.to_thread(sys.stdin.readline):
                command = json.loads(line)
                if command.get("stop"):
                    break
                if command.get("image"):
                    output = {
                        "bytes": base64.b64encode(generated_png_bytes(command["image"])).decode()
                    }
                elif command.get("drain"):
                    tick = await TaskQueueWorker("display-bridge", service()).run_once()
                    output = {
                        "scanned": tick.scanned,
                        "provider_calls": len(provider.calls),
                    }
                else:
                    response = await client.request(
                        command["method"],
                        command["path"],
                        content=command.get("body", "").encode("utf-8"),
                        headers=command.get("headers", {}),
                    )
                    output = {"status": response.status_code, "body": response.text}
                print(json.dumps(output), flush=True)
    finally:
        app.dependency_overrides.clear()
        async with engine.begin() as connection:
            assert schema.startswith("display_bridge_") and len(schema) == 47
            await connection.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
