from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status

from app.prompts.dependencies import get_prompt_manager
from app.prompts.manager import (
    PromptManager,
    PromptValidationError,
    PromptVersionNotFoundError,
)
from app.prompts.store import PromptKeyConflictError, PromptNotFoundError
from app.schemas.prompts import (
    CreatePromptRequest,
    CreatePromptVersionRequest,
    PromptDefinition,
    RenderedPrompt,
    RenderPromptRequest,
)

router = APIRouter()
PromptManagerDependency = Annotated[PromptManager, Depends(get_prompt_manager)]


def _prompt_http_error(exc: Exception) -> HTTPException:
    if isinstance(exc, PromptKeyConflictError):
        return HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc))
    if isinstance(exc, (PromptNotFoundError, PromptVersionNotFoundError)):
        return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc))
    return HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc))


@router.post("", response_model=PromptDefinition, status_code=status.HTTP_201_CREATED)
async def create_prompt(
    request: CreatePromptRequest,
    manager: PromptManagerDependency,
) -> PromptDefinition:
    try:
        return await manager.create(request)
    except (PromptKeyConflictError, PromptValidationError) as exc:
        raise _prompt_http_error(exc) from exc


@router.get("/{prompt_id}", response_model=PromptDefinition)
async def get_prompt(
    prompt_id: UUID,
    manager: PromptManagerDependency,
) -> PromptDefinition:
    try:
        return await manager.get(prompt_id)
    except PromptNotFoundError as exc:
        raise _prompt_http_error(exc) from exc


@router.post("/{prompt_id}/versions", response_model=PromptDefinition)
async def create_prompt_version(
    prompt_id: UUID,
    request: CreatePromptVersionRequest,
    manager: PromptManagerDependency,
) -> PromptDefinition:
    try:
        return await manager.add_version(prompt_id, request)
    except (PromptNotFoundError, PromptValidationError) as exc:
        raise _prompt_http_error(exc) from exc


@router.post("/{prompt_id}/versions/{version}/activate", response_model=PromptDefinition)
async def activate_prompt_version(
    prompt_id: UUID,
    version: int,
    manager: PromptManagerDependency,
) -> PromptDefinition:
    try:
        return await manager.activate(prompt_id, version)
    except (PromptNotFoundError, PromptVersionNotFoundError) as exc:
        raise _prompt_http_error(exc) from exc


@router.post("/{prompt_id}/render", response_model=RenderedPrompt)
async def render_prompt(
    prompt_id: UUID,
    request: RenderPromptRequest,
    manager: PromptManagerDependency,
) -> RenderedPrompt:
    try:
        return await manager.render(prompt_id, request)
    except (
        PromptNotFoundError,
        PromptValidationError,
        PromptVersionNotFoundError,
    ) as exc:
        raise _prompt_http_error(exc) from exc
