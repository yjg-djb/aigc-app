import base64
import struct
import zlib
from hashlib import sha256
from uuid import uuid4

import httpx
import pytest

from app.agents.base import AgentExecutionError
from app.agents.context import AgentContext
from app.agents.presentation import PresentationAgent
from app.image_generation.capture import ImageAssetCapture
from app.schemas.presentation import PresentationAgentOutput
from tests.test_presentation_agent import build_review_sequence_gateway


def png_bytes(name: str) -> bytes:
    """Distinct valid 2x2 PNG fixtures, generated without an image dependency."""

    def chunk(kind: bytes, value: bytes) -> bytes:
        return (
            struct.pack(">I", len(value))
            + kind
            + value
            + struct.pack(">I", zlib.crc32(kind + value))
        )

    color = sha256(name.encode()).digest()[:3]
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", 2, 2, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress((b"\x00" + color * 2) * 2))
        + chunk(b"IEND", b"")
    )


def context(*, scene_only: bool = False) -> AgentContext:
    return AgentContext(
        task_id=uuid4(),
        project_id=uuid4(),
        user_id=uuid4(),
        category="presentation",
        input={
            "design_asset": {"url": "https://assets.example/source.png"},
            "options": {
                "auto_select_outputs": False,
                "generate_model_display": not scene_only,
                "generate_scene": True,
                "generate_poster": False,
                "model_reference_url": "https://assets.example/model.png",
            },
        },
    )


async def test_every_display_review_uses_exact_captured_pixels() -> None:
    gateway, images, vision = build_review_sequence_gateway([])
    capture = ImageAssetCapture(
        ["https://assets.example"],
        transport=httpx.MockTransport(
            lambda request: httpx.Response(
                200, content=png_bytes(str(request.url)), headers={"content-type": "image/png"}
            )
        ),
    )
    execution = await PresentationAgent(gateway, asset_capture=capture).execute(context())
    output = PresentationAgentOutput.model_validate(execution.output)
    assert len(images.calls) == len(output.generated_assets) == len(vision.calls) == 2
    assert len({review.review_id for review in output.reviews}) == 2
    for asset, review, call in zip(
        output.generated_assets, output.reviews, vision.calls, strict=True
    ):
        data = png_bytes(asset.url)
        assert asset.url.startswith("https://")
        assert asset.content_sha256 == review.content_sha256 == sha256(data).hexdigest()
        assert asset.byte_length == len(data) and review.asset_id == asset.asset_id
        assert review.reference_sha256 == sha256(asset.url.encode()).hexdigest()
        assert base64.b64decode(str(call.parameters["image_url"]).split(",")[1]) == data


async def test_refinement_binds_only_the_final_candidate_pixels() -> None:
    gateway, images, vision = build_review_sequence_gateway([False, True])
    downloaded: list[bytes] = []

    def transport(_: httpx.Request) -> httpx.Response:
        data = png_bytes(str(len(downloaded)))
        downloaded.append(data)
        return httpx.Response(200, content=data, headers={"content-type": "image/png"})

    agent = PresentationAgent(
        gateway,
        asset_capture=ImageAssetCapture(
            ["https://assets.example"], transport=httpx.MockTransport(transport)
        ),
    )
    output = PresentationAgentOutput.model_validate(
        (await agent.execute(context(scene_only=True))).output
    )
    assert len(images.calls) == len(vision.calls) == len(downloaded) == 2
    assert output.generated_assets[0].content_sha256 == sha256(downloaded[-1]).hexdigest()
    assert output.reviews[0].content_sha256 == output.generated_assets[0].content_sha256
    assert output.reviews[0].auto_refine_count == 1


async def test_unavailable_pixels_never_become_successful_display_output() -> None:
    gateway, _, vision = build_review_sequence_gateway([])
    capture = ImageAssetCapture(
        ["https://assets.example"],
        transport=httpx.MockTransport(lambda _: httpx.Response(403)),
    )
    with pytest.raises(AgentExecutionError):
        await PresentationAgent(gateway, asset_capture=capture).execute(context())
    assert not vision.calls


async def test_legacy_uncaptured_output_does_not_claim_content_evidence() -> None:
    gateway, _, _ = build_review_sequence_gateway([])
    output = PresentationAgentOutput.model_validate(
        (await PresentationAgent(gateway).execute(context())).output
    )
    assert all(asset.content_sha256 is None for asset in output.generated_assets)
    assert all(review.content_sha256 is None for review in output.reviews)
