import asyncio
import json
import os
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import cast

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncEngine, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.models.allowance_cli import main, read_manifest_file
from app.models.allowance_operations import ModelAllowanceOperations
from app.models.allowance_plan import (
    AllowanceManifest,
    AllowanceOperationError,
    parse_manifest,
    prepare_allowance,
)
from app.models.invocations import (
    InvocationIdentity,
    ModelAllowanceError,
    PostgresModelJournal,
    digest,
)
from app.models.providers.ark_contract import ArkReview
from app.models.providers.ark_policy import ARK_ORIGIN, MAX_REQUEST_BYTES, MAX_WIRE_BYTES
from tests.ark_fixture import ArkFixture
from tests.test_ark_models import TEST_URL, configured, database, provider, provision, request

# Register the original isolated database fixture; do not change its database or schema policy.
__all__ = ["database"]


def payload(schema: str = "model_test_offline") -> dict[str, object]:
    return {
        "version": 3,
        "deployment_ref": "synthetic-deployment",
        "authorization_ref": "synthetic-test-only",
        "allowance_id": "test-allowance",
        "target": {
            "hostname": "127.0.0.1",
            "port": 56437,
            "database": "agent_app",
            "role": "agent_app_test",
            "schema_name": schema,
        },
        "configuration": {
            "image_model": "synthetic-image-model",
            "vision_model": "synthetic-vision-model",
            "reference_origins": ["https://assets.example"],
            "image_origins": ["https://assets.example"],
            "vision_max_output_tokens": 4000,
        },
        "image_limit": 18,
        "vision_limit": 18,
        "expires_at": (datetime.now(UTC) + timedelta(hours=1))
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z"),
    }


def parsed(value: dict[str, object]) -> AllowanceManifest:
    return parse_manifest(json.dumps(value).encode())


@pytest.fixture
async def operations(database: AsyncEngine) -> ModelAllowanceOperations:
    async with database.begin() as connection:
        raw = await connection.get_raw_connection()
        driver = raw.driver_connection
        assert driver is not None
        await driver.execute(
            (
                Path(__file__).parents[1] / "migrations" / "0006_model_allowance_provisions.sql"
            ).read_text(encoding="utf-8")
        )
        schema = str((await connection.execute(text("SELECT current_schema()"))).scalar_one())
    return ModelAllowanceOperations(database, parsed(payload(schema)))


def test_offline_policy_versions_decoded_images_and_invalidates_the_legacy_digest() -> None:
    manifest = parsed(payload())
    legacy = {
        "adapter": "ark-direct-v1",
        "origin": ARK_ORIGIN,
        "image_model": "synthetic-image-model",
        "vision_model": "synthetic-vision-model",
        "reference_origins": ["https://assets.example:443"],
        "vision_max_output_tokens": 4000,
        "image_origins": ["https://assets.example:443"],
        "max_request_bytes": MAX_REQUEST_BYTES,
        "max_response_bytes": MAX_WIRE_BYTES,
        "review_schema": ArkReview.model_json_schema(),
        "image_count": 1,
        "watermark": True,
        "thinking": "disabled",
    }
    assert manifest.policy_sha256 != digest(legacy)
    historical = manifest.model_copy(update={"version": 1})
    assert historical.policy_sha256 == digest(legacy)
    assert historical.plan_sha256 == digest(
        {"manifest": historical.model_dump(mode="json"), "policy_sha256": digest(legacy)}
    )
    assert prepare_allowance(historical)["can_provision_new"] is False
    assert manifest.configuration.policy(version=2) == {
        **legacy,
        "adapter": "ark-direct-v2",
        "image_validation": "decoded-still-v1",
        "max_image_pixels": 16_777_216,
        "image_output_size": "exact_request",
    }
    assert prepare_allowance(manifest)["live_execution_authorized"] is False
    assert parsed(json.loads(manifest.model_dump_json())).plan_sha256 == manifest.plan_sha256


@pytest.mark.skipif(configured is None, reason="isolated model PostgreSQL not configured")
async def test_legacy_plan_remains_inspectable_and_revocable_but_cannot_start_new_calls(
    operations: ModelAllowanceOperations,
) -> None:
    historical = operations.manifest.model_copy(update={"version": 1})
    old = ModelAllowanceOperations(operations.engine, historical)
    with pytest.raises(AllowanceOperationError, match="POLICY_RETIRED"):
        await old.apply(historical.plan_sha256)
    # Reproduce rows already written by the previous release, without running its provider.
    async with operations.engine.begin() as connection:
        await connection.execute(
            text("""
                INSERT INTO agent_model_allowances
                    (id,policy_sha256,image_limit,vision_limit,expires_at)
                VALUES (:id,:policy,:images,:visions,:expiry)
            """),
            {
                "id": historical.allowance_id,
                "policy": historical.policy_sha256,
                "images": historical.image_limit,
                "visions": historical.vision_limit,
                "expiry": historical.expiration,
            },
        )
        await connection.execute(
            text("""
                INSERT INTO agent_model_allowance_provisions (allowance_id,plan_sha256,manifest)
                VALUES (:id,:plan,CAST(:manifest AS jsonb))
            """),
            {
                "id": historical.allowance_id,
                "plan": historical.plan_sha256,
                "manifest": historical.model_dump_json(),
            },
        )
    value = request()
    journal = PostgresModelJournal(async_sessionmaker(operations.engine), historical.allowance_id)
    await journal.claim(InvocationIdentity.from_request(value), "a" * 64, historical.policy_sha256)
    before = await old.inspect()
    fixture = ArkFixture()
    with pytest.raises(ModelAllowanceError, match="policy differs"):
        await provider(operations.engine, fixture).generate(value)
    assert not fixture.posts
    assert (await old.apply(historical.plan_sha256))["snapshot"] == before
    with pytest.raises(AllowanceOperationError, match="EXISTING_CONFLICT"):
        await operations.apply(operations.manifest.plan_sha256)
    stopped = cast(
        dict[str, object], (await old.revoke(historical.plan_sha256, "retire-v1"))["snapshot"]
    )
    assert stopped["status"] == "revoked"
    assert cast(dict[str, object], stopped["calls"])["image"] == {
        "limit": 18,
        "used": 1,
        "remaining": 17,
        "completed": 0,
        "unresolved": 1,
        "allows_new_calls": False,
    }
    assert (await old.revoke(historical.plan_sha256, "retire-v1"))["replayed"] is True


@pytest.mark.parametrize(
    "field,value",
    [
        ("version", True),
        ("image_limit", True),
        ("vision_limit", 1.5),
        ("image_limit", 10001),
        ("authorization_ref", ""),
        ("allowance_id", "a\nsecret"),
        ("expires_at", "2026-02-30T12:00:00.000Z"),
        ("expires_at", "2026-09-09T12:00:00+08:00"),
        ("api_key", "never-output-this-key"),
    ],
)
def test_manifest_rejects_invalid_public_fields(field: str, value: object) -> None:
    item = payload()
    item[field] = value
    with pytest.raises(AllowanceOperationError, match="MANIFEST_INVALID"):
        parsed(item)


@pytest.mark.parametrize(
    "origin",
    [
        "http://assets.example",
        "https://u:secret@assets.example",
        "https://assets.example/file.png",
        "https://assets.example?token=secret",
    ],
)
def test_manifest_does_not_accept_credentials_or_asset_urls(origin: str) -> None:
    item = payload()
    cast(dict[str, object], item["configuration"])["image_origins"] = [origin]
    with pytest.raises(AllowanceOperationError):
        parsed(item)


def test_duplicate_fields_and_oversized_inputs_are_rejected() -> None:
    for raw in (b'{"version":1,"version":1}', b"x" * 65537, b'{"image_limit":NaN}'):
        with pytest.raises(AllowanceOperationError):
            parse_manifest(raw)


def test_cli_prepare_ignores_env_files_and_database_credentials(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.chdir(tmp_path)
    (tmp_path / ".env").write_text("INVALID=.env-secret\n", encoding="utf-8")
    monkeypatch.setenv("AGENT_MODEL_OPERATIONS_DATABASE_URL", "invalid://database-secret")
    file = tmp_path / "public.json"
    file.write_text(json.dumps(payload()), encoding="utf-8")

    def no_database(*args: object, **kwargs: object) -> None:
        raise AssertionError("offline preparation contacted database")

    monkeypatch.setattr("app.models.allowance_cli.create_async_engine", no_database)
    assert main(["prepare", "--manifest", str(file)]) == 0
    output = capsys.readouterr()
    result = json.loads(output.out)
    assert result["database_contacted"] is False and result["vendor_contacted"] is False
    assert "secret" not in output.out + output.err


def test_cli_errors_do_not_echo_input_arguments_or_file_contents(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    file = tmp_path / "secret-filename.json"
    file.write_text('{"api_key":"secret-content"}', encoding="utf-8")
    assert main(["prepare", "--manifest", str(file)]) == 1
    assert main(["unknown-secret-argument"]) == 1
    assert main(["apply", "--manifest", str(file)]) == 1
    output = capsys.readouterr()
    assert not output.out and "secret" not in output.err and "Traceback" not in output.err


def test_file_reader_rejects_hardlinks(tmp_path: Path) -> None:
    file = tmp_path / "original.json"
    file.write_text("{}", encoding="utf-8")
    link = tmp_path / "hardlink.json"
    os.link(file, link)
    with pytest.raises(AllowanceOperationError, match="FILE_INVALID"):
        read_manifest_file(link)


@pytest.mark.skipif(configured is None, reason="isolated model PostgreSQL not configured")
class TestPostgresOperations:
    async def test_apply_is_atomic_and_replayed_by_multiple_instances(
        self,
        operations: ModelAllowanceOperations,
    ) -> None:
        assert (await operations.inspect())["status"] == "not_provisioned"
        values = await asyncio.gather(
            *(
                ModelAllowanceOperations(operations.engine, operations.manifest).apply(
                    operations.manifest.plan_sha256
                )
                for _ in range(8)
            )
        )
        assert sum(not value["replayed"] for value in values) == 1
        async with operations.engine.connect() as connection:
            assert (
                await connection.execute(
                    text("SELECT count(*) FROM agent_model_allowance_provisions")
                )
            ).scalar_one() == 1
        engine = create_async_engine(TEST_URL, poolclass=NullPool)
        try:
            restarted = ModelAllowanceOperations(
                engine, parsed(json.loads(operations.manifest.model_dump_json()))
            )
            assert (await restarted.apply(operations.manifest.plan_sha256))["replayed"] is True
        finally:
            await engine.dispose()

    async def test_replay_preserves_completed_and_unknown_calls(
        self,
        operations: ModelAllowanceOperations,
    ) -> None:
        await operations.apply(operations.manifest.plan_sha256)
        vendor = ArkFixture()
        api = provider(operations.engine, vendor)
        assert api.policy_sha256 == operations.manifest.policy_sha256
        value = request()
        result = await api.generate(value)
        journal = PostgresModelJournal(async_sessionmaker(operations.engine), "test-allowance")
        unresolved = InvocationIdentity.from_request(request())
        await journal.claim(unresolved, "a" * 64, api.policy_sha256)
        snapshot = await operations.inspect()
        assert snapshot["calls"] == {
            "image": {
                "limit": 18,
                "used": 2,
                "remaining": 16,
                "completed": 1,
                "unresolved": 1,
                "allows_new_calls": True,
            },
            "vision": {
                "limit": 18,
                "used": 0,
                "remaining": 18,
                "completed": 0,
                "unresolved": 0,
                "allows_new_calls": True,
            },
        }
        assert (await operations.apply(operations.manifest.plan_sha256))["snapshot"] == snapshot
        assert await api.generate(value) == result and len(vendor.posts) == 1
        with pytest.raises(ModelAllowanceError, match="unresolved"):
            await journal.claim(unresolved, "a" * 64, api.policy_sha256)
        serialized = json.dumps(snapshot)
        assert "synthetic-ark-key" not in serialized and str(unresolved.task_id) not in serialized
        assert "assets.example" not in serialized

    @pytest.mark.parametrize("change", ["limit", "model", "expiry", "authorization", "deployment"])
    async def test_conflicting_plan_never_resets_existing_allowance(
        self,
        operations: ModelAllowanceOperations,
        change: str,
    ) -> None:
        await operations.apply(operations.manifest.plan_sha256)
        value = json.loads(operations.manifest.model_dump_json())
        if change == "limit":
            value["image_limit"] = 19
        elif change == "model":
            value["configuration"]["image_model"] = "other-model"
        elif change == "expiry":
            value["expires_at"] = "2099-01-01T00:00:00.000Z"
        else:
            value[f"{change}_ref"] = "different-ref"
        changed = parsed(value)
        with pytest.raises(AllowanceOperationError, match="CONFLICT"):
            await ModelAllowanceOperations(operations.engine, changed).apply(changed.plan_sha256)
        assert (await operations.inspect())["plan_sha256"] == operations.manifest.plan_sha256

    async def test_target_and_expected_digest_checked_before_write(
        self,
        operations: ModelAllowanceOperations,
    ) -> None:
        with pytest.raises(AllowanceOperationError, match="PLAN_MISMATCH"):
            await operations.apply("a" * 64)
        value = json.loads(operations.manifest.model_dump_json())
        value["target"]["database"] = "different_database"
        with pytest.raises(AllowanceOperationError, match="TARGET_MISMATCH"):
            ModelAllowanceOperations(operations.engine, parsed(value))
        value["target"]["database"] = "agent_app"
        value["target"]["schema_name"] = "absent_model_schema"
        with pytest.raises(AllowanceOperationError, match="TARGET_MISMATCH"):
            await ModelAllowanceOperations(operations.engine, parsed(value)).inspect()
        assert (await operations.inspect())["status"] == "not_provisioned"

    async def test_second_insert_failure_rolls_back_the_allowance(
        self,
        operations: ModelAllowanceOperations,
    ) -> None:
        async with operations.engine.begin() as connection:
            await connection.execute(
                text(
                    "ALTER TABLE agent_model_allowance_provisions "
                    "ADD CONSTRAINT fixture_reject CHECK(false) NOT VALID"
                )
            )
        with pytest.raises(IntegrityError):
            await operations.apply(operations.manifest.plan_sha256)
        assert (await operations.inspect())["status"] == "not_provisioned"

    async def test_expired_plan_cannot_create_but_existing_plan_can_be_read(
        self,
        operations: ModelAllowanceOperations,
    ) -> None:
        value = json.loads(operations.manifest.model_dump_json())
        value["expires_at"] = "2000-01-01T00:00:00.000Z"
        expired = parsed(value)
        with pytest.raises(AllowanceOperationError, match="PLAN_EXPIRED"):
            prepare_allowance(expired)
        with pytest.raises(AllowanceOperationError, match="PLAN_EXPIRED"):
            await ModelAllowanceOperations(operations.engine, expired).apply(expired.plan_sha256)
        value["expires_at"] = (
            (datetime.now(UTC) + timedelta(seconds=1))
            .isoformat(timespec="milliseconds")
            .replace("+00:00", "Z")
        )
        short = parsed(value)
        runner = ModelAllowanceOperations(operations.engine, short)
        await runner.apply(short.plan_sha256)
        await asyncio.sleep(1.1)
        replay = await runner.apply(short.plan_sha256)
        assert (
            replay["replayed"] is True
            and cast(dict[str, object], replay["snapshot"])["status"] == "expired"
        )

    async def test_revocation_stops_new_calls_and_preserves_inflight_receipt(
        self,
        operations: ModelAllowanceOperations,
    ) -> None:
        await operations.apply(operations.manifest.plan_sha256)
        started, release = asyncio.Event(), asyncio.Event()

        class PausedVendor(ArkFixture):
            async def handle(self, req: httpx.Request) -> httpx.Response:
                started.set()
                await release.wait()
                return await super().handle(req)

        vendor = PausedVendor()
        api, value = provider(operations.engine, vendor), request()
        pending = asyncio.create_task(api.generate(value))
        try:
            await asyncio.wait_for(started.wait(), 5)
            stopped = await operations.revoke(operations.manifest.plan_sha256, "synthetic-stop")
            assert stopped["replayed"] is False
        finally:
            release.set()
        result = await pending
        assert await api.generate(value) == result
        with pytest.raises(ModelAllowanceError, match="inactive"):
            await api.generate(request())
        assert (await operations.revoke(operations.manifest.plan_sha256, "synthetic-stop"))[
            "replayed"
        ] is True
        with pytest.raises(AllowanceOperationError, match="REVOCATION_CONFLICT"):
            await operations.revoke(operations.manifest.plan_sha256, "different-stop")
        assert (
            cast(
                dict[str, object],
                (await operations.apply(operations.manifest.plan_sha256))["snapshot"],
            )["status"]
            == "revoked"
        )
        assert len(vendor.posts) == 1

    async def test_manual_rows_are_visible_but_not_silently_adopted(
        self,
        operations: ModelAllowanceOperations,
    ) -> None:
        api = provider(operations.engine, ArkFixture())
        await provision(operations.engine, api)
        async with operations.engine.begin() as connection:
            await connection.execute(
                text("UPDATE agent_model_allowances SET expires_at=:expiry"),
                {"expiry": operations.manifest.expiration},
            )
        assert (await operations.inspect())["managed"] is False
        with pytest.raises(AllowanceOperationError, match="UNMANAGED"):
            await operations.apply(operations.manifest.plan_sha256)

    async def test_counter_corruption_and_missing_migration_are_not_reported_ready(
        self,
        operations: ModelAllowanceOperations,
    ) -> None:
        await operations.apply(operations.manifest.plan_sha256)
        async with operations.engine.begin() as connection:
            await connection.execute(text("UPDATE agent_model_allowances SET image_used=1"))
        with pytest.raises(AllowanceOperationError, match="LEDGER_INCONSISTENT"):
            await operations.inspect()
        async with operations.engine.begin() as connection:
            await connection.execute(text("DROP TABLE agent_model_allowance_provisions"))
        with pytest.raises(AllowanceOperationError, match="MIGRATION_REQUIRED"):
            await operations.inspect()

    async def test_actual_cli_apply_inspect_and_revoke_across_processes(
        self,
        operations: ModelAllowanceOperations,
        tmp_path: Path,
    ) -> None:
        file = tmp_path / "public-manifest.json"
        file.write_text(operations.manifest.model_dump_json(), encoding="utf-8")

        async def cli(action: str, *flags: str) -> dict[str, object]:
            process = await asyncio.create_subprocess_exec(
                sys.executable,
                "-B",
                "-m",
                "app.models.allowance_cli",
                action,
                "--manifest",
                str(file),
                *flags,
                cwd=Path(__file__).parents[1],
                env={
                    "SYSTEMROOT": os.environ.get("SYSTEMROOT", r"C:\Windows"),
                    "PYTHONDONTWRITEBYTECODE": "1",
                    "AGENT_MODEL_OPERATIONS_DATABASE_URL": TEST_URL,
                },
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            out, error = await asyncio.wait_for(process.communicate(), 15)
            assert process.returncode == 0, error.decode()
            assert "synthetic_only" not in out.decode() + error.decode()
            return cast(dict[str, object], json.loads(out))

        plan = await cli("prepare")
        flags = ("--expected-plan-sha256", str(plan["plan_sha256"]))
        assert (await cli("apply", *flags))["replayed"] is False
        assert (await cli("apply", *flags))["replayed"] is True
        assert cast(dict[str, object], (await cli("inspect"))["snapshot"])["managed"] is True
        assert (
            cast(
                dict[str, object],
                (await cli("revoke", *flags, "--revocation-ref", "synthetic-cli-stop"))["snapshot"],
            )["status"]
            == "revoked"
        )

    async def test_tampered_provision_is_rejected(
        self,
        operations: ModelAllowanceOperations,
    ) -> None:
        await operations.apply(operations.manifest.plan_sha256)
        async with operations.engine.begin() as connection:
            await connection.execute(
                text("""
                UPDATE agent_model_allowance_provisions
                SET manifest=jsonb_set(manifest,'{authorization_ref}','"changed-ref"')
            """)
            )
        with pytest.raises(AllowanceOperationError, match="PROVISION_CONFLICT"):
            await operations.inspect()
