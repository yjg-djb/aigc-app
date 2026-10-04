"""Summarize only already-recorded Phase31 executions; never executes a test."""
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re

stage = Path(__file__).resolve().parent
actual = Path("C:/Users/pp/.codex/worktrees/ce29/app-ui-opt")
checks = []
names = ["node-baseline-first", "node-units-first", "node-strict-first", "node-strict-final", "node-lint-first", "node-lint-final",
    "person-photo-review-recovery-postgres.test-final", "agent-safety-review-postgres.test-final", "agent-company-assets-postgres.test-final",
    "try-on-work-order-postgres.test-final", "designer-purchase-source-postgres.test-final", "pg-databases-after", "pg-container-stop", "pg-container-after"]
for name in names:
    item = json.loads((stage / f"{name}.json").read_text(encoding="utf-8"))
    raw = Path(item["rawLog"]).read_bytes()
    if hashlib.sha256(raw).hexdigest() != item["sha256"] or len(raw) != item["bytes"]:
        raise RuntimeError(f"Recorded raw output changed: {name}")
    match = re.search(r"Tests\s+(\d+) passed", raw.decode("utf-8"))
    if match:
        item["testsPassed"] = int(match.group(1))
    item["name"] = name
    checks.append(item)
manifest = json.loads((stage / "node-staged-source-manifest.json").read_text(encoding="utf-8-sig"))
sources = []
for original in manifest:
    path = original["path"]
    digest = hashlib.sha256((actual / path).read_bytes()).hexdigest()
    staged_digest = hashlib.sha256((stage / path).read_bytes()).hexdigest()
    if digest != staged_digest:
        raise RuntimeError(f"Final stage/actual mismatch: {path}")
    sources.append({"path": path, "actualSha256": digest, "stageSha256": staged_digest, "baselineSha256": original["actualBeforeSha256"]})
pg = [item for item in checks if "postgres.test-final" in item["name"]]
if sum(item.get("testsPassed", 0) for item in pg) != 308 or any(item["exitCode"] != 0 for item in pg):
    raise RuntimeError("All 308 PostgreSQL regressions are not confirmed")
result = {
    "kind": "recorded_execution_metadata", "recordedAt": datetime.now(timezone.utc).isoformat(),
    "baseline": "81053606fdd6afa235b39059cf93d0fec34c7bfc",
    "checkpoint": "checkpoint/uiux-42-phase31-20261005",
    "sourceCount": len(sources), "sources": sources, "checks": checks,
    "baselineBehavior": {"failed": 14, "unselected": 16, "totalDiscovered": 30,
        "note": "Original production service/resources unchanged during this run; only four synthetic test/fixture files copied first. Fourteen actual failed expectations demonstrate omitted required decode and missing startup preflight; no module-missing failures. Pending-decoder races intentionally not selected against a service that never calls the decoder."},
    "unitPassed": 408, "newUnitPassed": 67,
    "newUnitComposition": {"adapter": 37, "personalService": 26, "resources": 4},
    "existingUnitPassed": 341, "unitFiles": 18,
    "postgresPassed": 308,
    "postgresComposition": {"personPhotoRecovery": 24, "safetyReview": 9, "companyAssets": 24, "workOrder": 10, "designerPurchase": 241},
    "strict": {"firstExitCode": 2, "firstDiagnostics": "Three TS7006 parameters in the new frozen synthetic fixture; fixed by explicit ImageValidationInput, Uint8Array and AbortSignal annotations only.", "finalExitCode": 0,
        "rerunScope": "Standalone strict/noUnchecked and targeted lint rerun after the type-only fixture correction; no duplicate 408-test run was needed."},
    "targetLint": {"firstExitCode": 0, "finalExitCode": 0, "warnings": 0, "errors": 0},
    "runnerNotes": [
        "Initial system python invocation was unavailable and exited 1 without copying files. Existing .tmp/display-regression-venv/Scripts/python.exe was then used.",
        "Baseline Vitest completed with exit 1 and raw/metadata were fully saved before runner console printing raised a Windows GBK UnicodeEncodeError. The raw contains all 14 business failures. Runner UTF-8 console output was fixed; baseline evidence was not overwritten or rerun.",
        "Empty final strict/lint raw files were directly captured from their successful zero-output executions, with subprocess exit metadata and hashes; they were not fabricated."
    ],
    "database": {"endpoint": "127.0.0.1:56437/agent_app", "credentials": "synthetic_only fixture credentials", "environmentVariables": ["TRY_ON_TEST_DATABASE_URL", "AGENT_APP_TEST_DATABASE_URL", "DESIGNER_TEST_DATABASE_URL"],
        "scope": "Five serial existing suites; each creates a distinct UUID database and removes it during cleanup.", "remainingDatabases": ["agent_app"]},
    "container": {"name": "ido-designer-flow-20260924", "initialState": "postgres:16 exited", "initialEvidence": "pg-container-initial-start.tool-output.json", "finalState": "postgres:16 exited", "finalRaw": "pg-container-after.log"},
    "externalChecks": {"pythonAndRealLoopback": "Separate agent records Python 70/70 and actual Node/Python/Pillow loopback 8/8 in phase31; not rerun or double-counted here.", "root": "Root owns full types, full lint and architecture/mobile guardrails."},
    "scope": "Five Node production files and eight test/fixture files; no APP UI/native/dependency/schema changes, builds, deployment, real provider/object-storage calls, or git commits."
}
(stage / "node-image-validation-verification.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
print(json.dumps({"sources": len(sources), "unitPassed": 408, "postgresPassed": 308, "metadata": str(stage / "node-image-validation-verification.json")}, indent=2))
