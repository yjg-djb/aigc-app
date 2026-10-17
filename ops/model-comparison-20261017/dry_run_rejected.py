"""Dry run where the synthetic vendor rejects pair B's image model (HTTP 404, like a model that is not enabled).

Proves v2 records the fixed error code and HTTP status for each refused call. Same container as dry_run.py.
"""
import json
import sys

source = open("/harness/dry_run.py", encoding="utf-8").read()
source = source.replace('''async def handle(request: httpx.Request) -> httpx.Response:
    response = await fixture.handle(request)''', '''async def handle(request: httpx.Request) -> httpx.Response:
    if request.method == "POST" and json.loads(request.content).get("model") == "synthetic-image-B":
        return httpx.Response(404, json={"error": {"code": "ModelNotOpen"}})
    response = await fixture.handle(request)''')
assert "synthetic-image-B" in source
namespace = {"__name__": "__main__"}
exec(compile(source.replace('sys.path.insert(0, "/app")', 'sys.path.insert(0, sys.argv[1])'), "dry_run", "exec"), namespace)
report = namespace["report"]
pair = next(p for p in report["pairs"] if p["pair"]["id"] == "B")
errors = pair["providerErrors"]
assert len(errors) == 6 and all(e["code"] == "MODEL_HTTP_FAILED" and e["httpStatus"] == 404 and e["capability"] == "image" for e in errors), errors
assert all(row["creation"]["providerErrors"] and row["display"]["status"] == "skipped_no_deliverable_design" for row in pair["rows"])
assert all(row["creation"].get("trace") for row in pair["rows"])
other = next(p for p in report["pairs"] if p["pair"]["id"] == "C")
assert not other["providerErrors"] and all(row["display"]["status"] == "completed" for row in other["rows"])
print(json.dumps({"status": "rejected-model-dry-run-passed", "recorded": errors[0]}))
