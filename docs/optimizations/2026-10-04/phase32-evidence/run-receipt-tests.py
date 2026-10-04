"""Phase32 isolated verification. No automatic source copy, container start or live service."""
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
TEST = "tests/integration/content-mutation-receipt-postgres.test.ts"

def run(name: str, command: list[str], environment: dict[str, str] | None = None) -> int:
    raw, metadata = STAGE / f"{name}.log", STAGE / f"{name}.json"
    if raw.exists() or metadata.exists():
        raise RuntimeError("Keep existing raw evidence and choose a new run suffix")
    start = datetime.now(timezone.utc).isoformat()
    with raw.open("wb") as output:
        result = subprocess.run(command, cwd=ACTUAL, env=environment, stdout=output, stderr=subprocess.STDOUT, check=False)
    data = raw.read_bytes()
    metadata.write_text(json.dumps({"kind": "recorded_execution_metadata", "argv": command,
        "cwd": str(ACTUAL), "startedAt": start, "finishedAt": datetime.now(timezone.utc).isoformat(),
        "exitCode": result.returncode, "rawLog": str(raw), "bytes": len(data),
        "sha256": hashlib.sha256(data).hexdigest()}, indent=2) + "\n", encoding="utf-8")
    print(f"{name}: exit={result.returncode}", flush=True)
    sys.stdout.write(data.decode("utf-8", errors="replace"))
    return result.returncode

def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("check", choices=["stage-types", "stage-lint", "pg", "strict", "lint"])
    parser.add_argument("--suffix", default="first")
    parser.add_argument("--allow-local-postgres", action="store_true")
    args = parser.parse_args()
    if not args.suffix.isalnum(): raise RuntimeError("Use an alphanumeric evidence suffix")
    if args.check.startswith("stage-"):
        part = "types" if args.check == "stage-types" else "lint"
        return run(f"receipt-test-{args.check}-{args.suffix}", ["node", str(STAGE / f"check-receipt-test-{part}.cjs")])
    if args.check == "strict":
        return run(f"receipt-test-strict-{args.suffix}", ["node", "node_modules/typescript/bin/tsc", "--ignoreConfig", "--noEmit", "--strict", "--noUncheckedIndexedAccess",
            "--target", "ES2022", "--module", "ESNext", "--moduleResolution", "Bundler", "--lib", "ES2022,DOM,DOM.Iterable", "--allowImportingTsExtensions",
            "--resolveJsonModule", "--skipLibCheck", "--types", "node,vite/client,vitest/globals", TEST])
    if args.check == "lint":
        return run(f"receipt-test-lint-{args.suffix}", ["node", "node_modules/eslint/bin/eslint.js", TEST])
    if not args.allow_local_postgres: raise RuntimeError("Explicit exclusive local PostgreSQL authorization required")
    environment = dict(os.environ)
    environment["CONTENT_RECEIPT_TEST_DATABASE_URL"] = "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app"
    return run(f"receipt-postgres-{args.suffix}", ["node", "node_modules/vitest/vitest.mjs", "run", "--config", str(STAGE / "receipt-postgres.config.mts"), TEST, "--reporter=verbose"], environment)

if __name__ == "__main__": raise SystemExit(main())
