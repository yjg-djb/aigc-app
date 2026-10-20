"""POST /tasks/card-thumbnail: a small JPEG of the exact bytes the App API already authorized."""

import base64
from hashlib import sha256
from io import BytesIO

import httpx
import pytest
from fastapi import FastAPI
from PIL import Image

from app.api import task_access
from app.api.routes import tasks
from app.config.settings import Settings

TOKEN = "synthetic-card-thumbnail-token-000000000000000000"
PATH = "/api/v1/tasks/card-thumbnail"


@pytest.fixture(autouse=True)
def configured_auth(monkeypatch: pytest.MonkeyPatch) -> None:
    settings = Settings(_env_file=None, environment="test", task_service_token=TOKEN)
    monkeypatch.setattr(task_access, "get_settings", lambda: settings)


def png(size: tuple[int, int]) -> bytes:
    out = BytesIO()
    Image.new("RGBA", size, (30, 90, 160, 255)).save(out, "PNG")
    return out.getvalue()


def headers(data: bytes, *, edge: str = "640", token: str | None = TOKEN) -> dict[str, str]:
    values = {
        "content-type": "image/png",
        "x-content-sha256": sha256(data).hexdigest(),
        "x-thumbnail-edge": edge,
    }
    return {**values, **({"authorization": f"Bearer {token}"} if token else {})}


async def post(data: bytes, request_headers: dict[str, str]) -> httpx.Response:
    app = FastAPI()
    app.include_router(tasks.router, prefix="/api/v1/tasks")
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        return await client.post(PATH, content=data, headers=request_headers)


async def test_a_card_is_a_small_jpeg_of_the_exact_bytes() -> None:
    # 2026-10-19: a 1.84 MB system model image kept its App card spinning.
    data = png((1200, 900))
    response = await post(data, headers(data))
    assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
    body = response.json()
    assert (
        body["policy"] == "card-thumbnail-v1" and body["sourceSha256"] == sha256(data).hexdigest()
    )
    jpeg = base64.b64decode(body["dataBase64"])
    assert body["byteLength"] == len(jpeg) < len(data) and jpeg[:3] == bytes([0xFF, 0xD8, 0xFF])
    with Image.open(BytesIO(jpeg)) as thumb:
        assert thumb.format == "JPEG" and thumb.size == (640, 480) == (
            body["width"],
            body["height"],
        )


async def test_refuses_bad_edges_changed_bytes_other_types_and_anonymous_callers() -> None:
    data = png((64, 48))
    for edge in ("", "1000", "64"):
        response = await post(data, headers(data, edge=edge))
        assert response.status_code == 400 and response.json() == {
            "detail": {"code": "IMAGE_THUMBNAIL_INPUT_INVALID"}
        }
    changed = headers(data)
    changed["x-content-sha256"] = "0" * 64
    response = await post(data, changed)
    assert response.status_code == 422 and response.json() == {
        "detail": {"code": "IMAGE_THUMBNAIL_CONTENT_INVALID"}
    }
    gif = {**headers(data), "content-type": "image/gif"}
    assert (await post(data, gif)).status_code == 415
    assert (await post(b"x" * 64, headers(b"x" * 64))).status_code == 422  # Not an image.
    assert (await post(data, headers(data, token=None))).status_code == 401
    assert (
        await post(data, headers(data, token="wrong-token-0000000000000000000000000000"))
    ).status_code in (401, 403)
