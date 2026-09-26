import base64
from hashlib import sha256
from uuid import uuid4

import httpx
import pytest

from app.agents.base import AgentExecutionError
from app.agents.context import AgentContext
from app.agents.presentation import PresentationAgent
from app.image_generation.capture import ImageAssetCapture
from app.schemas.presentation import PresentationAgentOutput
from tests.image_fixtures import generated_png_bytes
from tests.test_presentation_agent import build_review_sequence_gateway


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


def reference_capture() -> ImageAssetCapture:
    return ImageAssetCapture(
        ["https://assets.example"],
        transport=httpx.MockTransport(
            lambda request: httpx.Response(
                200,
                content=generated_png_bytes(str(request.url)),
                headers={"content-type": "image/png"},
            )
        ),
    )


async def test_every_display_review_uses_exact_captured_pixels() -> None:
    gateway, images, vision = build_review_sequence_gateway([])
    capture = ImageAssetCapture(
        ["https://assets.example"],
        transport=httpx.MockTransport(
            lambda request: httpx.Response(
                200,
                content=generated_png_bytes(str(request.url)),
                headers={"content-type": "image/png"},
            )
        ),
    )
    execution = await PresentationAgent(
        gateway, asset_capture=capture, reference_capture=reference_capture()
    ).execute(context())
    output = PresentationAgentOutput.model_validate(execution.output)
    assert len(images.calls) == len(output.generated_assets) == len(vision.calls) == 2
    assert output.source.url == "https://assets.example/source.png"
    assert all(
        str(call.parameters["reference_images"][0]).startswith("data:image/png;base64,")
        for call in images.calls
    )
    assert all(
        str(call.parameters["requirements"]["reference_image_url"]).startswith(
            "data:image/png;base64,"
        )
        for call in vision.calls
    )
    assert len({review.review_id for review in output.reviews}) == 2
    for asset, review, call in zip(
        output.generated_assets, output.reviews, vision.calls, strict=True
    ):
        data = generated_png_bytes(asset.url)
        assert asset.url.startswith("https://")
        assert asset.content_sha256 == review.content_sha256 == sha256(data).hexdigest()
        assert asset.byte_length == len(data) and review.asset_id == asset.asset_id
        assert review.reference_sha256 == sha256(asset.url.encode()).hexdigest()
        assert base64.b64decode(str(call.parameters["image_url"]).split(",")[1]) == data


async def test_refinement_binds_only_the_final_candidate_pixels() -> None:
    gateway, images, vision = build_review_sequence_gateway([False, True])
    downloaded: list[bytes] = []

    def transport(request: httpx.Request) -> httpx.Response:
        data = generated_png_bytes(str(request.url), content_name=str(len(downloaded)))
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


async def test_unavailable_design_source_stops_before_any_paid_model_call() -> None:
    gateway, images, vision = build_review_sequence_gateway([])
    rejected_source = ImageAssetCapture(
        ["https://assets.example"],
        transport=httpx.MockTransport(lambda _: httpx.Response(403)),
    )
    with pytest.raises(AgentExecutionError):
        await PresentationAgent(gateway, reference_capture=rejected_source).execute(context())
    assert not images.calls and not vision.calls


async def test_legacy_uncaptured_output_does_not_claim_content_evidence() -> None:
    gateway, _, _ = build_review_sequence_gateway([])
    output = PresentationAgentOutput.model_validate(
        (
            await PresentationAgent(gateway, reference_capture=reference_capture()).execute(
                context()
            )
        ).output
    )
    assert all(asset.content_sha256 is None for asset in output.generated_assets)
    assert all(review.content_sha256 is None for review in output.reviews)
