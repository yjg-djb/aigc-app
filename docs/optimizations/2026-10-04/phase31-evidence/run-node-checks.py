"""Phase31 local verification only. Does not copy source, start Docker or call live services."""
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
MANIFEST = [
    "server/context/image-validation.ts",
    "server/integrations/creative-agent-image-validator.ts",
    "server/integrations/creative-agent-http.ts",
    "server/orchestration/try-on-person-media-service.ts",
    "server/candidates/agent-app-resources.ts",
    "tests/fixtures/person-photo-image-validator.ts",
    "tests/fixtures/agent-safety-review.ts",
    "tests/unit/creative-agent-image-validator.test.ts",
    "tests/unit/person-photo-image-validation.test.ts",
    "tests/unit/person-photo-image-validation-resources.test.ts",
    "tests/unit/person-photo-review-recovery.test.ts",
    "tests/integration/person-photo-review-recovery-postgres.test.ts",
    "tests/integration/designer-purchase-source-postgres.test.ts",
]
NEW_UNITS = MANIFEST[7:10]
OLD_UNITS = [
    "tests/unit/agentSafetyReview.test.ts",
    "tests/unit/aliyun-image-safety.test.ts",
    "tests/unit/person-photo-review-recovery.test.ts",
    "tests/unit/try-on-catalog-image.test.ts",
    "tests/unit/try-on-media-routes.test.ts",
    "tests/unit/try-on-person-media-adapters.test.ts",
    "tests/unit/try-on-source-grant.test.ts",
    "tests/unit/agentAppResources.test.ts",
    "tests/unit/try-on-runtime-configuration.test.ts",
    "tests/unit/agent-app-readiness.test.ts",
    "tests/unit/agent-app-api.test.ts",
    "tests/unit/designer-order-resources.test.ts",
    "tests/unit/creativeAgentHttp.test.ts",
    "tests/unit/creativeAgentReadAbort.test.ts",
    "tests/unit/creativeAgentPreflight.test.ts",
]
BASELINE_PATTERN = (
    "requires an explicit validator|validates the original bytes|does not quarantine an image|"
    "cannot reserve or send moderation|validates original quarantine|retains reviewing when recovered|"
    "validates approved readback|does not publish approved bytes|uses the captured creative|fails startup preflight"
)
PG_TESTS = [
    "tests/integration/person-photo-review-recovery-postgres.test.ts",
    "tests/integration/agent-safety-review-postgres.test.ts",
    "tests/integration/agent-company-assets-postgres.test.ts",
    "tests/integration/try-on-work-order-postgres.test.ts",
    "tests/integration/designer-purchase-source-postgres.test.ts",
]


def run(name: str, command: list[str], environment: dict[str, str] | None = None) -> int:
    raw = STAGE / f"{name}.log"
    metadata = STAGE / f"{name}.json"
    if raw.exists() or metadata.exists():
        raise RuntimeError(f"Evidence already exists: {name}; use a new recorded run name")
    started = datetime.now(timezone.utc).isoformat()
    with raw.open("wb") as output:
        completed = subprocess.run(command, cwd=ACTUAL, env=environment, stdout=output, stderr=subprocess.STDOUT, check=False)
    data = raw.read_bytes()
    metadata.write_text(json.dumps({
        "kind": "recorded_execution_metadata", "startedAt": started,
        "finishedAt": datetime.now(timezone.utc).isoformat(), "cwd": str(ACTUAL),
        "argv": command, "exitCode": completed.returncode,
        "rawLog": str(raw), "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest(),
    }, indent=2) + "\n", encoding="utf-8")
    print(f"{name}: exit={completed.returncode}; raw={raw}", flush=True)
    sys.stdout.write(data.decode("utf-8", errors="replace"))
    return completed.returncode


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("check", choices=["baseline", "units", "strict", "lint", "pg"])
    parser.add_argument("--suffix", default="first")
    parser.add_argument("--allow-local-postgres", action="store_true")
    args = parser.parse_args()
    if not args.suffix.isalnum():
        raise RuntimeError("A short alphanumeric evidence suffix is required")
    vitest = ["node", "node_modules/vitest/vitest.mjs", "run"]
    if args.check == "baseline":
        return run(f"node-baseline-{args.suffix}", vitest + NEW_UNITS[1:] + ["--testNamePattern", BASELINE_PATTERN])
    if args.check == "units":
        return run(f"node-units-{args.suffix}", vitest + NEW_UNITS + OLD_UNITS)
    if args.check == "strict":
        return run(f"node-strict-{args.suffix}", ["node", "node_modules/typescript/bin/tsc", "--ignoreConfig", "--noEmit", "--strict",
            "--noUncheckedIndexedAccess", "--target", "ES2022", "--module", "ESNext", "--moduleResolution", "Bundler",
            "--lib", "ES2022,DOM,DOM.Iterable", "--allowImportingTsExtensions", "--resolveJsonModule", "--skipLibCheck",
            "--types", "node,vitest/globals"] + NEW_UNITS)
    if args.check == "lint":
        return run(f"node-lint-{args.suffix}", ["node", "node_modules/eslint/bin/eslint.js"] + MANIFEST)
    if not args.allow_local_postgres:
        raise RuntimeError("Explicit local PostgreSQL ownership is required; this runner never starts it")
    environment = dict(os.environ)
    for key in ["TRY_ON_TEST_DATABASE_URL", "AGENT_APP_TEST_DATABASE_URL", "DESIGNER_TEST_DATABASE_URL"]:
        environment[key] = "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app"
    config = STAGE / "node-pg-regression.config.mts"
    overall = 0
    for test in PG_TESTS:
        result = run(f"{Path(test).stem}-{args.suffix}", vitest + ["--config", str(config), test], environment)
        overall = overall or result
        if result:
            break
    return overall


if __name__ == "__main__":
    raise SystemExit(main())
