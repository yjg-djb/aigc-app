"""Seal committed tools and check the historical parent; no build or deployment."""
import base64
import importlib.util
import json
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PARENT = ROOT / ".tmp/native-admission-rollout-83e1f877adaf/host-runtime"


def load(raw, name):
    spec = importlib.util.spec_from_loader(name, loader=None)
    result = importlib.util.module_from_spec(spec)
    exec(compile(raw, name, "exec"), result.__dict__)  # noqa: S102 - fixed committed Git source, not a caller-supplied path.
    return result


def seal(source, read, loader):
    files = {name: {"path": path, "bytes": len(raw), "sha256": loader.sha(raw),
                    "data": base64.b64encode(raw).decode()}
             for name, path in loader.SOURCES.items() for raw in (read(path),)}
    raw = json.dumps({"format": "ido-review-policy-tools-v1", "sourceCommit": source, "files": files},
                     sort_keys=True, separators=(",", ":"), allow_nan=False).encode()
    loader.Bundle(raw, loader.sha(raw), read(loader.SOURCES["loader"])).verify(loader.sha(raw))
    return raw


def main():
    def git(*args):
        return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, check=True).stdout
    if git("diff", "--name-only", "HEAD").strip():
        raise ValueError("COMMIT_REVIEW_DELIVERY_SOURCES_FIRST")
    commit = git("rev-parse", "HEAD").decode().strip()
    def read(path):
        return git("show", commit + ":" + path)
    loader_raw = read("ops/review-policy/loader.py")
    loader = load(loader_raw, "committed_review_loader")
    delivery = load(read("ops/review-policy/delivery.py"), "committed_review_delivery")
    git("merge-base", "--is-ancestor", delivery.SOURCE, commit)
    _, parent = delivery.parent_files(lambda name: (PARENT / name).read_bytes())
    raw = seal(commit, read, loader)
    record = {"format": "ido-review-policy-source-delivery-v1", "toolSourceCommit": commit,
              "applicationSourceCommit": delivery.SOURCE, "toolsSha256": loader.sha(raw),
              "loader": delivery.pin(loader_raw), "toolFiles": len(loader.SOURCES),
              "historicalParent": {"manifestSha256": delivery.PARENT, "templateSha256": delivery.OLD_TEMPLATE,
                                   "filesVerified": len(parent), "liveVerified": False},
              "candidateRuntime": None, "deployable": False, "imageBuilt": False,
              "runtimeSwitched": False, "databaseWrites": 0, "paidCalls": 0, "mobileBuilds": 0,
              "recovery": {"versions": "4->3", "entries": ["healthy", "stopped-after-retirement-and-selection"],
                           "automatic": False, "linuxRehearsed": False},
              "inspection": {"forwardFailures": True, "readOnly": True, "databaseStartAllowed": False,
                             "resumeAuthorized": False, "linuxRehearsed": False, "helpersOnlyAvailable": True},
              "quiesce": {"scope": "owned-running-postgres-helpers", "signal": "SIGINT", "exitTimeoutSeconds": 30,
                          "automaticRetry": False, "signalEscalation": False, "containersRemoved": False,
                          "volumesRemoved": False, "sqlDispatched": 0, "resumeAuthorized": False, "linuxRehearsed": False,
                          "localDockerEvidence": "docs/optimizations/2026-09-28/review-policy-helper-quiesce-v4.md"},
              "poststopEvidence": {"scope": "already-established-guarded-maintenance-owner",
                          "databaseRoles": ["app-db", "identity-db"], "readOnly": True,
                          "singleAppSnapshot": True, "distributedSnapshot": False,
                          "migrationIdentityChecks": ["before-backup", "before-sql-claim"],
                          "integratedRecovery": "4->3", "independentReacquisition": True,
                          "automaticRetry": False, "resumeAuthorized": False, "linuxRehearsed": False,
                          "localPostgresEvidence": "docs/optimizations/2026-09-28/review-policy-poststop-evidence-v4.md"},
              "reacquisition": {"scope": "original-forward-failure-after-completed-helper-release",
                          "entries": ["check", "apply"], "windowSeconds": 600, "readOnlySql": True,
                          "newOwnerScope": True, "interruptedOwnerInspection": True, "policySqlReplay": False,
                          "automaticRetry": False, "resumeAuthorized": False, "linuxRehearsed": False,
                          "localEvidence": "docs/optimizations/2026-09-28/review-policy-reacquisition-v4.md"},
              "resolution": {"scope": "fresh-stopped-reacquisition-evidence",
                          "originalCommitRequired": True, "currentPolicyClassifiedSeparately": True,
                          "usageGrowthPreserved": True, "runtimeStateWrites": False, "policySqlReplay": False,
                          "runtimeTransitionAuthorized": False, "resumeAuthorized": False, "aiReopenAuthorized": False,
                          "requiresFreshEvidenceBeforeAction": True, "linuxRehearsed": False,
                          "localEvidence": "docs/optimizations/2026-09-29/review-policy-resolution-v4.md"},
              "selectionRepair": {"scope": "known-stopped-units-to-existing-runtime-state",
                          "entries": ["check", "apply"], "windowSeconds": 600,
                          "runtimeStateWrites": False, "databaseQueries": False, "containersChanged": False,
                          "daemonReloadsPerApply": 1, "servicesStarted": 0, "automaticRetry": False,
                          "resumeAuthorized": False, "linuxRehearsed": False,
                          "localLinuxFileEvidence": "docs/optimizations/2026-09-29/review-policy-selection-repair-v4.md"},
              "cleanup": {"scope": "owned-never-started-or-cleanly-exited-helpers", "databaseQueries": False,
                          "volumesRemoved": False, "runtimeChanged": False, "automatic": False, "linuxRehearsed": False,
                          "localDockerEvidence": "docs/optimizations/2026-09-28/review-policy-linux-container-evidence-v4.md"},
              "pending": ["verified-new-api-and-agent-images", "fresh-host-and-database-readback",
                          "audited-pause-and-exact-policy-snapshot", "candidate-runtime-and-full-plan",
                          "reviewed-recovery-plan-and-linux-rehearsal", "abnormal-helper-disposition-and-early-failure-policy-resolution",
                          "policy-bound-runtime-state-transition-and-earlier-failure-resume",
                          "scoped-deployment-approval"]}
    folder = ROOT / ".tmp" / ("review-policy-delivery-" + commit[:12])
    folder.mkdir()
    (folder / "loader.py").write_bytes(loader_raw)
    (folder / "tools.json").write_bytes(raw)
    (folder / "source-delivery.json").write_bytes(delivery.canonical(record))
    print(json.dumps({"directory": str(folder), **record}, sort_keys=True))


if __name__ == "__main__":
    main()
