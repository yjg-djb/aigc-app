"""Offline main-App CNG source packaging. Python 3.11+ and Git; no install/build/login.

pack --repo REPO --commit FULL_SHA --output NEW.zip
verify --archive INPUT.zip --sha256 EXPECTED [--extract NEW_DIRECTORY] [--repo REPO]
The digest must come from a trusted handoff. --repo additionally checks original Git blobs.
This is build source, not a binary, native acceptance, or a monorepo test distribution.
"""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import posixpath
import re
import stat
import subprocess
import zipfile

PREFIX = "apps/mobile/"
MAX_BYTES = 256 * 1024 * 1024
REQUIRED = {"App.tsx", "app.config.mjs", "eas.json", "package.json", "pnpm-lock.yaml",
            "pnpm-workspace.yaml", "tsconfig.json", ".easignore"}
SHARED_CLIENTS = {
    "clients/phone-registration/" + name: "shared-clients/phone-registration/" + name
    for name in ("contract.ts", "controller.ts", "login-hint.ts")
} | {
    "clients/after-sales/" + name: "shared-clients/after-sales/" + name
    for name in ("contract.ts", "client.ts", "controller.ts")
} | {
    # Type-only contract of the AI experience policy (no imports of its own); the APP reads ExperienceAvailability from it.
    "shared/ai-experience-policy.ts": "shared-clients/ai-experience/ai-experience-policy.ts",
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def safe_path(name):
    require(isinstance(name, str) and name and "\\" not in name, "unsafe path")
    for part in name.split("/"):
        require(part not in ("", ".", "..") and not part.endswith((" ", "."))
                and not re.search(r'[\x00-\x1f\x7f<>:"|?*]', part)
                and not re.fullmatch(r"(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?", part, re.I),
                "unsafe path: " + name)
    return name


def exclusion(name):
    parts = name.lower().split("/")
    if parts[0] == "tests":
        return "non-build test sources"
    if parts[0] in {"spikes", "docs"} or name.lower() == "readme.md":
        return "non-build documentation or standalone Spike"
    if any(p in {"node_modules", ".git", ".expo", ".tmp", ".local-tools", ".pnpm-store",
                 "__pycache__", "dist", "coverage"} for p in parts):
        return "cache or generated output"
    if any(p == ".env" or p.startswith(".env.") or p in {".npmrc", ".yarnrc", "credentials.json"}
           or re.search(r"\.(?:pem|key|p12|pfx|jks|keystore|mobileprovision|log)$", p) for p in parts):
        return "environment, credentials, signing or log file"
    return None


def git(repo, *args):
    env = {k: v for k, v in os.environ.items() if k.lower() in
           {"path", "pathext", "systemroot", "windir", "temp", "tmp", "home", "userprofile"}}
    return subprocess.check_output(["git", "--no-replace-objects", "-c", "protocol.allow=never", *args], cwd=repo,
                                   env=env, timeout=120)


def source(repo, commit):
    require(re.fullmatch(r"[a-f0-9]{40}", commit) is not None, "explicit full commit required")
    require(git(repo, "rev-parse", commit + "^{commit}").decode().strip() == commit, "not a commit")
    files, excluded = {}, []
    for row in git(repo, "ls-tree", "-r", "-z", commit, "--", "apps/mobile").split(b"\0"):
        if not row:
            continue
        meta, raw_path = row.split(b"\t", 1)
        mode, kind, oid = meta.decode().split()
        path = raw_path.decode("utf-8")
        require(path.startswith(PREFIX), "unexpected source root")
        name = safe_path(path[len(PREFIX):])
        reason = exclusion(name)
        if reason:
            excluded.append({"path": name, "reason": reason})
            continue
        require(kind == "blob" and mode in {"100644", "100755"}, "symlink/submodule unsupported: " + name)
        data = git(repo, "cat-file", "blob", oid)
        files[name] = (data, int(mode, 8))
    return include_shared_clients(repo, commit, files), excluded


def include_shared_clients(repo, commit, files):
    """Hoist only reviewed pure TS clients from the SAME commit into the upload root.

    Rewrite their literal import paths deterministically, without changing business
    code. Verification repeats this transformation from Git; dirty files are ignored.
    Every other external import remains forbidden by validate_project.
    """
    result = dict(files)
    needed = set()
    pattern = re.compile(r"((?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['\"])(\.[^'\"]+)(['\"])")
    for name, (data, mode) in files.items():
        if not name.endswith((".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs")):
            continue
        def rewrite(match):
            target = posixpath.normpath(posixpath.join(PREFIX, posixpath.dirname(name), match[2]))
            if target not in SHARED_CLIENTS:
                return match[0]
            needed.add(target)
            relative = posixpath.relpath(SHARED_CLIENTS[target], posixpath.dirname(name) or ".")
            if not relative.startswith("."):
                relative = "./" + relative
            return match[1] + relative + match[3]
        result[name] = (pattern.sub(rewrite, data.decode('utf-8')).encode('utf-8'), mode)
    if needed:
        # The tiny shared module family uses relative imports amongst these files.
        families = {posixpath.dirname(name) for name in needed}
        for original, destination in SHARED_CLIENTS.items():
            if posixpath.dirname(original) not in families:
                continue
            require(destination not in result, "shared client destination collision")
            entry = git(repo, "ls-tree", commit, "--", original).decode().strip()
            require(entry and entry.split()[0] in ("100644", "100755") and entry.split()[1] == "blob",
                    "missing or non-regular shared client: " + original)
            result[destination] = (git(repo, "cat-file", "blob", entry.split()[2]), int(entry.split()[0], 8))
    return result


def validate_project(files):
    require(REQUIRED <= files.keys(), "missing main-App build input")
    require(any(p.startswith("assets/") for p in files) and any(p.startswith("src/") for p in files),
            "missing App sources/assets")
    require(not any(p.startswith(("android/", "ios/")) for p in files), "expected CNG source, native ownership review required")
    package = json.loads(files["package.json"][0])
    require(package.get("name") == "@fcztcx/mobile" and package.get("main") == "expo/AppEntry",
            "not the main App entry")
    dependencies = {}
    lock = files["pnpm-lock.yaml"][0].decode()
    # Deliberately support only this project's single-importer, exact-version lock.
    # Fail rather than silently omit workspace/file dependencies outside the mobile root.
    importer = lock.split("\npackages:", 1)[0]
    for group in ("dependencies", "devDependencies", "optionalDependencies"):
        for name, version in package.get(group, {}).items():
            require(re.fullmatch(r"\d+\.\d+\.\d+", version) is not None, "dependency must be an exact registry version: " + name)
            pattern = r"(?m)^      ['\"]?" + re.escape(name) + r"['\"]?:\r?\n        specifier: ['\"]?" + re.escape(version) + r"['\"]?\r?\n        version: ['\"]?" + re.escape(version) + r"(?:\(|['\"]?\r?$)"
            require(re.search(pattern, importer) is not None, "lock importer mismatch: " + name)
            dependencies[name] = version
    require(re.fullmatch(r"pnpm@\d+\.\d+\.\d+", package.get("packageManager", "")) is not None,
            "package manager must be pinned")
    eas = json.loads(files["eas.json"][0])
    require(re.fullmatch(r"\d+\.\d+\.\d+", eas.get("cli", {}).get("version", "")) is not None
            and eas["cli"].get("appVersionSource") == "remote", "unexpected EAS CLI/version source")
    profiles = {}
    for name, client in (("development", True), ("internal-release", False), ("internal-video-android", False)):
        profile = eas["build"][name]
        require(profile.get("developmentClient") is client and profile.get("distribution") == "internal",
                "unexpected build profile: " + name)
        require(profile.get("autoIncrement") is True, "expected remote version increment")
        env = profile["env"]
        allowed_env = {"MOBILE_ENV", "EXPO_PUBLIC_MOBILE_ENV", "MOBILE_IOS_BUNDLE_ID", "MOBILE_ANDROID_APPLICATION_ID",
                            "MOBILE_APP_SCHEME", "MOBILE_DEVELOPMENT_CLIENT", "EXPO_PUBLIC_API_BASE_URL",
                            "EXPO_PUBLIC_API_TIMEOUT_MS", "EXPO_PUBLIC_OIDC_ISSUER"}
        if "IDO_ALIPAY_MAIN_CANDIDATE" in env:
            require(name == "internal-release"
                    and env["IDO_ALIPAY_MAIN_CANDIDATE"] == "alipay-ios-internal-20261109-v1"
                    and env.get("EAS_BUILD_PROFILE") == name and env.get("EAS_BUILD_PLATFORM") == "ios",
                    "unexpected Alipay internal candidate profile")
            candidate_path = "config/alipay-main-candidate.json"
            require(candidate_path in files, "missing Alipay internal candidate manifest")
            candidate = json.loads(files[candidate_path][0])
            require(candidate.get("id") == env["IDO_ALIPAY_MAIN_CANDIDATE"]
                    and candidate.get("status") == "accepted-internal-candidate-only"
                    and candidate.get("productionEligible") is False
                    and candidate.get("bundleId") == "com.fcztcx.mobile"
                    and candidate.get("platform") == "ios" and candidate.get("environment") == "staging"
                    and candidate.get("profile") == name and candidate.get("distribution") == "internal",
                    "unaccepted Alipay internal candidate")
            allowed_env |= {"IDO_ALIPAY_MAIN_CANDIDATE", "EAS_BUILD_PROFILE", "EAS_BUILD_PLATFORM"}
        if name == "internal-video-android":
            require(env.get("EAS_BUILD_PROFILE") == name and env.get("EAS_BUILD_PLATFORM") == "android"
                    and "IDO_ALIPAY_MAIN_CANDIDATE" not in env, "unexpected Android internal profile")
            allowed_env |= {"EAS_BUILD_PROFILE", "EAS_BUILD_PLATFORM"}
        if "IDO_ALIPAY_ANDROID_CANDIDATE" in env:
            require(name == "internal-video-android"
                    and env["IDO_ALIPAY_ANDROID_CANDIDATE"] == "alipay-android-internal-20261109-v1",
                    "unexpected Alipay Android candidate profile")
            candidate_path = "config/alipay-android-candidate.json"
            require(candidate_path in files, "missing Alipay Android candidate manifest")
            candidate = json.loads(files[candidate_path][0])
            require(candidate.get("id") == env["IDO_ALIPAY_ANDROID_CANDIDATE"]
                    and candidate.get("status") == "accepted-internal-candidate-only"
                    and candidate.get("productionEligible") is False
                    and candidate.get("applicationId") == "com.fcztcx.mobile"
                    and candidate.get("platform") == "android" and candidate.get("environment") == "staging"
                    and candidate.get("profile") == name and candidate.get("distribution") == "internal",
                    "unaccepted Alipay Android candidate")
            allowed_env |= {"IDO_ALIPAY_ANDROID_CANDIDATE"}
        require(set(env) == allowed_env, "unexpected profile environment")
        require(env["EXPO_PUBLIC_MOBILE_ENV"] == env["MOBILE_ENV"], "public mobile environment mismatch")
        require(env["MOBILE_ENV"] == "staging" and env["MOBILE_DEVELOPMENT_CLIENT"] == str(client).lower()
                and env["MOBILE_IOS_BUNDLE_ID"] == env["MOBILE_ANDROID_APPLICATION_ID"] == "com.fcztcx.mobile"
                and env["MOBILE_APP_SCHEME"] == "fcztcx", "unexpected App public identity")
        profiles[name] = profile
    require(profiles["internal-release"].get("android", {}).get("buildType") == "apk"
            and profiles["internal-video-android"].get("android", {}).get("buildType") == "apk", "expected Android APK profile")
    # Check literal relative JS/TS imports and bundled require() assets. This is not
    # a substitute for Metro/native compilation or a parser for arbitrary build hooks.
    references = 0
    for path, (data, _) in files.items():
        if not (path.startswith(("src/", "app/", "plugins/", "modules/", "shared-clients/")) or "/" not in path):
            continue
        if not path.endswith((".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs")):
            continue
        for ref in re.findall(r"(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['\"](\.[^'\"]+)['\"]", data.decode()):
            relative = posixpath.normpath(posixpath.join(posixpath.dirname(path), ref))
            require(not relative.startswith("../"), "external relative build input: " + path + " -> " + ref)
            candidates = {relative}
            for suffix in (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json"):
                candidates.update({relative + suffix, relative + "/index" + suffix,
                                   relative + ".native" + suffix, relative + ".android" + suffix, relative + ".ios" + suffix})
            require(bool(candidates & files.keys()), "missing relative build input: " + path + " -> " + ref)
            references += 1
    return {"entry": package["main"], "packageManager": package["packageManager"], "dependencies": dependencies,
            "easCli": eas["cli"], "profiles": profiles,
            "literalRelativeReferencesChecked": references,
            "localCngInputs": sorted(p for p in files if p.startswith(("plugins/", "modules/", "patches/")))}


def pack(repo, commit, output):
    files, excluded = source(repo, commit)
    project = validate_project(files)
    manifest = {"schemaVersion": 1, "scope": "main-app-cng-build-source-only", "sourceCommit": commit,
                "sourceRoot": PREFIX.rstrip("/"), "binaryBuilt": False, "project": project,
                "excluded": excluded, "files": [{"path": p, "bytes": len(data), "sha256": digest(data), "mode": mode}
                for p, (data, mode) in sorted(files.items())]}
    payload = {"manifest.json": (json.dumps(manifest, ensure_ascii=False, sort_keys=True, indent=2).encode() + b"\n", 0o100644),
               **{"mobile/" + p: v for p, v in files.items()}}
    require(sum(len(v[0]) for v in payload.values()) <= MAX_BYTES, "package too large")
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for name, (data, mode) in sorted(payload.items()):
            entry = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = mode << 16
            entry.compress_type = zipfile.ZIP_DEFLATED
            archive.writestr(entry, data)
    data = buffer.getvalue()
    verify_bytes(data, digest(data))
    with Path(output).open("xb") as target:
        target.write(data)
    return {"archive": str(Path(output).resolve()), "sha256": digest(data), "bytes": len(data),
            "sourceCommit": commit, "files": len(files), "sourceBytes": sum(len(v[0]) for v in files.values())}


def verify_bytes(data, expected):
    require(re.fullmatch(r"[a-f0-9]{64}", expected) is not None and digest(data) == expected, "archive digest mismatch")
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        entries = archive.infolist()
        require(len(entries) <= 10000 and sum(e.file_size for e in entries) <= MAX_BYTES, "archive too large")
        seen = set()
        for entry in entries:
            name = safe_path(entry.filename)
            require(name.casefold() not in seen, "duplicate/case alias archive path")
            seen.add(name.casefold())
            require(entry.create_system == 3 and stat.S_ISREG(entry.external_attr >> 16), "archive entry must be ordinary file")
        require(not any("/".join(p.split("/")[:i]) in seen for p in seen for i in range(1, len(p.split("/")))),
                "file/directory archive collision")
        manifest = json.loads(archive.read("manifest.json"))
        require(manifest.get("schemaVersion") == 1 and manifest.get("scope") == "main-app-cng-build-source-only"
                and manifest.get("sourceRoot") == "apps/mobile" and manifest.get("binaryBuilt") is False
                and re.fullmatch(r"[a-f0-9]{40}", manifest.get("sourceCommit", "")) is not None, "invalid manifest")
        files = {}
        for item in manifest["files"]:
            name = safe_path(item["path"])
            require(name not in files and not exclusion(name), "invalid manifest source path")
            content = archive.read("mobile/" + name)
            mode = archive.getinfo("mobile/" + name).external_attr >> 16
            require(len(content) == item["bytes"] and digest(content) == item["sha256"]
                    and mode == item["mode"] and mode in {0o100644, 0o100755}, "source digest/mode mismatch: " + name)
            files[name] = (content, mode)
        require(set(e.filename for e in entries) == {"manifest.json"} | {"mobile/" + p for p in files}, "unexpected archive files")
        require(validate_project(files) == manifest["project"], "project summary mismatch")
        return manifest, files


def verify(archive, expected, extract=None, repo=None):
    require(Path(archive).stat().st_size <= MAX_BYTES, "archive too large")
    manifest, files = verify_bytes(Path(archive).read_bytes(), expected)
    if repo:
        original, excluded = source(repo, manifest["sourceCommit"])
        require(original == files and excluded == manifest["excluded"], "original Git source mismatch")
    if extract:
        target = Path(extract)
        target.mkdir(exist_ok=False)  # New directory only; never merge into an existing checkout.
        for name, (content, mode) in files.items():
            destination = target.joinpath(*PurePosixPath(name).parts)
            destination.parent.mkdir(parents=True, exist_ok=True)
            with destination.open("xb") as handle:
                handle.write(content)
            destination.chmod(mode & 0o777)
    return {"verified": True, "sourceCommit": manifest["sourceCommit"], "files": len(files),
            "gitBlobsVerified": bool(repo), "extracted": str(Path(extract).resolve()) if extract else None,
            "binaryBuilt": False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    packer = commands.add_parser("pack")
    for flag in ("repo", "commit", "output"):
        packer.add_argument("--" + flag, required=True)
    verifier = commands.add_parser("verify")
    verifier.add_argument("--archive", required=True)
    verifier.add_argument("--sha256", required=True)
    verifier.add_argument("--extract")
    verifier.add_argument("--repo")
    args = vars(parser.parse_args())
    command = args.pop("command")
    if command == "verify":
        args["expected"] = args.pop("sha256")
    print(json.dumps((pack if command == "pack" else verify)(**args), indent=2))


if __name__ == "__main__":
    main()
