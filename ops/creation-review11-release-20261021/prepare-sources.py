"""Export reviewed committed API, engine and management-build inputs; never build or deploy."""

import argparse
import gzip
import hashlib
import io
import json
import posixpath
import re
import stat
import subprocess
import tarfile
import types
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parents[2]
HERE = "ops/creation-review11-release-20261021/"
SOURCE = "631f201c90eafcd9560931a756e0b5f4a7f4556c"
OBSERVATION_COMMIT = "c0749e710813f6d668739466e94f2d57058a2449"
OBSERVATION_PATH = HERE + "observed-parent-baseline.json"
OBSERVATION_PIN = {
    "bytes": 6456,
    "sha256": "5426559f2864c8b10694b9e5e1b9e34c458435f5fbac07fc8d7c2356463e56e9",
}
INVENTORY_COMMIT = "fc9cdb3904f5fd5cfcc9247e397691eece023ef5"
INVENTORY_PATH = (
    "deliverables/creation-review11-release-20261021-preflight-v2/source-inventory.json"
)
INVENTORY_PIN = {
    "bytes": 5962,
    "sha256": "86dec71073007dceff62cfcd56544c9f41ded2089703e2ae1d2503b190c383e6",
}
API_IMAGE = "sha256:f75c1fc8c360a8661b52e093ef82c4edba600a71affecf2d532dab037d2a2f37"
ENGINE_IMAGE = "sha256:efc51913a7ef432cbbd7a867d324188237f67cbdd72c58b740b0a08384e67d49"
ENGINE = "ido-ai-engine/backend/"
COUNTS = {"api": 586, "engine": 168}
BUILDER = "ops/designer-workspace/build-purchase-management.mjs"
WEB_PATHS = (
    "src/",
    "clients/after-sales/",
    "clients/phone-registration/",
    "management.html",
    "vite.config.ts",
    "postcss.config.mjs",
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "tsconfig.json",
    "tsconfig.app.json",
    "tsconfig.node.json",
    "tsconfig.server.json",
    "scripts/verify-bundle-budget.mjs",
    BUILDER,
)
ENGINE_REQUIRED_TOOLCHAIN = (ENGINE + "pyproject.toml",)
ENGINE_ABSENT_TOOLCHAIN = (ENGINE + "uv.lock", ENGINE + "Dockerfile")
ENGINE_TOOLCHAIN = ENGINE_REQUIRED_TOOLCHAIN + ENGINE_ABSENT_TOOLCHAIN
ARCHIVE = "creation-review11-sources-20261021-v1.tar.gz"


def require(ok, code):
    if not ok:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def pin(raw):
    return {"bytes": len(raw), "sha256": sha(raw)}


def canonical(value):
    return (
        json.dumps(
            value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False
        )
        + "\n"
    ).encode()


def safe(name):
    require(isinstance(name, str), "SOURCE_EXPORT_PATH")
    path = PurePosixPath(name)
    require(
        isinstance(name, str)
        and name
        and path.as_posix() == name
        and not path.is_absolute()
        and not any(
            part in (".", "..", "") or part.lower().startswith(".env") for part in path.parts
        )
        and not any(c in name for c in ("\\", ":", "\0", "\r", "\n")),
        "SOURCE_EXPORT_PATH",
    )
    return name


def select(tree, paths):
    return {
        name: entry
        for name, entry in tree.items()
        if any(name.startswith(p) if p.endswith("/") else name == p for p in paths)
    }


class Repository:
    """Git objects only. Batch blob reads never consult working-tree bytes or private runtime."""

    def __init__(self, directory):
        self.directory = Path(directory)
        policy_raw = self.git("show", SOURCE + ":" + HERE + "source-inventory.py")
        self.policy = types.ModuleType("reviewed_source_inventory")
        self.policy.__file__ = str(self.directory / HERE / "source-inventory.py")
        exec(compile(policy_raw, "committed-source-inventory", "exec"), self.policy.__dict__)
        self.policy_raw = policy_raw
        self.reader = self.policy.Repository(self.directory)
        self.trees = {}
        self.contents = {}

    def git(self, *args, input=None):
        result = subprocess.run(
            ["git", *args], cwd=self.directory, input=input, capture_output=True
        )
        require(result.returncode == 0, "SOURCE_EXPORT_GIT_READ")
        return result.stdout

    def resolve(self, value):
        return self.reader.resolve(value)

    def tree(self, commit):
        if commit not in self.trees:
            self.trees[commit] = self.reader.tree(commit)
        return self.trees[commit]

    def files(self, commit, paths):
        entries = select(self.tree(commit), paths)
        missing = {}
        for name, entry in entries.items():
            safe(name)
            require(
                entry["kind"] == "blob" and entry["mode"] in ("100644", "100755"),
                "SOURCE_EXPORT_FILE_MODE",
            )
            oid = entry["gitObject"]
            require(re.fullmatch("[a-f0-9]{40}", oid), "SOURCE_EXPORT_OBJECT")
            if oid not in self.contents:
                missing[oid] = None
        if missing:
            stream = io.BytesIO(
                self.git("cat-file", "--batch", input="".join(n + "\n" for n in missing).encode())
            )
            for oid in missing:
                header = stream.readline().decode().strip().split()
                require(
                    len(header) == 3 and header[:2] == [oid, "blob"], "SOURCE_EXPORT_BLOB_HEADER"
                )
                size = int(header[2])
                require(0 <= size <= 16 * 1024 * 1024, "SOURCE_EXPORT_BLOB_LIMIT")
                raw = stream.read(size)
                require(
                    len(raw) == size and stream.read(1) == b"\n", "SOURCE_EXPORT_BLOB_TRUNCATED"
                )
                self.contents[oid] = raw
            require(stream.read() == b"", "SOURCE_EXPORT_BLOB_EXTRA")
        return {name: self.contents[entry["gitObject"]] for name, entry in entries.items()}

    def blob(self, commit, name):
        files = self.files(commit, (name,))
        require(set(files) == {name}, "SOURCE_EXPORT_BLOB_MISSING")
        return files[name]


def equivalent(repo, source, paths):
    require(
        select(repo.tree(source), paths) == select(repo.tree(SOURCE), paths),
        "SOURCE_EXPORT_CANDIDATE_DRIFT",
    )


def domain(repo, source, parent, paths, expected_changes, count):
    equivalent(repo, source, paths)
    before_tree, after_tree = select(repo.tree(parent), paths), select(repo.tree(source), paths)
    require(
        repo.policy.changed(before_tree, after_tree) == expected_changes,
        "SOURCE_EXPORT_DOMAIN_SCOPE",
    )
    before, after = repo.files(parent, paths), repo.files(source, paths)
    require(len(after) == count and set(before) <= set(after), "SOURCE_EXPORT_MEMBERSHIP")
    return before, after


def module_target(owner, reference, files, dependencies):
    """Resolve the reviewed literal import grammar, including Vite's fixed @ and figma aliases."""
    if reference.startswith("node:") or reference == "path":
        return None
    if reference.startswith("figma:asset/"):
        target = "src/assets/" + reference.removeprefix("figma:asset/")
    elif reference.startswith("@/"):
        target = "src/" + reference[2:]
    elif reference.startswith("."):
        target = posixpath.normpath(posixpath.join(posixpath.dirname(owner), reference))
    elif reference.startswith("/"):
        target = reference[1:]
    else:
        package = (
            "/".join(reference.split("/")[:2])
            if reference.startswith("@")
            else reference.split("/")[0]
        )
        require(package in dependencies, "SOURCE_EXPORT_WEB_PACKAGE")
        return None
    safe(target)
    choices = [
        target,
        *(target + e for e in (".ts", ".tsx", ".js", ".mjs", ".json")),
        *(target + "/index" + e for e in (".ts", ".tsx", ".js", ".mjs")),
    ]
    found = [name for name in choices if name in files]
    require(bool(found), "SOURCE_EXPORT_WEB_IMPORT_MISSING")
    return found[0]


def without_comments(text):
    """Preserve quoted literals while dropping JS/CSS comments in this pinned input grammar."""
    result, cursor = [], 0
    while cursor < len(text):
        char = text[cursor]
        if char in ("'", '"', "`"):
            quote = char
            result.append(char)
            cursor += 1
            while cursor < len(text):
                char = text[cursor]
                result.append(char)
                cursor += 1
                if char == "\\" and cursor < len(text):
                    result.append(text[cursor])
                    cursor += 1
                elif char == quote:
                    break
        elif text.startswith("/*", cursor):
            end = text.find("*/", cursor + 2)
            require(end >= 0, "SOURCE_EXPORT_WEB_COMMENT")
            result.append(" ")
            cursor = end + 2
        elif text.startswith("//", cursor):
            end = text.find("\n", cursor + 2)
            cursor = len(text) if end < 0 else end
        else:
            result.append(char)
            cursor += 1
    return "".join(result)


def web_closure(files):
    package = json.loads(files["package.json"])
    dependencies = (
        set(package.get("dependencies", {}))
        | set(package.get("devDependencies", {}))
        | set(package.get("peerDependencies", {}))
    )
    builder = files[BUILDER].decode()
    config = files["vite.config.ts"].decode()
    require(
        "MANAGEMENT_WEB_BUILD: '1'" in builder
        and "mode: 'management-staging'" in builder
        and "process.chdir(source)" in builder
        and "configFile: join(source, 'vite.config.ts')" in builder
        and "envDir: false" in config
        and "publicDir: false" in config
        and "base: '/manage/'" in config
        and "'@': path.resolve(__dirname, './src')" in config,
        "SOURCE_EXPORT_WEB_BUILD_MODE",
    )
    budget_call = "import(pathToFileURL(join(source, 'scripts/verify-bundle-budget.mjs')).href)"
    require(builder.count(budget_call) == 1, "SOURCE_EXPORT_WEB_BUILDER_IMPORT")
    require(
        "execFile" not in builder and "spawn(" not in builder, "SOURCE_EXPORT_WEB_BUILDER_COMMAND"
    )
    html = files["management.html"].decode()
    entries = re.findall(r'<script\b[^>]*\bsrc=["\x27]([^"\x27]+)', html)
    require(entries == ["/src/management.tsx"], "SOURCE_EXPORT_WEB_ENTRY")
    queue = [
        "src/management.tsx",
        "vite.config.ts",
        "postcss.config.mjs",
        BUILDER,
        "scripts/verify-bundle-budget.mjs",
    ]
    visited, external = set(), set()
    while queue:
        name = queue.pop()
        if name in visited:
            continue
        require(name in files, "SOURCE_EXPORT_WEB_FILE_MISSING")
        visited.add(name)
        if not name.endswith((".ts", ".tsx", ".js", ".mjs", ".css")):
            continue
        text = without_comments(files[name].decode())
        if name == BUILDER:
            text = text.replace(budget_call, "import('scripts-budget-handled')")
        refs = re.findall(
            r'\b(?:import|export)\s+(?:[^;]*?\s+from\s*)?["\x27]([^"\x27]+)["\x27]', text
        )
        refs += re.findall(r'\b(?:import|require)\s*\(\s*["\x27]([^"\x27]+)["\x27]\s*\)', text)
        require(
            not re.search(r'\b(?:import|require)\s*\(\s*(?![\s"\x27])', text),
            "SOURCE_EXPORT_WEB_COMPUTED_IMPORT",
        )
        require("import.meta.glob" not in text, "SOURCE_EXPORT_WEB_IMPORT_GLOB")
        if name.endswith(".css"):
            refs += re.findall(r'@import\s+["\x27]([^"\x27]+)', text)
            refs += re.findall(r'url\(\s*["\x27]?([^\s)"\x27]+)', text)
            sources = re.findall(r'@source\s+["\x27]([^"\x27]+)', text)
            require(
                not sources
                or (name == "src/styles/tailwind.css" and sources == ["../**/*.{js,ts,jsx,tsx}"]),
                "SOURCE_EXPORT_WEB_CSS_SOURCE",
            )
        for ref in refs:
            if ref == "scripts-budget-handled":
                continue
            if ref.startswith(("https://", "http://", "data:")):
                require(name.endswith(".css"), "SOURCE_EXPORT_WEB_REMOTE_IMPORT")
                external.add(ref)
                continue
            target = module_target(name, ref, files, dependencies)
            if target:
                queue.append(target)
    require(
        "src/app/features/merchant/DesignZoneEditor.tsx" in visited,
        "SOURCE_EXPORT_WEB_EDITOR_UNREACHABLE",
    )
    require("src/styles/tailwind.css" in visited, "SOURCE_EXPORT_WEB_TAILWIND_UNREACHABLE")
    return dict(
        entry="management.html",
        reachableFiles=sorted(visited),
        reachableFileCount=len(visited),
        fullSrcIncludedForTailwind=True,
        publicDirectoryEnabled=False,
        envFilesLoaded=False,
        builder=BUILDER,
        identityRealmTemplatesRequired=False,
        packageScriptsExecuted=False,
        externalCssReferences=sorted(external),
        externalAssetsDownloaded=False,
        scope="management Vite build inputs, not a full-repository TypeScript/test closure",
        actualViteBuildVerified=False,
        dependencyAnalysis=(
            "pinned-literal-grammar; reviewed fixed source only, not a general JS parser"
        ),
    )


def evidence(repo):
    observed_raw = repo.blob(OBSERVATION_COMMIT, OBSERVATION_PATH)
    inventory_raw = repo.blob(INVENTORY_COMMIT, INVENTORY_PATH)
    require(
        pin(observed_raw) == OBSERVATION_PIN and pin(inventory_raw) == INVENTORY_PIN,
        "SOURCE_EXPORT_EVIDENCE_PIN",
    )
    wrapper, inventory = json.loads(observed_raw), json.loads(inventory_raw)
    observed = wrapper["observed"]
    require(
        wrapper["format"] == "ido-review11-observed-parent-baseline-v1"
        and observed["status"] == "creation-review11-parent-baseline-confirmed"
        and observed["candidateCommit"] == SOURCE
        and observed["runtimeAndCodeVerified"] is True
        and observed["apiParentProofMatched"] is True
        and observed["agentParentProofMatched"] is True
        and observed["images"]["api"]["image"] == API_IMAGE
        and observed["images"]["agent"]["image"] == ENGINE_IMAGE
        and observed["retention"]["maintenanceScriptContentVerified"] is True
        and observed["rolloutReady"] is False
        and wrapper["rolloutReady"] is False
        and inventory["sourceCommit"] == SOURCE
        and inventory["currentLiveVerified"] is False
        and inventory["databaseSchemaChanges"]
        == inventory["dependencyChanges"]
        == inventory["paymentChanges"]
        == 0,
        "SOURCE_EXPORT_EVIDENCE_SCOPE",
    )
    return observed_raw, inventory_raw, observed, inventory


def assemble(repo, tool_commit, source_commit=SOURCE):
    tool, source = repo.resolve(tool_commit), repo.resolve(source_commit)
    tool_raw = repo.blob(tool, HERE + "prepare-sources.py")
    require(tool_raw == Path(__file__).read_bytes(), "SOURCE_EXPORT_TOOL_NOT_COMMITTED")
    require(
        repo.blob(tool, HERE + "source-inventory.py") == repo.policy_raw,
        "SOURCE_EXPORT_POLICY_CHANGED",
    )
    p = repo.policy
    observed_raw, inventory_raw, observed, inventory = evidence(repo)
    api_before, api = domain(
        repo, source, p.API_PARENT_COMMIT, ("server/",), p.API_FILES, COUNTS["api"]
    )
    engine_before, engine = domain(
        repo, source, p.ENGINE_PARENT_COMMIT, (ENGINE + "app/",), p.ENGINE_FILES, COUNTS["engine"]
    )
    web_before, web = domain(
        repo,
        source,
        p.WEB_PARENT_COMMIT,
        WEB_PATHS,
        p.WEB_FILES,
        len(select(repo.tree(SOURCE), WEB_PATHS)),
    )
    for key, parent in (("api", p.API_PARENT_COMMIT), ("engine", p.ENGINE_PARENT_COMMIT)):
        require(
            inventory[key]["parentCommit"] == parent and inventory[key]["fileCount"] == COUNTS[key],
            "SOURCE_EXPORT_INVENTORY_DOMAIN",
        )
    require(
        inventory["web"]["baseline"]["manifestSha256"]
        == observed["runtime"]["servedWebManifestSha256"],
        "SOURCE_EXPORT_WEB_PARENT",
    )
    equivalent(repo, source, ENGINE_TOOLCHAIN)
    for commit in (source, p.ENGINE_PARENT_COMMIT):
        require(
            not any(
                name == absent or name.startswith(absent + "/")
                for name in repo.tree(commit)
                for absent in ENGINE_ABSENT_TOOLCHAIN
            ),
            "SOURCE_EXPORT_ENGINE_TOOLCHAIN_ABSENT",
        )
    engine_dependencies = repo.files(source, ENGINE_TOOLCHAIN)
    require(
        set(engine_dependencies) == set(ENGINE_REQUIRED_TOOLCHAIN)
        and engine_dependencies == repo.files(p.ENGINE_PARENT_COMMIT, ENGINE_TOOLCHAIN),
        "SOURCE_EXPORT_ENGINE_DEPENDENCY_CHANGED",
    )
    engine_toolchain = dict(
        files={name.removeprefix(ENGINE): pin(raw) for name, raw in engine_dependencies.items()},
        absentInCandidateAndParent=[name.removeprefix(ENGINE) for name in ENGINE_ABSENT_TOOLCHAIN],
        scope="These backend paths in Git; uv.lock and Dockerfile are not versioned at these paths",
        dependencyInstallationVerified=False,
        imageBuildRecipeVerified=False,
    )
    for parent in (p.API_PARENT_COMMIT, p.WEB_PARENT_COMMIT):
        require(
            repo.files(source, ("package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"))
            == repo.files(parent, ("package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml")),
            "SOURCE_EXPORT_NODE_DEPENDENCY_CHANGED",
        )
    closure = web_closure(web)
    contents = {
        "evidence/observed-parent-baseline.json": observed_raw,
        "evidence/source-inventory.original.json": inventory_raw,
        "provenance/prepare-sources.py": tool_raw,
        "provenance/source-inventory.py": repo.policy_raw,
    }
    manifests = {}
    for key, before, after, changes, prefix, parent, image in (
        ("api", api_before, api, p.API_FILES, "", p.API_PARENT_COMMIT, API_IMAGE),
        (
            "engine",
            engine_before,
            engine,
            p.ENGINE_FILES,
            ENGINE,
            p.ENGINE_PARENT_COMMIT,
            ENGINE_IMAGE,
        ),
    ):
        records = []
        for name in sorted(changes):
            successor = after[name]
            parent_bytes = before.get(name)
            if key == "engine":
                require(
                    b"\r" not in successor and (parent_bytes is None or b"\r" not in parent_bytes),
                    "SOURCE_EXPORT_ENGINE_EOL",
                )
            parent_pins = None if parent_bytes is None else [pin(parent_bytes)]
            if key == "engine" and parent_bytes is not None:
                crlf = pin(parent_bytes.replace(b"\n", b"\r\n"))
                if crlf not in parent_pins:
                    parent_pins.append(crlf)
            relative = name.removeprefix(prefix)
            contents[key + "/payload/" + relative] = successor
            records.append(
                dict(
                    path=relative,
                    status=changes[name],
                    parentMustBeAbsent=parent_bytes is None,
                    parentPins=parent_pins,
                    successor=pin(successor),
                )
            )
        manifests[key] = dict(
            format="ido-review11-" + key + "-source-v1",
            sourceCommit=source,
            parentCommit=parent,
            parentImage=image,
            newImage=None,
            sourceTreeMeaning="committed Git bytes, not image filesystem proof",
            files={n.removeprefix(prefix): pin(raw) for n, raw in sorted(after.items())},
            fileCount=len(after),
            parentFileCount=len(before),
            payload=records,
            databaseSchemaChanges=0,
            dependencyChanges=0,
            imageCoverageVerified=False,
        )
        if key == "engine":
            manifests[key].update(
                fullParentEngineTreeVerified=False,
                newEngineTreeVerified=False,
                inheritedFiles=len(after) - len(changes),
                inheritedImageBytesPendingProof=True,
                parentLineEndingVariantsAllowedOnlyForReplacedFiles=True,
                successorPayloadExactLF=True,
                toolchain=engine_toolchain,
            )
        contents[key + "/source-manifest.json"] = canonical(manifests[key])
    for name, raw in engine_dependencies.items():
        contents["engine/toolchain/" + name.removeprefix(ENGINE)] = raw
    web_manifest = dict(
        format="ido-purchase-source-delivery-v1",
        baselineSourceCommit=source,
        pricingSourceCommit=source,
        mainlineSourceCommit=source,
        files={name: pin(raw) for name, raw in sorted(web.items())},
        deploymentReady=False,
        imagesBuilt=0,
        mobileBuilds=0,
    )
    contents.update({"web/source/" + name: raw for name, raw in web.items()})
    contents["web/source/purchase-source-manifest.json"] = canonical(web_manifest)
    contents["web/closure-manifest.json"] = canonical(
        dict(
            sourceCommit=source,
            parentCommit=p.WEB_PARENT_COMMIT,
            sourceFiles=len(web),
            changes={
                n: {"before": pin(web_before[n]), "after": pin(web[n])} for n in sorted(p.WEB_FILES)
            },
            sourceManifest=pin(contents["web/source/purchase-source-manifest.json"]),
            closure=closure,
        )
    )
    metadata = dict(
        format="ido-review11-source-bundle-v1",
        status="sources-exported-not-built",
        toolCommit=tool,
        toolSource=pin(tool_raw),
        businessSourceCommit=source,
        reviewedBusinessSourceCommit=SOURCE,
        committedSourceOnly=True,
        workingTreeExcluded=True,
        observation={
            "commit": OBSERVATION_COMMIT,
            "path": OBSERVATION_PATH,
            **OBSERVATION_PIN,
            "collectedAt": observed["collectedAt"],
            "scope": observed["baselineScope"],
            "meaning": (
                "User-reported point-in-time observation; not a fresh query or full release gate"
            ),
        },
        originalInventory={
            "commit": INVENTORY_COMMIT,
            "path": INVENTORY_PATH,
            **INVENTORY_PIN,
            "currentLiveVerified": False,
            "preservedByteForByte": True,
        },
        parentImages={"api": API_IMAGE, "engine": ENGINE_IMAGE},
        newImages={"api": None, "engine": None},
        sourceCounts={"api": len(api), "engine": len(engine), "web": len(web)},
        payloadCounts={"api": len(p.API_FILES), "engine": len(p.ENGINE_FILES)},
        databaseSchemaChanges=0,
        databaseOperations=0,
        dependencyChanges=0,
        paymentChanges=0,
        imagesBuilt=0,
        webBuilt=False,
        deployed=False,
        rolloutReady=False,
        newImageProofsVerified=False,
        fullParentEngineTreeVerified=False,
        newEngineTreeVerified=False,
        engineToolchain=engine_toolchain,
        requiredLater=[
            "new API/engine image and web proofs",
            "existing viewing_history exact catalog; no install or migration",
            "30/90-day retention ownership and repaired old maintenance preservation",
            "write barrier, idle tasks, complete persisted-data compatibility scan "
            "before old-service reopening",
            "database identity, TLS, backup/restore and coordinated switch rehearsal",
        ],
        files={name: pin(raw) for name, raw in sorted(contents.items())},
    )
    contents["source-bundle-manifest.json"] = canonical(metadata)
    return contents, metadata


def archive_bytes(contents):
    require(
        len(contents) <= 2000 and sum(map(len, contents.values())) <= 64 * 1024 * 1024,
        "SOURCE_EXPORT_ARCHIVE_LIMIT",
    )
    raw = io.BytesIO()
    with tarfile.open(fileobj=raw, mode="w", format=tarfile.USTAR_FORMAT) as archive:
        for name, content in sorted(contents.items()):
            safe(name)
            member = tarfile.TarInfo(name)
            member.size, member.mode, member.uid, member.gid, member.mtime = (
                len(content),
                0o644,
                0,
                0,
                0,
            )
            member.uname = member.gname = ""
            archive.addfile(member, io.BytesIO(content))
    output = io.BytesIO()
    with gzip.GzipFile(fileobj=output, filename="", mode="wb", compresslevel=9, mtime=0) as stream:
        stream.write(raw.getvalue())
    return output.getvalue()


def write_export(contents, metadata, destination):
    packed = archive_bytes(contents)
    report = {
        **metadata,
        "archive": {"filename": ARCHIVE, **pin(packed)},
        "bundleManifest": pin(contents["source-bundle-manifest.json"]),
    }
    outputs = {ARCHIVE: packed, "source-export-manifest.json": canonical(report)}
    out = Path(destination).absolute()
    for parent in out.parents:
        require(stat.S_ISDIR(parent.lstat().st_mode), "SOURCE_EXPORT_PARENT_LINK")
    if out.exists() or out.is_symlink():
        require(stat.S_ISDIR(out.lstat().st_mode), "SOURCE_EXPORT_OUTPUT_LINK")
        require({p.name for p in out.iterdir()} == set(outputs), "SOURCE_EXPORT_OUTPUT_MEMBERSHIP")
        for name, raw in outputs.items():
            target = out / name
            require(
                stat.S_ISREG(target.lstat().st_mode) and target.read_bytes() == raw,
                "SOURCE_EXPORT_OUTPUT_CHANGED",
            )
    else:
        out.mkdir()
        for name, raw in outputs.items():
            with (out / name).open("xb") as stream:
                stream.write(raw)
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tool_commit")
    parser.add_argument("destination")
    parser.add_argument("--source-commit", default=SOURCE)
    args = parser.parse_args()
    payload, manifest = assemble(Repository(ROOT), args.tool_commit, args.source_commit)
    result = write_export(payload, manifest, args.destination)
    print(
        json.dumps(
            {
                key: result[key]
                for key in (
                    "status",
                    "toolCommit",
                    "businessSourceCommit",
                    "archive",
                    "sourceCounts",
                    "rolloutReady",
                )
            },
            sort_keys=True,
        )
    )
