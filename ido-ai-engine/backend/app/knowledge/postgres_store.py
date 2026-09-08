import asyncio
import json
from uuid import UUID

from pydantic import JsonValue, TypeAdapter
from sqlalchemy import text
from sqlalchemy.engine import RowMapping
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.knowledge.store import KnowledgeNotFoundError, KnowledgeStore
from app.schemas.knowledge import (
    KnowledgeCategory,
    KnowledgeItem,
    StoredKnowledge,
)


class PostgresKnowledgeStore(KnowledgeStore):
    """PostgreSQL + pgvector knowledge repository initialized on first use."""

    def __init__(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        dimensions: int,
    ) -> None:
        self._session_factory = session_factory
        self._dimensions = dimensions
        self._initialized = False
        self._init_lock = asyncio.Lock()

    async def _initialize(self) -> None:
        if self._initialized:
            return
        async with self._init_lock:
            if self._initialized:
                return
            async with self._session_factory() as session:
                await session.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
                await session.execute(
                    text(
                        f"""
                        CREATE TABLE IF NOT EXISTS knowledge_items (
                            id uuid PRIMARY KEY,
                            project_id uuid NULL,
                            category varchar(40) NOT NULL,
                            title varchar(200) NOT NULL,
                            content text NOT NULL,
                            tags jsonb NOT NULL DEFAULT '[]'::jsonb,
                            metadata jsonb NOT NULL DEFAULT '{{}}'::jsonb,
                            version integer NOT NULL DEFAULT 1,
                            embedding vector({self._dimensions}) NOT NULL,
                            created_at timestamptz NOT NULL,
                            updated_at timestamptz NOT NULL
                        )
                        """
                    )
                )
                await session.execute(
                    text(
                        """
                        CREATE INDEX IF NOT EXISTS ix_knowledge_items_embedding_hnsw
                        ON knowledge_items USING hnsw (embedding vector_cosine_ops)
                        """
                    )
                )
                await session.commit()
            self._initialized = True

    def _vector(self, embedding: list[float]) -> str:
        if len(embedding) != self._dimensions:
            raise ValueError(
                f"Expected {self._dimensions} embedding dimensions, got {len(embedding)}"
            )
        return "[" + ",".join(f"{value:.12g}" for value in embedding) + "]"

    def _stored_from_row(self, row: RowMapping) -> StoredKnowledge:
        tags = TypeAdapter(list[str]).validate_python(row["tags"])
        metadata = TypeAdapter(dict[str, JsonValue]).validate_python(row["metadata"])
        embedding_text = str(row["embedding"]).strip("[]")
        embedding = [float(value) for value in embedding_text.split(",") if value]
        item = KnowledgeItem(
            knowledge_id=row["id"],
            project_id=row["project_id"],
            category=row["category"],
            title=row["title"],
            content=row["content"],
            tags=tags,
            metadata=metadata,
            version=row["version"],
            created_at=row["created_at"],
            updated_at=row["updated_at"],
        )
        return StoredKnowledge(item=item, embedding=embedding)

    async def create(self, knowledge: StoredKnowledge) -> None:
        await self._initialize()
        item = knowledge.item
        async with self._session_factory() as session:
            await session.execute(
                text(
                    """
                    INSERT INTO knowledge_items (
                        id, project_id, category, title, content, tags, metadata,
                        version, embedding, created_at, updated_at
                    ) VALUES (
                        :id, :project_id, :category, :title, :content,
                        CAST(:tags AS jsonb), CAST(:metadata AS jsonb), :version,
                        CAST(:embedding AS vector), :created_at, :updated_at
                    )
                    """
                ),
                {
                    "id": item.knowledge_id,
                    "project_id": item.project_id,
                    "category": item.category.value,
                    "title": item.title,
                    "content": item.content,
                    "tags": json.dumps(item.tags, ensure_ascii=False),
                    "metadata": json.dumps(item.metadata, ensure_ascii=False),
                    "version": item.version,
                    "embedding": self._vector(knowledge.embedding),
                    "created_at": item.created_at,
                    "updated_at": item.updated_at,
                },
            )
            await session.commit()

    async def get(self, knowledge_id: UUID) -> StoredKnowledge:
        await self._initialize()
        async with self._session_factory() as session:
            result = await session.execute(
                text(
                    """
                    SELECT id, project_id, category, title, content, tags, metadata,
                           version, embedding::text AS embedding, created_at, updated_at
                    FROM knowledge_items WHERE id = :id
                    """
                ),
                {"id": knowledge_id},
            )
            row = result.mappings().one_or_none()
        if row is None:
            raise KnowledgeNotFoundError(f"Knowledge item '{knowledge_id}' was not found")
        return self._stored_from_row(row)

    async def search(
        self,
        embedding: list[float],
        *,
        project_id: UUID | None,
        categories: list[KnowledgeCategory],
        limit: int,
    ) -> list[tuple[StoredKnowledge, float]]:
        await self._initialize()
        vector = self._vector(embedding)
        async with self._session_factory() as session:
            result = await session.execute(
                text(
                    """
                    SELECT id, project_id, category, title, content, tags, metadata,
                           version, embedding::text AS embedding, created_at, updated_at,
                           1 - (embedding <=> CAST(:embedding AS vector)) AS score
                    FROM knowledge_items
                    WHERE (
                        project_id IS NULL
                        OR project_id = CAST(:project_id AS uuid)
                    )
                    AND (
                        CAST(:categories AS jsonb) = '[]'::jsonb
                        OR category IN (
                            SELECT jsonb_array_elements_text(CAST(:categories AS jsonb))
                        )
                    )
                    ORDER BY embedding <=> CAST(:embedding AS vector)
                    LIMIT :limit
                    """
                ),
                {
                    "embedding": vector,
                    "project_id": str(project_id) if project_id else None,
                    "categories": json.dumps([category.value for category in categories]),
                    "limit": limit,
                },
            )
            rows = result.mappings().all()
        return [(self._stored_from_row(row), float(row["score"])) for row in rows]
