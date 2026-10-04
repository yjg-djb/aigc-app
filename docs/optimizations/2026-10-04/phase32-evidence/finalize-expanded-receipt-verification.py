"""Record final fixture-only follow-up without rerunning checks or hiding earlier evidence."""
from datetime import datetime, timezone
import hashlib
import json
import re
from pathlib import Path
import shutil
import subprocess

stage = Path(__file__).resolve().parent
actual = Path("C:/Users/pp/.codex/worktrees/ce29/app-ui-opt")
metadata_path = stage / "content-mutation-receipt-verification.json"
archive = stage / "content-mutation-receipt-verification-before-expanded-strict.json"
if archive.exists():
    if archive.read_bytes() != metadata_path.read_bytes(): raise RuntimeError("Expanded fixture evidence already finalized")
else: shutil.copyfile(metadata_path, archive)
result = json.loads(metadata_path.read_text(encoding="utf-8"))
def evidence(name):
    item = json.loads((stage / f"{name}.json").read_text(encoding="utf-8"))
    raw = Path(item["rawLog"])
    if hashlib.sha256(raw.read_bytes()).hexdigest() != item["sha256"]: raise RuntimeError("Raw hash mismatch")
    return {"metadata": str(stage / f"{name}.json"), **item}

baseline = "dbe7b318369894035b4783a317ddf9698a9e3e58"
snapshots = []
files = ["tests/integration/content-community-postgres.test.ts", "tests/integration/platform-supervision-postgres.test.ts"]
for name in files:
    data = subprocess.check_output(["git", "show", f"{baseline}:{name}"], cwd=actual)
    preserved = stage / "strict-fixture-committed-baseline" / name
    preserved.parent.mkdir(parents=True, exist_ok=True); preserved.write_bytes(data)
    snapshots.append({"path": name, "baseline": str(preserved), "baselineSha256": hashlib.sha256(data).hexdigest(),
        "beforeFollowUp": str(stage / "strict-fixture-before" / name), "finalSha256": hashlib.sha256((actual / name).read_bytes()).hexdigest()})
    if (actual / name).read_bytes() != (stage / name).read_bytes(): raise RuntimeError("Actual/stage fixture mismatch")
baseline_a = (stage / "strict-fixture-committed-baseline" / files[0]).read_text(encoding="utf-8")
baseline_b = (stage / "strict-fixture-committed-baseline" / files[1]).read_text(encoding="utf-8")
if ".rows[0].n" not in baseline_a or "body: ReturnType<typeof mutation>" not in baseline_b or baseline_b.count('contentKind: "design" as const') != 3:
    raise RuntimeError("Old fixture diagnostic provenance did not match")
original_diagnostic = stage / "root-test-types-expanded.txt"
if len(re.findall(r"TS\d+:", original_diagnostic.read_text(encoding="utf-8"))) != 6: raise RuntimeError("Expected six preserved original diagnostics")

result["recordedAt"] = datetime.now(timezone.utc).isoformat()
result["scope"] = "Phase32 synthetic local PostgreSQL and loopback HTTP regression. Owns one new test and the root-authorized minimal strict fixture corrections in two existing tests; no production or UI edits."
result["expandedStrictFollowUp"] = {
    "reason": "Root widened standalone strict/noUnchecked to existing integration tests and exposed six pre-existing fixture diagnostics.",
    "baselineCommit": baseline, "originalDiagnostics": str(original_diagnostic), "originalDiagnosticsSha256": hashlib.sha256(original_diagnostic.read_bytes()).hexdigest(), "originalDiagnosticCount": 6,
    "originalCompileMetadata": str(stage / "root-test-types-expanded.json"), "baselineRerun": False,
    "changes": ["Count query asserts the full exact one-row result.", "Generic helper accepts constrained mutation subtypes without any or casts.", "Three draft-only design publication kinds become valid product while preserving moderation assertions."],
    "files": snapshots, "strict": evidence("receipt-expanded-strict-final"), "targetLint": evidence("receipt-expanded-lint-final"),
    "regressions": [{"passed": 13, **evidence("content-community-postgres-strict")}, {"passed": 8, **evidence("platform-supervision-postgres-strict")}],
    "counting": "These replace earlier successful executions of the same 21 existing cases; unique total remains 159, not 180.",
    "previousMetadata": str(archive),
}
result["priorPassingRunsReplacedByFixtureFollowUp"] = []
for name, count in [("content-community-postgres", 13), ("platform-supervision-postgres", 8)]:
    for i, entry in enumerate(result["successfulRuns"]):
        if Path(entry["rawLog"]).name == f"{name}-corrected.log":
            result["priorPassingRunsReplacedByFixtureFollowUp"].append(entry)
            result["successfulRuns"][i] = {"passed": count, **evidence(f"{name}-strict")}
result["priorCleanup"] = result["cleanup"]
result["cleanup"] = {"initial": "postgres:16 exited", "final": "postgres:16 exited", "remainingNonTemplateDatabasesExcludingPostgres": ["agent_app"],
    "evidence": [evidence(name) for name in ["pg32-expanded-container-before", "pg32-expanded-container-start", "pg32-expanded-databases-after", "pg32-expanded-container-stop", "pg32-expanded-container-after"]]}
if (stage / "pg32-expanded-databases-after.log").read_text().splitlines() != ["agent_app"] or (stage / "pg32-expanded-container-after.log").read_text().strip() != "postgres:16 exited":
    raise RuntimeError("Expanded regression cleanup not confirmed")
metadata_path.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(json.dumps({"path": str(metadata_path), "uniquePassed": 159, "expandedStrictExit": result["expandedStrictFollowUp"]["strict"]["exitCode"], "cleanup": "exited, only agent_app"}))
