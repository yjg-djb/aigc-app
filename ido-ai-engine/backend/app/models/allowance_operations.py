"""Explicit operator transactions; never imported or executed during Agent startup."""

import re
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import datetime

from sqlalchemy import RowMapping, text
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from app.models.allowance_plan import AllowanceManifest, AllowanceOperationError, parse_manifest
from app.models.invocations import canonical


def check_target(engine: AsyncEngine, manifest: AllowanceManifest) -> None:
    target, url = manifest.target, engine.url
    if (
        url.drivername != "postgresql+asyncpg"
        or url.host != target.hostname
        or (url.port or 5432) != target.port
        or url.database != target.database
        or url.username != target.role
        or not url.password
        or set(url.query) - {"ssl"}
        or (url.query and url.query.get("ssl") not in {"require", "verify-full"})
    ):
        raise AllowanceOperationError("MODEL_ALLOWANCE_TARGET_MISMATCH")


class ModelAllowanceOperations:
    def __init__(self, engine: AsyncEngine, manifest: AllowanceManifest) -> None:
        check_target(engine, manifest)
        self.engine = engine
        self.manifest = manifest

    @asynccontextmanager
    async def _transaction(self, *, write: bool) -> AsyncIterator[AsyncSession]:
        async with AsyncSession(self.engine) as session, session.begin():
            if not write:
                await session.execute(text("SET TRANSACTION READ ONLY"))
            await session.execute(text("SET LOCAL statement_timeout='5000ms'"))
            await session.execute(text("SET LOCAL lock_timeout='5000ms'"))
            # Validated identifier, quoted; a missing schema must never fall back to public.
            schema = self.manifest.target.schema_name
            await session.execute(text(f'SET LOCAL search_path TO "{schema}"'))
            target = self.manifest.target
            actual = (
                await session.execute(
                    text("SELECT current_database(), current_user, current_schema()")
                )
            ).one()
            if tuple(actual) != (target.database, target.role, target.schema_name):
                raise AllowanceOperationError("MODEL_ALLOWANCE_TARGET_MISMATCH")
            tables = (
                await session.execute(
                    text("""
                    SELECT to_regclass('agent_model_allowances'),
                           to_regclass('agent_model_invocations'),
                           to_regclass('agent_model_allowance_provisions')
                """)
                )
            ).one()
            if any(table is None for table in tables):
                raise AllowanceOperationError("MODEL_ALLOWANCE_MIGRATION_REQUIRED")
            if write:
                await session.execute(
                    text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"),
                    {"key": f"model-allowance:{schema}:{self.manifest.allowance_id}"},
                )
            yield session

    def _expected(self, expected_plan_sha256: str) -> None:
        if expected_plan_sha256 != self.manifest.plan_sha256:
            raise AllowanceOperationError("MODEL_ALLOWANCE_PLAN_MISMATCH")

    async def _row(self, session: AsyncSession) -> RowMapping | None:
        return (
            (
                await session.execute(
                    text("SELECT * FROM agent_model_allowances WHERE id=:id FOR UPDATE"),
                    {"id": self.manifest.allowance_id},
                )
            )
            .mappings()
            .one_or_none()
        )

    def _same_allowance(self, row: RowMapping) -> None:
        expected = self.manifest
        if (
            row["policy_sha256"] != expected.policy_sha256
            or row["image_limit"] != expected.image_limit
            or row["vision_limit"] != expected.vision_limit
            or row["expires_at"] != expected.expiration
        ):
            raise AllowanceOperationError("MODEL_ALLOWANCE_EXISTING_CONFLICT")

    async def _provision(self, session: AsyncSession) -> RowMapping | None:
        return (
            (
                await session.execute(
                    text("SELECT * FROM agent_model_allowance_provisions WHERE allowance_id=:id"),
                    {"id": self.manifest.allowance_id},
                )
            )
            .mappings()
            .one_or_none()
        )

    def _same_provision(self, row: RowMapping | None) -> None:
        if row is None:
            raise AllowanceOperationError("MODEL_ALLOWANCE_UNMANAGED")
        stored = parse_manifest(canonical(row["manifest"]).encode())
        if (
            stored.plan_sha256 != row["plan_sha256"]
            or stored.plan_sha256 != self.manifest.plan_sha256
        ):
            raise AllowanceOperationError("MODEL_ALLOWANCE_PROVISION_CONFLICT")

    async def apply(self, expected_plan_sha256: str) -> dict[str, object]:
        self._expected(expected_plan_sha256)
        async with self._transaction(write=True) as session:
            existing = await self._row(session)
            if existing is not None:
                self._same_allowance(existing)
                self._same_provision(await self._provision(session))
                replayed = True
            else:
                if self.manifest.version not in (3, 4, 5, 6):
                    raise AllowanceOperationError("MODEL_ALLOWANCE_POLICY_RETIRED")
                now: datetime = (
                    await session.execute(text("SELECT clock_timestamp()"))
                ).scalar_one()
                if self.manifest.expiration <= now:
                    raise AllowanceOperationError("MODEL_ALLOWANCE_PLAN_EXPIRED")
                manifest = self.manifest
                await session.execute(
                    text("""
                        INSERT INTO agent_model_allowances
                            (id,policy_sha256,image_limit,vision_limit,expires_at)
                        VALUES (:id,:policy,:images,:visions,:expiry)
                    """),
                    {
                        "id": manifest.allowance_id,
                        "policy": manifest.policy_sha256,
                        "images": manifest.image_limit,
                        "visions": manifest.vision_limit,
                        "expiry": manifest.expiration,
                    },
                )
                await session.execute(
                    text("""
                        INSERT INTO agent_model_allowance_provisions
                            (allowance_id,plan_sha256,manifest)
                        VALUES (:id,:sha,CAST(:manifest AS jsonb))
                    """),
                    {
                        "id": manifest.allowance_id,
                        "sha": manifest.plan_sha256,
                        "manifest": canonical(manifest.model_dump(mode="json")),
                    },
                )
                replayed = False
            snapshot = await self._snapshot(session)
        # Return only after commit. A lost CLI receipt can repeat this exact plan safely.
        return {"operation": "apply", "replayed": replayed, "snapshot": snapshot}

    async def inspect(self) -> dict[str, object]:
        async with self._transaction(write=False) as session:
            return await self._snapshot(session)

    async def revoke(self, expected_plan_sha256: str, revocation_ref: str) -> dict[str, object]:
        self._expected(expected_plan_sha256)
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,99}", revocation_ref):
            raise AllowanceOperationError("MODEL_ALLOWANCE_REVOCATION_INVALID")
        async with self._transaction(write=True) as session:
            row = await self._row(session)
            if row is None:
                raise AllowanceOperationError("MODEL_ALLOWANCE_NOT_FOUND")
            self._same_allowance(row)
            provision = await self._provision(session)
            self._same_provision(provision)
            assert provision is not None
            if provision["revocation_ref"] is not None:
                if provision["revocation_ref"] != revocation_ref or not row["revoked"]:
                    raise AllowanceOperationError("MODEL_ALLOWANCE_REVOCATION_CONFLICT")
                replayed = True
            else:
                await session.execute(
                    text("UPDATE agent_model_allowances SET revoked=true WHERE id=:id"),
                    {"id": self.manifest.allowance_id},
                )
                await session.execute(
                    text("""
                        UPDATE agent_model_allowance_provisions
                        SET revoked_at=clock_timestamp(),revocation_ref=:ref WHERE allowance_id=:id
                    """),
                    {"id": self.manifest.allowance_id, "ref": revocation_ref},
                )
                replayed = False
            snapshot = await self._snapshot(session)
        return {"operation": "revoke", "replayed": replayed, "snapshot": snapshot}

    async def _snapshot(self, session: AsyncSession) -> dict[str, object]:
        row = (
            (
                await session.execute(
                    text("""
                        SELECT a.*,a.expires_at > clock_timestamp() AS active,
                            p.plan_sha256,p.manifest,p.revocation_ref,
                            (SELECT count(*) FROM agent_model_invocations i
                             WHERE i.allowance_id=a.id AND capability='image') AS image_calls,
                            (SELECT count(*) FROM agent_model_invocations i
                             WHERE i.allowance_id=a.id AND capability='vision') AS vision_calls,
                            (SELECT count(*) FROM agent_model_invocations i
                             WHERE i.allowance_id=a.id
                             AND capability='image' AND receipt IS NULL) AS image_unresolved,
                            (SELECT count(*) FROM agent_model_invocations i
                             WHERE i.allowance_id=a.id
                             AND capability='vision' AND receipt IS NULL) AS vision_unresolved
                        FROM agent_model_allowances a
                        LEFT JOIN agent_model_allowance_provisions p ON p.allowance_id=a.id
                        WHERE a.id=:id
                    """),
                    {"id": self.manifest.allowance_id},
                )
            )
            .mappings()
            .one_or_none()
        )
        if row is None:
            return {"allowance_id": self.manifest.allowance_id, "status": "not_provisioned"}
        self._same_allowance(row)
        if row["plan_sha256"] is not None:
            self._same_provision(row)
        if row["revocation_ref"] is not None and not row["revoked"]:
            raise AllowanceOperationError("MODEL_ALLOWANCE_LEDGER_INCONSISTENT")
        counters: dict[str, object] = {}
        for capability in ("image", "vision"):
            used, limit = int(row[f"{capability}_used"]), int(row[f"{capability}_limit"])
            calls, unresolved = (
                int(row[f"{capability}_calls"]),
                int(row[f"{capability}_unresolved"]),
            )
            if calls != used or not 0 <= unresolved <= calls:
                raise AllowanceOperationError("MODEL_ALLOWANCE_LEDGER_INCONSISTENT")
            counters[capability] = {
                "limit": limit,
                "used": used,
                "remaining": limit - used,
                "completed": calls - unresolved,
                "unresolved": unresolved,
                "allows_new_calls": bool(row["active"] and not row["revoked"] and used < limit),
            }
        return {
            "allowance_id": self.manifest.allowance_id,
            "policy_sha256": row["policy_sha256"],
            "plan_sha256": row["plan_sha256"],
            "managed": row["plan_sha256"] is not None,
            "status": "revoked" if row["revoked"] else "active" if row["active"] else "expired",
            "expires_at": self.manifest.expires_at,
            "revocation_ref": row["revocation_ref"],
            "calls": counters,
            "monetary_budget_enforced": False,
        }
