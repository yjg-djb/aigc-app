"""Exercise the pinned inspect-format fix with local cached synthetic containers only.

The no-health container is never started. The health container runs only Python sleep
and a synthetic health check. No app service, port, network, writable mount or pull is used.
"""

import argparse
import ast
import hashlib
import json
import re
import stat
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SEALED = ROOT / (
    "deliverables/creation-review11-release-20261021-preflight-v2/"
    "creation-review11-host-baseline-v2.py"
)
IMAGE = "sha256:a6e34c598f2467ed0e9a8d349809fcd8b5c603269512df273a0bb1784edc11b1"
OLD_SHA = "869794f72ed545e39810392cbaefaebd99dbfde748bc82e1d5a408c3b56d0385"
NEW_SHA = "5f36e10b5fce2b677f9e3812d1bb89d9de9711af8effcac5ef6315a1cedbd5e5"
KEYS = set("id image running restarting startedAt health deployment role mounts".split())
VERSION_FORMAT = (
    '{"clientVersion":{{json .Client.Version}},"serverVersion":{{json .Server.Version}}}'
)


def require(ok, code):
    if not ok:
        raise ValueError(code)


def new_path(value):
    """Require a new absolute output under existing nonsymlink directories; never overwrite."""
    path = Path(value)
    require(path.is_absolute(), "FORMATTER_PATH_NOT_ABSOLUTE")
    require(not any(c in str(path) for c in (",", "\n", "\r", "\0")), "FORMATTER_PATH_CHAR")
    require(".." not in path.parts, "FORMATTER_PATH_TRAVERSAL")
    for parent in path.parents:
        require(stat.S_ISDIR(parent.lstat().st_mode), "FORMATTER_PARENT_NOT_DIRECTORY")
    require(not path.exists() and not path.is_symlink(), "FORMATTER_OUTPUT_EXISTS")
    return path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--image", required=True, help="Exact already-cached Python image ID")
    parser.add_argument("--fixture-directory", required=True, help="New absolute directory")
    parser.add_argument("--report", required=True, help="New absolute JSON output file")
    args = parser.parse_args()
    require(args.image == IMAGE, "FORMATTER_IMAGE_NOT_PINNED")
    require(sys.platform in ("win32", "linux"), "FORMATTER_PLATFORM_UNSUPPORTED")
    endpoint = (
        "npipe:////./pipe/dockerDesktopLinuxEngine"
        if sys.platform == "win32"
        else "unix:///var/run/docker.sock"
    )
    docker = ["docker", "--host", endpoint]
    folder, report_path = new_path(args.fixture_directory), new_path(args.report)
    require(folder != report_path and folder not in report_path.parents, "FORMATTER_PATH_OVERLAP")

    def run(argv):
        return subprocess.run(docker + argv, capture_output=True, text=True, timeout=30)

    def checked(argv):
        result = run(argv)
        require(result.returncode == 0, "FORMATTER_DOCKER_COMMAND_FAILED")
        return result.stdout.strip()

    source = Path(__file__).read_bytes()
    raw = SEALED.read_bytes()
    require(len(raw) == 33459 and hashlib.sha256(raw).hexdigest() == OLD_SHA, "FORMATTER_SOURCE")
    original = next(
        ast.literal_eval(node.value)
        for node in ast.parse(raw).body
        if isinstance(node, ast.Assign)
        and len(node.targets) == 1
        and isinstance(node.targets[0], ast.Name)
        and node.targets[0].id == "INSPECT_FORMAT"
    )
    require(original.count("{{json .Id}}") == 1, "FORMATTER_TEMPLATE_MARKER")
    require(raw.count(b"{{json .Id}}") == 1, "FORMATTER_SOURCE_MARKER")
    fixed = original.replace("{{json .Id}}", "{{json .ID}}", 1)
    fixed_raw = raw.replace(b"{{json .Id}}", b"{{json .ID}}", 1)
    require(
        len(fixed_raw) == 33459 and hashlib.sha256(fixed_raw).hexdigest() == NEW_SHA,
        "FORMATTER_FIXED_SOURCE",
    )
    compile(fixed_raw, "sealed-compat-candidate", "exec")
    require(checked(["image", "inspect", "--format", "{{.Id}}", IMAGE]) == IMAGE, "FORMATTER_IMAGE")
    version = json.loads(checked(["version", "--format", VERSION_FORMAT]))
    require(
        set(version) == {"clientVersion", "serverVersion"}
        and all(
            isinstance(v, str) and re.fullmatch(r"[A-Za-z0-9.+_-]{1,80}", v)
            for v in version.values()
        ),
        "FORMATTER_DOCKER_VERSION",
    )
    folder.mkdir(mode=0o700)
    require(stat.S_ISDIR(folder.lstat().st_mode), "FORMATTER_FIXTURE_DIRECTORY")
    with (folder / "public-fixture.txt").open("xb") as stream:
        stream.write(b"Synthetic public formatter fixture only.\n")
    prefix = [
        "--pull=never",
        "--network=none",
        "--read-only",
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
        "--user=1000:1000",
        "--memory=64m",
        "--pids-limit=32",
        "--label=io.ido.mobile-candidate-deployment=synthetic-formatter",
        "--label=io.ido.mobile-candidate-role=api",
        "--entrypoint=python",
        "--mount=type=bind,source=" + str(folder) + ",target=/formatter-fixture,readonly",
    ]
    results = []
    for health in (False, True):
        create_args = ["run", "--detach"] if health else ["create"]
        create_args += prefix
        if health:
            create_args += [
                "--health-cmd=python -I -B -c pass",
                "--health-interval=1s",
                "--health-timeout=2s",
                "--health-retries=1",
            ]
        create_args += [IMAGE, "-I", "-B", "-c", "import time; time.sleep(90)"]
        cid = checked(create_args)
        require(re.fullmatch("[a-f0-9]{64}", cid) is not None, "FORMATTER_CONTAINER_ID")
        try:
            if health:
                deadline = time.monotonic() + 20
                while True:
                    state = checked(
                        [
                            "inspect",
                            "--type",
                            "container",
                            "--format",
                            "{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}",
                            cid,
                        ]
                    )
                    if state == "healthy":
                        break
                    require(time.monotonic() < deadline, "FORMATTER_HEALTH_TIMEOUT")
                    time.sleep(0.5)
            old = run(["inspect", "--type", "container", "--format", original, cid])
            new = run(["inspect", "--type", "container", "--format", fixed, cid])
            require(new.returncode == 0, "FORMATTER_FIXED_FAILED")
            value = json.loads(new.stdout)
            require(set(value) == KEYS, "FORMATTER_KEYS")
            require(value["id"] == cid and value["image"] == IMAGE, "FORMATTER_IDENTITY")
            require(value["running"] is health and value["restarting"] is False, "FORMATTER_STATE")
            require(isinstance(value["startedAt"], str) and value["startedAt"], "FORMATTER_STARTED")
            require(value["health"] == ("healthy" if health else None), "FORMATTER_HEALTH")
            require(
                value["deployment"] == "synthetic-formatter" and value["role"] == "api",
                "FORMATTER_LABELS",
            )
            mounts = json.loads(
                checked(
                    [
                        "inspect",
                        "--type",
                        "container",
                        "--format",
                        "{{json .Mounts}}",
                        cid,
                    ]
                )
            )
            require(value["mounts"] == mounts and len(mounts) == 1, "FORMATTER_MOUNT_PROJECTION")
            mount = mounts[0]
            require(
                mount["Type"] == "bind"
                and mount["Destination"] == "/formatter-fixture"
                and mount["RW"] is False
                and isinstance(mount["Source"], str)
                and mount["Source"],
                "FORMATTER_READONLY_BIND",
            )
            if health:
                require(
                    old.returncode == 0 and json.loads(old.stdout) == value,
                    "FORMATTER_HEALTH_EQUAL",
                )
            else:
                require(
                    old.returncode == 1 and 'map has no entry for key "Health"' in old.stderr,
                    "FORMATTER_MISSING_HEALTH_NOT_REPRODUCED",
                )
            results.append(
                dict(
                    case="with-health" if health else "without-health",
                    oldReturnCode=old.returncode,
                    fixedReturnCode=new.returncode,
                    oldErrorCategory=None if health else "HEALTH_KEY_MISSING",
                    health=value["health"],
                    completeKeysVerified=True,
                    labelsVerified=True,
                    completeMountProjectionVerified=True,
                    readOnlyBindVerified=True,
                    originalAndFixedValuesEqual=True if health else None,
                    createArgv=docker + create_args,
                )
            )
        finally:
            checked(["rm", "--force", cid])
            require(
                run(["inspect", "--type", "container", "--format", "{{.ID}}", cid]).returncode != 0,
                "FORMATTER_CONTAINER_NOT_REMOVED",
            )
    report = dict(
        format="ido-inspect-format-regression-v1",
        scope="local-synthetic-docker-formatter-only",
        sourceSha256=hashlib.sha256(source).hexdigest(),
        sourceBytes=len(source),
        dockerVersions=version,
        originalProbeBytes=len(raw),
        originalProbeSha256=OLD_SHA,
        fixedProbeBytes=len(fixed_raw),
        fixedProbeSha256=NEW_SHA,
        changedByteOffsets=[
            i for i, (a, b) in enumerate(zip(raw, fixed_raw, strict=True)) if a != b
        ],
        cachedImage=IMAGE,
        cases=results,
        temporaryContainersRemoved=True,
        deployedServicesAccessed=False,
        networkUsed=False,
        imagesPulled=False,
        businessDataAccessed=False,
        originalProbeExecuted=False,
    )
    output = json.dumps(report, ensure_ascii=False, sort_keys=True, indent=2) + "\n"
    with report_path.open("x", encoding="utf-8", newline="\n") as stream:
        stream.write(output)
    print(output, end="")


if __name__ == "__main__":
    main()
