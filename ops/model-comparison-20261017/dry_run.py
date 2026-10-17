"""Local dry run of harness.py with the engine's synthetic vendor (tests/ark_fixture.py). No real model call.

Run inside a disposable container with the engine source at /app and this folder at /harness:
  python -I -B /harness/dry_run.py
The harness, agents, provider, captures and journal are the real code; only vendor HTTP is synthetic.
"""
import asyncio
import importlib.util
import io
import json
import re
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, "/app")
import httpx  # noqa: E402

from tests.ark_fixture import ArkFixture  # noqa: E402
from tests.image_fixtures import png_bytes  # noqa: E402

spec = importlib.util.spec_from_file_location("harness", "/harness/harness.py")
H = importlib.util.module_from_spec(spec)
spec.loader.exec_module(H)

fixture = ArkFixture(model_display_review=True)


GARMENT = re.compile(r"item_id=([0-9a-f-]{36}), slot=([a-z_]+)")


async def handle(request: httpx.Request) -> httpx.Response:
    response = await fixture.handle(request)
    if request.method != "POST" or not request.url.path.endswith("/chat/completions"):
        return response
    garments = sorted(set(GARMENT.findall(request.content.decode())))
    if not garments:
        return response
    # Try-on review: the structured outfit evidence a real vision model returns (see test_display_refinement_references).
    payload = response.json(); review = json.loads(payload["choices"][0]["message"]["content"]); passed = review["passed"]
    review["try_on"] = {"person_count": 1, "same_person": True, "person_reference_sufficient": True, "person_consistency_score": 0.98,
        "head_fully_visible": True, "feet_fully_visible": True, "garments": [{"item_id": item, "slot": slot, "present": True, "correct_slot": True,
            "sufficiently_visible": True, "design_preserved": passed, "fidelity_score": 0.98 if passed else 0.5,
            "components": [] if slot != "outerwear_bottom" else [{"slot": part, "present": True, "correct_slot": True, "sufficiently_visible": True,
                "design_preserved": passed, "fidelity_score": 0.98} for part in ("outerwear", "bottom")]} for item, slot in garments]}
    for key in ("same_person", "person_reference_sufficient", "person_count", "person_consistency_score"): review.pop(key, None)
    payload["choices"][0]["message"]["content"] = json.dumps(review)
    return httpx.Response(200, json=payload)


H.TRANSPORT = httpx.MockTransport(handle)
H.REFERENCE_ORIGINS = ["https://assets.example"]
H.IMAGE_ORIGINS = ["https://assets.example"]
H.PAIRS = [{**pair, "image": "synthetic-image-" + pair["id"], "vision": "synthetic-vision-" + pair["id"]} for pair in H.PAIRS]

work = Path(tempfile.mkdtemp())
(work / "inputs").mkdir(); (work / "out").mkdir()
cases = json.loads(Path("/harness/cases.json").read_text(encoding="utf-8").replace("https://staging.fcztcx.com", "https://assets.example"))
person = png_bytes("person", 512, 768)
cases["personImage"]["sha256"] = H.hashlib.sha256(person).hexdigest()
(work / "inputs" / "cases.json").write_text(json.dumps(cases, ensure_ascii=False), encoding="utf-8")
(work / "inputs" / "person.png").write_bytes(person)

# Redirect the harness's fixed container paths to the temporary folder.
real_open = open


def redirected(path, *args, **kwargs):
    if isinstance(path, str) and (path.startswith("/inputs/") or path.startswith("/out/")):
        path = str(work) + path
    return real_open(path, *args, **kwargs)


H.open = redirected  # type: ignore[attr-defined]
sys.stdin = io.TextIOWrapper(io.BytesIO(json.dumps({"arkApiKey": "synthetic-ark-key"}).encode() + b"\n"))
code = H.main()
report = json.loads((work / "out" / "results.json").read_text(encoding="utf-8"))
summary = {pair["pair"]["id"]: {"calls": pair["calls"], "unresolved": len(pair["unresolved"]),
    "rows": [(row["case"], row["creation"].get("status"), row["creation"].get("deliverable"), row["display"].get("status"),
              row["display"].get("mode"), bool(row["display"].get("image"))) for row in pair["rows"]]} for pair in report["pairs"]}
files = sorted(p.name for p in (work / "out").iterdir())
print(json.dumps({"exit": code, "summary": summary, "files": len(files), "posts": len(fixture.posts)}, ensure_ascii=False, indent=1))
errors = [(p["pair"]["id"], r["case"], r["creation"].get("error"), r["display"].get("error")) for p in report["pairs"] for r in p["rows"]
          if r["creation"].get("error") or r["display"].get("error")]
print("errors", errors)
