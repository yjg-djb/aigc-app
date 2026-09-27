"""Real PostgreSQL accounting; HTTP is synthetic and no provider is contacted."""

import json
from typing import Literal

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine, async_sessionmaker

from app.models.allowance_operations import ModelAllowanceOperations
from app.models.invocations import ModelAllowanceError, PostgresModelJournal
from app.models.providers.ark import ArkModelProvider, ArkProviderError
from app.models.types import ModelCapability
from tests.ark_fixture import ArkFixture
from tests.test_ark_models import configured, database, provision, request, usage
from tests.test_model_allowance_operations import parsed, payload

__all__ = ["database"]
pytestmark = pytest.mark.skipif(
    configured is None, reason="isolated model PostgreSQL not configured"
)


def provider(db: AsyncEngine, fixture: ArkFixture, version: Literal[3, 4]) -> ArkModelProvider:
    return ArkModelProvider(
        api_key="synthetic-ark-key",
        image_model="synthetic-image-model",
        vision_model="synthetic-vision-model",
        policy_version=version,
        journal=PostgresModelJournal(async_sessionmaker(db), "test-allowance"),
        image_origins=["https://assets.example"],
        reference_origins=["https://assets.example"],
        transport=httpx.MockTransport(fixture.handle),
    )


async def test_v4_replay_after_restart_reuses_one_receipt(database: AsyncEngine) -> None:
    fixture = ArkFixture()
    api = provider(database, fixture, 4)
    await provision(database, api)
    value = request(ModelCapability.VISION)
    first = await api.generate(value)
    assert await provider(database, fixture, 4).generate(value) == first
    assert await usage(database) == (0, 1, 1, 0)
    assert len(fixture.posts) == 1
    assert json.loads(fixture.posts[0].content)["response_format"]["json_schema"]["strict"]


async def test_existing_v3_allowance_is_unchanged_by_v4_and_can_replay_v3(
    database: AsyncEngine,
) -> None:
    fixture = ArkFixture()
    old = provider(database, fixture, 3)
    await provision(database, old)
    value = request(ModelCapability.VISION)
    first = await old.generate(value)
    for candidate in (value, request(ModelCapability.VISION)):
        with pytest.raises(ModelAllowanceError, match="policy differs"):
            await provider(database, fixture, 4).generate(candidate)
    assert await provider(database, fixture, 3).generate(value) == first
    assert await usage(database) == (0, 1, 1, 0) and len(fixture.posts) == 1


async def test_invalid_v4_review_remains_spent_after_restart_and_blocks_refinement(
    database: AsyncEngine,
) -> None:
    class Broken(ArkFixture):
        async def handle(self, req: httpx.Request) -> httpx.Response:
            response = await super().handle(req)
            data = response.json()
            data["choices"][0]["message"]["content"] = "{}"
            return httpx.Response(200, json=data)

    fixture = Broken()
    api = provider(database, fixture, 4)
    await provision(database, api)
    value = request(ModelCapability.VISION)
    with pytest.raises(ArkProviderError) as caught:
        await api.generate(value)
    assert caught.value.code == "MODEL_REVIEW_SCHEMA_INVALID"
    for variant in ("initial", "refine-1"):
        changed = value.model_copy(
            update={
                "metadata": {
                    **value.metadata,
                    "generation_variant": variant,
                }
            }
        )
        with pytest.raises(ModelAllowanceError, match="unresolved"):
            await provider(database, fixture, 4).generate(changed)
    assert await usage(database) == (0, 1, 1, 1) and len(fixture.posts) == 1


async def test_explicit_v4_manifest_provisions_the_same_policy_as_the_runtime(
    database: AsyncEngine,
) -> None:
    from pathlib import Path

    async with database.begin() as connection:
        driver = (await connection.get_raw_connection()).driver_connection
        await driver.execute(
            (
                Path(__file__).parents[1] / "migrations" / "0006_model_allowance_provisions.sql"
            ).read_text(encoding="utf-8")
        )
        schema = (await connection.execute(text("SELECT current_schema()"))).scalar_one()
    manifest = parsed({**payload(schema), "version": 4})
    operations = ModelAllowanceOperations(database, manifest)
    await operations.apply(manifest.plan_sha256)
    fixture = ArkFixture()
    api = provider(database, fixture, 4)
    assert api.policy_sha256 == manifest.policy_sha256
    await api.generate(request(ModelCapability.VISION))
    assert (await operations.apply(manifest.plan_sha256))["replayed"] is True
    assert await usage(database) == (0, 1, 1, 0)
