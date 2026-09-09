from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status

from app.knowledge.dependencies import get_knowledge_service
from app.knowledge.service import KnowledgeService
from app.knowledge.store import KnowledgeNotFoundError
from app.schemas.knowledge import (
    CreateKnowledgeRequest,
    KnowledgeItem,
    KnowledgeSearchRequest,
    KnowledgeSearchResponse,
)

router = APIRouter()
KnowledgeServiceDependency = Annotated[KnowledgeService, Depends(get_knowledge_service)]


@router.post("/items", response_model=KnowledgeItem, status_code=status.HTTP_201_CREATED)
async def create_knowledge_item(
    request: CreateKnowledgeRequest,
    service: KnowledgeServiceDependency,
) -> KnowledgeItem:
    return await service.create(request)


@router.get("/items/{knowledge_id}", response_model=KnowledgeItem)
async def get_knowledge_item(
    knowledge_id: UUID,
    service: KnowledgeServiceDependency,
) -> KnowledgeItem:
    try:
        return await service.get(knowledge_id)
    except KnowledgeNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Knowledge item not found"
        ) from exc


@router.post("/search", response_model=KnowledgeSearchResponse)
async def search_knowledge(
    request: KnowledgeSearchRequest,
    service: KnowledgeServiceDependency,
) -> KnowledgeSearchResponse:
    return await service.search(request)
