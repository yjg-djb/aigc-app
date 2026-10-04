"""Stage-only real-workspace regression; never copies production or starts services."""
from __future__ import annotations
import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

sys.stdout.reconfigure(encoding="utf-8")
ACTUAL = Path("C:/Users/pp/.codex/worktrees/ce29/app-ui-opt")
STAGE = Path(__file__).resolve().parent
SOURCE = Path("apps/mobile/src/features/create/designerDraftWorkspace.ts")

def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["baseline", "staged", "regression", "strict", "lint"])
    parser.add_argument("--suffix", required=True)
    args = parser.parse_args()
    if not args.suffix.isalnum(): raise RuntimeError("Use an alphanumeric evidence suffix")
    name = f"designer-draft-initialization-{args.mode}-{args.suffix}"
    raw, metadata = STAGE / f"{name}.log", STAGE / f"{name}.json"
    if raw.exists() or metadata.exists(): raise RuntimeError("Existing evidence must remain unchanged")
    original = (STAGE / "original" / SOURCE).read_bytes()
    if (ACTUAL / SOURCE).read_bytes() != original: raise RuntimeError("Actual source changed since baseline capture")
    environment = dict(os.environ)
    environment["PHASE34_STAGED_SOURCE"] = "0" if args.mode == "baseline" else "1"
    environment["PHASE34_REGRESSION"] = "1" if args.mode == "regression" else "0"
    command = ["node", "node_modules/vitest/vitest.mjs", "run", "--config", str(STAGE / "staged-workspace.config.mts"), "--reporter=verbose"]
    if args.mode in ["strict", "lint"]:
        command = ["node", str(STAGE / ("check-staged-types.cjs" if args.mode == "strict" else "check-staged-lint.cjs"))]
    start = datetime.now(timezone.utc).isoformat()
    with raw.open("wb") as output:
        result = subprocess.run(command, cwd=ACTUAL, env=environment, stdout=output, stderr=subprocess.STDOUT, check=False)
    data = raw.read_bytes()
    metadata.write_text(json.dumps({"kind": "recorded_execution_metadata", "argv": command, "cwd": str(ACTUAL),
        "sourceMode": args.mode, "actualOriginalSha256": hashlib.sha256(original).hexdigest(),
        "stagedSourceSha256": hashlib.sha256((STAGE / SOURCE).read_bytes()).hexdigest(),
        "startedAt": start, "finishedAt": datetime.now(timezone.utc).isoformat(), "exitCode": result.returncode,
        "rawLog": str(raw), "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}, indent=2) + "\n", encoding="utf-8")
    print(f"{name}: exit={result.returncode}")
    sys.stdout.write(data.decode("utf-8", errors="replace"))
    return result.returncode

if __name__ == "__main__": raise SystemExit(main())
