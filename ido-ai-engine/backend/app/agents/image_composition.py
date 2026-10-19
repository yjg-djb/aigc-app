"""Composition branch of the Image Agent: the store photo is kept; only the zone gets the design.

Order: fetch the pinned store photo -> draw the artwork (or set the lettering) -> compose in the
zone -> optional in-zone realism render, kept only when the merge check holds -> provenance label
-> bounded JPEG. The Image Agent then runs its normal design review on exactly these bytes.
"""

from __future__ import annotations

import asyncio
import base64
import logging
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass
from hashlib import sha256
from io import BytesIO
from typing import TYPE_CHECKING

from PIL import Image

from app.agents.context import AgentContext
from app.composition import (
    AreaZone,
    BandZone,
    CompositionError,
    CompositionResult,
    FontSource,
    PlateZone,
    compose_artwork,
    engrave_band,
    engrave_plate,
)
from app.composition.finish import (
    LABEL_REFERENCE_WIDTH,
    apply_mark,
    as_panel,
    encode_within,
    key_out,
    merge_render,
    recolor,
    square_crop,
    standard_label,
)
from app.models.types import ModelCapability, ModelRequest, ModelResponse
from app.schemas.composition import CompositionInput, CompositionReceipt
from app.schemas.image_generation import ImageAgentInput, ImageAsset

if TYPE_CHECKING:
    from app.image_generation.capture import ImageAssetCapture

logger = logging.getLogger(__name__)
ARTWORK_SIZE = 1024
# The keyed motif travels in the task result next to the delivered JPEG (<= 420 KB, ~560k chars);
# the server reads the whole response within 1 MiB and stores no motif: it stays a small thumbnail.
MOTIF_BUDGET_CHARS = 64_000
MOTIF_PROMPT_CHARS = 1_800
RENDER_SIZE = 2048
COMPOSITION_PROVIDER = "ido-composition"
DEFAULT_FONTS: Mapping[str, FontSource] = {"builtin-latin": FontSource("builtin-latin")}


@dataclass(frozen=True)
class ComposedDesign:
    asset: ImageAsset
    receipt: CompositionReceipt
    photo_reference: str  # The store photo as an inline image, for the design review's reference.


def _pixels(data_url: str) -> Image.Image:
    return Image.open(BytesIO(base64.b64decode(data_url.split(",", 1)[1]))).convert("RGB")


def _motif_png(art: Image.Image) -> str | None:
    """The keyed motif as palette PNG, shrunk to the budget (a reference, not the print master)."""
    motif = art.convert("RGBA")
    motif.thumbnail((768, 768))
    while True:
        out = BytesIO()
        motif.quantize(colors=256, method=Image.Quantize.FASTOCTREE).save(
            out, format="PNG", optimize=True
        )
        encoded = base64.b64encode(out.getvalue()).decode("ascii")
        if len(encoded) <= MOTIF_BUDGET_CHARS:
            return encoded
        if max(motif.size) <= 160:
            return None
        motif = motif.resize(
            (max(1, round(motif.width * 0.75)), max(1, round(motif.height * 0.75)))
        )


def _motif_prompt(base: str, agent_input: ImageAgentInput) -> str:
    """The server's motif prompt plus the brief's own 图案 lines (counts, palette, detail).

    The brief is written after the server compiled the composition, and the design review checks
    the image against it; without these lines the model never saw what it is reviewed for.
    """
    brief = agent_input.design_brief
    items = brief.design_spec.must_have if brief.design_spec else brief.design_elements
    details = [
        item.split("：", 1)[-1].split(":", 1)[-1].strip()
        for item in items
        if item.startswith(("图案：", "图案:"))
    ]
    details = [item for item in details if item]
    if not details:
        return base
    return (base + "画面细节（必须体现）：" + "；".join(details))[:MOTIF_PROMPT_CHARS] + "。"


def _data_url(image: Image.Image) -> str:
    out = BytesIO()
    image.convert("RGB").save(out, format="PNG")
    return "data:image/png;base64," + base64.b64encode(out.getvalue()).decode("ascii")


def _place_artwork(
    context: AgentContext,
    raw: Image.Image,
    photo: Image.Image,
    zone: AreaZone,
    composition: CompositionInput,
) -> tuple[CompositionResult, str | None]:
    """Key the drawn motif out of its ground and place it in the zone (CPU only, off the loop)."""
    assert composition.artwork is not None  # Guaranteed by the caller.
    try:
        art = key_out(raw, composition.artwork.background)
    except CompositionError as error:
        if error.code not in ("ARTWORK_BACKGROUND_UNEXPECTED", "ARTWORK_BACKGROUND_NOT_FLAT"):
            raise
        # The model drew a full scene instead of a motif on plain ground: use it whole.
        logger.warning("composition artwork_as_panel task=%s", context.task_id)
        art = as_panel(raw)
    else:
        if composition.artwork.ink is not None:
            art = recolor(art, composition.artwork.ink)
    result = compose_artwork(
        photo, art, zone, composition.process, width_cm=composition.artwork.width_cm
    )
    return result, _motif_png(art)


def _render_reference(final: Image.Image, crop: tuple[int, int, int, int]) -> str:
    return _data_url(final.crop(crop).resize((RENDER_SIZE, RENDER_SIZE), Image.Resampling.LANCZOS))


def _merge(
    photo: Image.Image, final: Image.Image, rendered: Image.Image, crop: tuple[int, int, int, int]
) -> tuple[Image.Image, dict[str, float | bool]]:
    size = (crop[2] - crop[0], crop[3] - crop[1])
    return merge_render(
        photo.crop(crop), final.crop(crop), rendered.resize(size, Image.Resampling.LANCZOS)
    )


async def compose_design(
    *,
    context: AgentContext,
    agent_input: ImageAgentInput,
    composition: CompositionInput,
    invoke: Callable[[ModelRequest], Awaitable[ModelResponse]],
    normalize: Callable[[ModelResponse], list[ImageAsset]],
    asset_capture: ImageAssetCapture,
    reference_capture: ImageAssetCapture,
    fonts: Mapping[str, FontSource] = DEFAULT_FONTS,
    variant: str = "initial",
    feedback: str | None = None,
) -> ComposedDesign:
    photo_capture = await reference_capture.capture_remote(
        composition.photo.url, provider="store-catalog", model="design-zone-photo"
    )
    if photo_capture.content_sha256 != composition.photo.sha256:
        raise CompositionError("STORE_PHOTO_CHANGED")  # Zones were measured on exactly this photo.
    # Pixel work runs in a worker thread: on the event loop it froze the engine's API for tens of
    # seconds (embroidery, 2026-10-19), the App API timed out on it and the whole stack was stopped.
    photo = await asyncio.to_thread(_pixels, photo_capture.review_image.url)
    zone = composition.zone

    async def model_image(
        prompt: str, negative: str, size: int, index: int, reference: str | None
    ) -> Image.Image:
        response = await invoke(
            ModelRequest(
                capability=ModelCapability.IMAGE,
                prompt=prompt,
                provider=agent_input.provider,
                model=agent_input.model,
                parameters={
                    "count": 1,
                    "width": size,
                    "height": size,
                    "negative_prompt": negative,
                    "reference_images": [reference] if reference else [],
                },
                metadata={
                    "task_id": str(context.task_id),
                    "user_id": str(context.user_id),
                    "project_id": str(context.project_id),
                    "asset_kind": "design",
                    "asset_index": str(index),
                    "title": agent_input.design_brief.title,
                    "product_type": agent_input.design_brief.product_type or "creative product",
                    "generation_variant": variant,
                },
            )
        )
        assets = normalize(response)
        if len(assets) != 1:
            raise CompositionError("MODEL_IMAGE_COUNT")
        captured = await asset_capture.capture(assets[0])
        return await asyncio.to_thread(_pixels, captured.review_image.url)

    mark: Image.Image | None = None
    mark_width = ARTWORK_SIZE
    artwork_png: str | None = None
    if composition.artwork is not None:
        if not isinstance(zone, AreaZone):
            raise CompositionError("ARTWORK_NEEDS_AREA_ZONE")
        raw = await model_image(
            _motif_prompt(composition.artwork.prompt, agent_input) + (feedback or ""),
            composition.artwork.negative_prompt,
            ARTWORK_SIZE,
            0,
            None,
        )
        mark, mark_width = standard_label(), LABEL_REFERENCE_WIDTH
        result, artwork_png = await asyncio.to_thread(
            _place_artwork, context, raw, photo, zone, composition
        )
    else:
        lettering = composition.lettering
        assert lettering is not None  # Guaranteed by CompositionInput.
        face = fonts.get(lettering.font)
        if face is None:
            raise CompositionError("FONT_NOT_AVAILABLE")
        if isinstance(zone, BandZone):
            result = await asyncio.to_thread(engrave_band, photo, lettering.text, face, zone)
        elif isinstance(zone, PlateZone):
            result = await asyncio.to_thread(engrave_plate, photo, lettering.text, face, zone)
        else:
            raise CompositionError("LETTERING_NEEDS_BAND_OR_PLATE")
    final = result.image
    render_state, metrics = "not_requested", dict[str, float | bool]()
    if composition.render is not None:
        crop = square_crop(photo.size, result.changed_box)
        reference = await asyncio.to_thread(_render_reference, final, crop)
        try:
            rendered = await model_image(
                composition.render.prompt,
                "新增褶皱，改变面料，改变光线，改变颜色，放大图案，缩小图案，"
                "移动图案，新增图案，文字，水印，边框",
                RENDER_SIZE,
                1,
                reference,
            )
        except CompositionError:
            raise
        except (
            Exception
        ):  # A failed realism pass never blocks the verified composite; it is never retried.
            render_state = "failed"
        else:
            merged, metrics = await asyncio.to_thread(_merge, photo, final, rendered, crop)
            render_state = "accepted" if metrics["accepted"] else "rejected"
            if metrics["accepted"]:
                final = final.copy()
                final.paste(merged, crop[:2])
                if mark is None:  # Model pixels are now in the delivered image: label it.
                    mark, mark_width = standard_label(), LABEL_REFERENCE_WIDTH
    if mark is not None and not composition.photo.provenance_marked:
        final, _label = await asyncio.to_thread(apply_mark, final, mark, mark_width)
    data = await asyncio.to_thread(encode_within, final)
    image = Image.open(BytesIO(data))
    asset = ImageAsset(
        url="data:image/jpeg;base64," + base64.b64encode(data).decode("ascii"),
        mime_type="image/jpeg",
        width=image.width,
        height=image.height,
        provider=COMPOSITION_PROVIDER,
        model="composition-v1",
        content_sha256=sha256(data).hexdigest(),
        byte_length=len(data),
    )
    receipt = CompositionReceipt(
        option=zone.option,
        view=zone.view,
        process=composition.process,
        photo_sha256=composition.photo.sha256,
        artwork_prompt=composition.artwork.prompt if composition.artwork else None,
        artwork_png_base64=artwork_png,
        lettering=composition.lettering,
        width_cm=result.width_cm,
        height_cm=result.height_cm,
        changed_box=result.changed_box,
        render=render_state,
        render_metrics=metrics,
        provenance_label=mark is not None or composition.photo.provenance_marked,
    )
    return ComposedDesign(asset, receipt, photo_capture.review_image.url)
