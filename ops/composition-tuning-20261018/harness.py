"""Composition tuning trial (2026-10-18, user-approved, about 1.5 yuan): only the in-zone render is new.

Reuses the artwork the model drew in the first trial, so the one variable is the realism render:
  - small motifs (jeans stars) are rendered per leg in a close crop, so the model sees them large;
  - the ski back is rendered with two prompt variants that forbid changing the cloth;
  - a black T-shirt tests light ink on dark cloth.
The merge and its check come from merge.py (the same file verified offline on the first trial's renders).
Runs only inside a throwaway container from the live agent image; one stdin line carries the Ark key.
"""
import asyncio
import base64
import hashlib
import importlib.util
import io
import json
import sys
import time
from pathlib import Path
from uuid import uuid4

sys.path.insert(0, "/app")

import httpx  # noqa: E402
from PIL import Image, ImageChops, ImageFilter  # noqa: E402

from app.models.invocations import ModelAllowanceError, ModelClaim, digest  # noqa: E402
from app.models.providers.ark import ArkModelProvider  # noqa: E402
from app.models.types import ModelCapability, ModelRequest  # noqa: E402

REFERENCE_ORIGINS = ["https://staging.fcztcx.com"]
IMAGE_ORIGINS = ["https://ark-acg-cn-beijing.tos-cn-beijing.volces.com"]
IMAGE_MODEL = "doubao-seedream-5-0-pro-260628"
VISION_MODEL = "doubao-seed-2-1-pro-260628"  # Policy needs both; no visual check is called.
LIMIT = 5  # jeans 2 legs, ski 2 prompt variants, black tee 1.
TRANSPORT = None  # Only the local dry run injects a synthetic vendor.
PHOTO_ORIGIN = "https://staging.fcztcx.com/mobile-candidate/static/experience-catalog-v1/"
OUT = "/out/"
WORK = Path("/tmp/tuning")


class CappedJournal:
    def __init__(self) -> None:
        self.used = 0
        self.pending: dict = {}
        self.calls: list[dict] = []
        self.allowance_id = "composition-tuning-20261018"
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


async def render(api: ArkModelProvider, prompt: str, reference: Image.Image) -> Image.Image:
    result = await api.generate(ModelRequest(capability=ModelCapability.IMAGE, prompt=prompt,
        parameters={"count": 1, "width": 2048, "height": 2048, "negative_prompt": NEGATIVE, "reference_images": [data_url(reference)]},
        metadata={"task_id": str(uuid4()), "user_id": "5f0c1d2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f", "project_id": str(uuid4()),
                  "asset_kind": "design", "asset_index": "0", "generation_variant": "initial"}))
    image = result.output["images"][0]
    return Image.open(io.BytesIO(await fetch(image["url"], IMAGE_ORIGINS))).convert("RGB")


NEGATIVE = "新增褶皱，改变面料，改变光线，改变颜色，放大图案，缩小图案，移动图案，新增图案，文字，水印，边框"


def key_out(image: Image.Image) -> Image.Image:
    """Plain-background artwork to RGBA; the model's corner mark is blanked first (never artwork)."""
    rgb = image.convert("RGB")
    corners = [rgb.getpixel(p) for p in ((4, 4), (rgb.width - 5, 4), (4, rgb.height - 5), (rgb.width - 5, rgb.height - 5))]
    base = tuple(sorted(c[i] for c in corners)[1] for i in range(3))
    alpha = ImageChops.difference(rgb, Image.new("RGB", rgb.size, base)).convert("L").point(lambda v: 0 if v < 28 else min(255, (v - 28) * 4))
    alpha.paste(0, (round(rgb.width * 0.72), round(rgb.height * 0.86), rgb.width, rgb.height))
    art = rgb.copy()
    art.putalpha(alpha.filter(ImageFilter.MedianFilter(3)))
    box = art.getchannel("A").point(lambda v: 255 if v > 64 else 0).getbbox()
    if box is None:
        raise ValueError("ARTWORK_EMPTY")
    return art.crop(box)


def square_crop(photo: Image.Image, box: tuple[int, int, int, int]) -> tuple[int, int, int, int]:
    size = max(box[2] - box[0], box[3] - box[1])
    margin = max(48, round(size * 0.35))
    side = min(photo.width, photo.height, size + 2 * margin)
    cx, cy = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
    left = round(min(max(0, cx - side / 2), photo.width - side))
    top = round(min(max(0, cy - side / 2), photo.height - side))
    return left, top, left + side, top + side


def save(image: Image.Image, name: str) -> dict:
    out = io.BytesIO(); image.save(out, format="PNG")
    with open(OUT + name, "xb") as handle:
        handle.write(out.getvalue())
    return {"file": name, "sha256": hashlib.sha256(out.getvalue()).hexdigest()}


async def run(api: ArkModelProvider, spec: dict, merge, log) -> list[dict]:
    from app.composition import AreaZone, compose_artwork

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
            art = key_out(Image.open(WORK / case["artwork"]))
            if case.get("ink"):  # Same drawing in another ink colour (white on black cloth).
                alpha = art.getchannel("A"); art = Image.new("RGBA", art.size, tuple(case["ink"]) + (255,)); art.putalpha(alpha)
            composite, boxes = photo, []
            for zone_spec in case["zones"]:
                result = compose_artwork(composite, art, AreaZone.model_validate(zone_spec), case["process"], width_cm=case.get("widthCm"))
                composite, boxes = result.image, boxes + [result.changed_box]
            row["deterministic"] = save(composite, case["key"] + "-2-composed.png")
            final, renders = composite, []
            for index, group in enumerate(case["groups"]):
                part = [boxes[i] for i in group]
                union = (min(b[0] for b in part), min(b[1] for b in part), max(b[2] for b in part), max(b[3] for b in part))
                crop = square_crop(photo, union)
                chosen = False  # The first accepted variant of a group is used; later ones are kept for comparison only.
                for variant, prompt in enumerate(case["prompts"]):
                    t0 = time.monotonic()
                    try:
                        drawn = (await render(api, prompt, composite.crop(crop).resize((2048, 2048), Image.Resampling.LANCZOS)))
                    except Exception as exc:
                        renders.append({"group": index, "variant": variant, "status": "failed", "error": type(exc).__name__,
                                        "code": getattr(exc, "code", None), "httpStatus": getattr(exc, "http_status", None)})
                        continue
                    drawn = drawn.resize((crop[2] - crop[0], crop[3] - crop[1]), Image.Resampling.LANCZOS)
                    name = f"{case['key']}-g{index}-v{variant}"
                    drawn.save(OUT + name + "-model-crop.png")
                    merged, metrics = merge(photo.crop(crop), composite.crop(crop), drawn)
                    candidate = final.copy(); candidate.paste(merged, crop[:2])
                    renders.append({"group": index, "variant": variant, "status": "completed", "crop": crop,
                                    "seconds": round(time.monotonic() - t0, 1), **metrics})
                    if metrics["accepted"] and not chosen:
                        final, chosen = candidate, True
                    save(candidate, name + "-3-hybrid.png")
            changed = ImageChops.difference(final, photo).getbbox()
            row.update(renders=renders, final=save(final, case["key"] + "-4-final.png"), status="completed",
                       finalChangedBox=changed)
        except Exception as exc:  # Fixed codes only; never retried.
            row.update(status="failed", error=type(exc).__name__, detail=str(exc)[:120] if isinstance(exc, ValueError) else None)
        row["seconds"] = round(time.monotonic() - started, 1)
        log({"case": case["key"], "status": row["status"], "seconds": row["seconds"]})
        rows.append(row)
    return rows


def unpack(bundle: dict):
    for name, payload in bundle["files"].items():
        data = base64.b64decode(payload)
        if hashlib.sha256(data).hexdigest() != bundle["pins"][name]:
            raise SystemExit("BUNDLE_CHANGED")
        path = WORK / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    import app
    app.__path__.append(str(WORK / "overlay/app"))  # The composition module is not in the live image yet.
    spec = importlib.util.spec_from_file_location("tuning_merge", WORK / "merge.py")
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    return module.merge


def main() -> int:
    secret = json.loads(sys.stdin.buffer.readline(4096))
    merge = unpack(json.loads(open("/inputs/bundle.json", "rb").read()))
    spec = json.loads((WORK / "tuning.json").read_text(encoding="utf-8"))
    journal = CappedJournal()
    calls = sum(len(case["groups"]) * len(case["prompts"]) for case in spec["cases"])
    if calls > LIMIT:
        raise SystemExit("TOO_MANY_CALLS")
    if secret == {"mode": "check"}:
        from app.composition import AreaZone
        for case in spec["cases"]:
            for zone in case["zones"]:
                AreaZone.model_validate(zone)
            key_out(Image.open(WORK / case["artwork"]))
        ArkModelProvider(api_key="check-only-placeholder-key", image_model=IMAGE_MODEL, vision_model=VISION_MODEL, journal=journal,  # type: ignore[arg-type]
                         reference_origins=REFERENCE_ORIGINS, image_origins=IMAGE_ORIGINS, policy_version=3)
        print(json.dumps({"status": "composition-tuning-check-passed", "cases": len(spec["cases"]), "calls": calls, "limit": LIMIT,
                          "paidCalls": 0}), flush=True)
        return 0
    key = secret.pop("arkApiKey")
    if secret or not isinstance(key, str) or not key.strip():
        raise SystemExit("HARNESS_INPUT_INVALID")
    api = ArkModelProvider(api_key=key, image_model=IMAGE_MODEL, vision_model=VISION_MODEL, journal=journal,  # type: ignore[arg-type]
                           reference_origins=REFERENCE_ORIGINS, image_origins=IMAGE_ORIGINS, vision_max_output_tokens=4000,
                           policy_version=3, timeout_seconds=120, image_timeout_seconds=300, transport=TRANSPORT)
    key = ""

    def log(event: dict) -> None:
        print(json.dumps({"status": "composition-tuning-progress", **event}, ensure_ascii=False), flush=True)

    rows = asyncio.run(run(api, spec, merge, log))
    journal.close()
    report = {"format": "ido-composition-tuning-results-v1", "model": IMAGE_MODEL, "limit": LIMIT, "imagesCalled": journal.used,
              "unresolved": sum(1 for c in journal.calls if c["status"] == "unresolved"), "calls": journal.calls, "cases": rows}
    with open(OUT + "results.json", "x", encoding="utf-8") as handle:
        json.dump(report, handle, ensure_ascii=False, indent=1)
    print(json.dumps({"status": "composition-tuning-finished", "calls": journal.used,
                      "completed": sum(r["status"] == "completed" for r in rows),
                      "accepted": {r["case"]: [x.get("accepted") for x in r.get("renders", [])] for r in rows}}), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
