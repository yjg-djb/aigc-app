"""Exact-copy the reviewed Phase31 inventory, only after the parent authorizes checkpoint31."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil

ACTUAL = Path("C:/Users/pp/.codex/worktrees/ce29/app-ui-opt").resolve()
STAGE = Path(__file__).resolve().parent
BASELINE = {
    "tests/fixtures/person-photo-image-validator.ts",
    "tests/fixtures/agent-safety-review.ts",
    "tests/unit/person-photo-image-validation.test.ts",
    "tests/unit/person-photo-image-validation-resources.test.ts",
}


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest() if path.is_file() else None


parser = argparse.ArgumentParser()
parser.add_argument("scope", choices=["baseline", "final"])
args = parser.parse_args()
manifest = json.loads((STAGE / "node-staged-source-manifest.json").read_text(encoding="utf-8-sig"))
selected = [entry for entry in manifest if args.scope == "final" or entry["path"] in BASELINE]
if len(selected) != (4 if args.scope == "baseline" else 13):
    raise RuntimeError("Unexpected Phase31 source inventory")
for entry in selected:
    target = (ACTUAL / entry["path"]).resolve()
    source = (STAGE / entry["path"]).resolve()
    if not target.is_relative_to(ACTUAL) or not source.is_relative_to(STAGE):
        raise RuntimeError("Source inventory escapes the approved roots")
    if digest(source) != entry["stageSha256"]:
        raise RuntimeError(f"Staged source changed: {entry['path']}")
    if digest(target) not in (entry["actualBeforeSha256"], entry["stageSha256"]):
        raise RuntimeError(f"Actual source changed independently: {entry['path']}")
for entry in selected:
    target = ACTUAL / entry["path"]
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(STAGE / entry["path"], target)
    if digest(target) != entry["stageSha256"]:
        raise RuntimeError(f"Copy verification failed: {entry['path']}")
print(json.dumps({"scope": args.scope, "copied": [entry["path"] for entry in selected], "allHashesMatch": True}, indent=2))
