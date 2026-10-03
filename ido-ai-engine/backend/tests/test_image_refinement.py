"""Offline repair transport tests using real synthetic PNG bytes, never a model call."""

import asyncio
import base64
import json
from hashlib import sha256
from unittest.mock import Mock

import pytest

from app.agents.base import AgentExecutionError
from app.agents.image import ImageAgent
from app.agents.image_refinement import refinement_request
from app.image_generation.capture import CapturedImage
from app.models.gateway import ModelGateway, ModelInvocationError, model_failure_details
from app.models.invocations import InvocationIdentity
from app.models.providers.ark import ArkModelProvider, ArkProviderError
from app.models.types import ModelCapability, ModelRequest, ModelResponse
from app.schemas.creative import DesignBrief
from app.schemas.image_generation import ImageAgentInput, ImageAgentOutput, ImageAsset, ImagePrompt
from tests.image_fixtures import generated_png_bytes
from tests.test_presentation_capture import reference_capture
from tests.test_quality_advisory import QualityProvider, context, evidence


class RepairProvider(QualityProvider):
    def __init__(self, failures=None, *, unknown=None, wrong_count=False):
        super().__init__([evidence()])
        self.failures = failures if failures is not None else {0: 1}
        self.unknown = unknown
        self.wrong_count = wrong_count
        self.generated = []

    async def generate(self, request: ModelRequest) -> ModelResponse:
        await asyncio.sleep(0)  # Deliberately interleave concurrent task executions.
        variant = request.metadata["generation_variant"]
        index = int(request.metadata["asset_index"])
        if request.capability is ModelCapability.IMAGE:
            self.images.append(request)
            count = request.parameters["count"]
            if self.wrong_count and variant != "initial":
                count = 2
            urls = [
                f"https://assets.example/1024x1024/{request.metadata['task_id']}"
                f"/{variant}/{index + i}.png"
                for i in range(count)
            ]
            self.generated.extend(urls)
            output = {"images": [{"url": url, "width": 1024, "height": 1024} for url in urls]}
        else:
            self.vision.append(request)
            round_number = 0 if variant == "initial" else int(variant[-1])
            output = evidence()
            if (index, variant) == self.unknown:
                output = {**output, "reviewed": False, "unavailable_reason": "MODEL_TIMEOUT"}
            elif round_number < self.failures.get(index, 0):
                output = {**output, "missing_requirements": [f"restore required detail {index}"]}
        return ModelResponse(
            provider=self.provider_id, model="test", capability=request.capability, output=output
        )


def repair_gateway(provider):
    return ModelGateway(
        {provider.provider_id: provider},
        {capability: provider.provider_id for capability in provider.capabilities},
    )


def execution(*, count=1, refs=1, rounds=2):
    references = [f"https://catalog.example/template-{index}.png" for index in range(refs)]
    brief = DesignBrief(
        title="Moon band",
        user_request="Engrave pp&zz exactly in this order on the ring",
        product_type="ring",
        reference_urls=references,
    )
    return context(
        "image",
        {
            "design_brief": brief.model_dump(mode="json"),
            "reference_images": references,
            "count": count,
            "max_auto_refine": rounds,
        },
    )


async def run(provider, ctx=None, *, capture=True):
    agent = ImageAgent(
        repair_gateway(provider), asset_capture=reference_capture() if capture else None
    )
    return ImageAgentOutput.model_validate((await agent.execute(ctx or execution())).output)


def pixels(uri):
    return base64.b64decode(uri.partition(",")[2], validate=True)


@pytest.mark.parametrize("references", [0, 1, 3])
async def test_repair_uses_reviewed_pixels_after_every_original_reference(references):
    provider = RepairProvider()
    ctx = execution(refs=references)
    output = await run(provider, ctx)
    original = provider.images[0].parameters["reference_images"]
    repair = provider.images[1]
    assert repair.parameters["reference_images"][:-1] == original
    assert repair.parameters["reference_images"][-1] == provider.vision[0].parameters["image_url"]
    assert pixels(repair.parameters["reference_images"][-1]) == generated_png_bytes(
        provider.generated[0]
    )
    assert f"Image {references + 1} is the previous generated candidate" in repair.prompt
    assert "Engrave pp&zz exactly in this order" in repair.prompt
    assert all(req.parameters["count"] == 1 for req in provider.images)
    assert all(
        req.parameters["requirements"].get("reference_image_url")
        == (original[0] if original else None)
        for req in provider.vision
    )
    assert output.asset_reviews[0].generation_variant == "refine-1"
    assert output.images[0].content_sha256 == output.asset_reviews[0].content_sha256
    assert "data:image/" not in output.model_dump_json()
    assert all("data:image/" not in json.dumps(req.metadata) for req in provider.images)

    # The real deployed provider validator accepts the appended bytes but does
    # not grant generated remote URLs the original-reference origin allowlist.
    api = ArkModelProvider(
        api_key="synthetic",
        image_model="synthetic-image",
        vision_model="synthetic-vision",
        journal=Mock(),
        reference_origins=["https://catalog.example"],
        image_origins=["https://assets.example"],
    )
    path, encoded = await api._prepare(repair)
    assert path == "/images/generations"
    assert json.loads(encoded)["image"] == repair.parameters["reference_images"]
    rejected = repair.model_copy(
        update={
            "parameters": {
                **repair.parameters,
                "reference_images": [*original, provider.generated[0]],
            }
        }
    )
    with pytest.raises(ArkProviderError, match="origin is not authorized"):
        await api._prepare(rejected)


async def test_multiasset_repair_is_per_failed_item_and_keeps_passed_identity():
    provider = RepairProvider({0: 0, 1: 2, 2: 1})
    output = await run(provider, execution(count=3))
    assert [req.metadata["asset_index"] for req in provider.images] == ["0", "1", "2", "1"]
    assert [req.parameters["count"] for req in provider.images] == [3, 1, 1, 1]
    assert [review.generation_variant for review in output.asset_reviews] == [
        "initial",
        "refine-2",
        "refine-1",
    ]
    assert output.images[0].url == provider.generated[0]
    for image, review in zip(output.images, output.asset_reviews, strict=True):
        assert image.asset_id == review.asset_id
        assert review.reference_sha256 == sha256(image.url.encode()).hexdigest()
    for image_call in provider.images[1:]:
        idx = image_call.metadata["asset_index"]
        variant = image_call.metadata["generation_variant"]
        previous = "initial" if variant == "refine-1" else "refine-1"
        previous_review = next(
            req
            for req in provider.vision
            if req.metadata["asset_index"] == idx and req.metadata["generation_variant"] == previous
        )
        assert (
            image_call.parameters["reference_images"][-1] == previous_review.parameters["image_url"]
        )
    identities = [InvocationIdentity.from_request(req) for req in provider.images]
    assert len({item.model_dump_json() for item in identities}) == len(identities)
    assert output.auto_refine_count == 2
    assert len(provider.generated) == 6 <= 3 * (1 + 2)


async def test_all_failing_assets_respect_existing_count_times_round_limit():
    provider = RepairProvider({0: 9, 1: 9, 2: 9, 3: 9})
    output = await run(provider, execution(count=4, rounds=2))
    assert len(provider.generated) == 4 * (1 + 2)
    assert len(provider.images) == 1 + 4 * 2
    assert len(provider.vision) == 4 * (1 + 2)
    assert output.auto_refine_count == 2
    assert not any(review.visual_review.passed for review in output.asset_reviews)


async def test_shared_agent_concurrent_accounts_cannot_exchange_candidate_pixels():
    provider = RepairProvider()
    agent = ImageAgent(repair_gateway(provider), asset_capture=reference_capture())
    contexts = [execution(), execution()]
    await asyncio.gather(*(agent.execute(ctx) for ctx in contexts))
    for ctx in contexts:
        calls = [r for r in provider.images if r.metadata["task_id"] == str(ctx.task_id)]
        assert len(calls) == 2
        candidate = calls[1].parameters["reference_images"][-1]
        url = next(url for url in provider.generated if f"/{ctx.task_id}/initial/" in url)
        assert pixels(candidate) == generated_png_bytes(url)
        assert all(r.metadata["user_id"] == str(ctx.user_id) for r in calls)
        assert all(r.metadata["project_id"] == str(ctx.project_id) for r in calls)
    candidates = [
        r.parameters["reference_images"][-1]
        for r in provider.images
        if r.metadata["generation_variant"] == "refine-1"
    ]
    assert len(set(candidates)) == 2


@pytest.mark.parametrize(
    "capture,refs,code",
    [
        (False, 1, "IMAGE_REFINEMENT_SOURCE_UNAVAILABLE"),
        (True, 4, "IMAGE_REFINEMENT_REFERENCE_LIMIT"),
    ],
)
async def test_repair_preflight_stops_before_extra_generation(capture, refs, code):
    provider = RepairProvider()
    with pytest.raises(AgentExecutionError) as caught:
        await run(provider, execution(refs=refs), capture=capture)
    assert model_failure_details(caught.value) == {"failure_code": code}
    assert len(provider.images) == len(provider.vision) == 1


@pytest.mark.parametrize("unknown,expected_images", [((0, "initial"), 1), ((0, "refine-1"), 2)])
async def test_unknown_review_stops_repair_of_other_failed_assets(unknown, expected_images):
    provider = RepairProvider({0: 2, 1: 2}, unknown=unknown)
    output = await run(provider, execution(count=2))
    assert len(provider.images) == expected_images
    assert not output.asset_reviews[0].visual_review.reviewed
    assert output.asset_reviews[1].generation_variant == "initial"


async def test_repair_rejects_extra_outputs_instead_of_rebinding_other_assets():
    provider = RepairProvider(wrong_count=True)
    with pytest.raises(AgentExecutionError) as caught:
        await run(provider)
    assert model_failure_details(caught.value) == {"failure_code": "MODEL_RESPONSE_INVALID"}
    assert len(provider.images) == 2 and len(provider.vision) == 1


@pytest.mark.parametrize(
    "url", ["https://assets.example/candidate.png", "data:image/png;base64,AAAA"]
)
async def test_candidate_helper_does_not_trust_a_url_or_undecodable_inline_data(url):
    source = CapturedImage(ImageAsset(url=url, provider="synthetic", model="offline"), "0" * 64, 3)
    with pytest.raises(ModelInvocationError) as caught:
        await refinement_request(
            ImageAgentInput.model_validate(execution().input),
            ImagePrompt(prompt="original brief", negative_prompt=""),
            source,
        )
    assert caught.value.code == (
        "IMAGE_REFINEMENT_SOURCE_UNAVAILABLE"
        if url.startswith("https:")
        else "IMAGE_CONTENT_INVALID"
    )


async def test_inline_generated_candidate_is_validated_without_remote_capture_config():
    class InlineProvider(RepairProvider):
        async def generate(self, request):
            response = await super().generate(request)
            if request.capability is ModelCapability.IMAGE:
                images = response.output["images"]
                for item in images:
                    data = generated_png_bytes(item["url"])
                    item["url"] = "data:image/png;base64," + base64.b64encode(data).decode()
            return response

    provider = InlineProvider()
    output = await run(provider, capture=False)
    assert output.visual_review.passed and output.auto_refine_count == 1
    assert (
        provider.images[1].parameters["reference_images"][-1]
        == (provider.vision[0].parameters["image_url"])
    )
    assert output.images[0].content_sha256 == sha256(pixels(output.images[0].url)).hexdigest()
    # Inline outputs may already exist in ImageAsset, but never migrate into
    # persisted prompt parameters or trace metadata as a repair side effect.
    assert "data:image/" not in output.prompt.model_dump_json()


async def test_captured_candidate_digest_must_still_match_actual_pixels():
    capture = reference_capture()
    source = await capture.capture(
        ImageAsset(
            url="https://assets.example/1024x1024/candidate.png",
            provider="synthetic",
            model="offline",
        )
    )
    source = CapturedImage(source.review_image, "0" * 64, source.byte_length)
    with pytest.raises(ModelInvocationError) as caught:
        await refinement_request(
            ImageAgentInput.model_validate(execution().input),
            ImagePrompt(prompt="original brief", negative_prompt=""),
            source,
        )
    assert caught.value.code == "IMAGE_CONTENT_INVALID"
