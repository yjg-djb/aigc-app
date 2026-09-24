"""Seal committed source overlays only. No Docker, network or database actions."""
import argparse
import difflib
import gzip
import hashlib
import io
import json
import re
import subprocess
import tarfile
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parents[2]
BASELINE = "92cd2b7570a51aa94f159b7dd4b80f335a79a3b0"
EDGE_SOURCE = "ops/mobile-candidate/edge-response.ts"
BASES = {
    "api": "sha256:5be3b16df7fda40fab4f9d509ed55b662b88b150aaba006c8085423ebf6e178d",
    "agent": "sha256:d2f60407a1b786122a247ca1a86f9ec1d9c72812de7c11bb584aa48a1c4e2c0c",
}
REQUIRED = {
    "api": {"server/storage/postgres/designer-generation-schema.ts",
            "server/orchestration/designer-reference-service.ts",
            "server/candidates/agent-app-runtime.ts"},
    "agent": {"app/image_generation/capture.py", "app/models/providers/ark.py"},
}


def require(condition, message="DESIGNER_FLOW_SOURCE_REFUSED"):
    if condition is not True:
        raise ValueError(message)


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":")).encode()


def pin(raw):
    return {"bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}


def role_path(name):
    path = PurePosixPath(name)
    require(not path.is_absolute() and ".." not in path.parts and "\\" not in name)
    require(re.fullmatch(r"[A-Za-z0-9_./-]+", name) is not None)
    if name.startswith("server/") and path.suffix in {".ts", ".mts", ".mjs", ".json", ".sql"}:
        return "api", name
    if name.startswith("ido-ai-engine/backend/app/") and path.suffix in {".py", ".json"}:
        return "agent", name.removeprefix("ido-ai-engine/backend/")
    raise ValueError("DESIGNER_FLOW_SOURCE_TYPE_REFUSED")


def selected_paths(raw):
    parts = raw.decode("utf-8").split("\0")
    require(parts[-1] == "" and len(parts) % 2 == 1)
    result = []
    for status, name in zip(parts[0:-1:2], parts[1:-1:2], strict=True):
        require(status in {"A", "M"}, "DESIGNER_FLOW_SOURCE_DELETE_OR_RENAME_REFUSED")
        role, target = role_path(name)
        result.append((role, target, name))
    require(len({item[2] for item in result}) == len(result))
    return result


def archive_bytes(files):
    output = io.BytesIO()
    with (gzip.GzipFile(filename="", mode="wb", fileobj=output, mtime=0) as stream,
          tarfile.open(fileobj=stream, mode="w|", format=tarfile.USTAR_FORMAT) as archive):
        for name, raw in sorted(files.items()):
            info = tarfile.TarInfo(name)
            info.size, info.mode, info.mtime = len(raw), 0o444, 0
            archive.addfile(info, io.BytesIO(raw))
    return output.getvalue()


def edge_package(source, before, after):
    require(0 < len(before) <= 2 * 1024 * 1024 and 0 < len(after) <= 2 * 1024 * 1024,
            "EDGE_SOURCE_SIZE")
    require(before != after, "EDGE_SOURCE_CHANGE_REQUIRED")
    require(b"\0" not in before and b"\0" not in after, "EDGE_SOURCE_BINARY_REFUSED")
    # This is a committed-repository baseline, never a claim about the live gateway.
    diff = "".join(difflib.unified_diff(before.decode("utf-8").splitlines(keepends=True),
                                      after.decode("utf-8").splitlines(keepends=True),
                                      fromfile="a/" + EDGE_SOURCE, tofile="b/" + EDGE_SOURCE)).encode()
    files = {"edge-source-patch/baseline/edge-response.ts": before,
             "edge-source-patch/edge-response.ts": after,
             "edge-source-patch/edge-response.diff": diff}
    manifest = {"format": "ido-designer-flow-edge-source-patch-v1", "sourceCommit": source,
                "sourcePath": EDGE_SOURCE, "baselineCommit": BASELINE,
                "baselineKind": "repository-only-not-observed-live-source",
                "baselineSource": pin(before), "source": pin(after), "diff": pin(diff),
                "baseImage": "not-yet-observed", "parentSource": "not-yet-observed",
                "requiresObservedParentSourceDerivation": True,
                "automaticApply": False, "imageBuilt": False, "runtimeSwitched": False}
    files["edge-source-patch/manifest.json"] = canonical(manifest)
    return files


def package(source, changed, read_blob, edge_before):
    require(re.fullmatch(r"[a-f0-9]{40}", source) is not None)
    files, roles = {}, {}
    for role, base in BASES.items():
        patches = {target: read_blob(path) for item_role, target, path in changed if item_role == role}
        require(REQUIRED[role] <= set(patches), "DESIGNER_FLOW_INCOMPLETE_SOURCE")
        for target, raw in patches.items():
            require(0 < len(raw) <= 2 * 1024 * 1024, "DESIGNER_FLOW_SOURCE_SIZE")
            if target.endswith(".py"):
                compile(raw, target, "exec")
            files[f"{role}/{target}"] = raw
        manifest = {"format": "ido-designer-flow-overlay-v1", "role": role, "sourceCommit": source,
                        "baselineCommit": BASELINE, "baseImage": base,
                        "patches": {name: pin(raw) for name, raw in sorted(patches.items())}}
        files[f"{role}/designer-flow-source.json"] = canonical(manifest)
        verifier = "verify-api.mjs" if role == "api" else "verify-agent.py"
        files[f"{role}/{verifier}"] = read_blob("ops/designer-flow/" + verifier)
        if role == "api":
            files["api/schema-operation.mjs"] = read_blob("ops/designer-flow/schema-operation.mjs")
        tag = f"ido-designer-flow-{role}-base:{source[:12]}"
        command = "node /app/verify-api.mjs" if role == "api" else "python -B /app/verify-agent.py"
        folder = "server" if role == "api" else "app"
        extra = " schema-operation.mjs" if role == "api" else ""
        files[f"{role}/Dockerfile"] = (
            f"FROM {tag}\nUSER root\nCOPY --chown=1000:1000 {folder} /app/{folder}\n"
            f"COPY --chown=1000:1000 designer-flow-source.json {verifier}{extra} /app/\n"
            f"WORKDIR /app\nUSER 1000:1000\nRUN {command}\n"
            f'LABEL io.ido.designer-flow.source="{source}" io.ido.designer-flow.base="{base}"\n'
        ).encode()
        roles[role] = {"baseImage": base, "baseTag": tag,
                       "manifestSha256": pin(files[f"{role}/designer-flow-source.json"])["sha256"],
                       "patchCount": len(patches)}
    files.update(edge_package(source, edge_before, read_blob(EDGE_SOURCE)))
    files["offline-build.py"] = read_blob("ops/designer-flow/offline-build.py")
    files["README.md"] = read_blob("ops/designer-flow/README.md")
    files["delivery.json"] = canonical({
        "format": "ido-designer-flow-delivery-v1", "sourceCommit": source,
        "baselineCommit": BASELINE, "roles": roles,
        "edgeSourcePatch": {"manifest": "edge-source-patch/manifest.json",
                            "manifestSha256": pin(files["edge-source-patch/manifest.json"])["sha256"],
                            "requiresObservedParentSourceDerivation": True, "imageBuilt": False},
        "files": {name: pin(raw) for name, raw in sorted(files.items())},
        "preparedOnly": True, "paidCalls": 0, "mobileBuilds": 0,
        "schema": {"name": "designer_generation", "version": 1, "installed": False,
                   "operation": "explicit-separate-command", "preserveHistoricalMigrations": True},
        "runtime": {"switched": False, "parentManifest": "not-yet-observed",
                    "requiresSeparateObservedRuntimeDerivation": True},
    })
    return files


def prepare(source, root=ROOT):
    require(re.fullmatch(r"[a-f0-9]{40}", source) is not None, "FULL_SOURCE_COMMIT_REQUIRED")

    def git(*args):
        result = subprocess.run(["git", *args], cwd=root, capture_output=True, check=False)
        require(result.returncode == 0, "DESIGNER_FLOW_GIT_FAILED")
        return result.stdout

    require(git("rev-parse", source + "^{commit}").decode().strip() == source)
    git("merge-base", "--is-ancestor", BASELINE, source)
    require(not git("diff", "--name-only", BASELINE, source, "--", "package.json", "pnpm-lock.yaml",
                    "ido-ai-engine/backend/pyproject.toml"), "DEPENDENCY_CHANGE_NEEDS_NEW_REVIEW")
    changed = selected_paths(git("diff", "--name-status", "-z", "--no-renames", BASELINE, source,
                                 "--", "server", "ido-ai-engine/backend/app"))

    def blob(path, ref=source):
        entry = git("ls-tree", "-z", ref, "--", path)
        require(entry.count(b"\0") == 1 and entry.endswith(path.encode() + b"\0"))
        require(entry.split(b" ", 2)[:2] == [b"100644", b"blob"], "SOURCE_LINK_OR_MODE_REFUSED")
        return git("show", ref + ":" + path)

    return package(source, changed, blob, blob(EDGE_SOURCE, BASELINE))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source_commit", help="exact committed source; working tree is never copied")
    args = parser.parse_args()
    files = prepare(args.source_commit)
    target = ROOT / ".tmp" / ("designer-flow-" + args.source_commit[:12])
    require(target.parent.resolve() == ROOT / ".tmp", "DELIVERY_PARENT_LINK_REFUSED")
    require(not target.exists() and not target.is_symlink(), "DELIVERY_DIRECTORY_ALREADY_EXISTS")
    target.mkdir(parents=True, exist_ok=False)
    for name, raw in files.items():
        path = target / "source" / name
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("xb") as stream:
            stream.write(raw)
    archive = archive_bytes(files)
    path = target / "designer-flow-source.tar.gz"
    with path.open("xb") as stream:
        stream.write(archive)
    print(json.dumps({"status": "source-prepared-not-built", "sourceCommit": args.source_commit,
                      "path": str(path), **pin(archive),
                      "deliverySha256": pin(files["delivery.json"])["sha256"],
                      "paidCalls": 0, "mobileBuilds": 0, "databaseWrites": 0, "servicesRestarted": 0}))


if __name__ == "__main__":
    main()
