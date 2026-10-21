"""Read-only inventory of committed round-11 sources, never a working-tree export.

Historical web evidence is a public hash-pinned manifest and its public files only.
It is not an observation of the current host or a reproduction of the old web build.
"""

import argparse
import hashlib
import json
import re
import subprocess
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parents[2]
API_PARENT_COMMIT = "185e140a586dbfd07561ea8b4ee8efc74b1aa9fb"
ENGINE_PARENT_COMMIT = "72f56d825eb9724bd47c2dcf6f92e37c156c98a2"
WEB_PARENT_COMMIT = "75bd8b5363382931c40561eaeac2661654f26ac7"
SOURCE_SCOPE_BASE = "ce214ccd4635c79ea68489d69b6cabd5071c902e"
WEB_MANIFEST_SHA256 = "1bf10ce0fb8f23af07751eb24513c149b3d7c633f29eb472d48c8af6f06687d1"
WEB_SOURCE_MANIFEST_SHA256 = (
    "3919457d780a7c310c5542baf0f412879b93b40863e5c241e22f00cd3ee27e4f"
)
API_FILES = {
    "server/context/design-styles.ts": "modified",
    "server/context/design-zones.ts": "modified",
}
ENGINE_FILES = {
    "ido-ai-engine/backend/app/agents/design_quality_review.py": "added",
    "ido-ai-engine/backend/app/agents/image.py": "modified",
    "ido-ai-engine/backend/app/agents/image_composition.py": "modified",
    "ido-ai-engine/backend/app/agents/visual_review.py": "modified",
    "ido-ai-engine/backend/app/composition/render.py": "modified",
    "ido-ai-engine/backend/app/composition/zones.py": "modified",
    "ido-ai-engine/backend/app/schemas/composition.py": "modified",
}
WEB_FILES = {
    "src/app/features/merchant/DesignZoneEditor.tsx": "modified",
    "src/app/features/merchant/designZones.ts": "modified",
    "src/app/features/merchant/manufacturingPresets.ts": "modified",
}
AUXILIARY_PREFIXES = (
    "docs/",
    "tests/unit/",
    "scripts/design-eval/",
    "ido-ai-engine/backend/tests/",
    "ops/creation-review11-release-20261021/",
    "deliverables/creation-review11-release-20261021-",
)
WEB_BUILD_PATHS = (
    "src/",
    "management.html",
    "vite.config.ts",
    "package.json",
    "pnpm-lock.yaml",
    "scripts/prepare-management-web.mjs",
    "scripts/management-identity-package.mjs",
)


def require(condition, code):
    if not condition:
        raise ValueError(code)


def canonical(value):
    return json.dumps(
        value, sort_keys=True, separators=(",", ":"), ensure_ascii=False
    ).encode()


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def pin(raw):
    return {"bytes": len(raw), "sha256": sha(raw)}


class Repository:
    def __init__(self, path):
        self.path = Path(path).resolve()

    def git(self, *arguments):
        result = subprocess.run(
            ["git", *arguments], cwd=self.path, capture_output=True, check=False
        )
        require(result.returncode == 0, "SOURCE_GIT_READ_FAILED")
        return result.stdout

    def resolve(self, reference):
        require(
            isinstance(reference, str)
            and re.fullmatch(r"[A-Za-z0-9_./-]{1,200}", reference)
            and not reference.startswith("-"),
            "SOURCE_COMMIT_ARGUMENT",
        )
        value = (
            self.git("rev-parse", "--verify", reference + "^{commit}").decode().strip()
        )
        require(re.fullmatch(r"[a-f0-9]{40}", value), "SOURCE_COMMIT_INVALID")
        return value

    def tree(self, commit):
        result = {}
        for entry in self.git("ls-tree", "-r", "-z", commit).split(b"\0"):
            if not entry:
                continue
            header, raw_name = entry.split(b"\t", 1)
            mode, kind, object_id = header.decode().split()
            name = raw_name.decode("utf-8")
            path = PurePosixPath(name)
            require(
                not path.is_absolute() and ".." not in path.parts and "\\" not in name,
                "SOURCE_TREE_PATH_INVALID",
            )
            result[name] = {"mode": mode, "kind": kind, "gitObject": object_id}
        return result

    def blob(self, commit, name, entry):
        require(
            entry["kind"] == "blob" and entry["mode"] in ("100644", "100755"),
            "SOURCE_FILE_MODE_INVALID",
        )
        return self.git("show", commit + ":" + name)

    def ancestor(self, parent, commit):
        self.git("merge-base", "--is-ancestor", parent, commit)


def changed(before, after):
    return {
        name: (
            "added"
            if name not in before
            else "deleted"
            if name not in after
            else "modified"
        )
        for name in sorted(before.keys() | after.keys())
        if before.get(name) != after.get(name)
    }


def matches(name, paths):
    return any(
        name.startswith(path) if path.endswith("/") else name == path for path in paths
    )


def domain(repo, before_commit, after_commit, before, after, paths, allowlist):
    old = {name: entry for name, entry in before.items() if matches(name, paths)}
    new = {name: entry for name, entry in after.items() if matches(name, paths)}
    changes = changed(old, new)
    require(changes == allowlist, "SOURCE_DOMAIN_SCOPE_CHANGED")
    entries = []
    for name, status in changes.items():
        entries.append(
            {
                "path": name,
                "status": status,
                "before": pin(repo.blob(before_commit, name, old[name]))
                if name in old
                else None,
                "after": pin(repo.blob(after_commit, name, new[name]))
                if name in new
                else None,
            }
        )
    result = {
        "parentCommit": before_commit,
        "sourceCommit": after_commit,
        "files": entries,
        "fileCount": len(new),
        "addedFiles": sum(value == "added" for value in changes.values()),
        "modifiedFiles": sum(value == "modified" for value in changes.values()),
        "deletedFiles": 0,
        "gitTreeFingerprintSha256": sha(canonical(new)),
        "fingerprintMeaning": "SHA-256 of Git tree metadata, not a runtime manifest",
    }
    result["changeManifestSha256"] = sha(canonical(result))
    return result


def historical_web(directory):
    """Only the public management-web directory is read; environment values are never returned."""
    directory = Path(directory)
    manifest = directory / "management-web-manifest.json"
    if not manifest.exists():
        return {
            "status": "unverified",
            "currentLiveVerified": False,
            "requiredEvidence": "Verify pinned web manifest, assets and source mapping.",
        }
    require(
        directory.is_dir() and not directory.is_symlink() and not manifest.is_symlink(),
        "WEB_EVIDENCE_LINK",
    )
    require(manifest.stat().st_size <= 262144, "WEB_EVIDENCE_LIMIT")
    raw = manifest.read_bytes()
    require(sha(raw) == WEB_MANIFEST_SHA256, "WEB_EVIDENCE_MANIFEST_CHANGED")
    data = json.loads(raw)
    require(
        data.get("format") == "ido-management-web-v1"
        and data.get("basePath") == "/manage/"
        and data.get("sourceCommits")
        == {"baseline": WEB_PARENT_COMMIT, "pricing": WEB_PARENT_COMMIT}
        and data.get("sourceManifestSha256") == WEB_SOURCE_MANIFEST_SHA256,
        "WEB_EVIDENCE_SOURCE_MAPPING",
    )
    files = data.get("files")
    require(isinstance(files, list) and 2 <= len(files) <= 1024, "WEB_EVIDENCE_FILES")
    seen, total = set(), 0
    for item in files:
        name = item.get("path") if isinstance(item, dict) else None
        require(
            isinstance(name, str)
            and re.fullmatch(
                r"(?:index\.html|\.vite/manifest\.json|assets/[A-Za-z0-9_-]+\.[A-Za-z0-9]+)",
                name,
            )
            and name not in seen,
            "WEB_EVIDENCE_PATH",
        )
        path = directory
        for part in name.split("/"):
            path /= part
            require(not path.is_symlink(), "WEB_EVIDENCE_LINK")
        require(
            path.is_file() and path.stat().st_size <= 8 * 1024 * 1024,
            "WEB_EVIDENCE_FILE_LIMIT",
        )
        content = path.read_bytes()
        total += len(content)
        require(
            total <= 32 * 1024 * 1024
            and pin(content) == {key: item.get(key) for key in ("bytes", "sha256")},
            "WEB_EVIDENCE_FILE_CHANGED",
        )
        seen.add(name)
    require("index.html" in seen, "WEB_EVIDENCE_INDEX")
    return {
        "status": "historical-public-manifest-verified",
        "currentLiveVerified": False,
        "manifestSha256": sha(raw),
        "sourceCommit": WEB_PARENT_COMMIT,
        "sourceManifestSha256": WEB_SOURCE_MANIFEST_SHA256,
        "verifiedFiles": len(files),
        "sourceMappingEvidence": "Historical manifest declaration; old build not reproduced.",
    }


def inventory(commit, *, repo=ROOT, web_directory=None):
    repository = Repository(repo)
    target = repository.resolve(commit)
    parent_ids = {
        key: repository.resolve(value)
        for key, value in {
            "api": API_PARENT_COMMIT,
            "engine": ENGINE_PARENT_COMMIT,
            "web": WEB_PARENT_COMMIT,
            "scope": SOURCE_SCOPE_BASE,
        }.items()
    }
    for parent in parent_ids.values():
        repository.ancestor(parent, target)
    trees = {value: repository.tree(value) for value in {target, *parent_ids.values()}}
    target_tree = trees[target]
    scope_changes = changed(trees[parent_ids["scope"]], target_tree)
    runtime_files = set(API_FILES) | set(ENGINE_FILES) | set(WEB_FILES)
    for name in scope_changes:
        require(
            not re.search(
                r"(?:^|[/_.-])(?:wechatpay|alipay|payment|payments)(?:[/_.-]|$)",
                name,
                re.I,
            ),
            "SOURCE_PAYMENT_SCOPE_CHANGED",
        )
        require(
            name in runtime_files or name.startswith(AUXILIARY_PREFIXES),
            "SOURCE_UNREVIEWED_PATH_CHANGED",
        )
        require(
            not re.search(
                r"(?:^|/)(?:package(?:-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|pyproject\.toml|uv\.lock|poetry\.lock|requirements[^/]*\.txt|Dockerfile)$",
                name,
            ),
            "SOURCE_DEPENDENCY_SCOPE_CHANGED",
        )
    api = domain(
        repository,
        parent_ids["api"],
        target,
        trees[parent_ids["api"]],
        target_tree,
        ("server/",),
        API_FILES,
    )
    engine = domain(
        repository,
        parent_ids["engine"],
        target,
        trees[parent_ids["engine"]],
        target_tree,
        ("ido-ai-engine/backend/app/",),
        ENGINE_FILES,
    )
    web_changes = domain(
        repository,
        parent_ids["web"],
        target,
        trees[parent_ids["web"]],
        target_tree,
        WEB_BUILD_PATHS,
        WEB_FILES,
    )
    web_evidence = historical_web(
        web_directory
        if web_directory is not None
        else Path(repo) / ".claude-tmp/live-runtime-review10/management-web"
    )
    web = {
        "baseline": web_evidence,
        "sourceCommit": target,
        "candidateFiles": [entry["path"] for entry in web_changes["files"]],
        "committedChanges": web_changes
        if web_evidence["status"] != "unverified"
        else None,
    }
    # Count only. Never read changed/untracked working-tree files or emit their contents.
    status = repository.git("status", "--porcelain=v1", "-z", "--untracked-files=all")
    return {
        "format": "ido-review11-source-inventory-v1",
        "sourceCommit": target,
        "scopeBaseCommit": parent_ids["scope"],
        "committedSourceOnly": True,
        "worktree": {"dirty": bool(status), "excludedFromInventory": True},
        "api": api,
        "engine": engine,
        "web": web,
        "databaseSchemaChanges": 0,
        "dependencyChanges": 0,
        "paymentChanges": 0,
        "mobileBuilds": 0,
        "deploymentReady": False,
        "currentLiveVerified": False,
        "limitations": [
            "Requires a new read-only observation of current live images, runtime and served web.",
            (
                "New processes persist in template and task/session JSON; "
                "rollback to old API/engine requires a compatibility check."
            ),
            "No package export, image build or server/database operation was performed.",
        ],
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("commit")
    args = parser.parse_args()
    print(json.dumps(inventory(args.commit), ensure_ascii=False, indent=2))
