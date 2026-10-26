"""Composition branch of the Image Agent: the store photo is kept; only the zone gets the design.

Order: fetch the pinned store photo -> draw the artwork (or set the lettering) -> compose in the
zone -> provenance label -> bounded JPEG. The Image Agent reviews exactly these bytes. Only a
composite that passed is given the optional in-zone realism render (render_design), kept when the
merge check holds, and the rendered bytes are reviewed again before they replace the flat ones.
"""

from __future__ import annotations

import asyncio
import base64
import logging
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass, replace
from hashlib import sha256
from io import BytesIO
from pathlib import Path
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
    typeset,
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
from app.composition.render import artwork_palette, snap_to_palette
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
# The render is pasted back at the crop's own size: a crop up to this side gains nothing from a 2048
# render, which took 62-91 s against 35-43 s at 1024 (live 2026-10-19).
RENDER_SMALL_SIZE = 1024
RENDER_NEGATIVE = (
    "新增褶皱，改变面料，改变光线，改变颜色，放大图案，缩小图案，"
    "移动图案，新增图案，文字，水印，边框"
)
COMPOSITION_PROVIDER = "ido-composition"
FONT_DIR = Path(__file__).resolve().parents[1] / "composition" / "fonts"
# Licensed faces (SIL OFL 1.1, composition/fonts/README.md); only smiley-sans has Chinese.
DEFAULT_FONTS: Mapping[str, FontSource] = {
    "builtin-latin": FontSource("builtin-latin"),
    "inter": FontSource("inter", str(FONT_DIR / "Inter-opsz-wght.ttf"), (32, 800)),
    "oswald": FontSource("oswald", str(FONT_DIR / "Oswald-wght.ttf"), (700,)),
    "bebas-neue": FontSource("bebas-neue", str(FONT_DIR / "BebasNeue-Regular.ttf")),
    "smiley-sans": FontSource("smiley-sans", str(FONT_DIR / "SmileySans-Oblique.ttf")),
}


@dataclass(frozen=True)
class PendingRender:
    """What a later realism pass needs: the unlabelled composite and where the design changed it."""

    photo: Image.Image
    composite: Image.Image
    changed_box: tuple[int, int, int, int]
    prompt: str
    mark: Image.Image | None
    mark_width: int


@dataclass(frozen=True)
class ComposedDesign:
    asset: ImageAsset
    receipt: CompositionReceipt
    photo_reference: str  # The store photo as an inline image, for the design review's reference.
    pending: PendingRender | None = None  # Set when a requested render has not run yet.

    def with_render(self, state: str, metrics: Mapping[str, float | bool | str]) -> ComposedDesign:
        """The flat composite is delivered; its receipt says what became of the render."""
        receipt = self.receipt.model_copy(update={"render": state, "render_metrics": dict(metrics)})
        return replace(self, receipt=receipt, pending=None)


def render_size(crop: tuple[int, int, int, int]) -> int:
    side = max(crop[2] - crop[0], crop[3] - crop[1])
    return RENDER_SMALL_SIZE if side <= RENDER_SMALL_SIZE else RENDER_SIZE


async def _model_image(
    *,
    context: AgentContext,
    agent_input: ImageAgentInput,
    invoke: Callable[[ModelRequest], Awaitable[ModelResponse]],
    normalize: Callable[[ModelResponse], list[ImageAsset]],
    asset_capture: ImageAssetCapture,
    variant: str,
    prompt: str,
    negative: str,
    size: int,
    index: int,
    reference: str | None,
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


async def _deliverable(
    final: Image.Image, mark: Image.Image | None, mark_width: int, composition: CompositionInput
) -> ImageAsset:
    if mark is not None and not composition.photo.provenance_marked:
        final, _label = await asyncio.to_thread(apply_mark, final, mark, mark_width)
    data = await asyncio.to_thread(encode_within, final)
    image = Image.open(BytesIO(data))
    return ImageAsset(
        url="data:image/jpeg;base64," + base64.b64encode(data).decode("ascii"),
        mime_type="image/jpeg",
        width=image.width,
        height=image.height,
        provider=COMPOSITION_PROVIDER,
        model="composition-v1",
        content_sha256=sha256(data).hexdigest(),
        byte_length=len(data),
    )


async def render_design(
    composed: ComposedDesign,
    *,
    context: AgentContext,
    agent_input: ImageAgentInput,
    composition: CompositionInput,
    invoke: Callable[[ModelRequest], Awaitable[ModelResponse]],
    normalize: Callable[[ModelResponse], list[ImageAsset]],
    asset_capture: ImageAssetCapture,
    variant: str,
) -> tuple[ComposedDesign | None, str, dict[str, float | bool | str]]:
    """The realism pass on a reviewed composite: the rendered design, or None and why not."""
    pending = composed.pending
    if pending is None:
        return None, composed.receipt.render, dict(composed.receipt.render_metrics)
    crop = square_crop(pending.photo.size, pending.changed_box)
    size = render_size(crop)
    reference = await asyncio.to_thread(_render_reference, pending.composite, crop, size)
    try:
        rendered = await _model_image(
            context=context,
            agent_input=agent_input,
            invoke=invoke,
            normalize=normalize,
            asset_capture=asset_capture,
            variant=variant,
            prompt=pending.prompt,
            negative=RENDER_NEGATIVE,
            size=size,
            index=1,
            reference=reference,
        )
    except CompositionError:
        raise
    except Exception:  # A failed realism pass never blocks the verified composite; never retried.
        return None, "failed", {}
    merged, measured = await asyncio.to_thread(
        _merge, pending.photo, pending.composite, rendered, crop
    )
    metrics: dict[str, float | bool | str] = dict(measured)
    if not metrics["accepted"]:
        return None, "rejected", metrics
    final = pending.composite.copy()
    final.paste(merged, crop[:2])
    mark, mark_width = pending.mark, pending.mark_width
    if mark is None:  # Model pixels are now in the delivered image: label it.
        mark, mark_width = standard_label(), LABEL_REFERENCE_WIDTH
    asset = await _deliverable(final, mark, mark_width, composition)
    receipt = composed.receipt.model_copy(
        update={"render": "accepted", "render_metrics": metrics, "provenance_label": True}
    )
    return replace(composed, asset=asset, receipt=receipt, pending=None), "accepted", metrics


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
        ground = (255, 255, 255) if composition.artwork.background == "white" else (0, 0, 0)
        palette = artwork_palette(art, zone, composition.process, ground=ground)
        if palette is not None:  # Limited inks: the keyed rim's blends become clean ink edges.
            art = snap_to_palette(art, palette, ground)
        if composition.artwork.ink is not None:
            art = recolor(art, composition.artwork.ink)
    result = compose_artwork(
        photo, art, zone, composition.process, width_cm=composition.artwork.width_cm
    )
    return result, _motif_png(art)


def _place_text(
    photo: Image.Image, zone: AreaZone, composition: CompositionInput, face: FontSource
) -> tuple[CompositionResult, str | None]:
    """Set the brief's exact text in its face and place it like a drawn motif (CPU only)."""
    spec = composition.text
    assert spec is not None  # Guaranteed by the caller.
    art = typeset(spec.text, face, spec.color, spec.effect, spec.effect_color)
    result = compose_artwork(photo, art, zone, composition.process, width_cm=spec.width_cm)
    return result, _motif_png(art)


def _render_reference(final: Image.Image, crop: tuple[int, int, int, int], size: int) -> str:
    return _data_url(final.crop(crop).resize((size, size), Image.Resampling.LANCZOS))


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
    render: bool = True,
) -> ComposedDesign:
    """The flat composite; with render=False a requested realism pass is left to render_design."""
    photo_capture = await reference_capture.capture_remote(
        composition.photo.url, provider="store-catalog", model="design-zone-photo"
    )
    if photo_capture.content_sha256 != composition.photo.sha256:
        raise CompositionError("STORE_PHOTO_CHANGED")  # Zones were measured on exactly this photo.
    # Pixel work runs in a worker thread: on the event loop it froze the engine's API for tens of
    # seconds (embroidery, 2026-10-19), the App API timed out on it and the whole stack was stopped.
    photo = await asyncio.to_thread(_pixels, photo_capture.review_image.url)
    zone = composition.zone

    mark: Image.Image | None = None
    mark_width = ARTWORK_SIZE
    artwork_png: str | None = None
    if composition.artwork is not None:
        if not isinstance(zone, AreaZone):
            raise CompositionError("ARTWORK_NEEDS_AREA_ZONE")
        raw = await _model_image(
            context=context,
            agent_input=agent_input,
            invoke=invoke,
            normalize=normalize,
            asset_capture=asset_capture,
            variant=variant,
            prompt=_motif_prompt(composition.artwork.prompt, agent_input) + (feedback or ""),
            negative=composition.artwork.negative_prompt,
            size=ARTWORK_SIZE,
            index=0,
            reference=None,
        )
        mark, mark_width = standard_label(), LABEL_REFERENCE_WIDTH
        result, artwork_png = await asyncio.to_thread(
            _place_artwork, context, raw, photo, zone, composition
        )
    elif composition.text is not None:
        # Text, numbers and names are set by code in a licensed face: exact, no image call.
        if not isinstance(zone, AreaZone):
            raise CompositionError("TEXT_NEEDS_AREA_ZONE")
        face = fonts.get(composition.text.font)
        if face is None:
            raise CompositionError("FONT_NOT_AVAILABLE")
        if composition.render is not None:  # The realism pass is model output: label it.
            mark, mark_width = standard_label(), LABEL_REFERENCE_WIDTH
        result, artwork_png = await asyncio.to_thread(_place_text, photo, zone, composition, face)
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
    pending = (
        PendingRender(
            photo, result.image, result.changed_box, composition.render.prompt, mark, mark_width
        )
        if composition.render is not None
        else None
    )
    asset = await _deliverable(result.image, mark, mark_width, composition)
    receipt = CompositionReceipt(
        option=zone.option,
        view=zone.view,
        process=composition.process,
        photo_sha256=composition.photo.sha256,
        artwork_prompt=composition.artwork.prompt if composition.artwork else None,
        artwork_png_base64=artwork_png,
        lettering=composition.lettering,
        text=composition.text,
        width_cm=result.width_cm,
        height_cm=result.height_cm,
        changed_box=result.changed_box,
        render="not_requested",
        render_metrics={},
        provenance_label=mark is not None or composition.photo.provenance_marked,
    )
    composed = ComposedDesign(asset, receipt, photo_capture.review_image.url, pending)
    if not render or pending is None:
        return composed
    rendered, state, metrics = await render_design(
        composed,
        context=context,
        agent_input=agent_input,
        composition=composition,
        invoke=invoke,
        normalize=normalize,
        asset_capture=asset_capture,
        variant=variant,
    )
    return rendered if rendered is not None else composed.with_render(state, metrics)
