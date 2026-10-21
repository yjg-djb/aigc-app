"""Sealed read-only parent-baseline collection; deliberately not a deployment preflight.

No credential or environment-file reads, DDL, data mutation, maintenance transition, image build,
download or paid model call. Docker runs only disposable offline proof containers from
exact already-present image IDs. Stdout is a small allowlisted receipt; raw stderr,
container environment, runtime JSON and journal messages never leave this program.
"""

import hashlib
import json
import os
import re
import socket
import stat
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath

EXPECTED = None
ENGINE_PROBE = None
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
DOCKER = ["/usr/bin/docker", "--host", "unix:///var/run/docker.sock"]


def require(value, code):
    if value is not True:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def command(args, timeout=45):
    try:
        result = subprocess.run(args, env=ENV, capture_output=True, timeout=timeout, check=False)
    except (OSError, subprocess.TimeoutExpired):
        raise ValueError("REVIEW11_COMMAND_UNAVAILABLE") from None
    require(result.returncode == 0, "REVIEW11_COMMAND_FAILED")
    require(len(result.stdout) <= 2_000_000, "REVIEW11_OUTPUT_LIMIT")
    return result.stdout


def safe_read(root, name, limit=8_000_000):
    relative = PurePosixPath(name)
    require(
        bool(name)
        and relative.as_posix() == name
        and not relative.is_absolute()
        and ".." not in relative.parts
        and "\\" not in name
        and ":" not in name,
        "REVIEW11_PUBLIC_PATH",
    )
    root = Path(root)
    require(root.is_dir() and not root.is_symlink(), "REVIEW11_PUBLIC_ROOT")
    current = root
    for part in relative.parts:
        current = current / part
        require(not current.is_symlink(), "REVIEW11_PUBLIC_LINK")
    info = current.stat()
    require(stat.S_ISREG(info.st_mode) and info.st_size <= limit, "REVIEW11_PUBLIC_FILE")
    raw = current.read_bytes()
    require(len(raw) == info.st_size, "REVIEW11_PUBLIC_FILE_CHANGED")
    return raw


def public_runtime(expected, root=None):
    root = Path(root or expected["runtime"]["directory"])
    runtime = expected["runtime"]
    raw = safe_read(root, "ai-deployment-manifest.json")
    require(sha(raw) == runtime["manifestSha256"], "REVIEW11_RUNTIME_MANIFEST_CHANGED")
    manifest = json.loads(raw)
    require(
        manifest["destination"] == runtime["directory"]
        and manifest["executionId"] == expected["deploymentId"]
        and manifest["newTemplateSha256"] == runtime["templateSha256"],
        "REVIEW11_RUNTIME_IDENTITY",
    )
    template_raw = safe_read(root, "runtime/linux-runtime-template.json")
    require(sha(template_raw) == runtime["templateSha256"], "REVIEW11_TEMPLATE_CHANGED")
    services = json.loads(template_raw)["compose"]["services"]
    require(
        services["api"]["image"] == expected["apiImage"]
        and services["agent"]["image"] == expected["agentImage"],
        "REVIEW11_TEMPLATE_IMAGES",
    )
    # Deliberately skip identity/domain configuration and environment files.
    names = {
        "runtime/linux-runtime-template.json",
        "runtime/linux-runtime.py",
        "runtime/linux-start.py",
    }
    names.update(
        "release/" + expected["deploymentId"] + "/" + n
        for n in ("remote-edge.mjs", "api-start.mjs", "agent-start.py")
    )
    web_raw = safe_read(root, "management-web/management-web-manifest.json")
    require(
        sha(web_raw) == expected["servedWebManifestSha256"],
        "REVIEW11_WEB_MANIFEST_CHANGED",
    )
    web = json.loads(web_raw)
    require(
        web["format"] == "ido-management-web-v1" and web["basePath"] == "/manage/",
        "REVIEW11_WEB_FORMAT",
    )
    require(
        web.get("sourceCommits") == expected["webSourceCommits"]
        and web.get("sourceManifestSha256") == expected["webSourceManifestSha256"],
        "REVIEW11_WEB_SOURCE_CHANGED",
    )
    require(
        isinstance(web["files"], list) and 0 < len(web["files"]) <= 200,
        "REVIEW11_WEB_FILE_SET",
    )
    seen = set()
    for entry in web["files"]:
        name = "management-web/" + entry["path"]
        require(name not in seen, "REVIEW11_WEB_DUPLICATE")
        seen.add(name)
        content = safe_read(root, name)
        require(
            len(content) == entry["bytes"] and sha(content) == entry["sha256"],
            "REVIEW11_WEB_FILE_CHANGED",
        )
    names |= seen | {"management-web/management-web-manifest.json"}
    for name in sorted(names):
        content = safe_read(root, name)
        require(
            manifest["files"].get(name) == {"bytes": len(content), "sha256": sha(content)},
            "REVIEW11_PUBLIC_FILE_CHANGED",
        )
    return services, dict(
        directory=runtime["directory"],
        manifestSha256=sha(raw),
        templateSha256=sha(template_raw),
        servedWebManifestSha256=sha(web_raw),
        verifiedPublicFiles=len(names),
        verifiedWebFiles=len(seen),
        allRuntimeFilesVerified=False,
        credentialFilesRead=False,
        rawRuntimeConfigurationEmitted=False,
    )


INSPECT_FORMAT = (
    '{"id":{{json .ID}},"image":{{json .Image}},"running":{{json .State.Running}},'
    '"restarting":{{json .State.Restarting}},"startedAt":{{json .State.StartedAt}},'
    '"health":{{if .State.Health}}{{json .State.Health.Status}}{{else}}null{{end}},'
    '"deployment":{{json (index .Config.Labels "io.ido.mobile-candidate-deployment")}},'
    '"role":{{json (index .Config.Labels "io.ido.mobile-candidate-role")}},'
    '"mounts":{{json .Mounts}}}'
)


def inspect_role(role, expected, service, run=command):
    name = "ido-mobile-candidate-v1-" + expected["deploymentId"] + "-" + role
    value = json.loads(
        run(DOCKER + ["inspect", "--type", "container", "--format", INSPECT_FORMAT, name])
    )
    require(
        value["running"] is True
        and value["restarting"] is False
        and value["image"] == service["image"]
        and value["deployment"] == expected["deploymentId"]
        and value["role"] == role
        and value["health"] in (None, "healthy"),
        "REVIEW11_LIVE_SERVICE_CHANGED",
    )
    if "healthcheck" in service:
        require(value["health"] == "healthy", "REVIEW11_LIVE_HEALTH_MISSING")
    mounts = value["mounts"]
    declared_mounts = service.get("volumes", [])
    require(
        all(m.get("type") == "bind" for m in declared_mounts),
        "REVIEW11_UNSUPPORTED_MOUNT",
    )
    require(
        len(mounts) == len(declared_mounts)
        and {m["Destination"] for m in mounts} == {m["target"] for m in declared_mounts},
        "REVIEW11_LIVE_MOUNT_CHANGED",
    )
    for declared in declared_mounts:
        found = [m for m in mounts if m["Destination"] == declared["target"]]
        require(
            len(found) == 1
            and found[0]["Type"] == "bind"
            and found[0]["Source"] == declared["source"]
            and found[0]["RW"] is (not declared.get("read_only", False)),
            "REVIEW11_LIVE_MOUNT_CHANGED",
        )
    # No environment or secret mount contents are inspected.
    # Keep restart identity for the final recheck.
    return {
        k: value[k]
        for k in (
            "id",
            "image",
            "running",
            "restarting",
            "startedAt",
            "health",
            "deployment",
            "role",
        )
    }


def offline(image, entrypoint, args, run=command):
    require(re.fullmatch(r"sha256:[a-f0-9]{64}", image) is not None, "REVIEW11_IMAGE_PIN")
    return json.loads(
        run(
            DOCKER
            + [
                "run",
                "--rm",
                "--pull=never",
                "--network=none",
                "--read-only",
                "--cap-drop=ALL",
                "--security-opt=no-new-privileges",
                "--user=1000:1000",
                "--memory=512m",
                "--pids-limit=128",
                "--entrypoint=" + entrypoint,
                image,
                *args,
            ],
            timeout=180,
        )
    )


def properties(unit, names, run=command):
    raw = run(
        [
            "/usr/bin/systemctl",
            "show",
            unit,
            "--no-pager",
            "--property=" + ",".join(names),
        ]
    )
    value = dict(row.split("=", 1) for row in raw.decode().strip().splitlines())
    require(set(value) == set(names), "REVIEW11_UNIT_PROPERTIES")
    return value


MAINTENANCE_PATH = (
    "/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867/"
    "creation-review10-switch-20261020-v1/maintenance.py"
)
REPAIR_SOURCE = "39b09227d344c52cfb43e08d7da7980337dfce3c"
SERVICE_NUMBERS = (
    "MainPID",
    "ExecMainPID",
    "ExecMainCode",
    "ExecMainStatus",
    "ExecMainStartTimestampMonotonic",
)


def maintenance(expected, path=None):
    """Read only the pinned public maintenance source; path override is for offline tests."""
    pin = expected["retentionMaintenance"]
    require(
        pin["path"] == MAINTENANCE_PATH
        and pin["sourceCommit"] == expected["repairController"] == REPAIR_SOURCE
        and type(pin["bytes"]) is int
        and 0 < pin["bytes"] < 2_000_000,
        "REVIEW11_MAINTENANCE_PIN",
    )
    path = Path(path or MAINTENANCE_PATH)
    require(
        stat.S_IMODE(path.parent.parent.lstat().st_mode) == 0o700,
        "REVIEW11_MAINTENANCE_PRIVATE_MODE",
    )
    for parent in path.parents:
        info = parent.lstat()
        require(
            stat.S_ISDIR(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022,
            "REVIEW11_MAINTENANCE_PARENT",
        )
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    with os.fdopen(fd, "rb") as stream:
        before = os.fstat(stream.fileno())
        require(
            stat.S_ISREG(before.st_mode)
            and before.st_uid == 0
            and before.st_nlink == 1
            and stat.S_IMODE(before.st_mode) == 0o400
            and before.st_size == pin["bytes"],
            "REVIEW11_MAINTENANCE_FILE",
        )
        raw = stream.read(pin["bytes"] + 1)

        def identity(info):
            return (
                info.st_dev,
                info.st_ino,
                info.st_mode,
                info.st_uid,
                info.st_gid,
                info.st_nlink,
                info.st_size,
                info.st_mtime_ns,
                info.st_ctime_ns,
            )

        require(
            identity(before) == identity(os.fstat(stream.fileno())) == identity(path.lstat())
            and len(raw) == pin["bytes"]
            and sha(raw) == pin["sha256"],
            "REVIEW11_MAINTENANCE_CHANGED",
        )
    return dict(pin)


def retention(expected, run=command, unit_reader=safe_read, maintenance_reader=maintenance):
    name = expected["retentionUnit"]
    common = ["LoadState", "FragmentPath", "DropInPaths", "NeedDaemonReload"]
    service_names = common + ["ActiveState", "Result", *SERVICE_NUMBERS]
    timer = properties(name + ".timer", common + ["UnitFileState", "ActiveState"], run)
    service = properties(name + ".service", service_names, run)
    for kind, value in (("timer", timer), ("service", service)):
        require(
            value["LoadState"] == "loaded"
            and value["DropInPaths"] == ""
            and value["NeedDaemonReload"] == "no"
            and value["FragmentPath"] == "/etc/systemd/system/" + name + "." + kind,
            "REVIEW11_RETENTION_UNIT_CHANGED",
        )
    require(
        timer["UnitFileState"] == "enabled" and timer["ActiveState"] == "active",
        "REVIEW11_RETENTION_TIMER_INACTIVE",
    )
    for kind, pin in expected["retentionFiles"].items():
        content = unit_reader("/etc/systemd/system", name + "." + kind)
        require(
            len(content) == pin["bytes"] and sha(content) == pin["sha256"],
            "REVIEW11_RETENTION_CONTENT_CHANGED",
        )
    source = maintenance_reader(expected)
    require(
        all(
            service[k].isascii() and service[k].isdigit() and len(service[k]) <= 20
            for k in SERVICE_NUMBERS
        ),
        "REVIEW11_RETENTION_EXECUTION_FIELDS",
    )
    execution = {k: int(service[k]) for k in SERVICE_NUMBERS}
    execution["ActiveState"] = (
        service["ActiveState"]
        if service["ActiveState"] in ("inactive", "failed", "active", "activating", "deactivating")
        else "unknown"
    )
    execution["Result"] = (
        service["Result"]
        if service["Result"]
        in (
            "success",
            "exit-code",
            "timeout",
            "signal",
            "core-dump",
            "resources",
            "start-limit-hit",
            "oom-kill",
        )
        else "unknown"
    )
    observation = {"status": "not-observed-in-bounded-journal"}
    bound = []
    try:
        journal = run(
            [
                "/usr/bin/journalctl",
                "--boot",
                "--unit=" + name + ".service",
                "--lines=100",
                "--output=json",
                "--no-pager",
            ]
        )
        require(
            len(journal) <= 2_000_000 and len(journal.splitlines()) <= 100,
            "REVIEW11_RETENTION_JOURNAL_LIMIT",
        )
    except ValueError:
        journal = b""
        observation["status"] = "bounded-journal-unavailable"
    fields = ("pruned", "viewingHistoryPruned", "retentionDays", "viewingHistoryRetentionDays")
    for line in journal.splitlines():
        try:
            event = json.loads(line)
            stamp = event.get("__MONOTONIC_TIMESTAMP")
            if not (
                isinstance(stamp, str)
                and stamp.isascii()
                and stamp.isdigit()
                and len(stamp) <= 20
                and execution["ExecMainPID"] > 0
                and execution["ExecMainStartTimestampMonotonic"] > 0
                and int(stamp) >= execution["ExecMainStartTimestampMonotonic"]
                and event.get("_PID") == str(execution["ExecMainPID"])
                and event.get("_SYSTEMD_UNIT") == name + ".service"
            ):
                continue
            payload = json.loads(event.get("MESSAGE", ""))
            if payload.get("status") not in (
                "creation-review10-retention-complete",
                "creation-review10-retention-skipped-maintenance-busy",
                "creation-review10-switch-failed",
            ):
                continue
            valid = (
                payload.get("status") == "creation-review10-retention-complete"
                and set(payload) == {"status", "controllerCommit", *fields}
                and payload["controllerCommit"] == REPAIR_SOURCE
                and all(type(payload[k]) is int and payload[k] >= 0 for k in fields)
                and payload["retentionDays"] == 30
                and payload["viewingHistoryRetentionDays"] == 90
            )
            bound.append(
                dict(
                    status="observed-current-execution",
                    **{k: payload[k] for k in fields},
                    controllerCommit=REPAIR_SOURCE,
                    execMainPID=execution["ExecMainPID"],
                    journalMonotonicMicros=int(stamp),
                    execMainStartMonotonicMicros=execution["ExecMainStartTimestampMonotonic"],
                )
                if valid
                else None
            )
        except (ValueError, TypeError, AttributeError):
            continue  # Arbitrary journal messages are neither evidence nor public output.
    after = properties(name + ".service", service_names, run)
    require(all(after[k] == service[k] for k in common), "REVIEW11_RETENTION_UNIT_DRIFT")
    require(
        properties(name + ".timer", common + ["UnitFileState", "ActiveState"], run) == timer,
        "REVIEW11_RETENTION_TIMER_DRIFT",
    )
    for kind, pin in expected["retentionFiles"].items():
        content = unit_reader("/etc/systemd/system", name + "." + kind)
        require(
            len(content) == pin["bytes"] and sha(content) == pin["sha256"],
            "REVIEW11_RETENTION_CONTENT_CHANGED",
        )
    stable = after == service
    observed = (
        stable
        and execution["ActiveState"] == "inactive"
        and execution["MainPID"] == 0
        and execution["Result"] == "success"
        and execution["ExecMainCode"] == 1
        and execution["ExecMainStatus"] == 0
        and len(bound) == 1
        and bound[0] is not None
    )
    if observed:
        observation = bound[0]
    elif not stable:
        observation["status"] = "execution-changed-during-observation"
    return dict(
        timerActive=True,
        unit=name,
        unitScheduleAndEntryVerified=True,
        maintenanceScriptContentVerified=True,
        maintenance=source,
        execution=execution,
        lastPrune=observation,
        currentExecutionObserved=observed,
        naturalTimerExecutionVerified=False,
        manualAcceptancePerformed=False,
        futureTimerReliabilityVerified=False,
    )


def collect(
    expected,
    engine_probe,
    run=command,
    runtime_reader=public_runtime,
    unit_reader=safe_read,
    maintenance_reader=maintenance,
):
    require(
        isinstance(expected, dict) and isinstance(engine_probe, str),
        "REVIEW11_UNSEALED_PROBE",
    )
    services, public = runtime_reader(expected)
    roles = {
        role: inspect_role(role, expected, services[role], run) for role in ("api", "agent", "edge")
    }
    api = offline(
        expected["apiImage"],
        "node",
        ["/app/verify-review10-release-image.mjs", expected["apiSourceManifestSha256"]],
        run,
    )
    require(api == expected["apiProof"], "REVIEW11_API_PARENT_PROOF_CHANGED")
    agent = offline(
        expected["agentImage"],
        "python",
        ["-I", "-B", "/app/verify-creation-review9-agent.py", "successor"],
        run,
    )
    require(agent == expected["agentProof"], "REVIEW11_AGENT_PARENT_PROOF_CHANGED")
    detail = offline(expected["agentImage"], "python", ["-I", "-B", "-c", engine_probe], run)
    require(
        isinstance(detail, dict)
        and set(detail)
        == {
            "status",
            "sourceCommit",
            "parentSourceCommit",
            "files",
            "replacedFiles",
            "addedFilesAbsent",
            "dependencyVersions",
            "paidCalls",
            "databaseWrites",
        },
        "REVIEW11_AGENT_PROJECTION",
    )
    versions = detail["dependencyVersions"]
    require(
        isinstance(versions, dict)
        and set(versions) == {"python", "Pillow", "pydantic"}
        and all(
            isinstance(v, str)
            and re.fullmatch(r"[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}", v) is not None
            for v in versions.values()
        ),
        "REVIEW11_AGENT_PROJECTION",
    )
    require(
        detail["status"] == "creation-review11-engine-parent-ready"
        and detail["sourceCommit"] == expected["candidateCommit"]
        and detail["parentSourceCommit"] == expected["agentSourceCommit"]
        and detail["files"] == 7
        and detail["replacedFiles"] == 6
        and detail["addedFilesAbsent"] == 1
        and detail["paidCalls"] == 0
        and detail["databaseWrites"] == 0,
        "REVIEW11_AGENT_FILES_UNCONFIRMED",
    )
    timer = retention(expected, run, unit_reader, maintenance_reader)
    require(runtime_reader(expected)[1] == public, "REVIEW11_RUNTIME_DRIFT")
    require(
        {role: inspect_role(role, expected, services[role], run) for role in roles} == roles,
        "REVIEW11_CONTAINER_DRIFT",
    )
    require(maintenance_reader(expected) == timer["maintenance"], "REVIEW11_MAINTENANCE_DRIFT")
    observed = timer["currentExecutionObserved"]
    return dict(
        format="ido-review11-parent-baseline-v2",
        status="creation-review11-parent-baseline-" + ("confirmed" if observed else "partial"),
        runtimeAndCodeVerified=True,
        baselineScope="runtime-code-and-current-retention-execution"
        if observed
        else "runtime-and-code-only",
        releaseController=expected["releaseController"],
        repairController=expected["repairController"],
        collectedAt=datetime.now(timezone.utc).isoformat(),
        candidateCommit=expected["candidateCommit"],
        runtime=public,
        images={
            role: {k: row[k] for k in ("image", "running", "health")} for role, row in roles.items()
        },
        apiParentProofMatched=True,
        agentParentProofMatched=True,
        engineParent=detail,
        retention=timer,
        rolloutReady=False,
        notChecked=[
            "database identity/catalog/rollback-compatible data",
            "admission and idle work",
            "TLS and backup/restore rehearsal",
            "new images and web bundle",
            "authenticated checkout and real model output",
            "independent manual acceptance and natural/future timer execution",
            *([] if observed else ["current retention execution"]),
        ],
        servicesChanged=False,
        databaseWrites=0,
        paidCalls=0,
        mobileBuilds=0,
        imagesBuilt=0,
    )


def main():
    try:
        require(
            sys.platform == "linux"
            and os.geteuid() == 0
            and socket.gethostname().split(".")[0] == "ido-staging-app-01",
            "REVIEW11_WRONG_HOST",
        )
        print(
            json.dumps(
                collect(EXPECTED, ENGINE_PROBE), ensure_ascii=False, sort_keys=True, indent=2
            )
        )
        return 0
    except Exception as error:
        code = str(error) if isinstance(error, ValueError) else ""
        if re.fullmatch(r"REVIEW11_[A-Z0-9_]{1,80}", code) is None:
            code = "REVIEW11_BASELINE_COLLECTION_FAILED"
        print(
            json.dumps(
                dict(
                    status="creation-review11-parent-baseline-refused",
                    code=code,
                    rolloutReady=False,
                    servicesChanged=False,
                    databaseWrites=0,
                    paidCalls=0,
                    mobileBuilds=0,
                )
            )
        )
        return 1


if __name__ == "__main__":
    sys.exit(main())
