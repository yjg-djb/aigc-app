import asyncio
import json
import os
from collections.abc import AsyncIterator
from hashlib import sha256
from pathlib import Path
from uuid import uuid4

import httpx
import pytest
from pydantic import SecretStr
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.config.settings import Settings
from app.image_generation.capture import ImageAssetCapture, ImageCaptureError
from app.models.dependencies import build_model_gateway
from app.models.invocations import ModelAllowanceError, PostgresModelJournal
from app.models.providers.ark import ArkModelProvider, ArkProviderError
from app.models.types import ModelCapability, ModelRequest
from app.schemas.image_generation import ImageAsset
from tests.ark_fixture import ArkFixture, review_payload
from tests.image_fixtures import generated_png_bytes, png_bytes

TEST_URL = "postgresql+asyncpg://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app"
configured = os.environ.get("AGENT_MODELS_TEST_DATABASE_URL")
if configured is not None and configured != TEST_URL:
    raise RuntimeError("only the task-owned isolated model database is allowed")
pytestmark = pytest.mark.skipif(
    configured is None, reason="isolated model PostgreSQL not configured"
)


@pytest.fixture
async def database() -> AsyncIterator[AsyncEngine]:
    schema = "model_test_" + uuid4().hex
    engine = create_async_engine(
        TEST_URL,
        poolclass=NullPool,
        connect_args={"server_settings": {"search_path": schema}, "timeout": 5},
    )
    async with engine.begin() as connection:
        await connection.execute(text(f'CREATE SCHEMA "{schema}"'))
        raw = await connection.get_raw_connection()
        driver = raw.driver_connection
        assert driver is not None
        await driver.execute(
            (
                Path(__file__).parents[1] / "migrations" / "0005_model_invocation_allowances.sql"
            ).read_text(encoding="utf-8")
        )
    try:
        yield engine
    finally:
        async with engine.begin() as connection:
            assert schema.startswith("model_test_") and len(schema) == 43
            await connection.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
        await engine.dispose()


def provider(database: AsyncEngine, fixture: ArkFixture, *, tokens: int = 4000) -> ArkModelProvider:
    return ArkModelProvider(
        api_key="synthetic-ark-key",
        image_model="synthetic-image-model",
        vision_model="synthetic-vision-model",
        image_origins=["https://assets.example"],
        reference_origins=["https://assets.example"],
        vision_max_output_tokens=tokens,
        journal=PostgresModelJournal(async_sessionmaker(database), "test-allowance"),
        transport=httpx.MockTransport(fixture.handle),
    )


async def provision(
    database: AsyncEngine, api: ArkModelProvider, *, images: int = 18, visions: int = 18
) -> None:
    async with database.begin() as connection:
        await connection.execute(
            text("""
            INSERT INTO agent_model_allowances(id,policy_sha256,image_limit,vision_limit,expires_at)
            VALUES ('test-allowance',:policy,:images,:visions,clock_timestamp()+interval '1 hour')
        """),
            {"policy": api.policy_sha256, "images": images, "visions": visions},
        )


def request(capability: ModelCapability = ModelCapability.IMAGE) -> ModelRequest:
    return ModelRequest(
        capability=capability,
        prompt="blue jacket",
        parameters=(
            {"count": 1, "width": 1024, "height": 1024, "negative_prompt": "text"}
            if capability == ModelCapability.IMAGE
            else {"image_url": "https://assets.example/candidate.png", "requirements": {}}
        ),
        metadata={
            "task_id": str(uuid4()),
            "user_id": str(uuid4()),
            "project_id": str(uuid4()),
            "asset_kind": "design",
            "asset_index": "0",
            "generation_variant": "initial",
        },
    )


async def usage(database: AsyncEngine) -> tuple[int, int, int, int]:
    async with database.connect() as connection:
        row = (
            await connection.execute(
                text("""
            SELECT image_used, vision_used,
                (SELECT count(*) FROM agent_model_invocations),
                (SELECT count(*) FROM agent_model_invocations WHERE receipt IS NULL)
            FROM agent_model_allowances
        """)
            )
        ).one()
        return tuple(row)


async def test_receipt_survives_new_provider_without_another_http_call(
    database: AsyncEngine,
) -> None:
    fixture = ArkFixture()
    api = provider(database, fixture)
    await provision(database, api)
    value = request()
    result = await api.generate(value)
    after_restart = await provider(database, fixture).generate(value)
    assert after_restart == result and len(fixture.posts) == 1
    assert await usage(database) == (1, 0, 1, 0)
    assert isinstance(result.output, dict)
    image = result.output["images"][0]
    assert image["content_sha256"] == sha256(generated_png_bytes(image["url"])).hexdigest()
    assert "synthetic-ark-key" not in result.model_dump_json()


@pytest.mark.parametrize("fault", ["wrong_request_size", "wrong_pixel_size", "broken_pixels"])
async def test_invalid_image_is_spent_unresolved_and_never_retried(
    database: AsyncEngine, fault: str
) -> None:
    class InvalidImage(ArkFixture):
        def __init__(self) -> None:
            super().__init__()
            self.downloads = 0

        async def handle(self, req: httpx.Request) -> httpx.Response:
            if req.method == "GET":
                self.downloads += 1
                data = (
                    png_bytes("wrong", 2, 2)
                    if fault == "wrong_pixel_size"
                    else generated_png_bytes(str(req.url))[:33]
                )
                return httpx.Response(200, content=data, headers={"content-type": "image/png"})
            response = await super().handle(req)
            if fault == "wrong_request_size":
                body = response.json()
                body["data"][0]["size"] = "256x256"
                return httpx.Response(200, json=body)
            return response

    fixture = InvalidImage()
    api = provider(database, fixture)
    await provision(database, api)
    value = request()
    with pytest.raises(ArkProviderError):
        await api.generate(value)
    for variant in ("initial", "refine-1"):
        with pytest.raises(ModelAllowanceError, match="unresolved"):
            await provider(database, fixture).generate(
                value.model_copy(
                    update={"metadata": {**value.metadata, "generation_variant": variant}}
                )
            )
    assert await usage(database) == (1, 0, 1, 1)
    assert len(fixture.posts) == 1 and not fixture.visions
    assert fixture.downloads == (0 if fault == "wrong_request_size" else 1)


async def test_same_identity_concurrent_claims_only_one_post(database: AsyncEngine) -> None:
    fixture = ArkFixture()
    api = provider(database, fixture)
    await provision(database, api)
    value = request()
    results = await asyncio.gather(
        *(provider(database, fixture).generate(value) for _ in range(12)), return_exceptions=True
    )
    assert len(fixture.posts) == 1 and await usage(database) == (1, 0, 1, 0)
    assert any(not isinstance(item, Exception) for item in results)
    assert all(
        not isinstance(item, Exception) or isinstance(item, ModelAllowanceError) for item in results
    )


async def test_global_quota_is_shared_across_process_instances_and_tasks(
    database: AsyncEngine,
) -> None:
    fixture = ArkFixture()
    api = provider(database, fixture)
    await provision(database, api, images=2, visions=1)
    values = [request() for _ in range(8)]
    results = await asyncio.gather(
        *(provider(database, fixture).generate(value) for value in values), return_exceptions=True
    )
    assert sum(not isinstance(item, Exception) for item in results) == 2
    await api.generate(request(ModelCapability.VISION))
    with pytest.raises(ModelAllowanceError, match="exhausted"):
        await api.generate(request(ModelCapability.VISION))
    assert len(fixture.posts) == 3 and await usage(database) == (2, 1, 3, 0)


@pytest.mark.parametrize(
    "mode",
    ["timeout", "redirect", "invalid_json", "truncated", "oversized", "bad_review", "bad_image"],
)
async def test_uncertain_call_blocks_replay_and_refinement(
    database: AsyncEngine, mode: str
) -> None:
    class Broken(ArkFixture):
        async def handle(self, req: httpx.Request) -> httpx.Response:
            self.posts.append(req)
            if mode == "timeout":
                raise httpx.ReadTimeout("synthetic secret vendor body", request=req)
            if mode == "redirect":
                return httpx.Response(307, headers={"location": "https://untrusted.invalid/secret"})
            if mode == "invalid_json":
                return httpx.Response(
                    200, content=b"invalid", headers={"content-type": "application/json"}
                )
            if mode == "oversized":
                return httpx.Response(
                    200,
                    content=b"{}",
                    headers={"content-type": "application/json", "content-length": "99999999"},
                )
            if mode == "bad_image":
                return httpx.Response(
                    200,
                    json={
                        "model": "synthetic-image-model",
                        "usage": {"generated_images": 1},
                        "data": [{"url": "https://untrusted.invalid/a.png", "size": "2x2"}],
                    },
                )
            review = review_payload()
            if mode == "bad_review":
                review["passed"] = "true"
            return httpx.Response(
                200,
                json={
                    "id": "synthetic",
                    "model": "synthetic-vision-model",
                    "usage": {"prompt_tokens": 2, "completion_tokens": 10},
                    "choices": [
                        {
                            "finish_reason": "length" if mode == "truncated" else "stop",
                            "message": {"role": "assistant", "content": json.dumps(review)},
                        }
                    ],
                },
            )

    fixture = Broken()
    api = provider(database, fixture)
    await provision(database, api)
    value = request(
        ModelCapability.VISION if mode in {"bad_review", "truncated"} else ModelCapability.IMAGE
    )
    with pytest.raises(ArkProviderError):
        await api.generate(value)
    with pytest.raises(ModelAllowanceError, match="unresolved"):
        await provider(database, fixture).generate(value)
    value = value.model_copy(
        update={"metadata": {**value.metadata, "generation_variant": "refine-1"}}
    )
    with pytest.raises(ModelAllowanceError, match="unresolved"):
        await api.generate(value)
    assert len(fixture.posts) == 1 and (await usage(database))[2:] == (1, 1)


@pytest.mark.parametrize("change", ["prompt", "dimensions", "reference", "policy"])
async def test_changed_request_or_policy_never_reuses_receipt(
    database: AsyncEngine, change: str
) -> None:
    fixture = ArkFixture()
    api = provider(database, fixture)
    await provision(database, api)
    value = request()
    await api.generate(value)
    if change == "prompt":
        value = value.model_copy(update={"prompt": "red jacket"})
    elif change == "dimensions":
        value = value.model_copy(update={"parameters": {**value.parameters, "width": 768}})
    elif change == "reference":
        value = value.model_copy(
            update={
                "parameters": {
                    **value.parameters,
                    "reference_images": ["https://assets.example/changed.png"],
                }
            }
        )
    else:
        api = provider(database, fixture, tokens=3000)
    with pytest.raises(ModelAllowanceError, match="differs"):
        await api.generate(value)
    assert len(fixture.posts) == 1


@pytest.mark.parametrize("mode", ["missing", "expired", "revoked"])
async def test_no_active_allowance_never_contacts_provider(
    database: AsyncEngine, mode: str
) -> None:
    fixture = ArkFixture()
    api = provider(database, fixture)
    if mode != "missing":
        await provision(database, api)
        statement = "UPDATE agent_model_allowances SET "
        statement += (
            "revoked=true"
            if mode == "revoked"
            else "expires_at=clock_timestamp()-interval '1 second'"
        )
        async with database.begin() as connection:
            await connection.execute(text(statement))
    with pytest.raises(ModelAllowanceError):
        await api.generate(request())
    assert not fixture.posts


@pytest.mark.parametrize("mode", ["identity", "count", "override", "extra", "reference", "source"])
async def test_invalid_input_does_not_consume_quota(database: AsyncEngine, mode: str) -> None:
    fixture = ArkFixture()
    api = provider(database, fixture)
    await provision(database, api)
    value = request()
    if mode == "identity":
        value.metadata.pop("task_id")
    elif mode == "count":
        value.parameters["count"] = 2
    elif mode == "override":
        value.model = "different-model"
    elif mode == "extra":
        value.parameters["web_search"] = True
    elif mode == "reference":
        value.parameters["reference_images"] = ["http://127.0.0.1/private"]
    else:
        value = request(ModelCapability.VISION)
        value.parameters["requirements"] = {"review_mode": "presentation_fidelity"}
    with pytest.raises((ArkProviderError, ModelAllowanceError)):
        await api.generate(value)
    assert not fixture.posts and await usage(database) == (0, 0, 0, 0)


async def test_display_vision_sends_candidate_and_source_as_images(database: AsyncEngine) -> None:
    fixture = ArkFixture()
    api = provider(database, fixture)
    await provision(database, api)
    value = request(ModelCapability.VISION)
    value.parameters["requirements"] = {
        "review_mode": "presentation_fidelity",
        "reference_image_url": "https://assets.example/source.png",
        "must_have": ["blue"],
    }
    await api.generate(value)
    body = json.loads(fixture.visions[0].content)
    content = body["messages"][1]["content"]
    assert [item["image_url"]["url"] for item in content if item["type"] == "image_url"] == [
        "https://assets.example/candidate.png",
        "https://assets.example/source.png",
    ]
    assert body["max_tokens"] == 4000 and body["response_format"] == {"type": "json_object"}


async def test_changed_image_bytes_rejected_against_durable_receipt(database: AsyncEngine) -> None:
    fixture = ArkFixture()
    api = provider(database, fixture)
    await provision(database, api)
    result = await api.generate(request())
    assert isinstance(result.output, dict)
    image = ImageAsset.model_validate(
        {**result.output["images"][0], "provider": result.provider, "model": result.model}
    )
    capture = ImageAssetCapture(
        ["https://assets.example"],
        transport=httpx.MockTransport(
            lambda _: httpx.Response(
                200, content=png_bytes("changed"), headers={"content-type": "image/png"}
            )
        ),
    )
    with pytest.raises(ImageCaptureError, match="differ"):
        await capture.capture(image)
    assert len(fixture.posts) == 1


async def test_dependency_factory_is_opt_in_and_has_no_legacy_override(
    database: AsyncEngine,
) -> None:
    fixture = ArkFixture()
    journal = PostgresModelJournal(async_sessionmaker(database), "test-allowance")
    configured = Settings(
        _env_file=None,
        environment="test",
        task_store_backend="postgres",
        direct_ark_enabled=True,
        task_service_token=SecretStr("synthetic-service-token-32-characters"),
        direct_ark_api_key=SecretStr("synthetic-ark-key"),
        direct_ark_image_model="synthetic-image-model",
        direct_ark_vision_model="synthetic-vision-model",
        direct_ark_allowance_id="test-allowance",
        image_capture_enabled=True,
        direct_ark_reference_origins=["https://assets.example"],
        image_capture_allowed_origins=["https://assets.example"],
    )
    api = provider(database, fixture)
    await provision(database, api)
    gateway = build_model_gateway(
        configured, model_journal=journal, model_transport=httpx.MockTransport(fixture.handle)
    )
    await gateway.generate(request())
    configured.app_image_api_url = "https://old-app.invalid"
    with pytest.raises(ValueError, match="exclusive"):
        build_model_gateway(configured, model_journal=journal)
    assert len(fixture.posts) == 1


async def test_cancelled_inflight_call_keeps_spent_claim_after_restart(
    database: AsyncEngine,
) -> None:
    entered = asyncio.Event()

    class Hanging(ArkFixture):
        async def handle(self, req: httpx.Request) -> httpx.Response:
            self.posts.append(req)
            # Another connection observes the committed claim while HTTP is still in flight.
            assert await usage(database) == (1, 0, 1, 1)
            entered.set()
            await asyncio.Future()
            raise AssertionError("unreachable")

    fixture = Hanging()
    api = provider(database, fixture)
    await provision(database, api)
    value = request()
    pending = asyncio.create_task(api.generate(value))
    await asyncio.wait_for(entered.wait(), timeout=5)
    pending.cancel()
    with pytest.raises(asyncio.CancelledError):
        await pending
    with pytest.raises(ModelAllowanceError, match="unresolved"):
        await provider(database, fixture).generate(value)
    assert len(fixture.posts) == 1 and await usage(database) == (1, 0, 1, 1)


async def test_failed_receipt_commit_cannot_authorize_regeneration(database: AsyncEngine) -> None:
    from sqlalchemy.exc import IntegrityError

    fixture = ArkFixture()
    api = provider(database, fixture)
    await provision(database, api)
    async with database.begin() as connection:
        await connection.execute(
            text("""
            ALTER TABLE agent_model_invocations ADD CONSTRAINT synthetic_commit_failure
            CHECK (receipt IS NULL)
        """)
        )
    value = request()
    with pytest.raises(IntegrityError):
        await api.generate(value)
    async with database.begin() as connection:
        await connection.execute(
            text("""
            ALTER TABLE agent_model_invocations DROP CONSTRAINT synthetic_commit_failure
        """)
        )
    with pytest.raises(ModelAllowanceError, match="unresolved"):
        await provider(database, fixture).generate(value)
    assert len(fixture.posts) == 1 and await usage(database) == (1, 0, 1, 1)


async def test_receipt_tampering_fails_integrity_check_without_new_post(
    database: AsyncEngine,
) -> None:
    fixture = ArkFixture()
    api = provider(database, fixture)
    await provision(database, api)
    value = request()
    await api.generate(value)
    async with database.begin() as connection:
        await connection.execute(
            text("""
            UPDATE agent_model_invocations SET receipt=jsonb_set(receipt,'{model}','"tampered"')
        """)
        )
    with pytest.raises(ModelAllowanceError, match="integrity"):
        await api.generate(value)
    assert len(fixture.posts) == 1


async def test_original_image_agent_refinement_has_distinct_durable_identities(
    database: AsyncEngine,
) -> None:
    from app.agents.context import AgentContext
    from app.agents.image import ImageAgent
    from app.models.gateway import ModelGateway
    from app.schemas.creative import DesignBrief
    from app.schemas.image_generation import ImageAgentOutput

    fixture = ArkFixture()
    fixture.fail_reviews = 1
    api = provider(database, fixture)
    await provision(database, api)
    gateway = ModelGateway(
        {api.provider_id: api}, {cap: api.provider_id for cap in api.capabilities}
    )
    agent = ImageAgent(
        gateway,
        asset_capture=ImageAssetCapture(
            ["https://assets.example"], transport=httpx.MockTransport(fixture.handle)
        ),
    )
    context = AgentContext(
        task_id=uuid4(),
        project_id=uuid4(),
        user_id=uuid4(),
        category="image",
        input={
            "design_brief": DesignBrief(title="Ski", user_request="Blue ski apparel").model_dump(
                mode="json"
            ),
            "count": 1,
            "max_auto_refine": 1,
        },
    )
    output = ImageAgentOutput.model_validate((await agent.execute(context)).output)
    assert output.visual_review.passed and output.auto_refine_count == 1
    assert await usage(database) == (2, 2, 4, 0)
    await agent.execute(context)
    assert len(fixture.posts) == 4 and await usage(database) == (2, 2, 4, 0)


async def test_legacy_memory_image_route_cannot_reach_paid_gateway(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.api.routes import images
    from app.main import app

    monkeypatch.setattr(
        images, "get_settings", lambda: Settings(_env_file=None, direct_ark_enabled=True)
    )
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app), base_url="http://test"
    ) as client:
        response = await client.post("/api/v1/images/generations", json={})
    assert response.status_code == 409
    assert response.json() == {"detail": "Direct models require durable production tasks"}
