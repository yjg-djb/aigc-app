"""Offline composite source input, never a build/upload/signing or registration action.

Uses an explicit payment commit and explicit reviewed shared-client commit. Writes a NEW
directory only. Original source blobs are unchanged; generated workspace/public-config
files are identified separately in the manifest. No local .tmp, credentials or .env reads.
"""
import argparse
import hashlib
import json
from pathlib import Path
import posixpath
import re
import subprocess

MOBILE = "apps/mobile/"
SPIKE = MOBILE + "spikes/alipay-app-sdk/"
REFERENCES = re.compile(r"(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['\"](\.[^'\"]+)['\"]")
SOURCE_SUFFIXES = (".ts", ".tsx", ".js", ".jsx", ".cjs", ".mjs", ".json", ".cts")
ROOT_FILES = {"App.tsx", "index.ts", "app.config.mjs", "configuration.cjs", "configuration.d.cts",
              "buildConfiguration.cjs", "metro.config.cjs", "package.json", "eas.json", "eas.project.json",
              "spike.public.json", "tsconfig.json"}
ISOLATED_AUTH = {MOBILE + "src/platform/auth/mobileOidcAdapter.ts",
                 MOBILE + "src/platform/auth/oidcAdapterContract.ts"}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def git(repo, *args):
    return subprocess.check_output(["git", "--no-replace-objects", "-c", "protocol.allow=never", *args],
                                   cwd=repo, timeout=30)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, indent=2) + "\n").encode()


def safe(path):
    require(isinstance(path, str) and not any(part in ("", ".", "..") for part in path.split("/"))
            and not re.search(r'[\\\x00-\x1f<>:"|?*]', path), "unsafe source path")
    require(not re.search(r"(?:^|/)(?:\.env(?:\.|$)|node_modules/|\.git/|\.tmp/|credentials\.json$)", path)
            and not re.search(r"\.(?:pem|key|p12|pfx|mobileprovision|jks|keystore|log)$", path),
            "private or generated source input")
    return path


def tree(repo, commit):
    require(re.fullmatch(r"[a-f0-9]{40}", commit) is not None, "full commit required")
    require(git(repo, "rev-parse", commit + "^{commit}").decode().strip() == commit, "invalid commit")
    entries = {}
    for row in git(repo, "ls-tree", "-r", "-z", commit, "--", "apps/mobile").split(b"\0"):
        if row:
            meta, name = row.split(b"\t", 1)
            mode, kind, oid = meta.decode().split()
            entries[name.decode()] = (mode, kind, oid)
    return entries


def prepare(repo, payment_commit, client_commit, output):
    target = Path(output).resolve()
    require(not target.exists(), "output must be a new directory")
    source_trees = {payment_commit: tree(repo, payment_commit), client_commit: tree(repo, client_commit)}
    data, records = {}, {}

    def add(path, commit):
        safe(path)
        if path in data:
            return
        mode, kind, oid = source_trees[commit][path]
        require(kind == "blob" and mode in ("100644", "100755"), "symlink/submodule not accepted")
        value = git(repo, "cat-file", "blob", oid)
        require(len(value) <= 2 * 1024 * 1024, "source file too large")
        data[path] = value
        records[path] = {"sourceCommit": commit, "sourcePath": path, "sha256": digest(value)}

    for path in source_trees[payment_commit]:
        if path.startswith(SPIKE):
            relative = path[len(SPIKE):]
            if relative in ROOT_FILES or relative.startswith(("src/", "plugins/", "modules/")) \
                    or relative == "scripts/check-ios-build-input.mjs":
                add(path, payment_commit)
    require({SPIKE + name for name in ROOT_FILES} <= data.keys(), "missing spike runtime input")
    for name in ("package.json", "tsconfig.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"):
        add(MOBILE + name, client_commit)
    # Keep the reviewed compatibility policy in the source receipt even when an
    # individual payment screen does not import the health preflight decoder.
    add(MOBILE + "src/shared/api/runtimeCompatibility.ts", client_commit)

    checked = set()
    while unchecked := set(data) - checked:
        for path in sorted(unchecked):
            checked.add(path)
            if not path.endswith(SOURCE_SUFFIXES[:-2]):
                continue
            for ref in REFERENCES.findall(data[path].decode()):
                resolved = posixpath.normpath(posixpath.join(posixpath.dirname(path), ref))
                require(resolved.startswith(MOBILE), "relative dependency escapes mobile source")
                # The payment candidate adds the isolated OIDC factory while
                # retaining the reviewed client's native-phone challenge contract.
                commit = payment_commit if resolved.startswith(SPIKE) or resolved in ISOLATED_AUTH else client_commit
                candidates = {resolved}
                for suffix in SOURCE_SUFFIXES:
                    for platform in ("", ".ios", ".android", ".native"):
                        candidates.update((resolved + platform + suffix, resolved + "/index" + platform + suffix))
                found = candidates & source_trees[commit].keys()
                require(bool(found), "missing import: " + path + " -> " + ref)
                for dependency in sorted(found):
                    add(dependency, commit)

    package = json.loads(data[SPIKE + "package.json"])
    baseline = json.loads(data[MOBILE + "package.json"])
    for field in ("dependencies", "devDependencies", "packageManager"):
        require(package[field] == baseline[field], "dependency baseline mismatch")
    compatibility = data.get(MOBILE + "src/shared/api/runtimeCompatibility.ts", b"")
    require(b'"0119_display_try_on_candidate"' in compatibility, "reviewed 0119 client support required")

    def generated(path, value, reason):
        data[path] = value
        records[path] = {"generated": reason, "sha256": digest(value)}

    # Same frozen graph, three identical importers: no dependency re-resolution or install.
    lock = data[MOBILE + "pnpm-lock.yaml"].decode().replace("\r\n", "\n")
    before, section = lock.split("importers:\n\n  .:\n", 1)
    importer, after = section.split("\npackages:\n", 1)
    require(not re.search(r"(?m)^  \S", importer), "expected one lock importer")
    generated("pnpm-lock.yaml", (before + "importers:\n\n  .:\n" + importer +
              "\n  apps/mobile:\n" + importer + "\n  apps/mobile/spikes/alipay-app-sdk:\n" + importer +
              "\npackages:\n" + after).encode(), "identical importers from reviewed client frozen lock")
    workspace = data[MOBILE + "pnpm-workspace.yaml"].decode().replace("\r\n", "\n")
    require(workspace.startswith("packages:\n  - '.'\n"), "unexpected workspace baseline")
    generated("pnpm-workspace.yaml", workspace.replace("packages:\n  - '.'\n",
              "packages:\n  - '.'\n  - 'apps/mobile'\n  - 'apps/mobile/spikes/alipay-app-sdk'\n", 1).encode(),
              "explicit isolated build workspace; dependency policies retained")
    generated("package.json", json_bytes({"name": "@ido/alipay-ios-build-input", "private": True,
              **{field: baseline[field] for field in ("dependencies", "devDependencies", "packageManager")}}),
              "workspace root with identical dependencies and no app/build entry")
    for name in ("pnpm-lock.yaml", "pnpm-workspace.yaml"):
        del data[MOBILE + name]
        del records[MOBILE + name]
    public = json.loads(data[SPIKE + "spike.public.json"])
    require(public == {"environment": "development", "apiBaseUrl": None, "oidcIssuer": None,
                       "oidcRegistrationVerified": False, "alipay": None}, "unexpected live configuration")
    public.update(environment="release-evidence", apiBaseUrl="https://staging.fcztcx.com/mobile-candidate/app-api",
                  oidcIssuer="https://staging.fcztcx.com/mobile-candidate/auth/realms/ido-candidate-34bcd68236c945dcaa6c181b1d505867")
    generated(SPIKE + "spike.public.json", json_bytes(public), "public staging preparation; login and payment still disabled")
    ignores = b"node_modules/\n.git/\n.tmp/\n.expo/\n.env\n.env.*\ncredentials.json\n*.pem\n*.key\n*.p12\n*.mobileprovision\n"
    generated(".gitignore", ignores, "exclude local tools/credentials")
    generated(".easignore", ignores, "source-only EAS upload exclusion")
    manifest = {"format": "ido-alipay-ios-build-input-v1", "paymentSourceCommit": payment_commit,
                "sharedClientSourceCommit": client_commit, "projectDirectory": SPIKE.rstrip("/"),
                "isolatedAuthSourcePaths": sorted(ISOLATED_AUTH),
                "requiredSchema": "0119_display_try_on_candidate", "files": records,
                "preparedSourceOnly": True, "buildAuthorized": False, "uploaded": False,
                "pending": ["isolated Apple/EAS identity", "live OIDC registration", "specific build approval"]}
    require(sum(map(len, data.values())) < 16 * 1024 * 1024, "source set too large")
    target.mkdir(parents=True, exist_ok=False)
    for path, value in sorted(data.items()):
        destination = target.joinpath(*safe(path).split("/"))
        destination.parent.mkdir(parents=True, exist_ok=True)
        with destination.open("xb") as handle:
            handle.write(value)
    with (target / "build-input-manifest.json").open("xb") as handle:
        handle.write(json_bytes(manifest))
    return {"preparedSourceOnly": True, "directory": str(target), "files": len(data),
            "manifestSha256": digest(json_bytes(manifest)), "uploaded": False, "nativeBuild": False}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("repo", "payment-commit", "client-commit", "output"):
        parser.add_argument("--" + key, required=True)
    print(json.dumps(prepare(**vars(parser.parse_args())), indent=2))
