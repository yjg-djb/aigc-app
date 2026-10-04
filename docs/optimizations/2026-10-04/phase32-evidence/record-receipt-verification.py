"""Index existing captured Phase32 outputs. Does not run tests or touch actual source."""
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path

stage = Path(__file__).resolve().parent
actual = Path("C:/Users/pp/.codex/worktrees/ce29/app-ui-opt")
target = stage / "content-mutation-receipt-verification.json"
if target.exists(): raise RuntimeError("Preserve existing verification metadata")

def evidence(name):
    metadata = json.loads((stage / f"{name}.json").read_text(encoding="utf-8"))
    raw = Path(metadata["rawLog"])
    data = raw.read_bytes()
    if len(data) != metadata["bytes"] or hashlib.sha256(data).hexdigest() != metadata["sha256"]:
        raise RuntimeError(f"Evidence hash mismatch: {name}")
    return {"metadata": str(stage / f"{name}.json"), **metadata}

passed = [
    ("receipt-postgres-third", 48),
    ("content-community-postgres-corrected", 13),
    ("management-app-joint-postgres-phase32", 8),
    ("platform-supervision-postgres-corrected", 8),
    ("public-content-entity-postgres-phase32", 8),
    ("account-postgres-corrected", 46),
    ("notification-postgres-corrected", 4),
    ("identity-profile-sync-postgres-phase32", 24),
]
runs = []
for name, count in passed:
    item = evidence(name)
    if item["exitCode"] != 0 or f"Tests  {count} passed ({count})" not in Path(item["rawLog"]).read_text(encoding="utf-8"):
        raise RuntimeError(f"Expected passing count not present: {name}")
    runs.append({"passed": count, **item})

source = "tests/integration/content-mutation-receipt-postgres.test.ts"
digest = hashlib.sha256((actual / source).read_bytes()).hexdigest()
if digest != hashlib.sha256((stage / source).read_bytes()).hexdigest(): raise RuntimeError("Actual/stage test differ")
production = ["server/context/content-community.ts", "server/orchestration/content-community-service.ts", "server/storage/postgres/content-community-repository.ts", "server/storage/postgres/content-mutation-receipt-schema.ts"]
cleanup = [evidence(name) for name in ["pg32-container-before", "pg32-container-start", "pg32-databases-after", "pg32-container-stop", "pg32-container-after"]]
if (stage / "pg32-databases-after.log").read_text().splitlines() != ["agent_app"]: raise RuntimeError("Temporary databases remain")
if (stage / "pg32-container-after.log").read_text().strip() != "postgres:16 exited": raise RuntimeError("Container not restored")
failures = [
    {"classification": "test fixture errors, production unchanged", "passed": 46, "failed": 2,
     "explanation": "creation_assets requires explicit id. The original 65536 compact-JSON boundary fixture exceeded the historical pg_column_size(payload) bound.", **evidence("receipt-postgres-first")},
    {"classification": "test fixture error, production unchanged", "passed": 47, "failed": 1,
     "explanation": "The first boundary correction incorrectly assumed jsonb::text size. Historical DDL uses pg_column_size; final fixture asserts storage size 65536 before service write.", **evidence("receipt-postgres-final")},
]
for name in ["content-community-postgres", "platform-supervision-postgres", "account-postgres", "notification-postgres"]:
    failures.append({"classification": "verification runner connection error; no business test ran", "explanation": "Initial runner replaced /agent_app across the connection string, including the synthetic username. Corrected runner replaces only the final database path; no production/source or password changes.", **evidence(f"{name}-phase32")})
for name in ["receipt-test-stage-types-first", "receipt-test-stage-lint-first"]:
    failures.append({"classification": "sandbox dependency-read failure; no business test", "explanation": "Existing dependency symlinks were not readable without escalation. Elevated staged checks succeeded without source changes.", **evidence(name)})

result = {
    "kind": "recorded_execution_metadata", "recordedAt": datetime.now(timezone.utc).isoformat(),
    "scope": "Phase32 only: synthetic local PostgreSQL and loopback HTTP regression; this agent owns one new test, no production or UI edits.",
    "baseline": {"owner": "root", "provenance": str(stage / "baseline-provenance.json"), "raw": str(stage / "publication-receipt-baseline.log"), "businessFailures": 3, "controlPassed": 1, "rerunByThisAgent": False},
    "ownedTest": {"path": str(actual / source), "stagePath": str(stage / source), "sha256": digest, "cases": 48},
    "productionHashesAtVerificationClose": [{"path": name, "sha256": hashlib.sha256((actual / name).read_bytes()).hexdigest()} for name in production],
    "passedCounts": {"newPostgresAndHttp": 48, "existingRegression": 111, "total": 159},
    "successfulRuns": runs,
    "typeAndLint": {"standaloneStrictNoUnchecked": evidence("receipt-test-strict-final"), "targetLint": evidence("receipt-test-lint-final"), "stagedStrict": evidence("receipt-test-stage-types-elevated"), "stagedLint": evidence("receipt-test-stage-lint-elevated"), "emptyLogs": "Successful tsc/eslint write zero stdout/stderr; byte counts and process exit codes are captured, not fabricated."},
    "preservedEarlierAttempts": failures,
    "runnerArchives": ["run-receipt-regressions-first.py", "run-receipt-regressions.py", "run-receipt-tests.py", "receipt-regressions-summary.json", "receipt-regressions-summary-corrected.json"],
    "cleanup": {"initial": "postgres:16 exited", "final": "postgres:16 exited", "remainingNonTemplateDatabasesExcludingPostgres": ["agent_app"], "uniqueDatabasePolicy": "New suite owns phase32_UUID; four old suites use explicit phase32_reg_UUID with finally drop; three old suites retain their own UUID database create/drop.", "evidence": cleanup},
    "coverage": ["draft/publish/withdraw original DTO after later state", "raw omitted defaults and exact request conflicts", "same-key serialization", "current account and ownership", "legacy unavailable without fabricated current snapshot", "overlay absent/partial/changed and least-privilege role", "transaction rollback", "immutable receipt and original-event delete protection", "tampered complete event snapshot", "true creation/profile cascade and hidden RLS parent", "UTC/Asia-Shanghai exact event replay", "driver Date milliseconds", "real mobile typed client lost HTTP receipt then current advanced authority"],
    "knownLimits": ["Does not install or deploy schema to any real environment.", "Does not recover legacy operations lacking immutable receipts.", "64KiB legacy input/store limits use different byte representations; final test preserves both existing limits without changing schema.", "Original timestamp fix preserves driver milliseconds, not PostgreSQL microseconds or same-millisecond state ordering."],
}
target.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(json.dumps({"path": str(target), "passed": 159, "new": 48, "testSha256": digest, "cleanup": "exited, only agent_app"}))
