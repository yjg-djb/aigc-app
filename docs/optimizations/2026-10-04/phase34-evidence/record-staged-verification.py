"""Index already captured evidence. Does not execute checks or modify actual source."""
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path

stage = Path(__file__).resolve().parent
actual = Path("C:/Users/pp/.codex/worktrees/ce29/app-ui-opt")
source = "apps/mobile/src/features/create/designerDraftWorkspace.ts"
test = "apps/mobile/tests/designer-draft-initialization.test.tsx"
def digest(path): return hashlib.sha256(path.read_bytes()).hexdigest()
if digest(actual / source) != digest(stage / "original" / source): raise RuntimeError("Actual source changed")
names = ["baseline-first", "staged-first", "baseline-expanded", "staged-second", "regression-first", "strict-first", "lint-first"]
checks = []
for name in names:
    metadata = stage / f"designer-draft-initialization-{name}.json"
    entry = json.loads(metadata.read_text(encoding="utf-8"))
    raw = Path(entry["rawLog"])
    if not raw.is_file() or digest(raw) != entry["sha256"]: raise RuntimeError("Missing or changed raw evidence")
    checks.append({"metadata": str(metadata), **entry})
result = {
    "kind": "recorded_execution_metadata", "recordedAt": datetime.now(timezone.utc).isoformat(),
    "status": "stage_only_reviewed_pending_checkpoint34",
    "actualHeadObservedAfterStageChecks": "73236d10b6e958b16b37097bc24e7aecd063801d",
    "actualSourceUnchanged": True,
    "files": [{"path": source, "stagedSha256": digest(stage / source), "actualAndOriginalSha256": digest(actual / source)},
              {"path": test, "stagedSha256": digest(stage / test), "actualExists": (actual / test).exists()}],
    "results": {"initialBaseline": {"tests": 16, "failed": 13, "passed": 3},
        "expandedBaseline": {"tests": 18, "failed": 13, "passed": 5},
        "finalStagedNewTests": {"tests": 18, "passed": 18},
        "relatedRegression": {"tests": 85, "passed": 85, "new": 18, "existing": 67,
            "existingBreakdown": {"designer-drafts": 6, "designer-controller": 34, "designer-session-lifecycle": 23, "product-attributes": 4}},
        "strictWithNoUncheckedIndexedAccess": {"exitCode": 0, "method": "Read-only TypeScript compiler host maps staged content to eventual actual paths; options retained in check-staged-types.cjs"},
        "targetLint": {"exitCode": 0, "errors": 0, "warnings": 0}},
    "retainedFailureExplanation": "The first staged run passed 15/16. The account-isolation fixture used synthetic-A/B shorter than the existing 16-character session-binding requirement, so the unchanged write gate rejected save. Only fixture binding strings were corrected; the same expanded original-source baseline remains 13 failures, 5 controls passing. Two null-draft controls were added to preserve later authoritative session attribute restoration.",
    "realEntryProvenance": [
        "CreateScreen.tsx:315 already locks the text composer while restoring a selected draft. This is not reported as a reachable text-input UI bug.",
        "CreateScreen.tsx:303 product-attributes button and :370 ProductAttributePanel do not use designer.loading to disable attribute selection.",
        "ProductAttributePanel reads product variants independently. The integration-style test uses that unchanged real panel, useDesignerSession, workspace, and real controller; a gold attribute selection made while draft read is pending is overwritten on baseline. Native DOM and transport boundaries are synthetic.",
        "Lower-level text edit cases verify the workspace API contract only; they do not assert the main composer is unlocked.",
        "The new pending-turn test calls an unactivated controller directly. It proves initialization rejection/no write, not an independently exercised network submit gate. The unchanged hook activates only after successful initialization; its existing lifecycle tests also pass."],
    "independentReview": {"reviewer": "/root/aftersales_contract_audit", "method": "Read-only review of staged workspace and all 18 tests", "result": "No blocking finding; clarified the pending-turn test evidence boundary"},
    "behavior": "Only explicitly changed text/attribute keys survive initialization. Untouched fields, revision and pendingTurnId come from the draft read. Pending turns still block initialization/flush/submit; successful dirty initialization resumes the existing 450ms save. Cleanup persistence and view callback ownership are retained. No paid command or automatic generation is introduced.",
    "limitations": "Stage-only local evidence; no deployment, device, production backend, native build, Docker or UI presentation changes. Full mobile types/guards and actual-path checks belong to checkpoint34 synchronization.",
    "checks": checks,
}
(stage / "designer-draft-initialization-verification.json").write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
