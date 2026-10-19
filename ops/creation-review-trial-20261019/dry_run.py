"""Local dry run of the creation-review trial with synthetic providers. No real model call.

  python -B dry_run.py      (engine test image; engine source at /tmp/b, this folder at /harness)
The synthetic image model draws a plain motif; renders echo the reference; the first review rejects the gorilla so
the one redraw runs. Both cases use the old-rule artwork prompt the live tasks stored, so the re-make is exercised.
"""
import asyncio
import importlib.util
import io
import json
import sys
import tempfile
from hashlib import sha256
from pathlib import Path

sys.path.insert(0, "/tmp/b")
import httpx  # noqa: E402

from app.models.invocations import InvocationIdentity  # noqa: E402
from app.models.providers.base import ModelProvider  # noqa: E402
from tests import test_image_composition as T  # noqa: E402

spec = importlib.util.spec_from_file_location("harness", "/harness/harness.py")
H = importlib.util.module_from_spec(spec); spec.loader.exec_module(H)
work = Path(tempfile.mkdtemp()); (work / "out").mkdir()
H.OUT, H.CASES_FILE = work / "out", work / "cases.json"
photo = T.tee_photo(); photo_bytes = T.png(photo)
H.TRANSPORT = httpx.MockTransport(lambda request: httpx.Response(200, content=photo_bytes, headers={"content-type": "image/png"}))
PHOTO = {"url": "https://staging.fcztcx.com/mobile-candidate/static/experience-catalog-v1/tshirt-04.png", "sha256": sha256(photo_bytes).hexdigest()}
OLD = ("只画一个独立的平面图案，不要画衣服、商品、模特或任何场景：{motif}。配色：{colors}。"
       "扁平矢量插画风格，图案完整居中、四周留白，纯{ground}色背景，没有阴影、边框和渐变。")
MID = ("只画一个独立的图案，不要画衣服、商品、模特或任何场景：{motif}。配色：{colors}。风格：写实。"  # The gorilla task's stored form.
       "图案本身细节清晰完整，按要求的风格呈现（可以写实）。图案完整居中、四周留白，背景是纯{ground}色，背景上没有投影、边框或任何场景。")


class Journaled(ModelProvider):
    """A synthetic provider that still claims and completes through the trial's capped journal."""

    def __init__(self, inner, journal) -> None:
        self.inner, self.journal = inner, journal

    @property
    def provider_id(self): return self.inner.provider_id

    @property
    def capabilities(self): return self.inner.capabilities

    async def generate(self, request):
        claim = await self.journal.claim(InvocationIdentity.from_request(request), "a" * 64, "b" * 64)
        response = await self.inner.generate(request)
        await self.journal.complete(claim, response)
        return response


async def cases():
    gorilla = (await T.brief("正面居中印大猩猩脸部高清写实印花", "T恤")).model_dump(mode="json")
    meadow = (await T.brief("左胸绣一个草原牛羊小景", "T恤")).model_dump(mode="json")
    zone = {**T.CHEST, "option": "正面居中"}
    return [
        {"key": "gorilla-front-print", "brief": gorilla, "composition": {"zone": zone, "photo": PHOTO, "process": "数码直喷",
         "render": {"prompt": "呈现为真实数码直喷印花"}, "artwork": {"prompt": MID.format(motif="大猩猩脸部，牙齿区域米白提亮", colors="黑色、深棕色", ground="黑"),
         "negative_prompt": "衣服", "background": "black", "width_cm": 8}}},
        {"key": "grassland-chest-embroidery", "brief": meadow, "composition": {"zone": T.CHEST, "photo": PHOTO, "process": "电脑刺绣",
         "artwork": {"prompt": OLD.format(motif="草原牛羊小景", colors="米白、浅棕、炭灰", ground="白"), "negative_prompt": "衣服", "background": "white"}}},
    ]


H.CASES_FILE.write_text(json.dumps(asyncio.run(cases()), ensure_ascii=False), encoding="utf-8")
H.PROVIDERS = lambda journal: (Journaled(T.FakeImages(), journal), Journaled(T.SequencedVision(T.REJECTED, {}, {}), journal))

for line in (b'{"mode":"check"}\n', b'{"run":"dry"}\n'):
    sys.stdin = io.TextIOWrapper(io.BytesIO(line))
    assert H.main() == 0
report = json.loads((H.OUT / "results.json").read_text(encoding="utf-8"))
rows = {row["case"]: row for row in report["cases"]}
gorilla, meadow = rows["gorilla-front-print"], rows["grassland-chest-embroidery"]
assert gorilla["background"] == "white" and "背景是纯白色" in gorilla["artworkPrompt"] and "可以写实" in gorilla["artworkPrompt"], gorilla["artworkPrompt"]
assert "扁平" not in gorilla["artworkPrompt"] and "最多 6 种颜色" in meadow["artworkPrompt"]
assert gorilla["artworkPrompt"].count("可以写实") == 1 and gorilla["artworkPrompt"].count("背景是纯") == 1  # Re-made once, not appended.
assert (gorilla["status"], gorilla["redraws"], meadow["status"], meadow["redraws"]) == ("delivered", 1, "delivered", 0), (gorilla, meadow)
assert report["used"] == {"image": 5, "vision": 3} and report["unresolved"] == 0, report["used"]
files = sorted(p.name for p in H.OUT.iterdir())
assert {"gorilla-front-print-final.jpg", "grassland-chest-embroidery-final.jpg", "results.json"} <= set(files)
assert sum(name.startswith("gorilla-front-print-model-") for name in files) == 4 and all("download-failed" not in str(c.get("file")) for c in report["calls"])
print(json.dumps({"status": "creation-review-trial-dry-run-passed", "files": files, "used": report["used"],
                  "cases": {k: (v["status"], v["redraws"], v["background"]) for k, v in rows.items()}}, ensure_ascii=False))
