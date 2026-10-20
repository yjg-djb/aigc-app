"""Image Agent composition branch: real gateway, captures, review, gates; synthetic providers."""

import base64
import json
from hashlib import sha256
from io import BytesIO
from types import SimpleNamespace
from typing import Any, cast
from uuid import uuid4

import httpx
import pytest
from PIL import Image, ImageChops, ImageDraw

from app.agents.base import AgentExecutionError
from app.agents.context import AgentContext
from app.agents.creative import CreativeAgent
from app.agents.image import ImageAgent
from app.agents.image_composition import _motif_prompt
from app.composition import CompositionError
from app.composition.finish import key_out, standard_label
from app.composition.render import _thread_colours
from app.image_generation.capture import ImageAssetCapture
from app.models.gateway import ModelGateway
from app.models.providers.base import ModelProvider
from app.models.types import ModelCapability, ModelRequest, ModelResponse
from app.schemas.creative import (
    ConceptTranslation,
    CreativeAgentOutput,
    CreativeExpressionMode,
    CreativeExpressionPolicy,
    CreativeMechanismPlan,
)
from app.schemas.image_generation import ImageAgentInput, ImageAgentOutput
from app.workflows.creative_workflow import ProductionWorkflowError, ensure_image_output_deliverable

PHOTO_URL = "https://assets.example/catalog/tee.png"


def png(image: Image.Image) -> bytes:
    out = BytesIO()
    image.save(out, format="PNG")
    return out.getvalue()


def data_url(image: Image.Image) -> str:
    return "data:image/png;base64," + base64.b64encode(png(image)).decode("ascii")


def decode(url: str) -> Image.Image:
    return Image.open(BytesIO(base64.b64decode(url.split(",", 1)[1]))).convert("RGB")


def tee_photo() -> Image.Image:
    photo = Image.new("RGB", (800, 800), (219, 219, 221))
    draw = ImageDraw.Draw(photo)
    draw.polygon(
        [
            (200, 120),
            (600, 120),
            (720, 260),
            (600, 280),
            (600, 720),
            (200, 720),
            (200, 280),
            (80, 260),
        ],
        fill=(236, 234, 228),
    )
    return photo


def ring_photo() -> Image.Image:
    photo = Image.new("RGB", (800, 800), (232, 233, 236))
    draw = ImageDraw.Draw(photo)
    draw.ellipse([150, 250, 650, 610], fill=(214, 214, 218))
    draw.ellipse([210, 270, 590, 520], fill=(232, 233, 236))
    return photo


def with_mark(image: Image.Image) -> Image.Image:
    """Like the real model: an 'AI生成'-style grey label in the bottom-right corner."""
    w, h = image.size
    ImageDraw.Draw(image).rectangle(
        [int(w * 0.80), int(h * 0.90), int(w * 0.95), int(h * 0.96)],
        outline=(140, 140, 140),
        width=3,
    )
    return image


class FakeImages(ModelProvider):
    def __init__(self, mode: str = "echo") -> None:
        self.requests: list[ModelRequest] = []
        self.mode = mode

    @property
    def provider_id(self) -> str:
        return "fake-images"

    @property
    def capabilities(self) -> frozenset[ModelCapability]:
        return frozenset({ModelCapability.IMAGE})

    async def generate(self, request: ModelRequest) -> ModelResponse:
        self.requests.append(request)
        size = (request.parameters["width"], request.parameters["height"])
        references = request.parameters["reference_images"]
        if not references:  # Artwork: a navy mountain on white.
            image = Image.new("RGB", size, (255, 255, 255))
            ImageDraw.Draw(image).polygon([(200, 760), (512, 260), (824, 760)], fill=(27, 52, 84))
        elif self.mode == "fail":
            raise RuntimeError("render unavailable")
        else:
            image = decode(references[0])
            if self.mode == "move":
                image = ImageChops.offset(image, image.width // 4, 0)
            if self.mode == "grow":  # Same place, ~18% larger: past full tolerance, texture only.
                big = image.resize((round(image.width * 1.18), round(image.height * 1.18)))
                left, top = (big.width - image.width) // 2, (big.height - image.height) // 2
                image = big.crop((left, top, left + image.width, top + image.height))
        image = with_mark(image)
        return ModelResponse(
            provider=self.provider_id,
            model="image-test",
            capability=request.capability,
            output={"images": [{"url": data_url(image), "width": size[0], "height": size[1]}]},
        )


class PassingVision(ModelProvider):
    def __init__(self) -> None:
        self.requests: list[ModelRequest] = []

    @property
    def provider_id(self) -> str:
        return "fake-vision"

    @property
    def capabilities(self) -> frozenset[ModelCapability]:
        return frozenset({ModelCapability.VISION})

    async def generate(self, request: ModelRequest) -> ModelResponse:
        self.requests.append(request)
        return ModelResponse(
            provider=self.provider_id,
            model="vision-test",
            capability=request.capability,
            output={
                "reviewed": True,
                "passed": True,
                "score": 0.93,
                "core_intent_preserved": True,
                "product_structure_valid": True,
                "aesthetic_coherence": 0.9,
                "hard_constraints_satisfied": True,
                "concept_translation_valid": True,
                "literal_resemblance_score": 0,
                "manufacturing_plausible": True,
                "user_intent_score": 0.93,
                "category_fit_score": 0.93,
                "missing_requirements": [],
                "violations": [],
                "strengths": ["store product unchanged"],
                "recommendations": [],
                "rationale": "requested motif visible",
                "unavailable_reason": None,
            },
        )


def agent(images: FakeImages, vision: PassingVision, photo: Image.Image) -> ImageAgent:
    gateway = ModelGateway(
        {images.provider_id: images, vision.provider_id: vision},
        {ModelCapability.IMAGE: images.provider_id, ModelCapability.VISION: vision.provider_id},
    )
    store = httpx.MockTransport(
        lambda _: httpx.Response(200, content=png(photo), headers={"content-type": "image/png"})
    )
    return ImageAgent(
        gateway,
        asset_capture=ImageAssetCapture(["https://assets.example"]),
        reference_capture=ImageAssetCapture(["https://assets.example"], transport=store),
    )


async def brief(text: str, product_type: str):  # type: ignore[no-untyped-def]
    result = await CreativeAgent(ModelGateway()).execute(
        AgentContext(
            task_id=uuid4(),
            project_id=uuid4(),
            user_id=uuid4(),
            category="creative",
            input={"text": text, "product_type": product_type},
        )
    )
    return CreativeAgentOutput.model_validate(result.output).design_brief


CHEST = {
    "kind": "area",
    "option": "左胸",
    "view": "front",
    "center_x": 480,
    "center_y": 330,
    "max_width_cm": 8,
    "max_height_cm": 6,
    "px_per_cm": 14,
    "processes": ["数码直喷", "电脑刺绣"],
}


def composition(photo: Image.Image, **extra: object) -> dict[str, object]:
    base: dict[str, object] = {
        "zone": CHEST,
        "photo": {"url": PHOTO_URL, "sha256": sha256(png(photo)).hexdigest()},
        "process": "数码直喷",
        "artwork": {"prompt": "深海军蓝雪山线条，纯白背景", "background": "white", "width_cm": 8},
    }
    base.update(extra)
    return base


async def run(
    images: FakeImages,
    vision: PassingVision,
    photo: Image.Image,
    spec: dict[str, object],
    text: str = "左胸印一个雪山图案",
) -> ImageAgentOutput:
    design = await brief(text, "T恤")
    context = AgentContext(
        task_id=uuid4(),
        project_id=uuid4(),
        user_id=uuid4(),
        category="image",
        input=ImageAgentInput(design_brief=design, composition=spec).model_dump(mode="json"),
    )
    result = await agent(images, vision, photo).execute(context)
    return ImageAgentOutput.model_validate(result.output)


async def test_artwork_is_composed_on_the_unchanged_photo_and_reviewed_as_delivered() -> None:
    photo, images, vision = tee_photo(), FakeImages(), PassingVision()
    output = await run(images, vision, photo, composition(photo))
    ensure_image_output_deliverable(output)  # The existing delivery gate holds unchanged.
    asset, receipt = output.images[0], output.composition
    assert (
        receipt is not None
        and receipt.render == "not_requested"
        and receipt.provenance_label is True
    )
    assert asset.mime_type == "image/jpeg" and asset.provider == "ido-composition"
    data = base64.b64decode(asset.url.split(",", 1)[1])
    assert sha256(data).hexdigest() == asset.content_sha256 and len(data) == asset.byte_length
    assert [r.parameters["reference_images"] for r in images.requests] == [
        []
    ]  # Only the artwork was drawn.
    assert images.requests[0].metadata["asset_index"] == "0" and len(vision.requests) == 1
    # The review saw exactly the delivered bytes, against the store photo as reference.
    reviewed = vision.requests[0].parameters
    assert reviewed["requirements"]["reference_image_url"].startswith("data:image/png;base64,")
    delivered = decode(asset.url)
    box = receipt.changed_box
    assert box[2] - box[0] <= 8 * 14 + 2
    outside = delivered.copy()
    outside.paste((0, 0, 0), box)
    outside.paste((0, 0, 0), (320, 720, 480, 800))  # provenance label, bottom centre
    original = photo.copy()
    original.paste((0, 0, 0), box)
    original.paste((0, 0, 0), (320, 720, 480, 800))
    difference = ImageChops.difference(outside, original).convert("L")
    assert difference.getextrema()[1] <= 12  # Only JPEG noise outside the zone and the label.
    assert len(json.dumps(output.model_dump(mode="json"))) < 1_000_000  # Server result bound.


async def test_a_photo_that_already_carries_the_label_gets_no_second_one() -> None:
    photo, images = with_mark(tee_photo()), FakeImages()
    spec = composition(photo)
    spec["photo"] = {**spec["photo"], "provenance_marked": True}  # type: ignore[dict-item]
    output = await run(images, PassingVision(), photo, spec)
    receipt = output.composition
    assert receipt is not None and receipt.provenance_label is True
    delivered, box = decode(output.images[0].url), receipt.changed_box
    outside, original = delivered.copy(), photo.copy()
    outside.paste((0, 0, 0), box)
    original.paste((0, 0, 0), box)
    # Everything outside the zone, the photo's own label corner included, is the photo.
    assert ImageChops.difference(outside, original).convert("L").getextrema()[1] <= 12


async def test_the_models_corner_mark_never_becomes_part_of_the_design() -> None:
    photo, images = tee_photo(), FakeImages()
    output = await run(images, PassingVision(), photo, composition(photo))
    receipt = output.composition
    assert receipt is not None and receipt.artwork_png_base64
    motif = Image.open(BytesIO(base64.b64decode(receipt.artwork_png_base64)))
    assert motif.width / motif.height == pytest.approx(
        624 / 500, rel=0.05
    )  # The triangle only, no corner label.


async def test_lettering_needs_no_image_call_and_is_not_labelled_as_generated() -> None:
    photo, images, vision = ring_photo(), FakeImages(), PassingVision()
    band = {
        "kind": "band",
        "option": "外侧",
        "side": "outer",
        "center_x": 400,
        "center_y": 430,
        "radius_x": 240,
        "radius_y": 170,
        "letter_height_px": 26,
        "letter_height_mm": 2,
        "max_arc_degrees": 60,
        "max_characters": 12,
        "processes": ["激光刻字"],
    }
    spec = {
        "zone": band,
        "photo": {"url": PHOTO_URL, "sha256": sha256(png(photo)).hexdigest()},
        "process": "激光刻字",
        "lettering": {"text": "Ruby", "font": "builtin-latin"},
    }
    output = await run(images, vision, photo, spec, text="戒指外侧刻 Ruby")
    ensure_image_output_deliverable(output)
    assert images.requests == [] and len(vision.requests) == 1
    assert output.composition is not None and output.composition.lettering is not None
    assert (
        output.composition.lettering.text == "Ruby" and output.composition.provenance_label is False
    )


@pytest.mark.parametrize(
    ("mode", "state"),
    [("echo", "accepted"), ("grow", "accepted"), ("move", "rejected"), ("fail", "failed")],
)
async def test_realism_render_is_kept_only_when_the_design_held(mode: str, state: str) -> None:
    photo, images = tee_photo(), FakeImages(mode)
    spec = composition(photo, process="电脑刺绣", render={"prompt": "呈现为真实电脑刺绣，图案不变"})
    output = await run(images, PassingVision(), photo, spec)
    ensure_image_output_deliverable(
        output
    )  # A refused or failed render never blocks the verified composite.
    assert output.composition is not None and output.composition.render == state
    if mode == "grow":  # Only texture is taken: the delivered motif keeps the placed size.
        assert output.composition.render_metrics["texture_only"] is True
    assert [r.metadata["asset_index"] for r in images.requests] == [
        "0",
        "1",
    ]  # Distinct paid identities.
    # A small zone's crop is pasted back far below 1024 px: no 2048 render.
    assert images.requests[1].parameters["width"] == images.requests[1].parameters["height"] == 1024


def test_the_render_is_sized_to_the_crop_it_is_pasted_back_into() -> None:
    from app.agents.image_composition import render_size

    assert render_size((0, 0, 800, 600)) == render_size((10, 10, 1034, 1034)) == 1024
    assert render_size((0, 0, 1500, 1500)) == 2048


class DetailedArtwork(FakeImages):
    """What the live model returns for a scene: dense texture, on white or edge to edge."""

    def __init__(self, full_frame: bool) -> None:
        super().__init__()
        self.full_frame = full_frame

    async def generate(self, request: ModelRequest) -> ModelResponse:
        self.requests.append(request)
        size = (request.parameters["width"], request.parameters["height"])
        if request.parameters["reference_images"]:
            image = decode(request.parameters["reference_images"][0])
        else:
            noise = Image.effect_noise(size, 70).convert("RGB")
            if self.full_frame:  # Sky and grass to every edge: no plain ground to key out.
                image = Image.blend(Image.new("RGB", size, (96, 160, 220)), noise, 0.4)
                ImageDraw.Draw(image).rectangle(
                    [0, size[1] // 2, size[0], size[1]], fill=(90, 160, 70)
                )
            else:  # A grassy hill full of texture on white, as a "small scene" motif.
                image = Image.new("RGB", size, (255, 255, 255))
                hill = Image.new("L", size, 0)
                ImageDraw.Draw(hill).ellipse([60, 260, size[0] - 60, size[1] - 120], fill=255)
                image = Image.composite(
                    Image.blend(Image.new("RGB", size, (110, 170, 80)), noise, 0.35), image, hill
                )
        image = with_mark(image)
        return ModelResponse(
            provider=self.provider_id,
            model="image-test",
            capability=request.capability,
            output={"images": [{"url": data_url(image), "width": size[0], "height": size[1]}]},
        )


@pytest.mark.parametrize("full_frame", [False, True])
async def test_a_detailed_or_full_frame_scene_is_still_delivered_within_the_result_bound(
    full_frame: bool,
) -> None:
    photo, images = tee_photo(), DetailedArtwork(full_frame)
    spec = composition(photo, process="电脑刺绣", render={"prompt": "呈现为真实电脑刺绣，图案不变"})
    output = await run(images, PassingVision(), photo, spec, text="左胸绣一个草原小景")
    ensure_image_output_deliverable(output)
    receipt = output.composition
    assert receipt is not None and receipt.render in {"accepted", "rejected"}
    # The motif reference is bounded (a dense scene's PNG broke the receipt limit live, 2026-10-18).
    assert receipt.artwork_png_base64 is None or len(receipt.artwork_png_base64) <= 200_000
    assert (
        len(json.dumps(output.model_dump(mode="json"))) < 1_000_000
    )  # The server reads at most 1 MiB.
    if full_frame:  # Used whole as a panel: the delivered box is the panel, not a failure.
        box = receipt.changed_box
        assert box[2] - box[0] > 50 and box[3] - box[1] > 50


class ScriptedVision(PassingVision):
    """A real-shaped review answer: what the live reviewer returned for a placed motif."""

    def __init__(self, **output: object) -> None:
        super().__init__()
        self.output = output

    async def generate(self, request: ModelRequest) -> ModelResponse:
        response = await super().generate(request)
        return response.model_copy(update={"output": {**response.output, **self.output}})


async def run_design(
    images: FakeImages,
    vision: PassingVision,
    photo: Image.Image,
    spec: dict[str, object],
    design: object,
) -> ImageAgentOutput:
    context = AgentContext(
        task_id=uuid4(),
        project_id=uuid4(),
        user_id=uuid4(),
        category="image",
        input=ImageAgentInput(design_brief=design, composition=spec).model_dump(mode="json"),
    )
    result = await agent(images, vision, photo).execute(context)
    return ImageAgentOutput.model_validate(result.output)


async def inventive_abstract_brief():  # type: ignore[no-untyped-def]
    """The live briefs: inventive mode with a mechanism plan and an abstract translation."""
    design = await brief("左胸绣一个草原牛羊小景", "T恤")
    return design.model_copy(
        update={
            "creative_expression_policy": CreativeExpressionPolicy(
                mode=CreativeExpressionMode.INVENTIVE
            ),
            "creative_mechanism_plan": CreativeMechanismPlan(
                enabled=True, product_native_evidence=["结构性设计"]
            ),
            "concept_translation": ConceptTranslation(
                strategy="abstract_required", source_concepts=["牛羊"]
            ),
        }
    )


async def test_a_placed_motif_is_not_held_to_inventive_or_abstract_gates() -> None:
    photo, images = tee_photo(), FakeImages()
    vision = ScriptedVision(
        concept_translation_valid=False,
        creative_mechanism_visible=False,
        interaction_states_valid=True,
        product_native_integration_score=0.4,
        novelty_coherence_score=0.6,
        literal_resemblance_score=0.5,
        semantic_evidence_visible=False,
    )
    output = await run_design(
        images, vision, photo, composition(photo), await inventive_abstract_brief()
    )
    ensure_image_output_deliverable(output)  # Live, these gates rejected every composition.
    requirements = vision.requests[0].parameters["requirements"]
    assert requirements["output_stage"] == "placed_design_on_store_photo"
    assert requirements["composition"] == {
        "position": "左胸",
        "view": "front",
        "process": "数码直喷",
    }
    assert "standalone motif" in requirements["stage_policy"]
    assert (
        requirements["creative_mechanism_plan"] == {} and requirements["concept_translation"] == {}
    )


MISSED: dict[str, object] = {
    "passed": False,
    "user_intent_score": 0.6,
    "missing_requirements": ["图案里只有一头羊，要求 2 至 3 头"],
}


async def test_a_motif_that_misses_the_brief_is_delivered_with_its_deviations() -> None:
    # 2026-10-20: an all-or-nothing review left 4 of 7 creations with no result at all.
    photo, images = tee_photo(), FakeImages()
    output = await run_design(
        images,
        ScriptedVision(**MISSED),
        photo,
        composition(photo),
        await inventive_abstract_brief(),
    )
    review = output.asset_reviews[0]
    assert output.visual_review.passed is False and review.visual_review.passed is False
    assert review.delivery == "accepted_with_deviations"
    assert review.deviations == ["图案里只有一头羊，要求 2 至 3 头"]
    ensure_image_output_deliverable(output)
    dumped = output.model_dump(mode="json")["asset_reviews"][0]
    assert dumped["delivery"] == "accepted_with_deviations"


async def test_the_better_of_the_draft_and_the_redraw_is_delivered() -> None:
    for scores, variant in (((0.75, 0.5), "initial"), ((0.5, 0.75), "refine-1")):
        photo, images = tee_photo(), FakeImages()
        vision = SequencedVision(
            {**MISSED, "user_intent_score": scores[0]}, {**MISSED, "user_intent_score": scores[1]}
        )
        output = await run_design(
            images, vision, photo, composition(photo), await inventive_abstract_brief()
        )
        assert output.auto_refine_count == 1 and len(vision.requests) == 2
        assert output.asset_reviews[0].generation_variant == variant
        assert output.visual_review.user_intent_score == 0.75
        ensure_image_output_deliverable(output)


async def test_a_broken_unproducible_or_unusable_design_still_fails() -> None:
    for flag in ("product_structure_valid", "manufacturing_plausible", "reviewed"):
        photo, images = tee_photo(), FakeImages()
        output = await run_design(
            images,
            ScriptedVision(**MISSED, **{flag: False}),
            photo,
            composition(photo),
            await inventive_abstract_brief(),
        )
        assert output.asset_reviews[0].delivery is None
        with pytest.raises(ProductionWorkflowError):
            ensure_image_output_deliverable(output)


async def test_a_passed_review_carries_no_deviation_decision() -> None:
    photo, images = tee_photo(), FakeImages()
    output = await run_design(
        images, PassingVision(), photo, composition(photo), await inventive_abstract_brief()
    )
    dumped = output.model_dump(mode="json")["asset_reviews"][0]
    # Readable by the previous schema (extra fields forbidden there): the keys are absent.
    assert "delivery" not in dumped and "deviations" not in dumped
    with pytest.raises(ValueError):
        type(output.asset_reviews[0]).model_validate(
            {**dumped, "delivery": "accepted_with_deviations", "deviations": ["x"]}
        )


def test_the_artwork_prompt_carries_the_briefs_motif_lines() -> None:
    must_have = [
        "T恤",
        "图案：2至3头简化牛羊，米白与炭灰",
        "图案: 上方两朵小云",
        "图案位于左胸",
        "产品为云白T恤",
    ]
    agent_input = cast(
        Any,
        SimpleNamespace(
            design_brief=SimpleNamespace(design_spec=SimpleNamespace(must_have=must_have))
        ),
    )
    prompt = _motif_prompt("只画一个独立的平面图案：草原牛羊小景。", agent_input)
    assert "2至3头简化牛羊，米白与炭灰" in prompt and "上方两朵小云" in prompt
    assert (
        "产品为云白T恤" not in prompt and "图案位于左胸" not in prompt
    )  # Never ask the model to draw the garment.
    bare = cast(
        Any,
        SimpleNamespace(
            design_brief=SimpleNamespace(design_spec=SimpleNamespace(must_have=["T恤"]))
        ),
    )
    assert _motif_prompt("只画一个图案。", bare) == "只画一个图案。"


def test_white_inside_the_motif_stays_opaque() -> None:
    art = Image.new("RGB", (512, 512), (255, 255, 255))
    draw = ImageDraw.Draw(art)
    draw.ellipse([60, 120, 452, 460], fill=(90, 150, 70))  # A green hill...
    draw.ellipse([200, 260, 300, 330], fill=(250, 250, 246))  # ...with a white sheep on it.
    keyed = key_out(art, "white")
    left, top = 60, 120  # key_out crops to the motif's box.
    assert keyed.getpixel((250 - left, 295 - top))[3] == 255  # The sheep is artwork, not a hole.
    assert keyed.getpixel((2, 2))[3] == 0  # The frame-connected background is gone.


class SequencedVision(PassingVision):
    """Review answers in order: the live reviewer can reject one drawing and accept the redraw."""

    def __init__(self, *outputs: dict[str, object]) -> None:
        super().__init__()
        self.outputs = list(outputs)

    async def generate(self, request: ModelRequest) -> ModelResponse:
        response = await super().generate(request)
        extra = self.outputs[min(len(self.requests), len(self.outputs)) - 1]
        return response.model_copy(update={"output": {**response.output, **extra}})


REJECTED = {
    "passed": False,
    "core_intent_preserved": False,
    "missing_requirements": ["脸部不完整，缺少眼睛"],
}


async def test_a_rejected_placed_motif_is_redrawn_once_with_the_reviews_findings() -> None:
    photo, images, vision = tee_photo(), FakeImages(), SequencedVision(REJECTED, {})
    output = await run(
        images, vision, photo, composition(photo, render={"prompt": "呈现为真实印花"})
    )
    ensure_image_output_deliverable(output)  # The redraw passed: the creation is delivered.
    assert output.auto_refine_count == 1 and len(vision.requests) == 3
    calls = [(r.metadata["generation_variant"], r.metadata["asset_index"]) for r in images.requests]
    # The rejected draft never paid for a render (2026-10-19: each rejected draft had).
    assert calls == [("initial", "0"), ("refine-1", "0"), ("refine-1", "1")]
    assert (
        "上一稿的问题" in images.requests[1].prompt
        and "脸部不完整，缺少眼睛" in images.requests[1].prompt
    )
    reviews = [
        (r.metadata["generation_variant"], r.metadata["asset_index"]) for r in vision.requests
    ]
    assert reviews == [("initial", "0"), ("refine-1", "0"), ("refine-1", "1")]  # The render too.
    assert output.composition is not None and output.composition.render == "accepted"


async def test_two_rejected_drafts_never_pay_for_a_render() -> None:
    photo, images, vision = tee_photo(), FakeImages(), SequencedVision(REJECTED, REJECTED)
    spec = composition(photo, render={"prompt": "呈现为真实印花"})
    output = await run(images, vision, photo, spec)
    assert output.visual_review.passed is False
    assert [r.metadata["asset_index"] for r in images.requests] == ["0", "0"]
    assert len(vision.requests) == 2


async def test_a_render_that_fails_its_own_review_delivers_the_passing_flat_design() -> None:
    photo, images, vision = tee_photo(), FakeImages(), SequencedVision({}, REJECTED)
    spec = composition(photo, render={"prompt": "呈现为真实印花"})
    output = await run(images, vision, photo, spec)
    ensure_image_output_deliverable(output)  # Never a failed creation for a refused render.
    receipt = output.composition
    assert receipt is not None and receipt.render == "rejected"
    assert receipt.render_metrics["rendered_review_passed"] is False
    assert output.auto_refine_count == 0 and len(vision.requests) == 2
    assert output.asset_reviews[0].visual_review.passed is True
    assert output.asset_reviews[0].content_sha256 == output.images[0].content_sha256


async def test_a_second_rejection_ends_without_a_third_drawing() -> None:
    photo, images, vision = tee_photo(), FakeImages(), SequencedVision(REJECTED, REJECTED)
    output = await run(images, vision, photo, composition(photo))
    assert output.visual_review.passed is False and output.auto_refine_count == 1
    assert (
        len(images.requests) == 2 and len(vision.requests) == 2
    )  # Artwork twice, no render requested.


def test_a_dark_subject_on_its_own_ground_colour_is_not_cut_away() -> None:
    size = (512, 512)
    art = Image.new("RGB", size, (12, 12, 12))  # The live failure: a black gorilla drawn on black.
    fur = Image.effect_noise(size, 40).convert("L").point(lambda v: 12 + v // 8).convert("RGB")
    face = Image.new("L", size, 0)
    ImageDraw.Draw(face).ellipse([80, 60, 432, 470], fill=255)
    art = Image.composite(fur, art, face)
    ImageDraw.Draw(art).ellipse(
        [220, 300, 292, 350], fill=(90, 90, 90)
    )  # Only the muzzle stands out.
    with pytest.raises(CompositionError) as refused:
        key_out(art, "black")
    assert refused.value.code == "ARTWORK_BACKGROUND_NOT_FLAT"


class UnmarkedEdgeArtwork(FakeImages):
    """Live 2026-10-19: no "AI生成" mark, and the motif reaches into the model's mark corner."""

    async def generate(self, request: ModelRequest) -> ModelResponse:
        self.requests.append(request)
        size = (request.parameters["width"], request.parameters["height"])
        image = Image.new("RGB", size, (250, 250, 248))
        ImageDraw.Draw(image).rectangle([110, 380, 990, 960], fill=(120, 170, 80))
        return ModelResponse(
            provider=self.provider_id,
            model="image-test",
            capability=request.capability,
            output={"images": [{"url": data_url(image), "width": size[0], "height": size[1]}]},
        )


async def test_every_delivery_carries_the_standard_label_and_never_a_corner_block() -> None:
    photo = tee_photo()
    output = await run(UnmarkedEdgeArtwork(), PassingVision(), photo, composition(photo))
    delivered = decode(output.images[0].url)
    assert output.composition is not None and output.composition.provenance_label is True
    width = round(standard_label().width * delivered.width / 1024)
    centre = delivered.width // 2
    band = delivered.crop(
        (centre - width, delivered.height - width, centre + width, delivered.height)
    )
    grey = sum(
        1
        for r, g, b in band.convert("RGB").getdata()
        if abs(r - g) < 12 and abs(g - b) < 12 and r < 200
    )
    assert 0 < grey < width * width // 5  # Label strokes only, not a pasted block of the motif.


def test_the_label_is_frameless_text_between_the_apps_corner_controls() -> None:
    from app.composition.finish import LABEL_REFERENCE_WIDTH, apply_mark

    label = standard_label()
    alpha = label.getchannel("A")
    # The "AI生成" strokes, not the 162x62 framed box.
    assert label.height < 40 and label.width < 120
    # No frame: the label's own border rows and columns are not solid lines.
    for edge in (
        [alpha.getpixel((x, 0)) for x in range(label.width)],
        [alpha.getpixel((0, y)) for y in range(label.height)],
    ):
        assert sum(1 for a in edge if a > 60) < len(edge) * 0.6
    marked, box = apply_mark(
        Image.new("RGB", (2048, 2048), (230, 230, 232)), label, LABEL_REFERENCE_WIDTH
    )
    assert abs((box[0] + box[2]) / 2 - 1024) <= 1  # Bottom centre, clear of both bottom corners.
    assert box[0] > 2048 * 0.3 and box[2] < 2048 * 0.7 and box[3] <= 2048 * 0.975
    assert box[3] - box[1] >= round(label.height * 2)  # Same text size as the model's own label.


def test_thread_colours_keep_a_small_distinct_colour() -> None:
    meadow = Image.new("RGB", (400, 300), (120, 170, 80))
    draw = ImageDraw.Draw(meadow)
    for k, shade in enumerate([(150, 190, 90), (100, 150, 70), (170, 200, 110), (130, 180, 95)]):
        draw.rectangle([0, 60 * k, 400, 60 * k + 40], fill=shade)  # Many greens dominate the area.
    draw.ellipse([60, 200, 110, 240], fill=(150, 95, 50))  # A small brown cow.
    draw.ellipse([250, 200, 300, 240], fill=(40, 40, 45))  # A small black cow.
    art = meadow.convert("RGBA")
    threads = _thread_colours(art, 6)
    brown, black = threads.getpixel((85, 220)), threads.getpixel((275, 220))
    assert sum(abs(a - b) for a, b in zip(brown, (150, 95, 50), strict=True)) < 45
    assert sum(abs(a - b) for a, b in zip(black, (40, 40, 45), strict=True)) < 45
    assert len(set(threads.getdata())) <= 6


async def test_composition_pixel_work_leaves_the_engine_responsive(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # 2026-10-19: embroidery pixel work ran on the event loop, froze the engine's API, the App API
    # timed out on it and the whole stack was stopped. A slow placement must not stall the loop.
    import asyncio
    import time

    from app.agents import image_composition

    real = image_composition.compose_artwork

    def slow(*args: Any, **kwargs: Any) -> Any:
        time.sleep(0.6)
        return real(*args, **kwargs)

    monkeypatch.setattr(image_composition, "compose_artwork", slow)
    gaps: list[float] = []
    done = asyncio.Event()

    async def heartbeat() -> None:
        last = time.perf_counter()
        while not done.is_set():
            await asyncio.sleep(0.02)
            now = time.perf_counter()
            gaps.append(now - last)
            last = now

    beat = asyncio.create_task(heartbeat())
    photo = tee_photo()
    try:
        output = await run(
            FakeImages(), PassingVision(), photo, composition(photo, process="电脑刺绣")
        )
    finally:
        done.set()
        await beat
    assert output.composition is not None and output.composition.process == "电脑刺绣"
    assert gaps and max(gaps) < 0.4


def test_thread_choice_is_fast_on_a_detailed_motif() -> None:
    import random
    import time

    rng = random.Random(7)
    art = Image.new("RGB", (700, 700))
    art.putdata(
        [(rng.randrange(256), rng.randrange(256), rng.randrange(256)) for _ in range(700 * 700)]
    )
    started = time.perf_counter()
    threads = _thread_colours(art.convert("RGBA"), 6)
    assert time.perf_counter() - started < 2.0  # Was 6-20 s: Lab recomputed for every pair.
    assert len(set(threads.getdata())) <= 6


async def test_a_changed_store_photo_stops_before_any_paid_call() -> None:
    photo, images, vision = tee_photo(), FakeImages(), PassingVision()
    spec = composition(photo)
    spec["photo"] = {"url": PHOTO_URL, "sha256": "0" * 64}
    with pytest.raises(AgentExecutionError):
        await run(images, vision, photo, spec)
    assert images.requests == [] and vision.requests == []


def test_contract_refuses_mismatched_process_and_design_kind() -> None:
    from pydantic import ValidationError

    from app.schemas.composition import CompositionInput

    photo = tee_photo()
    with pytest.raises(ValidationError):
        CompositionInput.model_validate(composition(photo, process="激光刻字"))
    with pytest.raises(ValidationError):
        CompositionInput.model_validate(
            composition(photo, lettering={"text": "A", "font": "builtin-latin"})
        )


async def test_a_far_off_or_wrong_text_design_is_not_delivered_as_a_deviation() -> None:
    # Close means close: an intent score under 0.5, or a finding about exact text, still fails.
    for change in (
        {"user_intent_score": 0.3},
        {"missing_requirements": ["刻字顺序错误：显示 zz&pp，应为 pp&zz"]},
        {"violations": ["the lettering reads PP instead of pp"]},
    ):
        photo, images = tee_photo(), FakeImages()
        output = await run_design(
            images,
            ScriptedVision(**{**MISSED, **change}),
            photo,
            composition(photo),
            await inventive_abstract_brief(),
        )
        assert output.asset_reviews[0].delivery is None
        with pytest.raises(ProductionWorkflowError):
            ensure_image_output_deliverable(output)


def test_text_is_set_in_a_real_face_and_refuses_a_missing_glyph() -> None:
    # 2026-10-20: the image model drew two staggered 7s with an 8 among them.
    from app.agents.image_composition import DEFAULT_FONTS
    from app.composition import typeset

    plain = typeset("77", DEFAULT_FONTS["inter"], (60, 60, 64))
    echo = typeset("77", DEFAULT_FONTS["inter"], (60, 60, 64), "offset", (190, 190, 195))
    outlined = typeset("77", DEFAULT_FONTS["oswald"], (20, 20, 20), "outline", (245, 245, 245))
    assert plain.mode == "RGBA" and plain.getchannel("A").getbbox() is not None
    assert echo.width > plain.width and echo.height > plain.height  # The echo sits beside it.
    assert (190, 190, 195, 255) in {px for px in echo.getdata()}
    assert outlined.width > 0
    with pytest.raises(CompositionError) as missing:
        typeset("一生一世", DEFAULT_FONTS["inter"], (0, 0, 0))
    assert missing.value.code == "FONT_LACKS_GLYPH"
    assert typeset("一生一世 IDO", DEFAULT_FONTS["smiley-sans"], (200, 30, 40)).width > 0
    two = typeset("HAPPY BIRTHDAY", DEFAULT_FONTS["bebas-neue"], (0, 0, 0))
    one = typeset("HAPPYBIRTHDAY", DEFAULT_FONTS["bebas-neue"], (0, 0, 0))
    assert two.height > one.height and two.width < one.width  # A long phrase breaks into 2 lines.


def test_a_text_design_is_one_of_the_three_kinds_and_only_for_area_zones() -> None:
    from app.schemas.composition import CompositionInput

    photo = tee_photo()
    text = {"text": "77", "font": "inter", "color": [60, 60, 64], "effect": "offset"}
    spec = composition(photo, artwork=None, text=text)
    value = CompositionInput.model_validate(spec)
    assert value.text is not None and value.text.text == "77"
    assert "text" not in CompositionInput.model_validate(composition(photo)).model_dump(mode="json")
    with pytest.raises(ValueError):
        CompositionInput.model_validate(composition(photo, text=text))  # Artwork and text.
    for bad in (
        {**text, "text": "\x07"},
        {**text, "color": [300, 0, 0]},
        {**text, "effect": "glow"},
    ):
        with pytest.raises(ValueError):
            CompositionInput.model_validate(composition(photo, artwork=None, text=bad))


async def test_a_text_design_is_typeset_placed_and_reviewed_without_an_image_call() -> None:
    photo, images, vision = tee_photo(), FakeImages(), PassingVision()
    text = {"text": "77", "font": "inter", "color": [60, 60, 64], "effect": "offset"}
    output = await run(
        images, vision, photo, composition(photo, artwork=None, text=text), "左胸印两个错位的7"
    )
    ensure_image_output_deliverable(output)
    assert images.requests == []  # Exact by construction: no model drew it.
    assert len(vision.requests) == 1  # Still reviewed.
    receipt = output.composition
    assert receipt is not None and receipt.text is not None and receipt.text.text == "77"
    assert receipt.artwork_prompt is None and receipt.artwork_png_base64
    assert receipt.provenance_label is False  # No render requested: nothing model-made in it.
    assert receipt.width_cm is not None and receipt.width_cm <= 8
