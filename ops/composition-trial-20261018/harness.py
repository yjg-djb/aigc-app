"""Full-pipeline trial of the composition redesign on four products (user-approved, about 3 yuan).

Per case: the image model draws only the artwork (plain background, keyed out by code); the engine composition
module places it in the store zone on the unchanged photo; the image model then re-renders only a crop around
the design for realism; code pastes back only the design pixels after checking that the shape held. Every
outcome is kept side by side (deterministic and hybrid) for people to judge. Runs only inside a throwaway
container from the live agent image; one stdin line carries the Ark key; capped calls, never retried.
"""
import asyncio
import base64
import hashlib
import io
import json
import sys
import time
from pathlib import Path
from uuid import uuid4

sys.path.insert(0, "/app")

import httpx  # noqa: E402
from PIL import Image, ImageChops, ImageFilter, ImageStat  # noqa: E402

from app.models.invocations import ModelAllowanceError, ModelClaim, digest  # noqa: E402
from app.models.providers.ark import ArkModelProvider  # noqa: E402
from app.models.types import ModelCapability, ModelRequest  # noqa: E402

REFERENCE_ORIGINS = ["https://staging.fcztcx.com"]
IMAGE_ORIGINS = ["https://ark-acg-cn-beijing.tos-cn-beijing.volces.com"]
IMAGE_MODEL = "doubao-seedream-5-0-pro-260628"
VISION_MODEL = "doubao-seed-2-1-pro-260628"  # Policy needs both; no visual check is called.
LIMIT = 7  # 3 artworks + 4 in-zone renders.
TRANSPORT = None  # Only the local dry run injects a synthetic vendor.
PHOTO_ORIGIN = "https://staging.fcztcx.com/mobile-candidate/static/experience-catalog-v1/"
OUT = "/out/"
WORK = Path("/tmp/trial")


class CappedJournal:
    def __init__(self) -> None:
        self.used = 0
        self.pending: dict = {}
        self.calls: list[dict] = []
        self.allowance_id = "composition-trial-20261018"
        self.operations_checksum = None

    async def claim(self, identity, request_sha256, policy_sha256):
        if identity.capability != "image" or self.used >= LIMIT:
            raise ModelAllowanceError("model call allowance exhausted")
        self.used += 1
        claim = ModelClaim(digest(identity.model_dump(mode="json")), request_sha256, uuid4())
        self.pending[claim.token] = time.monotonic()
        return claim

    async def complete(self, claim, receipt) -> None:
        self.calls.append({"seconds": round(time.monotonic() - self.pending.pop(claim.token), 2), "status": "completed"})

    def close(self) -> None:
        self.calls += [{"status": "unresolved"} for _ in self.pending]
        self.pending.clear()


def data_url(image: Image.Image) -> str:
    out = io.BytesIO()
    image.convert("RGB").save(out, format="PNG")
    return "data:image/png;base64," + base64.b64encode(out.getvalue()).decode("ascii")


async def fetch(url: str, origins: list[str]) -> bytes:
    if not any(url.startswith(origin + "/") for origin in origins):
        raise ValueError("unexpected image origin")
    async with httpx.AsyncClient(timeout=60, follow_redirects=False, trust_env=False, transport=TRANSPORT) as client:
        response = await client.get(url)
        response.raise_for_status()
        return response.content


async def generate(api: ArkModelProvider, prompt: str, size: tuple[int, int], reference: str | None = None,
                   negative: str = "") -> Image.Image:
    params: dict = {"count": 1, "width": size[0], "height": size[1], "negative_prompt": negative}
    if reference:
        params["reference_images"] = [reference]
    result = await api.generate(ModelRequest(capability=ModelCapability.IMAGE, prompt=prompt, parameters=params,
        metadata={"task_id": str(uuid4()), "user_id": "5f0c1d2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f", "project_id": str(uuid4()),
                  "asset_kind": "design", "asset_index": "0", "generation_variant": "initial"}))
    image = result.output["images"][0]
    return Image.open(io.BytesIO(await fetch(image["url"], IMAGE_ORIGINS))).convert("RGB")


def key_out(image: Image.Image, background: str) -> Image.Image:
    """Plain-background artwork to RGBA: distance from the background colour becomes coverage."""
    rgb = image.convert("RGB")
    corners = [rgb.getpixel(p) for p in ((4, 4), (rgb.width - 5, 4), (4, rgb.height - 5), (rgb.width - 5, rgb.height - 5))]
    base = tuple(sorted(c[i] for c in corners)[1] for i in range(3))
    distance = ImageChops.difference(rgb, Image.new("RGB", rgb.size, base)).convert("L")
    alpha = distance.point(lambda v: 0 if v < 28 else min(255, (v - 28) * 4))
    # The image model stamps an "AI生成" mark in the bottom-right corner of every image: it is not artwork.
    # Blank that corner before keying so the mark can never be placed onto a product.
    alpha.paste(0, (round(rgb.width * 0.72), round(rgb.height * 0.86), rgb.width, rgb.height))
    art = rgb.copy()
    art.putalpha(alpha.filter(ImageFilter.MedianFilter(3)))
    box = art.getchannel("A").point(lambda v: 255 if v > 64 else 0).getbbox()
    if box is None:
        raise ValueError("ARTWORK_EMPTY")
    return art.crop(box)


def mask_count(mask: Image.Image) -> int:
    return sum(mask.histogram()[128:])


def harmonize_check(original: Image.Image, composite: Image.Image, rendered: Image.Image) -> tuple[Image.Image, dict]:
    """Keep only the design pixels from the model render, and only if the design's shape and colour held."""
    design = ImageChops.difference(composite, original).convert("L").point(lambda v: 255 if v > 18 else 0)
    keep = design.filter(ImageFilter.MaxFilter(7)).filter(ImageFilter.GaussianBlur(1.5))
    changed = ImageChops.difference(rendered, original).convert("L").point(lambda v: 255 if v > 18 else 0)
    near = keep.point(lambda v: 255 if v > 0 else 0)
    rendered_design = ImageChops.multiply(changed, near)  # What the model drew where the design may be.
    inter = mask_count(ImageChops.multiply(design, rendered_design))
    iou = inter / max(1, mask_count(ImageChops.lighter(design, rendered_design)))
    outside = ImageChops.multiply(changed, ImageChops.invert(near))
    outside_share = mask_count(outside) / max(1, original.width * original.height)
    a = ImageStat.Stat(composite, mask=design).mean if mask_count(design) else [0, 0, 0]
    b = ImageStat.Stat(rendered, mask=design).mean if mask_count(design) else [0, 0, 0]
    colour_shift = max(abs(x - y) for x, y in zip(a[:3], b[:3]))
    # Position: the drawn design's extent may not drift from the placed one (store position is exact).
    placed, drawn = design.getbbox(), rendered_design.getbbox()
    drift = 1e9
    if placed and drawn:
        size = max(placed[2] - placed[0], placed[3] - placed[1])
        drift = max(abs(placed[k] - drawn[k]) for k in range(4)) / max(1, size)
    accepted = iou >= 0.6 and colour_shift <= 40 and drift <= 0.06
    merged = Image.composite(rendered, composite, keep) if accepted else composite
    return merged, {"designIoU": round(iou, 3), "colourShift": round(colour_shift, 1), "positionDrift": round(drift, 3),
                    "modelChangedOutsideShare": round(outside_share, 4), "accepted": accepted}


async def hybrid(api: ArkModelProvider, photo: Image.Image, composite: Image.Image, box: tuple[int, int, int, int],
                 prompt: str, name: str) -> tuple[Image.Image, dict]:
    # Square crop around the design: only square sizes are proven on this account (1024 and 2048).
    margin = max(48, round(max(box[2] - box[0], box[3] - box[1]) * 0.35))
    side = min(photo.width, photo.height, max(box[2] - box[0], box[3] - box[1]) + 2 * margin)
    cx, cy = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
    left = round(min(max(0, cx - side / 2), photo.width - side))
    top = round(min(max(0, cy - side / 2), photo.height - side))
    crop = (left, top, left + side, top + side)
    region = composite.crop(crop)
    size = (2048, 2048)
    upscaled = region.resize(size, Image.Resampling.LANCZOS)
    started = time.monotonic()
    rendered = (await generate(api, prompt, size, reference=data_url(upscaled))).resize(region.size, Image.Resampling.LANCZOS)
    seconds = round(time.monotonic() - started, 1)
    merged_region, metrics = harmonize_check(photo.crop(crop), region, rendered)
    out = composite.copy()
    out.paste(merged_region, crop[:2])
    if ImageChops.difference(out, photo).getbbox() is not None:
        changed = ImageChops.difference(out, photo).getbbox()
        if not (changed[0] >= crop[0] and changed[1] >= crop[1] and changed[2] <= crop[2] and changed[3] <= crop[3]):
            raise ValueError("HYBRID_TOUCHED_PRODUCT")
    rendered.save(OUT + name + "-model-crop.png")
    return out, {**metrics, "seconds": seconds, "crop": crop, "modelSize": size}


def save(image: Image.Image, name: str) -> dict:
    out = io.BytesIO(); image.save(out, format="PNG")
    data = out.getvalue()
    with open(OUT + name, "xb") as handle:
        handle.write(data)
    return {"file": name, "sha256": hashlib.sha256(data).hexdigest()}


async def run(api: ArkModelProvider, spec: dict, log) -> list[dict]:
    from app.composition import AreaZone, BandZone, FontSource, compose_artwork, engrave_band

    rows = []
    for case in spec["cases"]:
        row: dict = {"case": case["key"]}
        started = time.monotonic()
        try:
            if case["photo"].startswith("inline:"):
                photo = Image.open(WORK / case["photo"].removeprefix("inline:")).convert("RGB")
            else:
                photo = Image.open(io.BytesIO(await fetch(PHOTO_ORIGIN + case["photo"], REFERENCE_ORIGINS))).convert("RGB")
            row["original"] = save(photo, case["key"] + "-0-original.png")
            if case["kind"] == "artwork":
                t0 = time.monotonic()
                drawn = await generate(api, case["artworkPrompt"], (1024, 1024), negative=case.get("negative", ""))
                row["artworkSeconds"] = round(time.monotonic() - t0, 1)
                save(drawn, case["key"] + "-1-artwork-raw.png")
                art = key_out(drawn, case["background"])
                composite = photo
                boxes = []
                t1 = time.monotonic()
                for zone_spec in case["zones"]:
                    zone = AreaZone.model_validate(zone_spec)
                    result = compose_artwork(composite, art, zone, case["process"], width_cm=case.get("widthCm"))
                    composite, boxes = result.image, boxes + [result.changed_box]
                    row.setdefault("production", []).append({k: v for k, v in result.production.items() if k != "file"})
                row["composeSeconds"] = round(time.monotonic() - t1, 2)
            else:
                zone = BandZone.model_validate(case["zone"])
                t1 = time.monotonic()
                result = engrave_band(photo, case["text"], FontSource("builtin-latin"), zone)
                composite, boxes = result.image, [result.changed_box]
                row["production"] = [result.production]
                row["composeSeconds"] = round(time.monotonic() - t1, 2)
            row["deterministic"] = save(composite, case["key"] + "-2-composed.png")
            union = (min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes))
            merged, metrics = await hybrid(api, photo, composite, union, case["renderPrompt"], case["key"])
            row["hybrid"] = {**save(merged, case["key"] + "-3-hybrid.png"), **metrics}
            row["status"] = "completed"
        except Exception as exc:  # Fixed codes only; never retried.
            row.update(status="failed", error=type(exc).__name__, code=getattr(exc, "code", None),
                       httpStatus=getattr(exc, "http_status", None), detail=str(exc)[:120] if isinstance(exc, ValueError) else None)
        row["seconds"] = round(time.monotonic() - started, 1)
        log({"case": case["key"], "status": row["status"], "seconds": row["seconds"]})
        rows.append(row)
    return rows


def unpack(bundle: dict) -> None:
    for name, payload in bundle["files"].items():
        path = WORK / name
        path.parent.mkdir(parents=True, exist_ok=True)
        data = base64.b64decode(payload)
        if hashlib.sha256(data).hexdigest() != bundle["pins"][name]:
            raise SystemExit("BUNDLE_CHANGED")
        path.write_bytes(data)
    import app
    app.__path__.append(str(WORK / "overlay/app"))  # The composition module is not in the live image yet.


def main() -> int:
    secret = json.loads(sys.stdin.buffer.readline(4096))
    bundle = json.loads(open("/inputs/bundle.json", "rb").read())
    unpack(bundle)
    spec = json.loads((WORK / "trial.json").read_text(encoding="utf-8"))
    journal = CappedJournal()
    if secret == {"mode": "check"}:
        from app.composition import AreaZone, BandZone, compose_artwork  # noqa: F401
        for case in spec["cases"]:
            for zone in case.get("zones", [case.get("zone")]):
                (AreaZone if case["kind"] == "artwork" else BandZone).model_validate(zone)
        ArkModelProvider(api_key="check-only-placeholder-key", image_model=IMAGE_MODEL, vision_model=VISION_MODEL, journal=journal,  # type: ignore[arg-type]
                         reference_origins=REFERENCE_ORIGINS, image_origins=IMAGE_ORIGINS, policy_version=3)
        print(json.dumps({"status": "composition-trial-check-passed", "cases": len(spec["cases"]), "limit": LIMIT, "paidCalls": 0}), flush=True)
        return 0
    key = secret.pop("arkApiKey")
    if secret or not isinstance(key, str) or not key.strip():
        raise SystemExit("HARNESS_INPUT_INVALID")
    api = ArkModelProvider(api_key=key, image_model=IMAGE_MODEL, vision_model=VISION_MODEL, journal=journal,  # type: ignore[arg-type]
                           reference_origins=REFERENCE_ORIGINS, image_origins=IMAGE_ORIGINS, vision_max_output_tokens=4000,
                           policy_version=3, timeout_seconds=120, image_timeout_seconds=300, transport=TRANSPORT)
    key = ""

    def log(event: dict) -> None:
        print(json.dumps({"status": "composition-trial-progress", **event}, ensure_ascii=False), flush=True)

    rows = asyncio.run(run(api, spec, log))
    journal.close()
    report = {"format": "ido-composition-trial-results-v1", "model": IMAGE_MODEL, "limit": LIMIT, "imagesCalled": journal.used,
              "unresolved": sum(1 for c in journal.calls if c["status"] == "unresolved"), "calls": journal.calls, "cases": rows}
    with open(OUT + "results.json", "x", encoding="utf-8") as handle:
        json.dump(report, handle, ensure_ascii=False, indent=1)
    print(json.dumps({"status": "composition-trial-finished", "calls": journal.used,
                      "completed": sum(r["status"] == "completed" for r in rows)}), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
