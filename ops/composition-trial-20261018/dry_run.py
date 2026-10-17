"""Local dry run of the composition trial with a synthetic vendor. No real model call.

  python -B dry_run.py <engine source root> <catalog photo folder>   (disposable container; this folder at /harness)
Artwork requests get a drawn shape on a plain background; in-zone renders echo the reference crop (a model that
keeps the design), except one case that moves the design, which the shape and position checks must reject.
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
from PIL import Image, ImageChops, ImageDraw  # noqa: E402

import app.models.providers.ark  # noqa: E402,F401  Bind "app" to the live tree before the harness adds /app.

PHOTOS = Path(sys.argv[2])
spec = importlib.util.spec_from_file_location("harness", "/harness/harness.py")
H = importlib.util.module_from_spec(spec); spec.loader.exec_module(H)
stored: dict[str, bytes] = {}
posts: list[dict] = []
renders = {"count": 0}


def png(image: Image.Image) -> bytes:
    out = io.BytesIO(); image.save(out, format="PNG"); return out.getvalue()


def artwork(size: tuple[int, int], background: str) -> Image.Image:
    ground, ink = ((255, 255, 255), (27, 52, 84)) if "白" in background else ((0, 0, 0), (245, 245, 240))
    image = Image.new("RGB", size, ground)
    ImageDraw.Draw(image).polygon([(200, 760), (512, 260), (824, 760)], fill=ink)
    return image


def handle(request: httpx.Request) -> httpx.Response:
    if request.method == "GET":
        name = request.url.path.rsplit("/", 1)[-1]
        if name in stored:
            return httpx.Response(200, content=stored[name], headers={"content-type": "image/png"})
        return httpx.Response(200, content=(PHOTOS / name).read_bytes(), headers={"content-type": "image/png"})
    body = json.loads(request.content)
    posts.append(body)
    w, h = (int(v) for v in body["size"].split("x"))
    if "image" in body:  # In-zone render: echo the crop; the third render moves the design 30% (must be rejected).
        reference = Image.open(io.BytesIO(base64.b64decode(body["image"][0].split(",", 1)[1]))).convert("RGB")
        renders["count"] += 1
        result = ImageChops.offset(reference, reference.width * 3 // 10, 0) if renders["count"] == 3 else reference
    else:
        result = artwork((w, h), body["prompt"])
    data = png(result)
    name = sha256(data).hexdigest() + ".png"
    stored[name] = data
    return httpx.Response(200, json={"model": body["model"], "usage": {"generated_images": 1},
                                     "data": [{"url": f"https://assets.example/{w}x{h}/{name}", "size": body["size"]}]})


H.TRANSPORT = httpx.MockTransport(handle)
H.REFERENCE_ORIGINS = ["https://assets.example"]
H.IMAGE_ORIGINS = ["https://assets.example"]
H.PHOTO_ORIGIN = "https://assets.example/catalog/"
H.IMAGE_MODEL = "synthetic-image-model"
work = Path(tempfile.mkdtemp()); (work / "out").mkdir()
H.OUT = str(work / "out") + "/"
H.WORK = work / "trial"
real_open = open
H.open = lambda path, *a, **k: real_open("/harness/bundle.json" if path == "/inputs/bundle.json" else path, *a, **k)

for frame in ({"mode": "check"}, {"arkApiKey": "synthetic-ark-key"}):
    sys.stdin = io.TextIOWrapper(io.BytesIO(json.dumps(frame).encode() + b"\n"))
    assert H.main() == 0
report = json.loads((work / "out/results.json").read_text(encoding="utf-8"))
rows = {row["case"]: row for row in report["cases"]}
assert report["imagesCalled"] == 7 and report["unresolved"] == 0, report
assert all(row["status"] == "completed" for row in rows.values()), [(r["case"], r.get("error"), r.get("detail")) for r in rows.values()]
accepted = {key: row["hybrid"]["accepted"] for key, row in rows.items()}
assert accepted == {"tshirt": True, "pants": True, "ski": False, "ring": True}, accepted  # The moved design is refused.
assert all(len(post.get("image", [])) <= 1 for post in posts) and sum("image" in post for post in posts) == 4
for key, row in rows.items():  # The hybrid never changes the product outside the design crop.
    original = Image.open(work / "out" / row["original"]["file"]).convert("RGB")
    hybrid = Image.open(work / "out" / row["hybrid"]["file"]).convert("RGB")
    changed = ImageChops.difference(original, hybrid).getbbox()
    crop = row["hybrid"]["crop"]
    assert changed and changed[0] >= crop[0] and changed[1] >= crop[1] and changed[2] <= crop[2] and changed[3] <= crop[3], key
assert len(rows["pants"]["production"]) == 10 and rows["ring"]["production"][0]["text"] == "Ruby"
print(json.dumps({"status": "composition-trial-dry-run-passed", "accepted": accepted,
                  "iou": {k: r["hybrid"]["designIoU"] for k, r in rows.items()}}))
