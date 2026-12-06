import asyncio
import json
from abc import ABC, abstractmethod
from datetime import UTC, datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.schemas.creative import (
    CreativeAgentInput,
    CreativeAgentOutput,
    CreativeUserProfile,
)


class CreativeProfileRecord(BaseModel):
    """Internal, non-sensitive evidence used to adapt the agent silently."""

    model_config = ConfigDict(extra="forbid")

    user_id: UUID
    profile: CreativeUserProfile = Field(default_factory=CreativeUserProfile)
    creation_count: int = Field(default=0, ge=0)
    revision_count: int = Field(default=0, ge=0)
    updated_at: datetime = Field(default_factory=lambda: datetime.now(UTC))


class CreativeProfileStore(ABC):
    @abstractmethod
    async def get(self, user_id: UUID) -> CreativeProfileRecord | None:
        """Return the current profile, or None for a new user."""

    @abstractmethod
    async def save(self, record: CreativeProfileRecord) -> None:
        """Upsert one creative profile."""


class InMemoryCreativeProfileStore(CreativeProfileStore):
    def __init__(self) -> None:
        self._records: dict[UUID, CreativeProfileRecord] = {}
        self._lock = asyncio.Lock()

    async def get(self, user_id: UUID) -> CreativeProfileRecord | None:
        async with self._lock:
            record = self._records.get(user_id)
            return record.model_copy(deep=True) if record else None

    async def save(self, record: CreativeProfileRecord) -> None:
        async with self._lock:
            self._records[record.user_id] = record.model_copy(deep=True)


class PostgresCreativeProfileStore(CreativeProfileStore):
    """Durable APP profile storage. The table is also provided as a migration."""

    def __init__(self, session_factory: async_sessionmaker[AsyncSession], *, migrated: bool = False) -> None:
        self._session_factory = session_factory
        self._initialized = migrated
        self._init_lock = asyncio.Lock()

    async def _initialize(self) -> None:
        if self._initialized:
            return
        async with self._init_lock:
            if self._initialized:
                return
            async with self._session_factory() as session:
                await session.execute(
                    text(
                        """
                        CREATE TABLE IF NOT EXISTS creative_user_profiles (
                            user_id uuid PRIMARY KEY,
                            profile jsonb NOT NULL DEFAULT '{}'::jsonb,
                            creation_count integer NOT NULL DEFAULT 0,
                            revision_count integer NOT NULL DEFAULT 0,
                            updated_at timestamptz NOT NULL
                        )
                        """
                    )
                )
                await session.commit()
            self._initialized = True

    async def get(self, user_id: UUID) -> CreativeProfileRecord | None:
        await self._initialize()
        async with self._session_factory() as session:
            result = await session.execute(
                text(
                    """
                    SELECT user_id, profile, creation_count, revision_count, updated_at
                    FROM creative_user_profiles WHERE user_id = :user_id
                    """
                ),
                {"user_id": user_id},
            )
            row = result.mappings().one_or_none()
        return CreativeProfileRecord.model_validate(row) if row else None

    async def save(self, record: CreativeProfileRecord) -> None:
        await self._initialize()
        async with self._session_factory() as session:
            await session.execute(
                text(
                    """
                    INSERT INTO creative_user_profiles (
                        user_id, profile, creation_count, revision_count, updated_at
                    ) VALUES (
                        :user_id, CAST(:profile AS jsonb), :creation_count,
                        :revision_count, :updated_at
                    )
                    ON CONFLICT (user_id) DO UPDATE SET
                        profile = EXCLUDED.profile,
                        creation_count = EXCLUDED.creation_count,
                        revision_count = EXCLUDED.revision_count,
                        updated_at = EXCLUDED.updated_at
                    """
                ),
                {
                    "user_id": record.user_id,
                    "profile": json.dumps(record.profile.model_dump(mode="json")),
                    "creation_count": record.creation_count,
                    "revision_count": record.revision_count,
                    "updated_at": record.updated_at,
                },
            )
            await session.commit()


def _unique(values: list[str], limit: int) -> list[str]:
    return list(dict.fromkeys(value.strip() for value in values if value.strip()))[:limit]


class CreativeProfileService:
    """Loads explicit preferences and learns only from user-owned signals."""

    def __init__(self, store: CreativeProfileStore) -> None:
        self._store = store

    async def get_record(self, user_id: UUID) -> CreativeProfileRecord:
        return await self._store.get(user_id) or CreativeProfileRecord(user_id=user_id)

    async def prepare_input(
        self, user_id: UUID, creative_input: CreativeAgentInput
    ) -> CreativeAgentInput:
        record = await self.get_record(user_id)
        stored = record.profile
        incoming = creative_input.profile
        has_explicit_profile = bool(
            incoming.confidence
            or incoming.preferred_styles
            or incoming.preferred_colors
            or incoming.accepted_elements
            or incoming.rejected_elements
            or incoming.collaboration_tendency != "balanced"
            or incoming.design_literacy
            or incoming.decision_tolerance != "low"
        )
        profile = stored
        if has_explicit_profile:
            profile = stored.model_copy(
                update={
                    "collaboration_tendency": incoming.collaboration_tendency,
                    "design_literacy": max(stored.design_literacy, incoming.design_literacy),
                    "decision_tolerance": incoming.decision_tolerance,
                    "preferred_styles": _unique(
                        [*incoming.preferred_styles, *stored.preferred_styles], 20
                    ),
                    "preferred_colors": _unique(
                        [*incoming.preferred_colors, *stored.preferred_colors], 20
                    ),
                    "accepted_elements": _unique(
                        [*incoming.accepted_elements, *stored.accepted_elements], 30
                    ),
                    "rejected_elements": _unique(
                        [*incoming.rejected_elements, *stored.rejected_elements], 30
                    ),
                    "confidence": max(stored.confidence, incoming.confidence),
                }
            )
        signals = creative_input.session_signals.model_copy(
            update={
                "prior_revision_count": max(
                    creative_input.session_signals.prior_revision_count,
                    record.revision_count,
                ),
                "requests_preservation": (
                    creative_input.session_signals.requests_preservation
                    or creative_input.revision_instruction is not None
                ),
            }
        )
        return creative_input.model_copy(
            update={"profile": profile, "session_signals": signals}, deep=True
        )

    async def learn(
        self,
        user_id: UUID,
        creative_input: CreativeAgentInput,
        output: CreativeAgentOutput,
    ) -> CreativeProfileRecord:
        record = await self.get_record(user_id)
        profile = creative_input.profile
        explicit = creative_input.preferences
        is_revision = creative_input.revision_instruction is not None
        instruction = (creative_input.revision_instruction or "").casefold()
        revision_styles: list[str] = []
        if any(token in instruction for token in ("更高级", "高级一点")):
            revision_styles.append("高级克制")
        if any(token in instruction for token in ("更简洁", "简单一点", "简洁一点")):
            revision_styles.append("极简")
        if any(token in instruction for token in ("更有力量", "力量感")):
            revision_styles.append("力量感")
        revision_colors = (
            output.revision_patch.palette
            if is_revision and output.revision_patch is not None
            else []
        )
        rejected = [
            *profile.rejected_elements,
            *output.design_spec.must_avoid,
        ]
        collaboration = profile.collaboration_tendency
        if output.interaction_policy.strategy == "precision_execution":
            collaboration = "direct"
        elif record.creation_count == 0 and not is_revision and len(creative_input.text) <= 40:
            collaboration = "delegate"
        elif is_revision and collaboration != "direct":
            collaboration = "balanced"
        profile = profile.model_copy(
            update={
                "collaboration_tendency": collaboration,
                "design_literacy": max(
                    profile.design_literacy,
                    0.8 if creative_input.session_signals.uses_professional_terms else 0.0,
                ),
                "preferred_styles": _unique(
                    [*explicit.styles, *revision_styles, *profile.preferred_styles], 20
                ),
                "preferred_colors": _unique(
                    [*explicit.colors, *revision_colors, *profile.preferred_colors], 20
                ),
                "accepted_elements": _unique([*explicit.elements, *profile.accepted_elements], 30),
                "rejected_elements": _unique(rejected, 30),
                "confidence": min(
                    1.0,
                    max(profile.confidence, 0.2) + (0.08 if is_revision else 0.12),
                ),
            }
        )
        learned = record.model_copy(
            update={
                "profile": profile,
                "creation_count": record.creation_count + (0 if is_revision else 1),
                "revision_count": record.revision_count + (1 if is_revision else 0),
                "updated_at": datetime.now(UTC),
            }
        )
        await self._store.save(learned)
        return learned
