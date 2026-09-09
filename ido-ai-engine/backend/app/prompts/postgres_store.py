import asyncio
import json
from uuid import UUID

from pydantic import TypeAdapter
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.prompts.store import (
    PromptKeyConflictError,
    PromptNotFoundError,
    PromptStore,
)
from app.schemas.prompts import PromptDefinition, PromptVersion


class PostgresPromptStore(PromptStore):
    def __init__(self, session_factory: async_sessionmaker[AsyncSession]) -> None:
        self._session_factory = session_factory
        self._initialized = False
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
                        CREATE TABLE IF NOT EXISTS prompt_definitions (
                            id uuid PRIMARY KEY,
                            project_id uuid NULL,
                            prompt_key varchar(80) NOT NULL,
                            name varchar(160) NOT NULL,
                            description text NOT NULL DEFAULT '',
                            tags jsonb NOT NULL DEFAULT '[]'::jsonb,
                            active_version integer NULL,
                            created_at timestamptz NOT NULL,
                            updated_at timestamptz NOT NULL,
                            UNIQUE (project_id, prompt_key)
                        )
                        """
                    )
                )
                await session.execute(
                    text(
                        """
                        CREATE TABLE IF NOT EXISTS prompt_versions (
                            prompt_id uuid NOT NULL REFERENCES prompt_definitions(id)
                                ON DELETE CASCADE,
                            version integer NOT NULL,
                            template text NOT NULL,
                            variables jsonb NOT NULL DEFAULT '[]'::jsonb,
                            status varchar(20) NOT NULL,
                            change_note text NOT NULL DEFAULT '',
                            created_at timestamptz NOT NULL,
                            PRIMARY KEY (prompt_id, version)
                        )
                        """
                    )
                )
                await session.execute(
                    text(
                        """
                        CREATE UNIQUE INDEX IF NOT EXISTS uq_prompt_definitions_scope_key
                        ON prompt_definitions (
                            COALESCE(project_id, '00000000-0000-0000-0000-000000000000'::uuid),
                            prompt_key
                        )
                        """
                    )
                )
                await session.commit()
            self._initialized = True

    async def _insert_versions(
        self,
        session: AsyncSession,
        prompt_id: UUID,
        versions: list[PromptVersion],
    ) -> None:
        for version in versions:
            await session.execute(
                text(
                    """
                    INSERT INTO prompt_versions (
                        prompt_id, version, template, variables, status, change_note, created_at
                    ) VALUES (
                        :prompt_id, :version, :template, CAST(:variables AS jsonb),
                        :status, :change_note, :created_at
                    )
                    """
                ),
                {
                    "prompt_id": prompt_id,
                    "version": version.version,
                    "template": version.template,
                    "variables": json.dumps(version.variables, ensure_ascii=False),
                    "status": version.status.value,
                    "change_note": version.change_note,
                    "created_at": version.created_at,
                },
            )

    async def create(self, prompt: PromptDefinition) -> None:
        await self._initialize()
        try:
            async with self._session_factory() as session:
                await session.execute(
                    text(
                        """
                        INSERT INTO prompt_definitions (
                            id, project_id, prompt_key, name, description, tags,
                            active_version, created_at, updated_at
                        ) VALUES (
                            :id, :project_id, :key, :name, :description,
                            CAST(:tags AS jsonb), :active_version, :created_at, :updated_at
                        )
                        """
                    ),
                    {
                        "id": prompt.prompt_id,
                        "project_id": prompt.project_id,
                        "key": prompt.key,
                        "name": prompt.name,
                        "description": prompt.description,
                        "tags": json.dumps(prompt.tags, ensure_ascii=False),
                        "active_version": prompt.active_version,
                        "created_at": prompt.created_at,
                        "updated_at": prompt.updated_at,
                    },
                )
                await self._insert_versions(session, prompt.prompt_id, prompt.versions)
                await session.commit()
        except IntegrityError as exc:
            raise PromptKeyConflictError(f"Prompt key '{prompt.key}' already exists") from exc

    async def get(self, prompt_id: UUID) -> PromptDefinition:
        await self._initialize()
        async with self._session_factory() as session:
            definition_result = await session.execute(
                text(
                    """
                    SELECT id, project_id, prompt_key, name, description, tags,
                           active_version, created_at, updated_at
                    FROM prompt_definitions WHERE id = :id
                    """
                ),
                {"id": prompt_id},
            )
            definition = definition_result.mappings().one_or_none()
            if definition is None:
                raise PromptNotFoundError(f"Prompt '{prompt_id}' was not found")
            versions_result = await session.execute(
                text(
                    """
                    SELECT version, template, variables, status, change_note, created_at
                    FROM prompt_versions WHERE prompt_id = :prompt_id ORDER BY version
                    """
                ),
                {"prompt_id": prompt_id},
            )
            version_rows = versions_result.mappings().all()
        versions = [
            PromptVersion(
                version=row["version"],
                template=row["template"],
                variables=TypeAdapter(list[str]).validate_python(row["variables"]),
                status=row["status"],
                change_note=row["change_note"],
                created_at=row["created_at"],
            )
            for row in version_rows
        ]
        return PromptDefinition(
            prompt_id=definition["id"],
            project_id=definition["project_id"],
            key=definition["prompt_key"],
            name=definition["name"],
            description=definition["description"],
            tags=TypeAdapter(list[str]).validate_python(definition["tags"]),
            versions=versions,
            active_version=definition["active_version"],
            created_at=definition["created_at"],
            updated_at=definition["updated_at"],
        )

    async def save(self, prompt: PromptDefinition) -> None:
        await self._initialize()
        await self.get(prompt.prompt_id)
        async with self._session_factory() as session:
            await session.execute(
                text(
                    """
                    UPDATE prompt_definitions
                    SET name = :name, description = :description,
                        tags = CAST(:tags AS jsonb),
                        active_version = :active_version, updated_at = :updated_at
                    WHERE id = :id
                    """
                ),
                {
                    "id": prompt.prompt_id,
                    "name": prompt.name,
                    "description": prompt.description,
                    "tags": json.dumps(prompt.tags, ensure_ascii=False),
                    "active_version": prompt.active_version,
                    "updated_at": prompt.updated_at,
                },
            )
            await session.execute(
                text("DELETE FROM prompt_versions WHERE prompt_id = :prompt_id"),
                {"prompt_id": prompt.prompt_id},
            )
            await self._insert_versions(session, prompt.prompt_id, prompt.versions)
            await session.commit()
