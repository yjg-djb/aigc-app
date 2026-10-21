"""Seal round-eleven image build inputs from reviewed Git objects. No remote execution."""

import argparse
import ast
import hashlib
import io
import json
import re
import subprocess
import tarfile
import types
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HERE = "ops/creation-review11-release-20261021/"
SOURCE = "631f201c90eafcd9560931a756e0b5f4a7f4556c"
EXPORT_TOOL = "8bb52f471d1d61e4e7bf3f6f6cf42d0ac83e6fa0"
DELIVERY = "aa1f58901436723abdc05c31ff9ad00dcd10fd98"
SOURCE_DIRECTORY = "deliverables/creation-review11-release-20261021-sources-v1/"
SOURCE_ARCHIVE = "creation-review11-sources-20261021-v1.tar.gz"
SOURCE_PIN = {
    "bytes": 1515720,
    "sha256": "eb0867bd58e9e86e8d65f793eb0152f5f6e11c84d2fbdca336bbf95ed81d74e9",
}
RUNTIME_TOOL = "4df62dc8bbf54b39ca21e5f4351a747ce0344080"
BASELINE_DELIVERY = "fc9cdb3904f5fd5cfcc9247e397691eece023ef5"
API_PARENT = "sha256:f75c1fc8c360a8661b52e093ef82c4edba600a71affecf2d532dab037d2a2f37"
API_PARENT_SOURCE = "cdc715458571f0a1a03abed4b987bb6bcfdef95794ba20618e76a168f9b18e4d"
ENGINE_PARENT = "sha256:efc51913a7ef432cbbd7a867d324188237f67cbdd72c58b740b0a08384e67d49"
ENGINE_PARENT_COMMIT = "72f56d825eb9724bd47c2dcf6f92e37c156c98a2"
ENGINE_OLD_SOURCE = "277bd84b02adfa2719cbadf9a448665c9f24b8bd"
ENGINE_OBSERVATION_COMMIT = "6d16afa59012eac23206498a2f2d4f37fc449cbe"
ENGINE_OBSERVATION_PIN = {
    "bytes": 2322,
    "sha256": "fc52136f207c1d1af047319e36f1d24bd6c6115b7ab8bdd459918ab2b8fccc61",
}
ENGINE_SOURCE_POLICY = {
    "kind": "reviewed-overlay-on-historical-runtime",
    "expectedAbsentBoth": [
        "app/api/routes/image_validation.py",
        "app/image_generation/validation_owner.py",
    ],
    "inheritedSourceOverrides": {
        "app/api/router.py": ENGINE_OLD_SOURCE,
        "app/main.py": ENGINE_OLD_SOURCE,
    },
    "lfOrCrlfTextExceptions": ["app/mobile_contract/capability_manifest.v1.json"],
}
ENGINE = "ido-ai-engine/backend/"
ARCHIVE = "creation-review11-images-20261021-v2.tar.gz"
LAUNCHER = "creation-review11-build-launcher-v2.py"


def require(ok, code):
    if not ok:
        raise ValueError(code)


def pin(raw):
    return {"bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}


def canonical(value):
    return (
        json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":")) + "\n"
    ).encode()


def module(raw, name, filename):
    value = types.ModuleType(name)
    value.__file__ = str(filename)
    exec(compile(raw, str(filename), "exec"), value.__dict__)
    return value


def repository():
    raw = subprocess.check_output(
        ["git", "show", EXPORT_TOOL + ":" + HERE + "prepare-sources.py"], cwd=ROOT
    )
    exporter = module(raw, "fixed_source_exporter", ROOT / HERE / "prepare-sources.py")
    return exporter.Repository(ROOT), exporter


def source_bundle(repo):
    packed = repo.blob(DELIVERY, SOURCE_DIRECTORY + SOURCE_ARCHIVE)
    require(pin(packed) == SOURCE_PIN, "REVIEW11_BUILD_SOURCE_ARCHIVE")
    outer = json.loads(repo.blob(DELIVERY, SOURCE_DIRECTORY + "source-export-manifest.json"))
    require(
        outer["archive"] == {"filename": SOURCE_ARCHIVE, **SOURCE_PIN},
        "REVIEW11_BUILD_SOURCE_REPORT",
    )
    with tarfile.open(fileobj=io.BytesIO(packed), mode="r:gz") as archive:
        members = archive.getmembers()
        require(
            len(members) == 353 and all(m.isfile() for m in members),
            "REVIEW11_BUILD_SOURCE_MEMBERS",
        )
        contents = {m.name: archive.extractfile(m).read() for m in members}
    require(len(contents) == len(members), "REVIEW11_BUILD_SOURCE_DUPLICATE")
    manifest = json.loads(contents["source-bundle-manifest.json"])
    require(
        pin(contents["source-bundle-manifest.json"]) == outer["bundleManifest"],
        "REVIEW11_BUILD_SOURCE_MANIFEST",
    )
    require(
        manifest["businessSourceCommit"] == SOURCE
        and manifest["sourceCounts"] == {"api": 586, "engine": 168, "web": 334}
        and manifest["rolloutReady"] is False,
        "REVIEW11_BUILD_SOURCE_SCOPE",
    )
    require(
        {n: pin(raw) for n, raw in contents.items() if n != "source-bundle-manifest.json"}
        == manifest["files"],
        "REVIEW11_BUILD_SOURCE_BYTES",
    )
    return contents


def seal(raw, key, value):
    text = raw.decode()
    marker = key + " = None"
    require(text.count(marker) == 1, "REVIEW11_BUILD_TEMPLATE")
    text = text.replace(marker, key + " = " + repr(value), 1)
    compile(text, "sealed-build-tool", "exec")
    return text.encode()


def engine_manifest(repo, contents):
    before = repo.files(ENGINE_PARENT_COMMIT, (ENGINE + "app/",))
    after = repo.files(SOURCE, (ENGINE + "app/",))
    source = json.loads(contents["engine/source-manifest.json"])
    require(
        len(before) == 167
        and len(after) == 168
        and {n.removeprefix(ENGINE): pin(b) for n, b in after.items()} == source["files"],
        "REVIEW11_ENGINE_SOURCE_TREE",
    )
    changed = {n for n, raw in after.items() if before.get(n) != raw}
    require(
        changed == {ENGINE + entry["path"] for entry in source["payload"]},
        "REVIEW11_ENGINE_PAYLOAD_SCOPE",
    )
    payload = {
        ENGINE + n.removeprefix("engine/payload/"): raw
        for n, raw in contents.items()
        if n.startswith("engine/payload/")
    }
    require(
        len(changed) == 7 and payload == {n: after[n] for n in changed},
        "REVIEW11_ENGINE_PAYLOAD_BYTES",
    )
    require(all(b"\r" not in after[n] for n in changed), "REVIEW11_ENGINE_GIT_EOL")

    # Keep the Git inventory intact, while explicitly reconstructing the deployed
    # source mixture. These four media changes were never part of the runtime.
    absent = set(ENGINE_SOURCE_POLICY["expectedAbsentBoth"])
    overrides = ENGINE_SOURCE_POLICY["inheritedSourceOverrides"]
    text_exceptions = set(ENGINE_SOURCE_POLICY["lfOrCrlfTextExceptions"])
    runtime_before, runtime_after = dict(before), dict(after)
    for name in sorted(absent | overrides.keys() | text_exceptions):
        require(
            ENGINE + name in before
            and ENGINE + name in after
            and before[ENGINE + name] == after[ENGINE + name],
            "REVIEW11_ENGINE_DEFERRED_SCOPE_CHANGED",
        )
    for name in sorted(absent):
        del runtime_before[ENGINE + name]
        del runtime_after[ENGINE + name]
    for name, commit in overrides.items():
        old = repo.blob(commit, ENGINE + name)
        require(old != before[ENGINE + name], "REVIEW11_ENGINE_OVERRIDE_NOT_HISTORICAL")
        runtime_before[ENGINE + name] = runtime_after[ENGINE + name] = old
    for name in sorted(text_exceptions):
        raw = before[ENGINE + name]
        require(
            raw == repo.blob(ENGINE_OLD_SOURCE, ENGINE + name)
            and json.loads(raw) == json.loads(raw.replace(b"\n", b"\r\n")),
            "REVIEW11_ENGINE_TEXT_EXCEPTION_CHANGED",
        )
    require(
        len(runtime_before) == 165
        and len(runtime_after) == 166
        and {n for n, raw in runtime_after.items() if runtime_before.get(n) != raw} == changed,
        "REVIEW11_ENGINE_RUNTIME_SCOPE",
    )

    def variants(name, raw):
        if name.endswith(".py") or name.removeprefix(ENGINE) in text_exceptions:
            require(b"\r" not in raw, "REVIEW11_ENGINE_GIT_EOL")
            options = [pin(raw), pin(raw.replace(b"\n", b"\r\n"))]
            return list({(v["bytes"], v["sha256"]): v for v in options}.values())
        return [pin(raw)]

    files = {}
    for name, raw in sorted(runtime_after.items()):
        inherited = name not in changed
        files[name.removeprefix(ENGINE)] = {
            "parent": variants(name, runtime_before[name]) if name in runtime_before else None,
            "successor": variants(name, raw) if inherited else [pin(raw)],
            "lineEnding": "lf-or-crlf"
            if inherited and (name.endswith(".py") or name.removeprefix(ENGINE) in text_exceptions)
            else "exact",
        }
    return {
        "format": "ido-review11-engine-image-proof-v2",
        "sourceCommit": SOURCE,
        "parentSourceCommit": ENGINE_PARENT_COMMIT,
        "parentImage": ENGINE_PARENT,
        "sourcePolicy": json.loads(canonical(ENGINE_SOURCE_POLICY)),
        "files": files,
    }


def verify_engine_observation(repo, manifest):
    raw = repo.blob(ENGINE_OBSERVATION_COMMIT, HERE + "observed-engine-parent-diagnostic.json")
    require(pin(raw) == ENGINE_OBSERVATION_PIN, "REVIEW11_ENGINE_OBSERVATION_PIN")
    value = json.loads(raw)["receipt"]
    names = sorted(
        set(ENGINE_SOURCE_POLICY["inheritedSourceOverrides"])
        | set(ENGINE_SOURCE_POLICY["lfOrCrlfTextExceptions"])
    )
    require(
        value["status"] == "creation-review11-engine-parent-diagnosed"
        and value["image"] == ENGINE_PARENT
        and value["expectedFiles"] == 167
        and value["observedFiles"] == 165
        and value["matchingFiles"] == 162
        and value["unknownFileCount"] == 0
        and value["unreadableFiles"] == []
        and value["missingFiles"] == ENGINE_SOURCE_POLICY["expectedAbsentBoth"]
        and value["changedFiles"] == names
        and value["dependenciesMatch"] is True
        and value["dependencyVersions"]
        == {"python": "3.12.14", "Pillow": "12.3.0", "pydantic": "2.13.4"}
        and value["rolloutReady"] is False,
        "REVIEW11_ENGINE_OBSERVATION_SCOPE",
    )
    require(
        [item["path"] for item in value["changedFilePins"]] == names
        and all(
            {"bytes": item["bytes"], "sha256": item["sha256"]}
            in manifest["files"][item["path"]]["parent"]
            for item in value["changedFilePins"]
        ),
        "REVIEW11_ENGINE_OBSERVATION_SOURCE_MISMATCH",
    )
    return {"commit": ENGINE_OBSERVATION_COMMIT, **ENGINE_OBSERVATION_PIN}


def labels(tool, parent, manifest_sha):
    return {
        "io.ido.review11-release.source-commit": SOURCE,
        "io.ido.review11-release.tool-commit": tool,
        "io.ido.review11-release.parent-image": parent,
        "io.ido.review11-release.source-manifest": manifest_sha,
    }


def label_line(values):
    return (
        "LABEL "
        + " ".join(key + '="' + value + '"' for key, value in sorted(values.items()))
        + "\n"
    )


def diagnostic_codes(sources, engine_source):
    codes = set()
    for raw in sources:
        codes.update(
            re.findall(
                r"\b(?:CREATION_REVIEW11|REVIEW11|REVIEW|MAINLINE_AI|COMPOSITION|PHOTOS)_[A-Z0-9_]{2,90}\b",
                raw.decode(),
            )
        )
    for node in ast.walk(ast.parse(engine_source)):
        if (
            isinstance(node, ast.Constant)
            and isinstance(node.value, str)
            and re.fullmatch("[A-Z0-9_]{2,90}", node.value)
        ):
            codes.add("CREATION_REVIEW11_ENGINE_" + node.value)
    return sorted(codes)


def assemble(repo, tool):
    tool = repo.resolve(tool)
    require(
        repo.blob(tool, HERE + "prepare-images.py") == Path(__file__).read_bytes(),
        "REVIEW11_BUILD_TOOL_NOT_COMMITTED",
    )
    contents = source_bundle(repo)
    api_source = json.loads(contents["api/source-manifest.json"])
    api_verification = {
        "verify-review11-release-image.mjs": repo.blob(tool, HERE + "verify-api-image.mjs"),
        "verify-api-design-processes.mjs": repo.blob(
            tool, HERE + "verify-api-design-processes.mjs"
        ),
    }
    api_manifest = {
        "format": "ido-review11-release-overlay-v1",
        "sourceCommit": SOURCE,
        "parentImage": API_PARENT,
        "parentSourceManifestSha256": API_PARENT_SOURCE,
        "serverFiles": 586,
        "changedServerFiles": 2,
        "addedServerFiles": 0,
        "files": api_source["files"],
        "schemaChanges": 0,
        "nativeChanges": 0,
        "paymentProviderChanges": 0,
        "verificationFiles": {n: pin(b) for n, b in api_verification.items()},
    }
    api_manifest_raw = canonical(api_manifest)
    api_sha = pin(api_manifest_raw)["sha256"]
    api_labels = labels(tool, API_PARENT, api_sha)
    api_alias = "ido-review11-api-parent:" + API_PARENT[7:]
    api_payload = {
        n.removeprefix("api/payload/"): raw
        for n, raw in contents.items()
        if n.startswith("api/payload/")
    }
    require(
        set(api_payload) == {"server/context/design-styles.ts", "server/context/design-zones.ts"},
        "REVIEW11_API_PAYLOAD_SCOPE",
    )
    api_payload.update(api_verification)
    api_payload["review11-release-source.json"] = api_manifest_raw
    api_docker = (
        f"FROM {api_alias}\nUSER 1000:1000\n"
        f"RUN node /app/verify-review10-release-image.mjs {API_PARENT_SOURCE}\nUSER root\n"
    )
    api_docker += "".join(
        f"COPY --chown=1000:1000 payload/{n} /app/{n}\n" for n in sorted(api_payload)
    )
    api_docker += (
        f"USER 1000:1000\nRUN node /app/verify-review11-release-image.mjs {api_sha}\n"
        + label_line(api_labels)
    )

    engine = engine_manifest(repo, contents)
    engine_observation = verify_engine_observation(repo, engine)
    engine_raw = seal(repo.blob(tool, HERE + "verify-engine-image.py"), "MANIFEST", engine)
    engine_proof = module(engine_raw, "sealed_engine_proof", ROOT / HERE / "verify-engine-image.py")
    engine_sha = pin(canonical(engine))["sha256"]
    agent_labels = labels(tool, ENGINE_PARENT, engine_sha)
    agent_alias = "ido-review11-agent-parent:" + ENGINE_PARENT[7:]
    agent_payload = {
        n.removeprefix("engine/payload/"): raw
        for n, raw in contents.items()
        if n.startswith("engine/payload/")
    }
    require(len(agent_payload) == 7, "REVIEW11_ENGINE_PAYLOAD_SCOPE")
    agent_docker = (
        f"FROM {agent_alias}\nUSER root\n"
        "COPY --chown=1000:1000 verify-review11-engine-image.py "
        "/app/verify-review11-engine-image.py\n"
        "USER 1000:1000\nRUN python -I -B /app/verify-review11-engine-image.py parent\nUSER root\n"
    )
    agent_docker += "".join(
        f"COPY --chown=1000:1000 payload/{n} /app/{n}\n" for n in sorted(agent_payload)
    )
    agent_docker += (
        "USER 1000:1000\nRUN python -I -B /app/verify-review11-engine-image.py successor\n"
        + label_line(agent_labels)
    )
    files = {
        "api/Dockerfile": api_docker.encode(),
        "agent/Dockerfile": agent_docker.encode(),
        "agent/verify-review11-engine-image.py": engine_raw,
        "engine-image-manifest.json": canonical(engine),
    }
    files.update({"api/payload/" + n: raw for n, raw in api_payload.items()})
    files.update({"agent/payload/" + n: raw for n, raw in agent_payload.items()})
    old = json.loads(
        repo.blob(SOURCE, "ops/creation-review10-release-20261020/observed-image-receipt.json")
    )
    api_expected = {
        **old["apiProof"],
        "status": "review11-api-source-verified",
        "sourceCommit": SOURCE,
        "changedServerFiles": 2,
        "addedServerFiles": 0,
        "processContracts": json.loads(
            repo.blob(tool, HERE + "api-process-contracts.expected.json")
        ),
    }
    expected_host = json.loads(
        repo.blob(
            BASELINE_DELIVERY,
            "deliverables/creation-review11-release-20261021-preflight-v2/expected-parent.json",
        )
    )
    helper = repo.blob(RUNTIME_TOOL, HERE + "host-probe.py")
    require(b"json .ID" in helper and b"json .Id" not in helper, "REVIEW11_BUILD_INSPECT_TEMPLATE")
    runner = repo.blob(tool, HERE + "build-images.py")
    inputs = {
        "format": "ido-review11-image-inputs-v1",
        "toolCommit": tool,
        "sourceCommit": SOURCE,
        "sourceArchive": {"commit": DELIVERY, **SOURCE_PIN},
        "expectedHost": expected_host,
        "api": {
            "parentImage": API_PARENT,
            "parentAlias": api_alias,
            "parentSourceManifestSha256": API_PARENT_SOURCE,
            "sourceManifestSha256": api_sha,
            "labels": api_labels,
            "parentProof": old["apiProof"],
            "successorProof": api_expected,
        },
        "agent": {
            "parentImage": ENGINE_PARENT,
            "parentAlias": agent_alias,
            "labels": agent_labels,
            "sourceManifestSha256": engine_sha,
            "parentObservation": engine_observation,
            "originalParentProof": old["agentProof"],
            "parentProof": engine_proof.expected_receipt("parent"),
            "successorProof": engine_proof.expected_receipt("successor"),
        },
        "files": {n: pin(b) for n, b in sorted(files.items())},
        "tools": {"build-images.py": pin(runner), "parent-runtime.py": pin(helper)},
        "diagnosticCodes": diagnostic_codes(
            [
                *api_verification.values(),
                engine_raw,
                repo.blob(SOURCE, "ops/creation-review10-release-20261020/verify-api-image.mjs"),
                repo.blob(SOURCE, "ops/creation-review9-release-20261020/verify-agent-overlay.py"),
            ],
            engine_raw,
        ),
        "servicesChanged": False,
        "rolloutReady": False,
    }
    files["inputs.json"] = canonical(inputs)
    package = {"context/" + n: b for n, b in files.items()}
    package.update({"build-images.py": runner, "parent-runtime.py": helper})
    return package, inputs


def upload_command(raw):
    return (
        "# 两个文件上传至 /home/ecs-user 后，在服务器 Bash 整段复制执行。\n"
        "sudo -n /usr/bin/python3 -I -B - <<'IDO_REVIEW11_BUILD'\n"
        "import hashlib,os,stat\n"
        f"path='/home/ecs-user/{LAUNCHER}'\n"
        "fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)\n"
        "with os.fdopen(fd,'rb') as stream:\n"
        "    info=os.fstat(stream.fileno())\n"
        "    if not stat.S_ISREG(info.st_mode) or info.st_nlink!=1 "
        f"or info.st_size!={len(raw)}:\n"
        "        raise SystemExit('REVIEW11_LAUNCHER_FILE')\n"
        f"    raw=stream.read({len(raw) + 1})\n"
        f"if hashlib.sha256(raw).hexdigest()!='{pin(raw)['sha256']}':\n"
        "    raise SystemExit('REVIEW11_LAUNCHER_CHANGED')\n"
        "exec(compile(raw,'sealed-review11-build-launcher','exec'),{'__name__':'__main__'})\n"
        "IDO_REVIEW11_BUILD\n"
    ).encode()


def export(tool, destination):
    repo, source_exporter = repository()
    tool = repo.resolve(tool)
    package, inputs = assemble(repo, tool)
    packed = source_exporter.archive_bytes(package)
    require(
        len(package) <= 100 and sum(map(len, package.values())) < 8_000_000,
        "REVIEW11_BUILD_ARCHIVE_LIMIT",
    )
    unit = "ido-creation-review11-images-" + tool[:12]
    launcher = repo.blob(tool, HERE + "launch-images.py")
    launch = {
        "archivePath": "/home/ecs-user/" + ARCHIVE,
        "archive": pin(packed),
        "inputsSha256": pin(package["context/inputs.json"])["sha256"],
        "unit": unit,
        "members": {n: pin(b) for n, b in sorted(package.items())},
    }
    launcher = seal(launcher, "EXPECTED", launch)
    folder = "/var/tmp/" + unit
    status = (
        f"sudo -n /usr/bin/systemctl show {unit}.service --no-pager "
        "--property=ActiveState,SubState,Result,ExecMainStatus\n"
        f"sudo -n /usr/bin/tail -n 12 {folder}/progress.log\n"
        f"sudo -n /usr/bin/test ! -f {folder}/receipt.json || "
        f"sudo -n /usr/bin/cat {folder}/receipt.json\n"
    ).encode()
    files = {
        ARCHIVE: packed,
        LAUNCHER: launcher,
        "01构建并验证镜像.txt": upload_command(launcher),
        "02查看镜像结果.txt": status,
    }
    report = {
        "format": "ido-review11-image-delivery-v2",
        "toolCommit": tool,
        "sourceCommit": SOURCE,
        "sourceArchive": inputs["sourceArchive"],
        "engineSourcePolicy": inputs["agent"]["successorProof"]["sourcePolicy"],
        "engineGitInventory": {"parent": 167, "successor": 168},
        "engineRuntimeInventory": {"parent": 165, "successor": 166},
        "engineParentObservation": inputs["agent"]["parentObservation"],
        "archive": {"filename": ARCHIVE, **pin(packed)},
        "launcher": {"filename": LAUNCHER, **pin(launcher)},
        "unit": unit,
        "receipt": folder + "/receipt.json",
        "files": {n: pin(b) for n, b in sorted(files.items())},
        "plannedImages": 2,
        "serverExecuted": False,
        "servicesChanged": False,
        "databaseWrites": 0,
        "paidCalls": 0,
        "mobileBuilds": 0,
        "webIncluded": False,
        "rolloutReady": False,
    }
    files["image-handoff.json"] = canonical(report)
    out = Path(destination).absolute()
    require(not out.exists() and not out.is_symlink(), "REVIEW11_BUILD_OUTPUT_EXISTS")
    require(
        all(p.is_dir() and not p.is_symlink() for p in out.parents), "REVIEW11_BUILD_OUTPUT_PARENT"
    )
    out.mkdir()
    for name, raw in files.items():
        with (out / name).open("xb") as stream:
            stream.write(raw)
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tool_commit")
    parser.add_argument("destination")
    args = parser.parse_args()
    print(
        json.dumps(export(args.tool_commit, args.destination), ensure_ascii=False, sort_keys=True)
    )
