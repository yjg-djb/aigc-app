"""Generate the missing back-view catalog photos of the experience store (18 images, user-approved option 1).

Runs only inside a throwaway container from the live agent image (engine code at /app), like the model comparison:
one stdin line carries the Ark key; views.json comes from a read-only mount; every image call goes through an
in-memory journal capped at 18 images and 0 visual checks, never retried. Images are reviewed by people before
any catalog use; nothing here writes the catalog, the database or live configuration.
"""
import asyncio
import hashlib
import json
import sys
import time
from uuid import uuid4

sys.path.insert(0, "/app")

import httpx  # noqa: E402

from app.models.invocations import ModelAllowanceError, ModelClaim, digest  # noqa: E402
from app.models.providers.ark import ArkModelProvider  # noqa: E402
from app.models.types import ModelCapability, ModelRequest  # noqa: E402

REFERENCE_ORIGINS = ["https://staging.fcztcx.com"]
IMAGE_ORIGINS = ["https://ark-acg-cn-beijing.tos-cn-beijing.volces.com"]
IMAGE_MODEL = "doubao-seedream-5-0-pro-260628"  # The enabled production image model.
VISION_MODEL = "doubao-seed-2-1-pro-260628"  # Policy needs both; no visual check is called.
LIMIT = 18
TRANSPORT = None  # Only the local dry run injects a synthetic vendor.
CONCURRENCY = 3


class CappedJournal:
    def __init__(self) -> None:
        self.used = 0
        self.pending: dict = {}
        self.calls: list[dict] = []
        self.allowance_id = "catalog-back-views-20261017"
        self.operations_checksum = None

    async def claim(self, identity, request_sha256, policy_sha256):
        if identity.capability != "image" or self.used >= LIMIT:
            raise ModelAllowanceError("model call allowance exhausted")
        self.used += 1
        claim = ModelClaim(digest(identity.model_dump(mode="json")), request_sha256, uuid4())
        self.pending[claim.token] = {"task": str(identity.task_id), "started": time.monotonic()}
        return claim

    async def complete(self, claim, receipt) -> None:
        entry = self.pending.pop(claim.token)
        entry["seconds"] = round(time.monotonic() - entry.pop("started"), 2)
        entry["status"] = "completed"
        self.calls.append(entry)

    def close(self) -> None:
        for entry in self.pending.values():
            entry["seconds"] = round(time.monotonic() - entry.pop("started"), 2)
            entry["status"] = "unresolved"
            self.calls.append(entry)
        self.pending.clear()


def provider(key: str, journal: CappedJournal) -> ArkModelProvider:
    return ArkModelProvider(api_key=key, image_model=IMAGE_MODEL, vision_model=VISION_MODEL, journal=journal,  # type: ignore[arg-type]
        reference_origins=REFERENCE_ORIGINS, image_origins=IMAGE_ORIGINS, vision_max_output_tokens=4000, policy_version=3,
        timeout_seconds=120, image_timeout_seconds=300, transport=TRANSPORT)


def request(view: dict, user: str) -> ModelRequest:
    return ModelRequest(capability=ModelCapability.IMAGE, prompt=view["prompt"],
        parameters={"count": 1, "width": 2048, "height": 2048, "negative_prompt": view["negative"], "reference_images": [view["reference"]]},
        metadata={"task_id": str(uuid4()), "user_id": user, "project_id": str(uuid4()), "asset_kind": "design",
                  "asset_index": "0", "generation_variant": "initial"})


async def fetch(url: str) -> bytes:
    if not any(url.startswith(origin + "/") for origin in IMAGE_ORIGINS):
        raise ValueError("unexpected image origin")
    async with httpx.AsyncClient(timeout=60, follow_redirects=False, trust_env=False, transport=TRANSPORT) as client:
        response = await client.get(url)
        response.raise_for_status()
        if len(response.content) > 16 * 1024 * 1024:
            raise ValueError("image too large")
        return response.content


async def one(api: ArkModelProvider, view: dict, user: str, gate: asyncio.Semaphore, log) -> dict:
    async with gate:
        started = time.monotonic()
        row: dict = {"key": view["key"], "sku": view["sku"], "view": view["view"]}
        try:
            result = await api.generate(request(view, user))
            image = result.output["images"][0]
            data = await fetch(image["url"])
            name = view["key"] + ".png"
            with open("/out/" + name, "xb") as handle:
                handle.write(data)
            row.update(status="completed", file=name, bytes=len(data), sha256=hashlib.sha256(data).hexdigest(),
                       width=image.get("width"), height=image.get("height"))
        except Exception as exc:  # Fixed codes only; never retried.
            row.update(status="failed", error=type(exc).__name__, code=getattr(exc, "code", None), httpStatus=getattr(exc, "http_status", None))
        row["seconds"] = round(time.monotonic() - started, 1)
        log({"key": view["key"], "status": row["status"], "seconds": row["seconds"]})
        return row


def main() -> int:
    secret = json.loads(sys.stdin.buffer.readline(4096))
    views = json.loads(open("/inputs/views.json", "rb").read())
    if secret == {"mode": "check"}:
        provider("check-only-placeholder-key", CappedJournal())
        for view in views["views"]:
            request(view, views["user"])
        print(json.dumps({"status": "back-views-check-passed", "views": len(views["views"]), "limit": LIMIT, "paidCalls": 0}), flush=True)
        return 0
    key = secret.pop("arkApiKey")
    if secret or not isinstance(key, str) or not key.strip():
        raise SystemExit("HARNESS_INPUT_INVALID")
    if len(views["views"]) > LIMIT:
        raise SystemExit("TOO_MANY_VIEWS")

    def log(event: dict) -> None:
        print(json.dumps({"status": "back-views-progress", **event}, ensure_ascii=False), flush=True)

    async def everything():
        journal = CappedJournal()
        api = provider(key, journal)
        gate = asyncio.Semaphore(CONCURRENCY)
        rows = await asyncio.gather(*(one(api, view, views["user"], gate, log) for view in views["views"]))
        journal.close()
        return rows, journal

    rows, journal = asyncio.run(everything())
    key = ""
    report = {"format": "ido-catalog-back-views-results-v1", "model": IMAGE_MODEL, "limit": LIMIT, "imagesCalled": journal.used,
              "unresolved": sum(1 for c in journal.calls if c["status"] == "unresolved"), "views": rows}
    with open("/out/results.json", "x", encoding="utf-8") as handle:
        json.dump(report, handle, ensure_ascii=False, indent=1)
    print(json.dumps({"status": "back-views-finished", "calls": journal.used, "completed": sum(r["status"] == "completed" for r in rows)}), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
