"""Bounded public operation plans. Parsing never reads settings, credentials, or a database."""

import json
import re
from datetime import UTC, datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.models.invocations import digest
from app.models.providers.ark_policy import ark_policy

Reference = Annotated[str, Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$")]
Identifier = Annotated[str, Field(pattern=r"^[a-z][a-z0-9_]{0,62}$")]


class AllowanceOperationError(Exception):
    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


class PublicRecord(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)


class AllowanceTarget(PublicRecord):
    hostname: str = Field(min_length=1, max_length=253)
    port: int = Field(ge=1, le=65535)
    database: Identifier
    role: Identifier
    schema_name: Identifier

    @field_validator("hostname")
    @classmethod
    def host(cls, value: str) -> str:
        if not re.fullmatch(r"[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?", value):
            raise ValueError("explicit database host required")
        return value

    @field_validator("schema_name")
    @classmethod
    def application_schema(cls, value: str) -> str:
        if value.startswith("pg_") or value == "information_schema":
            raise ValueError("application schema required")
        return value


class PublicArkConfiguration(PublicRecord):
    image_model: str = Field(min_length=1, max_length=200)
    vision_model: str = Field(min_length=1, max_length=200)
    reference_origins: tuple[Annotated[str, Field(max_length=1024)], ...] = Field(
        min_length=1, max_length=20
    )
    image_origins: tuple[Annotated[str, Field(max_length=1024)], ...] = Field(
        min_length=1, max_length=20
    )
    vision_max_output_tokens: int = Field(ge=1, le=4000)

    def policy(self, *, version: Literal[1, 2, 3, 4, 5, 6] = 3) -> dict[str, object]:
        return ark_policy(
            image_model=self.image_model,
            vision_model=self.vision_model,
            reference_origins=list(self.reference_origins),
            image_origins=list(self.image_origins),
            vision_max_output_tokens=self.vision_max_output_tokens,
            version=version,
        )

    @model_validator(mode="after")
    def valid_policy(self) -> "PublicArkConfiguration":
        self.policy()
        return self


class AllowanceManifest(PublicRecord):
    version: Literal[1, 2, 3, 4, 5, 6]
    deployment_ref: Reference
    authorization_ref: Reference
    allowance_id: Reference
    target: AllowanceTarget
    configuration: PublicArkConfiguration
    image_limit: int = Field(ge=0, le=10000)
    vision_limit: int = Field(ge=0, le=10000)
    expires_at: str

    @field_validator("version", mode="before")
    @classmethod
    def exact_version(cls, value: object) -> object:
        if type(value) is not int:
            raise ValueError("integer manifest version required")
        return value

    @field_validator("expires_at")
    @classmethod
    def expiry(cls, value: str) -> str:
        if not re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z", value):
            raise ValueError("canonical UTC expiry required")
        datetime.fromisoformat(value)
        return value

    @model_validator(mode="after")
    def nonempty(self) -> "AllowanceManifest":
        if self.image_limit + self.vision_limit == 0:
            raise ValueError("at least one explicit call required")
        return self

    @property
    def expiration(self) -> datetime:
        return datetime.fromisoformat(self.expires_at)

    @property
    def policy_sha256(self) -> str:
        return digest(self.configuration.policy(version=self.version))

    @property
    def plan_sha256(self) -> str:
        return digest(
            {"manifest": self.model_dump(mode="json"), "policy_sha256": self.policy_sha256}
        )


def parse_manifest(raw: bytes) -> AllowanceManifest:
    def pairs(values: list[tuple[str, object]]) -> dict[str, object]:
        result: dict[str, object] = {}
        for key, value in values:
            if key in result:
                raise ValueError("duplicate field")
            result[key] = value
        return result

    try:
        if not raw or len(raw) > 65536:
            raise ValueError("manifest size")
        json.loads(raw, object_pairs_hook=pairs)
        return AllowanceManifest.model_validate_json(raw)
    except (ValueError, RecursionError) as exc:
        raise AllowanceOperationError("MODEL_ALLOWANCE_MANIFEST_INVALID") from exc


def prepare_allowance(
    manifest: AllowanceManifest, now: datetime | None = None
) -> dict[str, object]:
    if manifest.expiration <= (now or datetime.now(UTC)):
        raise AllowanceOperationError("MODEL_ALLOWANCE_PLAN_EXPIRED")
    return {
        "version": 1,
        "operation": "prepare",
        "manifest": manifest.model_dump(mode="json"),
        "policy_sha256": manifest.policy_sha256,
        "plan_sha256": manifest.plan_sha256,
        "database_contacted": False,
        "vendor_contacted": False,
        "live_execution_authorized": False,
        "monetary_budget_enforced": False,
        "can_provision_new": manifest.version in (3, 4, 5, 6),
    }
