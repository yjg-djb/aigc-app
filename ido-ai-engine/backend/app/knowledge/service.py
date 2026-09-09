from uuid import UUID

from pydantic import TypeAdapter

from app.knowledge.store import KnowledgeStore
from app.models.gateway import ModelGateway
from app.models.types import ModelCapability, ModelRequest
from app.schemas.knowledge import (
    CreateKnowledgeRequest,
    KnowledgeItem,
    KnowledgeSearchHit,
    KnowledgeSearchRequest,
    KnowledgeSearchResponse,
    StoredKnowledge,
)


class EmbeddingService:
    def __init__(self, gateway: ModelGateway) -> None:
        self._gateway = gateway

    async def embed(self, text: str) -> list[float]:
        response = await self._gateway.generate(
            ModelRequest(capability=ModelCapability.EMBEDDING, prompt=text)
        )
        return TypeAdapter(list[float]).validate_python(response.output)


class KnowledgeService:
    def __init__(self, store: KnowledgeStore, embeddings: EmbeddingService) -> None:
        self._store = store
        self._embeddings = embeddings

    async def create(self, request: CreateKnowledgeRequest) -> KnowledgeItem:
        item = KnowledgeItem(**request.model_dump())
        embedding_text = "\n".join([item.title, item.content, " ".join(item.tags)])
        embedding = await self._embeddings.embed(embedding_text)
        await self._store.create(StoredKnowledge(item=item, embedding=embedding))
        return item.model_copy(deep=True)

    async def get(self, knowledge_id: UUID) -> KnowledgeItem:
        stored = await self._store.get(knowledge_id)
        return stored.item.model_copy(deep=True)

    async def search(self, request: KnowledgeSearchRequest) -> KnowledgeSearchResponse:
        embedding = await self._embeddings.embed(request.query)
        matches = await self._store.search(
            embedding,
            project_id=request.project_id,
            categories=request.categories,
            limit=request.limit,
        )
        hits = [
            KnowledgeSearchHit(item=stored.item, score=max(-1.0, min(1.0, score)))
            for stored, score in matches
        ]
        return KnowledgeSearchResponse(query=request.query, hits=hits)
