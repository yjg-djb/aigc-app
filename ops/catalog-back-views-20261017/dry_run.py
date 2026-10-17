"""Local dry run of harness.py with the engine's synthetic vendor. No real model call.

  python -B dry_run.py <engine source root>   (inside a disposable container; this folder at /harness)
"""
import importlib.util
import io
import json
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, sys.argv[1])
import httpx  # noqa: E402

from tests.ark_fixture import ArkFixture  # noqa: E402

spec = importlib.util.spec_from_file_location("harness", "/harness/harness.py")
H = importlib.util.module_from_spec(spec); spec.loader.exec_module(H)
fixture = ArkFixture()
H.TRANSPORT = httpx.MockTransport(fixture.handle)
H.REFERENCE_ORIGINS = ["https://assets.example"]
H.IMAGE_ORIGINS = ["https://assets.example"]
H.IMAGE_MODEL = "synthetic-image-model"

work = Path(tempfile.mkdtemp()); (work / "inputs").mkdir(); (work / "out").mkdir()
views = Path("/harness/views.json").read_text(encoding="utf-8").replace("https://staging.fcztcx.com", "https://assets.example")
(work / "inputs/views.json").write_text(views, encoding="utf-8")
real_open = open
H.open = lambda path, *a, **k: real_open(str(work) + path if isinstance(path, str) and path.startswith(("/inputs/", "/out/")) else path, *a, **k)

for frame in ({"mode": "check"}, {"arkApiKey": "synthetic-ark-key"}):
    sys.stdin = io.TextIOWrapper(io.BytesIO(json.dumps(frame).encode() + b"\n"))
    assert H.main() == 0
report = json.loads((work / "out/results.json").read_text(encoding="utf-8"))
assert report["imagesCalled"] == 18 and report["unresolved"] == 0 and all(v["status"] == "completed" for v in report["views"]), report
assert len(fixture.images) == 18 and not fixture.visions
assert all(json.loads(r.content)["image"] for r in fixture.images)  # Every call carried its front photo as reference.
files = sorted(p.name for p in (work / "out").iterdir())
assert len(files) == 19 and "tshirt-01-back.png" in files and "necklace-05-pendant-back.png" in files
# Never more than the cap, even when asked.
H.LIMIT = 2
sys.stdin = io.TextIOWrapper(io.BytesIO(json.dumps({"arkApiKey": "synthetic-ark-key"}).encode() + b"\n"))
try:
    H.main(); raise AssertionError("cap not enforced")
except SystemExit as exc:
    assert str(exc) == "TOO_MANY_VIEWS"
print(json.dumps({"status": "back-views-dry-run-passed", "images": len(fixture.images), "files": len(files)}))
