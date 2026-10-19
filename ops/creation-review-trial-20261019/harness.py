"""Real-model trial of the creation-review-2 engine before it goes live (user-approved 2026-10-19, about 2-3 yuan).

Runs the engine's own Image Agent composition path end to end - draw the motif, key it, place it on the unchanged
store photo, realism render, the real design review, and at most one targeted redraw - on the two creations that
failed live, with their stored brief and composition and the artwork prompt re-made by the new server rule. Runs only
inside a throwaway container of the new engine image; one stdin line carries the Ark key; calls are hard-capped.
"""
import asyncio
import base64
import hashlib
import io
import json
import re
import sys
import time
from pathlib import Path
from uuid import UUID, uuid4

sys.path.insert(0, "/app")

from PIL import Image  # noqa: E402

from app.agents.base import AgentExecutionError  # noqa: E402
from app.agents.context import AgentContext  # noqa: E402
from app.agents.image import ImageAgent  # noqa: E402
from app.image_generation.capture import ImageAssetCapture  # noqa: E402
from app.models.gateway import ModelGateway  # noqa: E402
from app.models.invocations import ModelAllowanceError, ModelClaim, digest  # noqa: E402
from app.models.providers.ark import ArkModelProvider  # noqa: E402
from app.models.types import ModelCapability  # noqa: E402
from app.schemas.creative import DesignBrief  # noqa: E402
from app.schemas.image_generation import ImageAgentInput, ImageAgentOutput  # noqa: E402

REFERENCE_ORIGINS = ["https://staging.fcztcx.com"]
IMAGE_ORIGINS = ["https://ark-acg-cn-beijing.tos-cn-beijing.volces.com"]
IMAGE_MODEL = "doubao-seedream-5-0-pro-260628"  # As the live engine (DIRECT_ARK_IMAGE_MODEL).
VISION_MODEL = "doubao-seed-2-1-pro-260628"  # As the live engine (DIRECT_ARK_VISION_MODEL).
LIMITS = {"image": 8, "vision": 4}  # Two cases, each: artwork + render + review, and at most one redraw.
TRIAL_USER = UUID("5f0c1d2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f")
OUT = Path("/out")
CASES_FILE = Path("/inputs/cases.json")
PROVIDERS = None  # Only the local dry run injects synthetic providers (and TRANSPORT for the photo fetch).
TRANSPORT = None
# The new server artwork rule (server/context/design-zones.ts, 77ffc1a64), applied to the stored prompt.
LIGHT_INK = re.compile("白|米色|米白|奶油|象牙|银|浅|淡|荧光|亮黄|柠檬")
DARK_INK = re.compile("黑|深|墨|藏青|炭|棕|褐|咖啡|灰|暗")
OLD_HEAD, OLD_STYLE = "只画一个独立的平面图案，", "扁平矢量插画风格，"  # Stored before 0eefd6c73 (10-18).
NEW_HEAD = "只画一个独立的图案，"  # Stored by 0eefd6c73 (10-19 12:10): process look, but a black ground for "米白".
LOOKS = ("适合电脑刺绣的简洁平面图案：色块清晰、轮廓干净、最多 6 种颜色，没有细小渐变和投影。", "图案本身细节清晰完整，按要求的风格呈现（可以写实）。")


class CappedJournal:
    def __init__(self) -> None:
        self.used = {"image": 0, "vision": 0}
        self.pending: dict = {}
        self.receipts: list[dict] = []
        self.case = ""
        self.allowance_id = "creation-review-trial-20261019"
        self.operations_checksum = None

    async def claim(self, identity, request_sha256, policy_sha256):
        kind = identity.capability
        if kind not in LIMITS or self.used[kind] >= LIMITS[kind]:
            raise ModelAllowanceError("model call allowance exhausted")
        self.used[kind] += 1
        claim = ModelClaim(digest(identity.model_dump(mode="json")), request_sha256, uuid4())
        self.pending[claim.token] = (time.monotonic(), identity)
        return claim

    async def complete(self, claim, receipt) -> None:
        started, identity = self.pending.pop(claim.token)
        self.receipts.append({"case": self.case, "capability": identity.capability, "variant": identity.generation_variant,
                              "asset": identity.asset_index, "seconds": round(time.monotonic() - started, 1), "output": receipt.output})


def remade(composition: dict) -> dict:
    """The stored (old-rule) artwork prompt, re-made exactly as the new server compiles it."""
    spec = json.loads(json.dumps(composition))
    artwork = spec.get("artwork")
    if not artwork:
        return spec
    prompt = artwork["prompt"]
    looks = [look for look in LOOKS if prompt.count(look) == 1]
    if prompt.startswith(OLD_HEAD) and prompt.count(OLD_STYLE) == 1:
        head = NEW_HEAD + prompt.removeprefix(OLD_HEAD).split(OLD_STYLE)[0]
    elif prompt.startswith(NEW_HEAD) and len(looks) == 1:
        head = prompt.split(looks[0])[0]
    else:
        raise SystemExit("TRIAL_PROMPT_UNEXPECTED")
    light = bool(LIGHT_INK.search(head)) and not DARK_INK.search(head)
    look = LOOKS[0] if spec["process"] == "电脑刺绣" else LOOKS[1]
    artwork["prompt"] = (head + look + f"图案完整居中、四周留白，背景是纯{'黑' if light else '白'}色，背景上没有投影、边框或任何场景。")[:2000]
    artwork["background"] = "black" if light else "white"
    return spec


def agent(provider_images, provider_vision) -> ImageAgent:
    providers = {provider_images.provider_id: provider_images, provider_vision.provider_id: provider_vision}
    gateway = ModelGateway(providers, {ModelCapability.IMAGE: provider_images.provider_id, ModelCapability.VISION: provider_vision.provider_id})
    return ImageAgent(gateway, asset_capture=ImageAssetCapture(IMAGE_ORIGINS),
                      reference_capture=ImageAssetCapture(REFERENCE_ORIGINS, **({"transport": TRANSPORT} if TRANSPORT else {})))


def save_data_url(url: str, name: str) -> dict:
    data = base64.b64decode(url.split(",", 1)[1])
    (OUT / name).write_bytes(data)
    return {"file": name, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}


async def run_case(image_agent: ImageAgent, case: dict, journal: CappedJournal) -> dict:
    journal.case = case["key"]
    spec = remade(case["composition"])
    row: dict = {"case": case["key"], "position": spec["zone"]["option"], "process": spec["process"],
                 "background": (spec.get("artwork") or {}).get("background"), "artworkPrompt": (spec.get("artwork") or {}).get("prompt")}
    agent_input = ImageAgentInput(design_brief=DesignBrief.model_validate(case["brief"]), composition=spec)
    context = AgentContext(task_id=uuid4(), project_id=uuid4(), user_id=TRIAL_USER, category="image", input=agent_input.model_dump(mode="json"))
    started = time.monotonic()
    try:
        output = ImageAgentOutput.model_validate((await image_agent.execute(context)).output)
    except AgentExecutionError as error:
        root = error.__cause__ or error
        row.update(status="engine-failed", error=type(root).__name__, code=getattr(root, "code", None))
        return row
    finally:
        row["seconds"] = round(time.monotonic() - started, 1)
    review, receipt = output.visual_review, output.composition
    row.update(status="delivered" if review.passed and output.quality.passed else "review-rejected",
               reviewPassed=review.passed, qualityPassed=output.quality.passed, redraws=output.auto_refine_count,
               missing=review.missing_requirements, violations=review.violations, scores={"score": review.score,
               "userIntent": review.user_intent_score, "aesthetic": review.aesthetic_coherence},
               render=receipt.render if receipt else None, renderMetrics=receipt.render_metrics if receipt else None,
               printCm=[receipt.width_cm, receipt.height_cm] if receipt else None,
               delivered=save_data_url(output.images[0].url, case["key"] + "-final.jpg"))
    return row


async def fetch_model_images(journal: CappedJournal) -> None:
    """Every image the model returned, for people to look at (download only; no further model call)."""
    import httpx
    async with httpx.AsyncClient(timeout=60, follow_redirects=False, trust_env=False) as client:
        for index, item in enumerate(journal.receipts):
            if item["capability"] != "image":
                continue
            url = item["output"]["images"][0]["url"]
            name = f"{item['case']}-model-{index:02d}-{item['variant']}-asset{item['asset']}.png"
            try:
                if url.startswith("data:"):
                    save_data_url(url, name)
                elif any(url.startswith(origin + "/") for origin in IMAGE_ORIGINS):
                    (OUT / name).write_bytes((await client.get(url)).raise_for_status().content)
                item["file"] = name
            except Exception as error:  # Never fatal: the delivered image and verdicts are already kept.
                item["file"] = "download-failed:" + type(error).__name__
            item["output"] = {k: v for k, v in item["output"]["images"][0].items() if k != "url"}


def main() -> int:
    secret = json.loads(sys.stdin.buffer.readline(4096))
    cases = json.loads(CASES_FILE.read_text(encoding="utf-8"))
    journal = CappedJournal()
    if secret == {"mode": "check"}:
        for case in cases:
            ImageAgentInput(design_brief=DesignBrief.model_validate(case["brief"]), composition=remade(case["composition"]))
        ArkModelProvider(api_key="check-only-placeholder-key", image_model=IMAGE_MODEL, vision_model=VISION_MODEL, journal=journal,  # type: ignore[arg-type]
                         reference_origins=REFERENCE_ORIGINS, image_origins=IMAGE_ORIGINS, policy_version=3)
        print(json.dumps({"status": "creation-review-trial-check-passed", "cases": [c["key"] for c in cases],
                          "backgrounds": [(remade(c["composition"]).get("artwork") or {}).get("background") for c in cases],
                          "limits": LIMITS, "paidCalls": 0}), flush=True)
        return 0
    if PROVIDERS is not None:
        images, vision = PROVIDERS(journal)
    else:
        key = secret.pop("arkApiKey")
        if secret or not isinstance(key, str) or not key.strip():
            raise SystemExit("HARNESS_INPUT_INVALID")
        images = vision = ArkModelProvider(api_key=key, image_model=IMAGE_MODEL, vision_model=VISION_MODEL, journal=journal,  # type: ignore[arg-type]
                                           reference_origins=REFERENCE_ORIGINS, image_origins=IMAGE_ORIGINS, vision_max_output_tokens=4000,
                                           policy_version=3, timeout_seconds=120, image_timeout_seconds=300)
        key = ""
    image_agent = agent(images, vision)

    async def run() -> list[dict]:
        rows = []
        for case in cases:
            row = await run_case(image_agent, case, journal)
            print(json.dumps({"status": "creation-review-trial-progress", "case": row["case"], "result": row["status"],
                              "seconds": row["seconds"]}, ensure_ascii=False), flush=True)
            rows.append(row)
        await fetch_model_images(journal)
        return rows

    rows = asyncio.run(run())
    report = {"format": "ido-creation-review-trial-v1", "imageModel": IMAGE_MODEL, "visionModel": VISION_MODEL, "limits": LIMITS,
              "used": journal.used, "unresolved": len(journal.pending), "calls": journal.receipts, "cases": rows}
    with open(OUT / "results.json", "x", encoding="utf-8") as handle:
        json.dump(report, handle, ensure_ascii=False, indent=1)
    print(json.dumps({"status": "creation-review-trial-finished", "used": journal.used,
                      "delivered": [r["case"] for r in rows if r["status"] == "delivered"]}, ensure_ascii=False), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
