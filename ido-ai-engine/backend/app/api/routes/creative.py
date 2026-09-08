from typing import Annotated

from fastapi import APIRouter, Depends

from app.schemas.creative import CreativeBriefRequest, CreativeBriefResponse
from app.services.creative import CreativeService
from app.services.dependencies import get_creative_service

router = APIRouter()
CreativeServiceDependency = Annotated[CreativeService, Depends(get_creative_service)]


@router.post("/briefs", response_model=CreativeBriefResponse)
async def create_creative_brief(
    request: CreativeBriefRequest,
    service: CreativeServiceDependency,
) -> CreativeBriefResponse:
    return await service.create_brief(request)
