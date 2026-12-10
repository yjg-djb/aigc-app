"""Render the Compose override for consumer-permissions-20261210 after strict SHA-256 verification."""
import argparse
import hashlib
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from public_photo_base import management_photo_base

NODE = (
    "api",
    "management-book",
    "agent-scheduler",
    "accounting",
    "native-auth",
    "commerce-maintenance",
    "crowdfunding-settler",
    "deletion-worker",
)


BINARY_SUFFIXES = (".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico", ".woff", ".woff2", ".ttf", ".otf", ".pdf", ".mp4", ".mov", ".zip", ".gz")


def sha256_file(path: Path, raw_bytes: bool = False) -> str:
    if not path.is_file() or path.is_symlink():
        raise FileNotFoundError(f"MANIFEST_FILE_MISSING: {path}")
    data = path.read_bytes()
    if not raw_bytes and not path.name.lower().endswith(BINARY_SUFFIXES):
        data = data.replace(b"\r\n", b"\n")
    return hashlib.sha256(data).hexdigest()


def resolve_entry(rel: str, bundle_dir: Path, repo_root: Path) -> Path:
    staged = bundle_dir / rel
    if staged.exists():
        return staged
    in_repo = repo_root / rel
    if in_repo.exists():
        return in_repo
    raise FileNotFoundError(f"MANIFEST_FILE_MISSING: {rel}")


def verify_manifest(bundle_dir: Path, repo_root: Path, web_dir: Path) -> tuple[dict, dict[str, Path]]:
    manifest_path = bundle_dir / "manifest.json"
    if not manifest_path.is_file() or manifest_path.is_symlink():
        raise FileNotFoundError(f"MANIFEST_FILE_MISSING: {manifest_path}")
    manifest = json.loads(manifest_path.read_bytes().decode("utf-8"))
    if manifest.get("format") != "ido-release-manifest-v2":
        raise ValueError("MANIFEST_SCHEMA_INVALID: unexpected format")

    resolved_server_files: dict[str, Path] = {}

    for rel, expected in manifest.get("bundleFiles", {}).items():
        target = bundle_dir / rel
        actual = sha256_file(target)
        if actual != expected:
            raise ValueError(f"MANIFEST_SHA256_MISMATCH: {rel} expected={expected} actual={actual}")

    for entry in manifest.get("sqlUpgradeOrder", []):
        rel = entry["path"]
        expected = entry["sha256"]
        target = resolve_entry(rel, bundle_dir, repo_root)
        actual = sha256_file(target)
        if actual != expected:
            raise ValueError(f"MANIFEST_SHA256_MISMATCH: {rel} expected={expected} actual={actual}")

    for entry in manifest.get("sqlRollbackFiles", []):
        rel = entry["path"]
        expected = entry["sha256"]
        target = resolve_entry(rel, bundle_dir, repo_root)
        actual = sha256_file(target)
        if actual != expected:
            raise ValueError(f"MANIFEST_SHA256_MISMATCH: {rel} expected={expected} actual={actual}")

    for rel, expected in manifest.get("files", {}).items():
        target = resolve_entry(rel, bundle_dir, repo_root)
        actual = sha256_file(target)
        if actual != expected:
            raise ValueError(f"MANIFEST_SHA256_MISMATCH: {rel} expected={expected} actual={actual}")
        if rel.startswith("server/"):
            resolved_server_files[rel] = target

    web_meta = manifest.get("managementWeb", {})
    expected_web_manifest_sha = web_meta.get("manifestSha256")
    edge_path = bundle_dir / "remote-edge.independent.mjs"
    edge_text = edge_path.read_text(encoding="utf-8")
    if not expected_web_manifest_sha or expected_web_manifest_sha not in edge_text:
        raise ValueError("WEB_MANIFEST_PIN_MISMATCH: gateway does not pin managementWeb.manifestSha256")

    if not web_dir.is_dir() or web_dir.is_symlink():
        raise FileNotFoundError(f"MANIFEST_FILE_MISSING: management-web directory {web_dir}")

    web_manifest_sha = sha256_file(web_dir / "management-web-manifest.json", raw_bytes=True)
    if web_manifest_sha != expected_web_manifest_sha:
        raise ValueError(
            f"MANIFEST_SHA256_MISMATCH: management-web/management-web-manifest.json "
            f"expected={expected_web_manifest_sha} actual={web_manifest_sha}"
        )

    for rel, expected in web_meta.get("files", {}).items():
        actual = sha256_file(web_dir / rel, raw_bytes=True)
        if actual != expected:
            raise ValueError(f"MANIFEST_SHA256_MISMATCH: management-web/{rel} expected={expected} actual={actual}")

    return manifest, resolved_server_files


def bind(source: Path, target: str) -> dict:
    return {
        "type": "bind",
        "source": str(source),
        "target": target,
        "read_only": True,
        "bind": {"create_host_path": False},
    }


def render(compose: dict, bundle_dir: Path, repo_root: Path, web_dir: Path) -> dict:
    _manifest, resolved_server_files = verify_manifest(bundle_dir, repo_root, web_dir)
    overlay = json.loads((bundle_dir / "compose.permissions.json").read_bytes().decode("utf-8"))["services"]
    manager = overlay["management-book"]
    manager["environment"].update(
        MANAGEMENT_PRODUCT_PHOTO_BASE=management_photo_base(compose),
        AI_OPERATIONS_ENABLED=compose["services"]["api"]["environment"].get("AI_OPERATIONS_ENABLED", "false"),
    )
    for name in NODE:
        if name not in compose["services"]:
            raise ValueError("Missing service " + name)
        service = overlay.setdefault(name, {})
        service.setdefault("volumes", []).extend(
            bind(resolved_server_files[rel], "/app/" + rel) for rel in sorted(resolved_server_files)
        )
    overlay["edge"] = {
        "volumes": [
            bind(bundle_dir / "remote-edge.independent.mjs", "/candidate-edge.mjs"),
            bind(web_dir, "/candidate-management-web"),
        ]
    }
    return {"services": overlay}


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Verify manifest.json and render Compose override.")
    parser.add_argument("base", type=Path, help="Base compose JSON path")
    parser.add_argument("output", type=Path, help="Output compose override JSON path")
    parser.add_argument("--repo-root", type=Path, default=None, help="Repository root containing server/ and ops/")
    parser.add_argument("--web-dir", type=Path, default=None, help="Built management-web directory to mount on edge")
    args = parser.parse_args(argv)

    bundle_dir = Path(__file__).resolve().parent
    repo_root = args.repo_root.resolve() if args.repo_root else bundle_dir.parent.parent
    if args.web_dir:
        web_dir = args.web_dir.resolve()
    elif (bundle_dir / "management-web").is_dir():
        web_dir = (bundle_dir / "management-web").resolve()
    else:
        web_dir = (repo_root / ".tmp" / "management-web-20261210").resolve()

    data = render(json.loads(args.base.read_bytes().decode("utf-8")), bundle_dir, repo_root, web_dir)
    args.output.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main(sys.argv[1:]))
    except Exception as exc:
        print(str(exc), file=sys.stderr)
        raise SystemExit(1)
