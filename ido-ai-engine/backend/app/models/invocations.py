"""Durable call-count allowances. A missing receipt never authorizes another POST."""

import json
import re
from dataclasses import dataclass
from hashlib import sha256
from typing import Literal
from uuid import UUID, uuid4

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.models.gateway import ModelGatewayError
from app.models.types import ModelRequest, ModelResponse


class ModelAllowanceError(ModelGatewayError):
    pass


def canonical(value: object) -> str:
    return json.dumps(
        value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False
    )


def digest(value: object) -> str:
    return sha256(canonical(value).encode()).hexdigest()


class InvocationIdentity(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    task_id: UUID
    user_id: UUID
    project_id: UUID
    capability: Literal["image", "vision"]
    asset_kind: Literal["design", "model_display", "scene", "poster"]
    generation_variant: str = Field(pattern=r"^(initial|refine-[12])$")
    asset_index: str = Field(pattern=r"^[0-3]$")

    @classmethod
    def from_request(cls, request: ModelRequest) -> "InvocationIdentity":
        fields = set(cls.model_fields) - {"capability"}
        try:
            return cls.model_validate(
                {
                    **{name: request.metadata[name] for name in fields},
                    "capability": request.capability.value,
                }
            )
        except (KeyError, ValueError) as exc:
            raise ModelAllowanceError("model invocation identity is missing or invalid") from exc


@dataclass(frozen=True)
class ModelClaim:
    invocation_sha256: str
    request_sha256: str
    token: UUID


class PostgresModelJournal:
    def __init__(self, sessions: async_sessionmaker[AsyncSession], allowance_id: str, *, operations_checksum: str | None = None, isolated: bool = False) -> None:
        if not 1 <= len(allowance_id) <= 100:
            raise ValueError("explicit model allowance id required")
        self._sessions = sessions
        self.allowance_id = allowance_id
        if operations_checksum is not None and not re.fullmatch(r"[0-9a-f]{64}", operations_checksum):
            raise ValueError("AI operations schema checksum is invalid")
        self.operations_checksum = operations_checksum
        self.isolated = isolated
        if isolated and operations_checksum is None:
            raise ValueError("the isolated runtime requires operations accounting")

    async def claim(
        self, identity: InvocationIdentity, request_sha256: str, policy_sha256: str
    ) -> ModelClaim | ModelResponse:
        key = digest(identity.model_dump(mode="json"))
        params = {"scope": self.allowance_id, "key": key}
        if self.isolated:
            token = uuid4()
            try:
                async with self._sessions() as session, session.begin():
                    result = (await session.execute(text("""
                        SELECT ido_agent_python.claim(:scope,:policy,:schema,:key,:body,:task,:actor,:project,:cap,:token)
                    """), {**params, "policy": policy_sha256, "schema": self.operations_checksum,
                           "body": request_sha256, "task": identity.task_id, "actor": identity.user_id,
                           "project": identity.project_id, "cap": identity.capability, "token": token})).scalar_one()
            except SQLAlchemyError:
                raise ModelAllowanceError("isolated model claim unavailable; no provider call") from None
            if result is None:
                return ModelClaim(key, request_sha256, token)
            if not isinstance(result, dict) or digest(result.get("receipt")) != result.get("digest"):
                raise ModelAllowanceError("model receipt integrity check failed")
            return ModelResponse.model_validate(result["receipt"])
        async with self._sessions() as session, session.begin():
            allowance = (
                (
                    await session.execute(
                        text("""
                SELECT *, expires_at > clock_timestamp() AS active
                FROM agent_model_allowances WHERE id=:scope FOR UPDATE
            """),
                        params,
                    )
                )
                .mappings()
                .one_or_none()
            )
            if allowance is None or allowance["policy_sha256"] != policy_sha256:
                raise ModelAllowanceError("model allowance is absent or policy differs")
            existing = (
                (
                    await session.execute(
                        text("""
                SELECT request_sha256, receipt, receipt_sha256 FROM agent_model_invocations
                WHERE allowance_id=:scope AND invocation_sha256=:key
            """),
                        params,
                    )
                )
                .mappings()
                .one_or_none()
            )
            if existing:
                if existing["request_sha256"] != request_sha256:
                    raise ModelAllowanceError("model invocation body differs")
                if existing["receipt"] is None:
                    raise ModelAllowanceError("model invocation outcome is unresolved; no retry")
                if digest(existing["receipt"]) != existing["receipt_sha256"]:
                    raise ModelAllowanceError("model receipt integrity check failed")
                return ModelResponse.model_validate(existing["receipt"])
            if allowance["revoked"] or (self.operations_checksum is None and not allowance["active"]):
                raise ModelAllowanceError("model allowance is inactive")
            unresolved = (
                await session.execute(
                    text("""
                SELECT 1 FROM agent_model_invocations WHERE allowance_id=:scope
                AND task_id=:task AND receipt IS NULL LIMIT 1
            """),
                    {**params, "task": identity.task_id},
                )
            ).scalar_one_or_none()
            if unresolved:
                raise ModelAllowanceError("task has an unresolved model call; no refinement")
            capability = identity.capability  # Validated Literal; never SQL from user input.
            if self.operations_checksum is not None:
                schema = (await session.execute(text("SELECT version,checksum FROM ai_operations.schema_version"))).all()
                if len(schema) != 1 or schema[0].version != 1 or schema[0].checksum != self.operations_checksum:
                    raise ModelAllowanceError("AI operations schema differs from configuration")
                try:
                    acquired = (await session.execute(
                        text("SELECT ai_operations.reserve(:capability,:scope,:policy,:key,:request)"),
                        {**params, "capability": capability, "policy": policy_sha256, "request": request_sha256},
                    )).scalar_one()
                except SQLAlchemyError:
                    raise ModelAllowanceError("AI operations budget unavailable; no provider call") from None
                if acquired is not True:
                    raise ModelAllowanceError("model operations reservation has no domain receipt; no retry")
            else:
                if allowance[f"{capability}_used"] >= allowance[f"{capability}_limit"]:
                    raise ModelAllowanceError("model call allowance exhausted")
                await session.execute(
                    text(f"""
                UPDATE agent_model_allowances SET {capability}_used={capability}_used+1
                WHERE id=:scope
            """),
                    params,
                )
            claim = ModelClaim(key, request_sha256, uuid4())
            await session.execute(
                text("""
                INSERT INTO agent_model_invocations (allowance_id, invocation_sha256, task_id,
                    user_id, project_id, capability, request_sha256, claim_token)
                VALUES (:scope, :key, :task, :user, :project, :capability, :request, :token)
            """),
                {
                    **params,
                    "task": identity.task_id,
                    "user": identity.user_id,
                    "project": identity.project_id,
                    "capability": capability,
                    "request": request_sha256,
                    "token": claim.token,
                },
            )
        # Transaction has committed before the caller can contact the provider.
        return claim

    async def complete(self, claim: ModelClaim, receipt: ModelResponse) -> None:
        payload = receipt.model_dump(mode="json")
        encoded = canonical(payload)
        if len(encoded.encode()) > 11_900_000:
            raise ModelAllowanceError("model receipt exceeds retention limit")
        async with self._sessions() as session, session.begin():
            if self.isolated:
                written = (await session.execute(text("""
                    SELECT ido_agent_python.complete(:scope,:key,:body,:token,CAST(:payload AS jsonb),:hash)
                """), {"scope": self.allowance_id, "key": claim.invocation_sha256, "body": claim.request_sha256,
                        "token": claim.token, "payload": encoded, "hash": digest(payload)})).scalar_one()
                if written is not True:
                    raise ModelAllowanceError("model receipt could not be committed")
                return
            written = (
                await session.execute(
                    text("""
                UPDATE agent_model_invocations SET receipt=CAST(:receipt AS jsonb),
                    receipt_sha256=:sha, completed_at=clock_timestamp()
                WHERE allowance_id=:scope AND invocation_sha256=:key
                    AND request_sha256=:request AND claim_token=:token AND receipt IS NULL
                RETURNING invocation_sha256
            """),
                    {
                        "scope": self.allowance_id,
                        "key": claim.invocation_sha256,
                        "request": claim.request_sha256,
                        "token": claim.token,
                        "receipt": encoded,
                        "sha": digest(payload),
                    },
                )
            ).scalar_one_or_none()
            if written is None:
                raise ModelAllowanceError("model receipt could not be committed")
