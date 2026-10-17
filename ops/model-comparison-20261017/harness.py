"""Paid model comparison: the engine's real creation and display flows under three model pairs.

Runs only inside a throwaway container started from the live agent image (engine code at /app). Reads one JSON
line on stdin (the Ark key, nothing else secret), then cases.json and the platform's licensed default model photo
from read-only mounts. Every paid call goes through an in-memory journal with hard per-pair caps (the same claim
and complete contract as the production allowance journal); a refused, failed or unresolved call is never retried.
Writes images and results.json to /out. Never touches the business database, live tasks or live configuration.
"""
import asyncio
import base64
import hashlib
import json
import sys
import time
from uuid import UUID, uuid4

sys.path.insert(0, "/app")

import httpx  # noqa: E402

from app.agents.creative import CreativeAgent  # noqa: E402
from app.agents.image import ImageAgent  # noqa: E402
from app.agents.intent import IntentRoutingAgent  # noqa: E402
from app.agents.manager import AgentManager  # noqa: E402
from app.agents.presentation import PresentationAgent  # noqa: E402
from app.agents.validation import DesignValidationAgent  # noqa: E402
from app.image_generation.capture import ImageAssetCapture  # noqa: E402
from app.memory.creative_profiles import CreativeProfileService, InMemoryCreativeProfileStore  # noqa: E402
from app.models.gateway import ModelGateway  # noqa: E402
from app.models.invocations import ModelAllowanceError, ModelClaim, digest  # noqa: E402
from app.models.providers.ark import ArkModelProvider  # noqa: E402
from app.models.providers.hash_embedding import HashEmbeddingProvider  # noqa: E402
from app.models.types import ModelCapability  # noqa: E402
from app.presentation.service import PresentationService  # noqa: E402
from app.presentation.store import RuntimePresentationTaskStore  # noqa: E402
from app.schemas.presentation import CreatePresentationRequest  # noqa: E402
from app.schemas.production import CreateCreativeProductionRequest, CreativeProductionInput  # noqa: E402
from app.schemas.tasks import CreateTaskRequest  # noqa: E402
from app.tasks.orchestrator import TaskOrchestrator  # noqa: E402
from app.tasks.store import InMemoryTaskStore  # noqa: E402
from app.workflows.creative_workflow import CREATIVE_PRODUCTION_CATEGORY  # noqa: E402
from app.workflows.engine import WorkflowEngine  # noqa: E402

REFERENCE_ORIGINS = ["https://staging.fcztcx.com"]  # Live DIRECT_ARK_REFERENCE_ORIGINS.
IMAGE_ORIGINS = ["https://ark-acg-cn-beijing.tos-cn-beijing.volces.com"]  # Live IMAGE_CAPTURE_ALLOWED_ORIGINS.
PAIRS = [
    {"id": "A", "label": "现状", "image": "doubao-seedream-5-0-pro-260628", "vision": "doubao-seed-2-1-pro-260628"},
    {"id": "B", "label": "快速档", "image": "doubao-seedream-5-0-flash-260915", "vision": "doubao-seed-2-1-lite-260915"},
    {"id": "C", "label": "原图模型+新检查", "image": "doubao-seedream-5-0-pro-260628", "vision": "doubao-seed-2-1-lite-260915"},
]
LIMITS = {"image": 24, "vision": 30}  # Per pair; 12 tasks, at most one repair each.
RUN = ("B", "C")  # v2: pair A completed in v1 (2026-10-17); B and C failed while their new models were not yet enabled.
TRANSPORT = None  # Only the local dry run injects the engine's synthetic vendor; never set on the server.


class CappedJournal:
    """Claim/complete contract of PostgresModelJournal, in memory, with hard caps and a call log."""

    def __init__(self) -> None:
        self.used = {"image": 0, "vision": 0}
        self.pending: dict[UUID, dict[str, object]] = {}
        self.calls: list[dict[str, object]] = []
        self.errors: list[dict[str, object]] = []
        self.allowance_id = "model-comparison-20261017"
        self.operations_checksum = None

    async def claim(self, identity, request_sha256: str, policy_sha256: str) -> ModelClaim:
        capability = identity.capability
        if self.used[capability] >= LIMITS[capability]:
            self.calls.append({"capability": capability, "status": "refused_cap", "task": str(identity.task_id)})
            raise ModelAllowanceError("model call allowance exhausted")
        self.used[capability] += 1
        claim = ModelClaim(digest(identity.model_dump(mode="json")), request_sha256, uuid4())
        self.pending[claim.token] = {"capability": capability, "asset_kind": identity.asset_kind,
            "variant": identity.generation_variant, "task": str(identity.task_id), "started": time.monotonic()}
        return claim

    async def complete(self, claim: ModelClaim, receipt) -> None:
        entry = self.pending.pop(claim.token)
        entry["seconds"] = round(time.monotonic() - float(entry.pop("started")), 2)
        entry["status"] = "completed"
        entry["usage"] = receipt.usage.model_dump(mode="json") if receipt.usage else None
        if receipt.capability == ModelCapability.VISION:
            entry["review"] = receipt.output
        self.calls.append(entry)

    def close(self) -> None:
        for entry in self.pending.values():  # Spent and unresolved: counted, never retried.
            entry["seconds"] = round(time.monotonic() - float(entry.pop("started")), 2)
            entry["status"] = "unresolved"
            self.calls.append(entry)
        self.pending.clear()


def services(key: str, pair: dict[str, str], journal: CappedJournal):
    gateway = ModelGateway()
    embedding = HashEmbeddingProvider(256)
    gateway.register(embedding)
    gateway.route(ModelCapability.EMBEDDING, embedding.provider_id)
    provider = ArkModelProvider(api_key=key, image_model=pair["image"], vision_model=pair["vision"], journal=journal,  # type: ignore[arg-type]
        reference_origins=REFERENCE_ORIGINS, image_origins=IMAGE_ORIGINS, vision_max_output_tokens=4000, policy_version=3,
        timeout_seconds=120, image_timeout_seconds=300, transport=TRANSPORT)
    original = provider.generate

    async def recorded(request):
        try:
            return await original(request)
        except Exception as exc:  # Fixed codes and HTTP status only; vendor prose never reaches these errors.
            journal.errors.append({"task": str(request.metadata.get("task_id")), "capability": request.capability.value,
                "asset_kind": request.metadata.get("asset_kind"), "variant": request.metadata.get("generation_variant"),
                "error": type(exc).__name__, "code": getattr(exc, "code", None), "httpStatus": getattr(exc, "http_status", None),
                "message": str(exc)[:160] if type(exc).__name__ in ("ArkProviderError", "ModelAllowanceError") else None})
            raise

    provider.generate = recorded  # type: ignore[method-assign]
    gateway.register(provider)
    gateway.route(ModelCapability.IMAGE, provider.provider_id)
    gateway.route(ModelCapability.VISION, provider.provider_id)
    # Same agents and thresholds as app.tasks.dependencies / app.presentation.dependencies with live settings.
    manager = AgentManager()
    manager.register(IntentRoutingAgent(gateway))
    manager.register(CreativeAgent(gateway, CreativeProfileService(InMemoryCreativeProfileStore())))
    manager.register(ImageAgent(gateway, None, asset_capture=ImageAssetCapture(IMAGE_ORIGINS, transport=TRANSPORT)))
    presentation = PresentationAgent(gateway, require_visual_review=True, min_fidelity_score=0.80, min_aesthetic_score=0.80,
        asset_capture=ImageAssetCapture(IMAGE_ORIGINS, transport=TRANSPORT), reference_capture=ImageAssetCapture(REFERENCE_ORIGINS, transport=TRANSPORT))
    manager.register(presentation)
    manager.register(DesignValidationAgent(gateway, require_visual_review=True, min_visual_score=0.80, min_aesthetic_score=0.80))
    orchestrator = TaskOrchestrator(WorkflowEngine(manager), InMemoryTaskStore())
    display_manager = AgentManager()
    display_manager.register(presentation)
    return orchestrator, PresentationService(display_manager, RuntimePresentationTaskStore(InMemoryTaskStore()))


async def fetch(url: str) -> bytes:
    if url.startswith("data:"):
        return base64.b64decode(url.split(",", 1)[1])
    if not any(url.startswith(origin + "/") for origin in IMAGE_ORIGINS):
        raise ValueError("unexpected image origin")
    async with httpx.AsyncClient(timeout=60, follow_redirects=False, trust_env=False, transport=TRANSPORT) as client:
        response = await client.get(url)
        response.raise_for_status()
        if len(response.content) > 16 * 1024 * 1024:
            raise ValueError("image too large")
        return response.content


def save(name: str, data: bytes) -> dict[str, object]:
    with open("/out/" + name, "xb") as handle:
        handle.write(data)
    return {"file": name, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}


def data_url(mime: str, data: bytes) -> str:
    return "data:" + mime + ";base64," + base64.b64encode(data).decode("ascii")


def summary_of_review(review) -> dict[str, object]:
    value = review if isinstance(review, dict) else {}
    keep = ("passed", "score", "aesthetic_score", "aesthetic_coherence", "core_design_preserved", "product_structure_valid",
            "presentation_intent_satisfied", "failed_checks", "issues", "summary")
    return {key: value[key] for key in keep if key in value}


def calls_for(journal: CappedJournal, task: str) -> list[dict[str, object]]:
    return [{k: v for k, v in call.items() if k not in ("task",)} for call in journal.calls if call.get("task") == task]


def errors_for(journal: CappedJournal, task: str) -> list[dict[str, object]]:
    return [{k: v for k, v in error.items() if k != "task"} for error in journal.errors if error.get("task") == task]


async def creation(orchestrator: TaskOrchestrator, pair: dict[str, str], case: dict, journal: CappedJournal):
    request = CreateCreativeProductionRequest.model_validate(case["creationBody"])
    production = CreativeProductionInput.model_validate(request.model_dump(exclude={"project_id", "user_id"}))
    task = await orchestrator.submit(CreateTaskRequest(project_id=request.project_id, user_id=request.user_id,
        category=CREATIVE_PRODUCTION_CATEGORY, input=production.model_dump(mode="json", exclude_none=True),
        metadata={"source": "production_api", "phase": 5}))
    started = time.monotonic()
    done = await orchestrator.execute(task.task_id)
    record: dict[str, object] = {"status": done.status.value, "seconds": round(time.monotonic() - started, 1), "error": done.error}
    result = done.result if isinstance(done.result, dict) else {}
    image = result.get("image_agent") if isinstance(result.get("image_agent"), dict) else {}
    creative = result.get("creative_agent") if isinstance(result.get("creative_agent"), dict) else {}
    record["calls"] = calls_for(journal, str(task.task_id))
    record["providerErrors"] = errors_for(journal, str(task.task_id))
    try:
        record["trace"] = [event.model_dump(mode="json") for event in (await orchestrator.trace(task.task_id)).events]
    except Exception as exc:
        record["traceError"] = type(exc).__name__
    record["quality"] = image.get("quality")
    record["visualReview"] = summary_of_review(image.get("visual_review"))
    record["autoRefineCount"] = image.get("auto_refine_count")
    images = image.get("images") if isinstance(image.get("images"), list) else []
    source = None
    if images:
        try:
            data = await fetch(str(images[0]["url"]))
            record["image"] = save(f"{pair['id']}-{case['key']}-creation.png", data)
            source = {"data": data, "mime": images[0].get("mime_type", "image/png"), "brief": creative.get("design_brief")}
        except Exception as exc:  # The image link may expire; record and continue without retry.
            record["imageError"] = type(exc).__name__
    passed = done.status.value == "completed" and isinstance(record["quality"], dict) and record["quality"].get("passed") is True
    record["deliverable"] = bool(passed and source)
    return record, (source if passed else None)


async def display(service: PresentationService, pair: dict[str, str], case: dict, source: dict, person: bytes, users: dict):
    options = {"auto_select_outputs": False, "generate_model_display": True, "generate_scene": False, "generate_poster": False,
               "scene_description": case["display"]["scene"]}
    project = str(uuid4())
    if case["display"]["slot"]:
        # Same body as display-try-on-preparation-service.ts (try_on_v2) with inline bytes for the short-lived links.
        body = {"user_id": users["user"], "project_id": project, "try_on": {"contract_version": "try_on_v2",
            "person": {"asset": {"url": data_url("image/png", person), "mime_type": "image/png"}, "content_sha256": hashlib.sha256(person).hexdigest()},
            "garments": [{"item_id": case["display"]["itemId"], "slot": case["display"]["slot"],
                "asset": {"url": data_url(source["mime"], source["data"]), "mime_type": source["mime"]},
                "content_sha256": hashlib.sha256(source["data"]).hexdigest(), **({"design_brief": source["brief"]} if source["brief"] else {})}]},
            "options": {**options, "max_auto_refine": 1}}
    else:
        # Same body as display-agent-command.ts for a confirmed work with a selected model (APP: outputs model_display).
        body = {"user_id": users["user"], "project_id": project, "design_asset": {"url": data_url(source["mime"], source["data"]), "mime_type": source["mime"]},
            "design_brief": source["brief"], "options": {**options, "model_reference_url": data_url("image/png", person)}}
    task = await service.submit(CreatePresentationRequest.model_validate(body))
    started = time.monotonic()
    done = await service.execute(task.task_id)
    record: dict[str, object] = {"mode": "try_on_v2" if case["display"]["slot"] else "confirmed_work", "status": done.status.value,
        "seconds": round(time.monotonic() - started, 1), "error": done.error}
    record["calls"] = calls_for(users["journal"], str(task.task_id))
    record["providerErrors"] = errors_for(users["journal"], str(task.task_id))
    if done.result is not None:
        record["reviews"] = [summary_of_review(review.model_dump(mode="json")) for review in done.result.reviews]
        record["completion"] = done.result.completion_state.value
        for index, asset in enumerate(done.result.generated_assets[:1]):
            try:
                record["image"] = save(f"{pair['id']}-{case['key']}-display.png", await fetch(asset.url))
            except Exception as exc:
                record["imageError"] = type(exc).__name__
    return record


async def run_pair(key: str, pair: dict[str, str], cases: list[dict], person: bytes, user: str, log) -> dict[str, object]:
    journal = CappedJournal()
    orchestrator, presentation = services(key, pair, journal)
    rows = []
    for case in cases:
        row: dict[str, object] = {"case": case["key"]}
        try:
            row["creation"], source = await creation(orchestrator, pair, case, journal)
        except Exception as exc:
            row["creation"], source = {"status": "harness_error", "error": type(exc).__name__}, None
        if source is not None:
            try:
                row["display"] = await display(presentation, pair, case, source, person, {"user": user, "journal": journal})
            except Exception as exc:
                row["display"] = {"status": "harness_error", "error": type(exc).__name__}
        else:
            row["display"] = {"status": "skipped_no_deliverable_design"}
        rows.append(row)
        log({"pair": pair["id"], "case": case["key"], "creation": row["creation"].get("status"), "display": row["display"].get("status")})
    journal.close()
    return {"pair": pair, "rows": rows, "calls": journal.used, "unresolved": [c for c in journal.calls if c.get("status") == "unresolved"],
            "providerErrors": journal.errors,
            "refusedByCap": sum(1 for c in journal.calls if c.get("status") == "refused_cap")}


def check(cases: dict) -> int:
    """Zero-cost preflight in the live image: every import, service and request body, no network, no key."""
    for pair in PAIRS:
        if pair["id"] in RUN:
            services("check-only-placeholder-key", pair, CappedJournal())
    for case in cases["cases"]:
        request = CreateCreativeProductionRequest.model_validate(case["creationBody"])
        CreativeProductionInput.model_validate(request.model_dump(exclude={"project_id", "user_id"}))
    print(json.dumps({"status": "model-comparison-check-passed", "pairs": [p["id"] for p in PAIRS if p["id"] in RUN], "cases": len(cases["cases"]),
                      "limits": LIMITS, "paidCalls": 0}), flush=True)
    return 0


def main() -> int:
    line = sys.stdin.buffer.readline(4096)
    secret = json.loads(line)
    cases = json.loads(open("/inputs/cases.json", "rb").read())
    person = open("/inputs/person.png", "rb").read()
    if hashlib.sha256(person).hexdigest() != cases["personImage"]["sha256"]:
        raise SystemExit("PERSON_IMAGE_CHANGED")
    if secret == {"mode": "check"}:
        return check(cases)
    key = secret.pop("arkApiKey")
    if secret or not isinstance(key, str) or not key.strip():
        raise SystemExit("HARNESS_INPUT_INVALID")

    def log(event: dict[str, object]) -> None:
        print(json.dumps({"status": "model-comparison-progress", **event}, ensure_ascii=False), flush=True)

    async def everything():
        return await asyncio.gather(*(run_pair(key, pair, cases["cases"], person, cases["user"], log) for pair in PAIRS if pair["id"] in RUN))

    started = time.time()
    results = asyncio.run(everything())
    key = ""
    report = {"format": "ido-model-comparison-results-v1", "startedAt": started, "finishedAt": time.time(), "limits": LIMITS,
              "cases": [{k: c[k] for k in ("key", "sku", "productName", "productType", "userRequest", "designerReply", "manufacturing")} for c in cases["cases"]],
              "pairs": results}
    with open("/out/results.json", "x", encoding="utf-8") as handle:
        json.dump(report, handle, ensure_ascii=False, indent=1, default=str)
    used = {r["pair"]["id"]: r["calls"] for r in results}
    print(json.dumps({"status": "model-comparison-finished", "calls": used}, ensure_ascii=False), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
