"""Stage-only commerce tests. Phase35 credential binding is a fixed prerequisite overlay."""
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
sys.stdout.reconfigure(encoding="utf-8", errors="replace")
actual = Path("C:/Users/pp/.codex/worktrees/ce29/app-ui-opt")
stage = Path(__file__).resolve().parent
mode, suffix = sys.argv[1:3]
if mode not in ["baseline", "staged", "regression", "strict", "lint", "mobiletypes", "presentation"] or not suffix.isalnum(): raise RuntimeError("Invalid evidence name")
raw = stage / f"commerce-{mode}-{suffix}.log"
meta = raw.with_suffix(".json")
if raw.exists() or meta.exists(): raise RuntimeError("Keep prior raw evidence")
environment = dict(os.environ, PHASE36_STAGED="0" if mode == "baseline" else "1", PHASE36_REGRESSION="1" if mode == "regression" else "0")
command = ["node", "node_modules/vitest/vitest.mjs", "run", "--config", str(stage / "staged-commerce.config.mts"), "--reporter=verbose"]
if len(sys.argv) > 3: command += ["-t", sys.argv[3]]
if mode in ["strict", "mobiletypes"]: command = ["node", str(stage / "check-staged-types.cjs"), mode]
if mode in ["lint", "presentation"]: command = ["node", str(stage / f"check-staged-{mode}.cjs")]
started = datetime.now(timezone.utc).isoformat()
with raw.open("wb") as output:
    result = subprocess.run(command, cwd=actual, env=environment, stdout=output, stderr=subprocess.STDOUT, check=False)
metadata = {"kind": "recorded_execution_metadata", "argv": command, "cwd": str(actual), "mode": mode,
    "phase35CredentialOverlay": str(stage.parent / "uiux42-phase35/apps/mobile/src/shared/commerce/commerceSessionRepository.ts"),
    "startedAt": started, "finishedAt": datetime.now(timezone.utc).isoformat(), "exitCode": result.returncode,
    "rawLog": str(raw), "sha256": hashlib.sha256(raw.read_bytes()).hexdigest(),
    "actualSourceHashes": {str(p.relative_to(stage / "original")): hashlib.sha256((actual / p.relative_to(stage / "original")).read_bytes()).hexdigest() for p in (stage / "original/apps").rglob("*.ts*")}}
meta.write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8")
print(raw.read_text(encoding="utf-8", errors="replace")[-18000:])
raise SystemExit(result.returncode)
