"""Build and prove two pinned images; never stop, replace or reconfigure live services."""

import hashlib
import json
import os
import re
import socket
import stat
import subprocess
import sys
import tempfile
import types
from pathlib import Path, PurePosixPath

API_PARENT = "sha256:f75c1fc8c360a8661b52e093ef82c4edba600a71affecf2d532dab037d2a2f37"
AGENT_PARENT = "sha256:efc51913a7ef432cbbd7a867d324188237f67cbdd72c58b740b0a08384e67d49"
SOURCE = "631f201c90eafcd9560931a756e0b5f4a7f4556c"
DOCKER = ["/usr/bin/docker", "--host", "unix:///var/run/docker.sock"]
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
CONFIG_KEYS = (
    "Env",
    "Entrypoint",
    "Cmd",
    "User",
    "WorkingDir",
    "Healthcheck",
    "ExposedPorts",
    "Volumes",
    "Shell",
    "OnBuild",
    "StopSignal",
)
STATE = {"phase": "arguments", "buildInvocations": 0, "knownImageIds": {}, "imagesVerified": 0}
DIAGNOSTIC_CODES = frozenset()


def require(ok, code):
    if not ok:
        raise ValueError(code)


def pin(raw):
    return {"bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}


def stage(name):
    STATE["phase"] = name
    print(
        json.dumps(
            {"status": "creation-review11-image-progress", "phase": name, "rolloutReady": False}
        ),
        flush=True,
    )


def command(args, timeout=60, input=None):
    try:
        result = subprocess.run(args, env=ENV, input=input, capture_output=True, timeout=timeout)
    except subprocess.TimeoutExpired:
        raise ValueError("REVIEW11_BUILD_COMMAND_TIMEOUT") from None
    except OSError:
        raise ValueError("REVIEW11_BUILD_COMMAND_UNAVAILABLE") from None
    if result.returncode:
        if STATE["phase"] == "engine-full-parent-proof" and len(result.stdout) <= 16384:
            try:
                value = json.loads(result.stdout)
            except (ValueError, UnicodeError):
                value = None
            keys = ("observedFiles", "expectedFiles", "unknownFiles", "missingFiles")
            if (
                isinstance(value, dict)
                and value.get("format") == "ido-review11-engine-image-proof-v2"
                and value.get("status") == "creation-review11-engine-refused"
                and value.get("code") in DIAGNOSTIC_CODES
                and all(type(value.get(k)) is int and 0 <= value[k] <= 2048 for k in keys)
            ):
                STATE["engineParentCounts"] = {k: value[k] for k in keys}
        codes = re.findall(
            rb"(?<![A-Z0-9_])((?:CREATION_REVIEW11|REVIEW11|REVIEW|MAINLINE_AI|COMPOSITION|PHOTOS)_[A-Z0-9_]{2,90})",
            result.stdout + result.stderr,
        )
        codes = [code.decode() for code in codes if code.decode() in DIAGNOSTIC_CODES]
        raise ValueError(codes[-1] if codes else "REVIEW11_BUILD_COMMAND_FAILED")
    require(len(result.stdout) <= 4_000_000, "REVIEW11_BUILD_OUTPUT_LIMIT")
    return result.stdout


def docker(*args, timeout=60, input=None):
    return command(DOCKER + list(args), timeout=timeout, input=input)


def safe_name(name):
    path = PurePosixPath(name)
    require(
        bool(name)
        and path.as_posix() == name
        and not path.is_absolute()
        and ".." not in path.parts
        and not any(c in name for c in ("\\", ":", "\0", "\r", "\n")),
        "REVIEW11_BUILD_PATH",
    )
    return path


def read_regular(path, limit=8_000_000):
    require(not path.is_symlink(), "REVIEW11_BUILD_FILE_LINK")
    info = path.stat()
    require(
        stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_size <= limit,
        "REVIEW11_BUILD_FILE_TYPE",
    )
    raw = path.read_bytes()
    require(len(raw) == info.st_size, "REVIEW11_BUILD_FILE_CHANGED")
    return raw


def context(folder, expected):
    folder = Path(folder)
    require(folder.is_dir() and not folder.is_symlink(), "REVIEW11_BUILD_CONTEXT_DIRECTORY")
    raw = read_regular(folder / "inputs.json")
    require(pin(raw)["sha256"] == expected, "REVIEW11_BUILD_INPUTS_CHANGED")
    inputs = json.loads(raw)
    require(
        inputs["format"] == "ido-review11-image-inputs-v1"
        and inputs["sourceCommit"] == SOURCE
        and inputs["api"]["parentImage"] == API_PARENT
        and inputs["agent"]["parentImage"] == AGENT_PARENT
        and inputs["rolloutReady"] is False,
        "REVIEW11_BUILD_SCOPE",
    )
    found = {}
    for path in folder.rglob("*"):
        require(not path.is_symlink(), "REVIEW11_BUILD_CONTEXT_LINK")
        if path.is_dir():
            continue
        name = path.relative_to(folder).as_posix()
        safe_name(name)
        if name != "inputs.json":
            found[name] = pin(read_regular(path))
    require(found == inputs["files"], "REVIEW11_BUILD_CONTEXT_CHANGED")
    require(
        set(inputs["tools"]) == {"build-images.py", "parent-runtime.py"}, "REVIEW11_BUILD_TOOLS"
    )
    for name, expected_pin in inputs["tools"].items():
        require(
            pin(read_regular(folder.parent / name)) == expected_pin, "REVIEW11_BUILD_TOOL_CHANGED"
        )
    return inputs


def helper(folder):
    result = types.ModuleType("review11_fixed_parent_runtime")
    exec(
        compile(
            read_regular(Path(folder).parent / "parent-runtime.py"),
            "committed-parent-runtime",
            "exec",
        ),
        result.__dict__,
    )
    return result


def snapshot(module, expected):
    services, runtime = module.public_runtime(expected)
    states = {
        role: module.inspect_role(role, expected, services[role], run=command)
        for role in ("api", "agent", "edge")
    }
    return {"runtime": runtime, "services": states}


def image(identifier):
    values = json.loads(docker("image", "inspect", identifier))
    require(len(values) == 1 and values[0]["Id"] == identifier, "REVIEW11_BUILD_IMAGE_IDENTITY")
    value = values[0]
    require(
        value["Os"] == "linux"
        and value["Architecture"] == "amd64"
        and value["Config"]["User"] == "1000:1000",
        "REVIEW11_BUILD_IMAGE_PLATFORM",
    )
    require(
        not value["Config"].get("OnBuild") and not value["Config"].get("Volumes"),
        "REVIEW11_BUILD_IMAGE_SIDE_EFFECT",
    )
    return value


def verify_successor(parent, successor, labels):
    layers = parent["RootFS"]["Layers"]
    require(
        bool(layers)
        and successor["RootFS"]["Layers"][: len(layers)] == layers
        and len(successor["RootFS"]["Layers"]) > len(layers),
        "REVIEW11_BUILD_PARENT_LAYERS",
    )
    require(
        all(successor["Config"].get(k) == parent["Config"].get(k) for k in CONFIG_KEYS),
        "REVIEW11_BUILD_CONFIG_CHANGED",
    )
    require(
        successor["Config"].get("Labels") == {**(parent["Config"].get("Labels") or {}), **labels},
        "REVIEW11_BUILD_LABELS_CHANGED",
    )


def offline(identifier, entrypoint, *args, script=None):
    require(re.fullmatch("sha256:[a-f0-9]{64}", identifier), "REVIEW11_BUILD_IMAGE_PIN")
    options = [
        "create",
        "--pull=never",
        "--network=none",
        "--read-only",
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
        "--user=1000:1000",
        "--memory=768m",
        "--cpus=1",
        "--pids-limit=128",
        "--entrypoint=" + entrypoint,
    ]
    if script is not None:
        options.append("--interactive")
    container = docker(*options, identifier, *args).decode().strip()
    require(re.fullmatch("[a-f0-9]{64}", container), "REVIEW11_BUILD_CONTAINER_ID")
    try:
        attach = ["start", "--attach"] + (["--interactive"] if script is not None else [])
        raw = docker(*attach, container, timeout=300, input=script)
        exited = json.loads(
            docker(
                "inspect",
                "--type",
                "container",
                "--format",
                '{"running":{{json .State.Running}},"exitCode":{{json .State.ExitCode}},'
                '"oomKilled":{{json .State.OOMKilled}}}',
                container,
            )
        )
        require(
            isinstance(exited, dict)
            and set(exited) == {"running", "exitCode", "oomKilled"}
            and exited["running"] is False
            and type(exited["exitCode"]) is int
            and exited["exitCode"] == 0
            and exited["oomKilled"] is False,
            "REVIEW11_BUILD_PROOF_EXIT",
        )
        return json.loads(raw)
    finally:
        # Only this invocation's newly-created immutable container ID can be removed.
        docker("rm", "--force", container)


def alias_parent(alias, parent):
    require(
        re.fullmatch("ido-review11-(?:api|agent)-parent:[a-f0-9]{64}", alias),
        "REVIEW11_BUILD_ALIAS",
    )
    ids = docker("image", "ls", "--no-trunc", "--format", "{{.ID}}", alias).decode().split()
    require(not ids or ids == [parent], "REVIEW11_BUILD_ALIAS_OCCUPIED")
    if not ids:
        docker("image", "tag", parent, alias)
    value = json.loads(docker("image", "inspect", alias))
    require(len(value) == 1 and value[0]["Id"] == parent, "REVIEW11_BUILD_ALIAS_CHANGED")


def build_one(folder, temporary_root):
    STATE["buildInvocations"] += 1
    with tempfile.TemporaryDirectory(prefix="image-id-", dir=temporary_root) as temporary:
        iid = Path(temporary) / "id"
        docker(
            "build",
            "--pull=false",
            "--network=none",
            "--no-cache",
            "--iidfile",
            str(iid),
            "--file",
            str(Path(folder) / "Dockerfile"),
            str(folder),
            timeout=900,
        )
        value = read_regular(iid, 100).decode().strip()
    require(re.fullmatch("sha256:[a-f0-9]{64}", value), "REVIEW11_BUILD_IMAGE_ID")
    return value


def write_receipt(path, value):
    with Path(path).open("x", encoding="utf-8", newline="\n") as stream:
        os.fchmod(stream.fileno(), 0o600)
        json.dump(value, stream, sort_keys=True)
        stream.write("\n")
        stream.flush()
        os.fsync(stream.fileno())


def build(folder, expected, receipt):
    global DIAGNOSTIC_CODES
    require(
        sys.platform == "linux"
        and os.geteuid() == 0
        and socket.gethostname().split(".")[0] == "ido-staging-app-01",
        "REVIEW11_BUILD_WRONG_HOST",
    )
    folder, receipt = Path(folder), Path(receipt)
    require(
        receipt.parent == folder.parent
        and receipt.name == "receipt.json"
        and not receipt.exists()
        and not receipt.is_symlink(),
        "REVIEW11_BUILD_RECEIPT_EXISTS",
    )
    job = folder.parent.lstat()
    require(
        stat.S_ISDIR(job.st_mode) and job.st_uid == 0 and stat.S_IMODE(job.st_mode) == 0o700,
        "REVIEW11_BUILD_JOB_DIRECTORY",
    )
    stage("input-and-live-baseline")
    inputs = context(folder, expected)
    require(
        isinstance(inputs["diagnosticCodes"], list)
        and all(
            isinstance(code, str) and re.fullmatch("[A-Z0-9_]{1,120}", code)
            for code in inputs["diagnosticCodes"]
        ),
        "REVIEW11_BUILD_DIAGNOSTIC_CODES",
    )
    DIAGNOSTIC_CODES = frozenset(inputs["diagnosticCodes"])
    runtime = helper(folder)
    baseline = snapshot(runtime, inputs["expectedHost"])
    parents = {"api": image(API_PARENT), "agent": image(AGENT_PARENT)}
    stage("api-parent-proof")
    require(
        offline(
            API_PARENT,
            "node",
            "/app/verify-review10-release-image.mjs",
            inputs["api"]["parentSourceManifestSha256"],
        )
        == inputs["api"]["parentProof"],
        "REVIEW11_BUILD_API_PARENT_PROOF",
    )
    stage("engine-original-parent-proof")
    require(
        offline(
            AGENT_PARENT, "python", "-I", "-B", "/app/verify-creation-review9-agent.py", "successor"
        )
        == inputs["agent"]["originalParentProof"],
        "REVIEW11_BUILD_ENGINE_ORIGINAL_PROOF",
    )
    stage("engine-full-parent-proof")
    engine_script = read_regular(folder / "agent/verify-review11-engine-image.py")
    require(
        offline(AGENT_PARENT, "python", "-I", "-B", "-", "parent", script=engine_script)
        == inputs["agent"]["parentProof"],
        "REVIEW11_BUILD_ENGINE_PARENT_PROOF",
    )
    require(
        snapshot(runtime, inputs["expectedHost"]) == baseline, "REVIEW11_BUILD_BASELINE_CHANGED"
    )
    context(folder, expected)
    proofs = {}
    for role in ("agent", "api"):
        spec = inputs[role]
        stage(role + "-build")
        alias_parent(spec["parentAlias"], spec["parentImage"])
        identifier = build_one(folder / role, folder.parent)
        STATE["knownImageIds"][role] = identifier
        verify_successor(parents[role], image(identifier), spec["labels"])
        stage(role + "-successor-proof")
        if role == "agent":
            proof = offline(
                identifier,
                "python",
                "-I",
                "-B",
                "/app/verify-review11-engine-image.py",
                "successor",
            )
        else:
            proof = offline(
                identifier,
                "node",
                "/app/verify-review11-release-image.mjs",
                spec["sourceManifestSha256"],
            )
        require(proof == spec["successorProof"], "REVIEW11_BUILD_SUCCESSOR_PROOF")
        proofs[role] = proof
        STATE["imagesVerified"] += 1
    stage("final-live-and-input-recheck")
    context(folder, expected)
    require(
        snapshot(runtime, inputs["expectedHost"]) == baseline, "REVIEW11_BUILD_BASELINE_CHANGED"
    )
    result = {
        "status": "creation-review11-images-built-not-deployed",
        "toolCommit": inputs["toolCommit"],
        "sourceCommit": SOURCE,
        "apiImage": STATE["knownImageIds"]["api"],
        "agentImage": STATE["knownImageIds"]["agent"],
        "apiParentImage": API_PARENT,
        "agentParentImage": AGENT_PARENT,
        "runtime": baseline["runtime"],
        "apiProof": proofs["api"],
        "agentProof": proofs["agent"],
        "engineFullParentProof": inputs["agent"]["parentProof"],
        "imagesBuilt": 2,
        "servicesChanged": False,
        "databaseWrites": 0,
        "paidCalls": 0,
        "mobileBuilds": 0,
        "webBuiltByThisJob": False,
        "rolloutReady": False,
    }
    write_receipt(receipt, result)
    return result


def main():
    try:
        require(len(sys.argv) == 4, "REVIEW11_BUILD_ARGUMENTS")
        print(json.dumps(build(*sys.argv[1:]), sort_keys=True))
    except Exception as error:
        code = str(error) if isinstance(error, ValueError) else "REVIEW11_BUILD_FAILED"
        if not re.fullmatch("[A-Z0-9_]{1,120}", code):
            code = "REVIEW11_BUILD_FAILED"
        print(
            json.dumps(
                {
                    "status": "creation-review11-image-preparation-failed",
                    "code": code,
                    **STATE,
                    "automaticRetry": False,
                    "servicesChanged": False,
                    "databaseWrites": 0,
                    "paidCalls": 0,
                    "mobileBuilds": 0,
                    "rolloutReady": False,
                }
            ),
            file=sys.stderr,
        )
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
