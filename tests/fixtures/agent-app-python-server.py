"""Isolated HTTP fixture using the original two Agents, ASGI routes and durable queues.

Only model/vision outputs and artifact bytes are synthetic. Never loads host env files.
The parent owns the unique test schema, preserving it across explicit process restarts.
"""

import asyncio
import base64
import hashlib
import json
import os
import re
import socket
import sys
from contextlib import AsyncExitStack
from datetime import UTC, datetime, timedelta
from pathlib import Path
from urllib.parse import urlsplit

BACKEND = Path(__file__).resolve().parents[2] / "ido-ai-engine" / "backend"


async def main() -> None:
    os.environ.clear()
    os.environ["SYSTEMROOT"] = r"C:\Windows"
    command = json.loads(sys.stdin.readline())
    database_url = command["database_url"]
    if database_url not in {
        "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app",
        "postgresql://agent_app_test:synthetic_only@127.0.0.1:25437/agent_app",
    }:
        raise ValueError("isolated database required")
    database_port = urlsplit(database_url).port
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
    from app.models.allowance_operations import ModelAllowanceOperations
    from app.models.allowance_plan import parse_manifest
    from app.models.dependencies import build_model_gateway
    from app.models.invocations import PostgresModelJournal
    from app.models.providers.ark import ArkModelProvider
    from app.presentation.dependencies import get_presentation_service
    from app.presentation.service import PresentationService
    from app.presentation.store import RuntimePresentationTaskStore
    from app.tasks.dependencies import get_task_orchestrator
    from app.tasks.orchestrator import TaskOrchestrator
    from app.tasks.postgres_store import PostgresTaskStore
    from app.tasks.queue import TaskQueueWorker, run_task_queues
    from app.workflows.engine import WorkflowEngine
    from tests.ark_fixture import ArkFixture, review_payload
    from tests.image_fixtures import generated_png_bytes

    engine = create_async_engine(
        database_url.replace("postgresql://", "postgresql+asyncpg://", 1),
        poolclass=NullPool,
        connect_args={"server_settings": {"search_path": schema}, "timeout": 5},
    )
    async with engine.begin() as connection:
        await connection.execute(text(f'CREATE SCHEMA IF NOT EXISTS "{schema}"'))
        if not (
            await connection.execute(text("select to_regclass('agent_runtime_tasks')"))
        ).scalar():
            raw = await connection.get_raw_connection()
            for name in (
                "0003_durable_creative_tasks.sql",
                "0004_task_queue_index.sql",
            ):
                await raw.driver_connection.execute(
                    (backend / "migrations" / name).read_text(encoding="utf-8")
                )
        if not (
            await connection.execute(text("select to_regclass('agent_model_allowances')"))
        ).scalar():
            raw = await connection.get_raw_connection()
            await raw.driver_connection.execute(
                (backend / "migrations" / "0005_model_invocation_allowances.sql").read_text(
                    encoding="utf-8"
                )
            )
        if not (
            await connection.execute(text("select to_regclass('agent_model_allowance_provisions')"))
        ).scalar():
            raw = await connection.get_raw_connection()
            await raw.driver_connection.execute(
                (backend / "migrations" / "0006_model_allowance_provisions.sql").read_text(
                    encoding="utf-8"
                )
            )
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
    media_port = 0
    reference_reads = []

    async def read_reference(reference: str) -> bytes:
        if reference.startswith("data:image/"):
            prefix, encoded = reference.split(",", 1)
            if prefix not in {
                "data:image/png;base64", "data:image/jpeg;base64", "data:image/webp;base64"
            }:
                raise ValueError("explicit fixture inline image required")
            pixels = base64.b64decode(encoded, validate=True)
            reference_reads.append(hashlib.sha256(pixels).hexdigest())
            return pixels
        parsed = urlsplit(reference)
        if (
            parsed.scheme != "https"
            or parsed.netloc != "media.synthetic.invalid"
            or parsed.path not in {"/api/ai/agent-media/content", "/api/ai/designer-reference/content",
                                   "/api/ai/try-on/source-media/content"}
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
            return response.content

    async def reference_transport(request: httpx.Request) -> httpx.Response:
        if request.method != "GET":
            raise ValueError("reference capture must only read")
        return httpx.Response(200, content=await read_reference(str(request.url)),
                              headers={"content-type": "image/png"})

    reference_capture = ImageAssetCapture(
        ["https://media.synthetic.invalid"], transport=httpx.MockTransport(reference_transport)
    )
    async def verify_reference(reference: str) -> None:
        await read_reference(reference)

    vendor = ArkFixture(verify_reference, model_display_review=True)
    review_faults: list[str] = []

    async def model_response(request: httpx.Request) -> httpx.Response:
        response = await vendor.handle(request)
        if request.url.path != "/api/v3/chat/completions":
            return response
        envelope = response.json()
        choice = envelope["choices"][0]
        review = json.loads(choice["message"]["content"])
        parts = json.loads(request.content)["messages"][1]["content"]
        garments = [match.groups() for part in parts if part.get("type") == "text"
                    if (match := re.fullmatch(r"Selected garment item_id=([a-f0-9-]{36}), slot=(outerwear):", part["text"]))]
        if garments:
            review = review_payload()
            review["try_on"] = {"person_count": 1, "same_person": True,
                                "person_reference_sufficient": True, "person_consistency_score": 0.98,
                                "head_fully_visible": True, "feet_fully_visible": True,
                                "garments": [{"item_id": item_id, "slot": slot, "present": True,
                                              "correct_slot": True, "sufficiently_visible": True,
                                              "design_preserved": True, "fidelity_score": 0.96,
                                              "components": []} for item_id, slot in garments]}
            choice["message"]["content"] = json.dumps(review)
        if not review_faults:
            return httpx.Response(200, json=envelope)
        fault = review_faults.pop(0)
        if fault == "reject":
            review.update(passed=False, core_intent_preserved=False,
                          missing_requirements=["synthetic source motif"],
                          recommendations=["restore the source motif"])
        elif fault == "json":
            choice["message"]["content"] = "synthetic private invalid review content"
        elif fault == "schema":
            del review["passed"]
        elif fault == "truncated":
            choice["finish_reason"] = "length"
        if fault != "json":
            choice["message"]["content"] = json.dumps(review)
        return httpx.Response(200, json=envelope)

    model_transport = httpx.MockTransport(model_response)
    model_journal = PostgresModelJournal(async_sessionmaker(engine), "e2e-model-allowance")
    configured_models = settings.model_copy(
        update={
            "direct_ark_enabled": True,
            "direct_ark_api_key": SecretStr("synthetic-ark-key"),
            "direct_ark_image_model": "synthetic-image-model",
            "direct_ark_vision_model": "synthetic-vision-model",
            "direct_ark_allowance_id": model_journal.allowance_id,
            "direct_ark_reference_origins": [
                "https://media.synthetic.invalid",
                "https://assets.example",
            ],
            "image_capture_enabled": True,
            "image_capture_allowed_origins": ["https://assets.example"],
        }
    )
    model_provider = ArkModelProvider(
        api_key="synthetic-ark-key",
        image_model="synthetic-image-model",
        vision_model="synthetic-vision-model",
        journal=model_journal,
        reference_origins=configured_models.direct_ark_reference_origins,
        image_origins=configured_models.image_capture_allowed_origins,
        transport=model_transport,
    )
    async with engine.connect() as connection:
        saved = (
            await connection.execute(
                text("""
            SELECT manifest FROM agent_model_allowance_provisions
            WHERE allowance_id='e2e-model-allowance'
        """)
            )
        ).scalar_one_or_none()
    # Explicit synthetic test provisioning. Restart reuses the complete original plan.
    public_plan = saved or {
        "version": 3,
        "deployment_ref": "synthetic-process-e2e",
        "authorization_ref": "synthetic-test-only",
        "allowance_id": model_journal.allowance_id,
        "target": {
            "hostname": "127.0.0.1",
            "port": database_port,
            "database": "agent_app",
            "role": "agent_app_test",
            "schema_name": schema,
        },
        "configuration": {
            "image_model": "synthetic-image-model",
            "vision_model": "synthetic-vision-model",
            "reference_origins": configured_models.direct_ark_reference_origins,
            "image_origins": configured_models.image_capture_allowed_origins,
            "vision_max_output_tokens": configured_models.direct_ark_vision_max_output_tokens,
        },
        "image_limit": 20,
        "vision_limit": 20,
        "expires_at": (datetime.now(UTC) + timedelta(hours=1))
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z"),
    }
    manifest = parse_manifest(json.dumps(public_plan).encode())
    if manifest.policy_sha256 != model_provider.policy_sha256:
        raise ValueError("synthetic model configuration changed across restart")
    await ModelAllowanceOperations(engine, manifest).apply(manifest.plan_sha256)
    gateway = build_model_gateway(
        configured_models, model_journal=model_journal, model_transport=model_transport
    )
    manager = AgentManager()
    manager.register(IntentRoutingAgent(gateway))
    manager.register(CreativeAgent(gateway))
    manager.register(ImageAgent(gateway, asset_capture=capture))
    manager.register(PresentationAgent(
        gateway, asset_capture=capture, reference_capture=reference_capture
    ))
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
        return Response(generated_png_bytes(url), media_type="image/png")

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
        print(
            json.dumps({"id": 0, "ready": True, "port": listener.getsockname()[1]}),
            flush=True,
        )
        while line := await asyncio.to_thread(sys.stdin.readline):
            item = json.loads(line)
            if item.get("stop"):
                break
            if "review_faults" in item:
                faults = item["review_faults"]
                if (not isinstance(faults, list) or len(faults) > 3 or review_faults
                        or any(fault not in {"reject", "json", "schema", "truncated"}
                               for fault in faults)):
                    raise ValueError("invalid isolated review fault plan")
                review_faults.extend(faults)
            if "media_port" in item:
                media_port = item["media_port"]
                if not isinstance(media_port, int) or not 1 <= media_port <= 65535:
                    raise ValueError("invalid fixture media port")
            if "queues" in item:
                await queues.aclose()
                if item["queues"]:
                    await start_queues()
            async with engine.connect() as connection:
                model_usage = (
                    (
                        await connection.execute(
                            text("""
                    SELECT image_used,vision_used FROM agent_model_allowances
                    WHERE id='e2e-model-allowance'
                """)
                        )
                    )
                    .mappings()
                    .one()
                )
            print(
                json.dumps(
                    {
                        "id": item["id"],
                        **counters,
                        "provider_calls": len(vendor.images),
                        "vision_calls": len(vendor.visions),
                        "model_image_used": model_usage["image_used"],
                        "model_vision_used": model_usage["vision_used"],
                        "reference_reads": reference_reads,
                        "pending_review_faults": len(review_faults),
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
