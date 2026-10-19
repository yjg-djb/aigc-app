"""Internal image validation and card thumbnails: no URL fetch, source rewrite or durable write."""

import base64
import re
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from starlette.requests import ClientDisconnect

from app.api import task_access
from app.config.settings import get_settings
from app.image_generation.validation import CARD_THUMBNAIL_EDGES, CARD_THUMBNAIL_POLICY
from app.image_generation.validation_owner import (
    MAX_VALIDATION_BYTES,
    VALIDATION_CONTENT_TYPES,
    ImageValidationDisconnected,
    ImageValidationFailure,
    ImageValidationOwner,
)


def require_validation_service(request: Request) -> None:
    # The general task dependency permits unconfigured local memory mode. This
    # bounded CPU endpoint always requires the existing configured credential.
    if get_settings().task_service_token is None:
        raise HTTPException(503, {"code": "IMAGE_VALIDATION_AUTH_UNAVAILABLE"})
    authorization = request.headers.getlist("authorization")
    if len(authorization) != 1:
        raise HTTPException(401, {"code": "IMAGE_VALIDATION_AUTH_REQUIRED"})
    try:
        task_access.require_task_service(authorization[0])
    except HTTPException as exc:
        code = (
            "IMAGE_VALIDATION_AUTH_REQUIRED"
            if exc.status_code == 401
            else "IMAGE_VALIDATION_AUTH_UNAVAILABLE"
        )
        raise HTTPException(exc.status_code, {"code": code}) from None


class ImageValidationResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    policy: Literal["decoded-still-v1"]
    sha256: str
    byte_length: int = Field(alias="byteLength", ge=16, le=MAX_VALIDATION_BYTES)
    content_type: Literal["image/png", "image/jpeg", "image/webp"] = Field(alias="contentType")
    width: int = Field(ge=1)
    height: int = Field(ge=1)
    frames: Literal[1]


class CardThumbnailResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    policy: Literal["card-thumbnail-v1"]
    source_sha256: str = Field(alias="sourceSha256")
    content_type: Literal["image/jpeg"] = Field(alias="contentType")
    width: int = Field(ge=1, le=800)
    height: int = Field(ge=1, le=800)
    byte_length: int = Field(alias="byteLength", ge=16, le=400_000)
    data_base64: str = Field(alias="dataBase64")


router = APIRouter(dependencies=[Depends(require_validation_service)])


def _binary_input(request: Request) -> tuple[str, int, str]:
    def header(name: str) -> str:
        values = request.headers.getlist(name)
        if len(values) != 1:
            raise HTTPException(400, {"code": "IMAGE_VALIDATION_INPUT_INVALID"})
        return values[0]

    if request.query_params or request.headers.getlist("content-encoding"):
        raise HTTPException(400, {"code": "IMAGE_VALIDATION_INPUT_INVALID"})
    content_type = header("content-type")
    if content_type not in VALIDATION_CONTENT_TYPES:
        raise HTTPException(415, {"code": "IMAGE_VALIDATION_MEDIA_TYPE_UNSUPPORTED"})
    declared = header("content-length")
    digest = header("x-content-sha256")
    if (
        re.fullmatch(r"[1-9][0-9]{0,7}", declared) is None
        or re.fullmatch(r"[a-f0-9]{64}", digest) is None
    ):
        raise HTTPException(400, {"code": "IMAGE_VALIDATION_INPUT_INVALID"})
    size = int(declared)
    if size > MAX_VALIDATION_BYTES:
        raise HTTPException(413, {"code": "IMAGE_VALIDATION_TOO_LARGE"})
    if size < 16:
        raise HTTPException(400, {"code": "IMAGE_VALIDATION_INPUT_INVALID"})
    return content_type, size, digest


@router.post("/image-thumbnail", response_model=CardThumbnailResponse)
async def card_thumbnail(request: Request, response: Response) -> CardThumbnailResponse:
    """A small JPEG of an image the App API already authorized, for list cards only."""
    response.headers["Cache-Control"] = "no-store"
    content_type, size, digest = _binary_input(request)
    edges = request.headers.getlist("x-thumbnail-edge")
    if len(edges) != 1 or not edges[0].isdigit() or int(edges[0]) not in CARD_THUMBNAIL_EDGES:
        raise HTTPException(400, {"code": "IMAGE_VALIDATION_INPUT_INVALID"})
    owner = getattr(request.app.state, "image_validation_owner", None)
    if not isinstance(owner, ImageValidationOwner):
        raise HTTPException(503, {"code": "IMAGE_VALIDATION_UNAVAILABLE"})

    async def wait_disconnected() -> None:
        message = await request.receive()
        if message["type"] != "http.disconnect":
            raise ImageValidationFailure("IMAGE_VALIDATION_INPUT_INVALID", 400)

    try:
        data, width, height = await owner.thumbnail(
            request.stream(),
            content_type=content_type,
            byte_length=size,
            expected_sha256=digest,
            edge=int(edges[0]),
            disconnected=request.is_disconnected,
            wait_disconnected=wait_disconnected,
        )
    except ImageValidationFailure as exc:
        raise HTTPException(exc.status, {"code": exc.code}) from None
    except (ClientDisconnect, ImageValidationDisconnected):
        raise HTTPException(499, {"code": "IMAGE_VALIDATION_DISCONNECTED"}) from None
    except Exception:
        raise HTTPException(503, {"code": "IMAGE_VALIDATION_UNAVAILABLE"}) from None
    if len(data) > 400_000:
        raise HTTPException(422, {"code": "IMAGE_VALIDATION_CONTENT_INVALID"})
    return CardThumbnailResponse.model_validate(
        {
            "policy": CARD_THUMBNAIL_POLICY,
            "sourceSha256": digest,
            "contentType": "image/jpeg",
            "width": width,
            "height": height,
            "byteLength": len(data),
            "dataBase64": base64.b64encode(data).decode("ascii"),
        }
    )


@router.post("/image-validation", response_model=ImageValidationResponse)
async def validate_image(request: Request, response: Response) -> ImageValidationResponse:
    response.headers["Cache-Control"] = "no-store"

    def header(name: str) -> str:
        values = request.headers.getlist(name)
        if len(values) != 1:
            raise HTTPException(400, {"code": "IMAGE_VALIDATION_INPUT_INVALID"})
        return values[0]

    if request.query_params or request.headers.getlist("content-encoding"):
        raise HTTPException(400, {"code": "IMAGE_VALIDATION_INPUT_INVALID"})
    content_type = header("content-type")
    if content_type not in VALIDATION_CONTENT_TYPES:
        raise HTTPException(415, {"code": "IMAGE_VALIDATION_MEDIA_TYPE_UNSUPPORTED"})
    declared = header("content-length")
    digest = header("x-content-sha256")
    if (
        re.fullmatch(r"[1-9][0-9]{0,7}", declared) is None
        or re.fullmatch(r"[a-f0-9]{64}", digest) is None
    ):
        raise HTTPException(400, {"code": "IMAGE_VALIDATION_INPUT_INVALID"})
    size = int(declared)
    if size > MAX_VALIDATION_BYTES:
        raise HTTPException(413, {"code": "IMAGE_VALIDATION_TOO_LARGE"})
    if size < 16:
        raise HTTPException(400, {"code": "IMAGE_VALIDATION_INPUT_INVALID"})
    owner = getattr(request.app.state, "image_validation_owner", None)
    if not isinstance(owner, ImageValidationOwner):
        raise HTTPException(503, {"code": "IMAGE_VALIDATION_UNAVAILABLE"})

    async def wait_disconnected() -> None:
        # The full request body is consumed before this monitor starts. ASGI's
        # next event is the disconnect notification; no polling thread is used.
        message = await request.receive()
        if message["type"] != "http.disconnect":
            raise ImageValidationFailure("IMAGE_VALIDATION_INPUT_INVALID", 400)

    try:
        result = await owner.validate(
            request.stream(),
            content_type=content_type,
            byte_length=size,
            expected_sha256=digest,
            disconnected=request.is_disconnected,
            wait_disconnected=wait_disconnected,
        )
    except ImageValidationFailure as exc:
        raise HTTPException(exc.status, {"code": exc.code}) from None
    except (ClientDisconnect, ImageValidationDisconnected):
        raise HTTPException(499, {"code": "IMAGE_VALIDATION_DISCONNECTED"}) from None
    except Exception:
        raise HTTPException(503, {"code": "IMAGE_VALIDATION_UNAVAILABLE"}) from None
    return ImageValidationResponse.model_validate(
        {
            "policy": result.policy,
            "sha256": result.sha256,
            "byteLength": result.byte_length,
            "contentType": result.content_type,
            "width": result.width,
            "height": result.height,
            "frames": result.frames,
        }
    )
