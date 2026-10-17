"""Local dry run of the tuning trial with a synthetic vendor. No real model call.

  python -B dry_run.py <engine source root> <catalog photo folder>   (disposable container; this folder at /harness)
Renders echo the crop (a model that keeps the design), except the ski's first variant, which moves the design and
must be refused so that the second variant is used.
"""
import base64
import importlib.util
import io
import json
import sys
import tempfile
from hashlib import sha256
from pathlib import Path

sys.path.insert(0, sys.argv[1])
import httpx  # noqa: E402
from PIL import Image, ImageChops  # noqa: E402

import app.models.providers.ark  # noqa: E402,F401  Bind "app" to the live tree before the harness adds /app.

PHOTOS = Path(sys.argv[2])
spec = importlib.util.spec_from_file_location("harness", "/harness/harness.py")
H = importlib.util.module_from_spec(spec); spec.loader.exec_module(H)
stored: dict[str, bytes] = {}
posts: list[dict] = []


def handle(request: httpx.Request) -> httpx.Response:
    if request.method == "GET":
        name = request.url.path.rsplit("/", 1)[-1]
        data = stored.get(name) or (PHOTOS / name).read_bytes()
        return httpx.Response(200, content=data, headers={"content-type": "image/png"})
    body = json.loads(request.content)
    posts.append(body)
    reference = Image.open(io.BytesIO(base64.b64decode(body["image"][0].split(",", 1)[1]))).convert("RGB")
    moved = "滑雪服后背" in body["prompt"]  # ski variant 0
    result = ImageChops.offset(reference, reference.width // 4, 0) if moved else reference
    out = io.BytesIO(); result.save(out, format="PNG"); data = out.getvalue()
    name = sha256(data).hexdigest() + ".png"; stored[name] = data
    return httpx.Response(200, json={"model": body["model"], "usage": {"generated_images": 1},
                                     "data": [{"url": f"https://assets.example/2048x2048/{name}", "size": body["size"]}]})


H.TRANSPORT = httpx.MockTransport(handle)
H.REFERENCE_ORIGINS = ["https://assets.example"]
H.IMAGE_ORIGINS = ["https://assets.example"]
H.PHOTO_ORIGIN = "https://assets.example/catalog/"
H.IMAGE_MODEL = "synthetic-image-model"
work = Path(tempfile.mkdtemp()); (work / "out").mkdir()
H.OUT = str(work / "out") + "/"
H.WORK = work / "tuning"
real_open = open
H.open = lambda path, *a, **k: real_open("/harness/bundle.json" if path == "/inputs/bundle.json" else path, *a, **k)

for frame in ({"mode": "check"}, {"arkApiKey": "synthetic-ark-key"}):
    sys.stdin = io.TextIOWrapper(io.BytesIO(json.dumps(frame).encode() + b"\n"))
    assert H.main() == 0
report = json.loads((work / "out/results.json").read_text(encoding="utf-8"))
rows = {row["case"]: row for row in report["cases"]}
assert report["imagesCalled"] == 5 and report["unresolved"] == 0 and len(posts) == 5, report
assert all(row["status"] == "completed" for row in rows.values()), [(r["case"], r.get("error"), r.get("detail")) for r in rows.values()]
decisions = {key: [r["accepted"] for r in row["renders"]] for key, row in rows.items()}
assert decisions == {"jeans": [True, True], "ski": [False, True], "black-tee": [True]}, decisions
for key, row in rows.items():  # The product never changes outside the union of the render crops.
    original = Image.open(work / "out" / row["original"]["file"]).convert("RGB")
    final = Image.open(work / "out" / row["final"]["file"]).convert("RGB")
    crops = [r["crop"] for r in row["renders"]]
    changed = ImageChops.difference(original, final).getbbox()
    assert changed and changed[0] >= min(c[0] for c in crops) and changed[2] <= max(c[2] for c in crops), key
    assert changed[1] >= min(c[1] for c in crops) and changed[3] <= max(c[3] for c in crops), key
leg_crops = [r["crop"] for r in rows["jeans"]["renders"]]
assert leg_crops[0][2] <= leg_crops[1][0], leg_crops  # One close crop per leg, not one wide crop.
assert all(c[2] - c[0] <= 320 for c in leg_crops), leg_crops  # Close enough that each star is large for the model.
print(json.dumps({"status": "composition-tuning-dry-run-passed", "decisions": decisions, "legCrops": leg_crops}))
