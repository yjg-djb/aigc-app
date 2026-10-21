"""Diagnose one execution of the pinned read-only baseline; never emit subprocess output."""

import ast
import hashlib
import io
import json
import os
import re
import socket
import stat
import subprocess
import sys
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from types import SimpleNamespace

UPLOAD = Path("/home/ecs-user/display-repair-20260923-v1/creation-review11-host-baseline-v2.py")
SIZE = 33459
SHA = "869794f72ed545e39810392cbaefaebd99dbfde748bc82e1d5a408c3b56d0385"
STATUSES = {"creation-review11-parent-baseline-" + x for x in ("confirmed", "partial", "refused")}
BASELINE_FIELDS = set(
    "format status runtimeAndCodeVerified baselineScope releaseController "
    "repairController collectedAt candidateCommit runtime images apiParentProofMatched "
    "agentParentProofMatched engineParent retention rolloutReady notChecked "
    "servicesChanged databaseWrites paidCalls mobileBuilds imagesBuilt".split()
)
EXCEPTIONS = set(
    "PermissionError FileNotFoundError IsADirectoryError NotADirectoryError OSError "
    "ModuleNotFoundError ImportError RuntimeError ValueError TypeError KeyError "
    "MemoryError TimeoutExpired CalledProcessError SyntaxError AssertionError "
    "JSONDecodeError UnicodeDecodeError".split()
)
# Exact codes from the reviewed R9/R10 verifiers, including their finite generated variants.
CODES = {
    "MAINLINE_AI_" + x
    for x in "MANIFEST_CHANGED MANIFEST_SCOPE SOURCE_LINK SOURCE_TYPE "
    "SOURCE_PATH SOURCE_CHANGED SOURCE_MEMBERSHIP CHECKOUT_REGRESSION MATERIAL_REGRESSION "
    "RECOMMENDATION_REGRESSION DOMAIN_RULES SCHEMA_CHANGED CANDIDATE_CHAIN_CHANGED "
    "RECEIPT_RULES CANDIDATE_ENTRY IMAGE_VALIDATION_GATE MANUFACTURING_BOUNDARY "
    "MANUFACTURING_WIRING ALERT_CHANNEL".split()
}
CODES |= set(
    "COMPOSITION_ZONE_CONTRACT COMPOSITION_DECISION COMPOSITION_WIRING PHOTOS_ADDRESSING "
    "PHOTOS_WIRING".split()
)
CODES |= {
    "REVIEW_" + x
    for x in "ARTWORK_STYLE DARK_MOTIF_GROUND AI_READINESS_GATES AI_PASS_CAUSES "
    "DESIGNER_POSITION DESIGNER_LIMITS MODEL_CARDS MODEL_CARD_EDGE DESIGN_STYLES STYLE_COLOURS "
    "DEVIATION_DELIVERY TEXT_TYPESET DESIGN_DIRECTIONS VIEWING_HISTORY API_VERIFY_FAILED".split()
}
CODES |= {
    "CREATION_REVIEW9_" + x
    for x in "AGENT_FILE_TYPE DARK_SUBJECT_CUT CLEAN_GROUND "
    "REDRAW_VARIANT FEEDBACK LABEL LABEL_PLACED THREADS THREADS_SLOW PIXELS_ON_LOOP "
    "RENDER_ORDER RENDER_SIZE INTERRUPTED CARD_THUMBNAIL DEVIATION DEVIATION_BLOCKS "
    "DEVIATION_WIRING TYPESET TYPESET_GLYPHS TEXT_CONTRACT AGENT_UNSEALED AGENT_MODE "
    "AGENT_PATH AGENT_PARENT_CHANGED AGENT_OVERLAY_CHANGED SMOKE AGENT_ARGUMENTS "
    "ON_LOOP_PIXELS ON_LOOP_PLACE_ARTWORK ON_LOOP_ENGRAVE_BAND ON_LOOP_ENGRAVE_PLATE "
    "ON_LOOP_RENDER_REFERENCE ON_LOOP_MERGE ON_LOOP_APPLY_MARK ON_LOOP_ENCODE_WITHIN "
    "FONT_INTER FONT_OSWALD FONT_BEBAS_NEUE FONT_SMILEY_SANS".split()
}


def need(ok, code):
    if not ok:
        raise ValueError(code)


def read_upload(path=UPLOAD):
    for parent in path.parents:
        need(stat.S_ISDIR(parent.lstat().st_mode), "DIAGNOSTIC_UPLOAD_PARENT")
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    with os.fdopen(fd, "rb") as stream:
        before = os.fstat(stream.fileno())
        need(
            stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and before.st_size == SIZE,
            "DIAGNOSTIC_UPLOAD_FILE",
        )
        raw = stream.read(SIZE + 1)

        def identity(s):
            return (
                s.st_dev,
                s.st_ino,
                s.st_mode,
                s.st_uid,
                s.st_gid,
                s.st_nlink,
                s.st_size,
                s.st_mtime_ns,
                s.st_ctime_ns,
            )

        need(
            identity(before) == identity(os.fstat(stream.fileno())) == identity(path.lstat())
            and len(raw) == SIZE
            and hashlib.sha256(raw).hexdigest() == SHA,
            "DIAGNOSTIC_UPLOAD_CHANGED",
        )
    return raw


def command_phases(ns):
    expected, docker = ns["EXPECTED"], ns["DOCKER"]
    commands = {}
    for role in ("api", "agent", "edge"):
        args = docker + [
            "inspect",
            "--type",
            "container",
            "--format",
            ns["INSPECT_FORMAT"],
            "ido-mobile-candidate-v1-" + expected["deploymentId"] + "-" + role,
        ]
        commands[tuple(args)] = "docker-inspect-" + role
    prefix = docker + [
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
    ]
    for phase, image, entry, tail in (
        (
            "api-parent-proof",
            expected["apiImage"],
            "node",
            ["/app/verify-review10-release-image.mjs", expected["apiSourceManifestSha256"]],
        ),
        (
            "agent-parent-proof",
            expected["agentImage"],
            "python",
            ["-I", "-B", "/app/verify-creation-review9-agent.py", "successor"],
        ),
        (
            "engine-file-proof",
            expected["agentImage"],
            "python",
            ["-I", "-B", "-c", ns["ENGINE_PROBE"]],
        ),
    ):
        commands[tuple(prefix + ["--entrypoint=" + entry, image, *tail])] = phase
    name = expected["retentionUnit"]
    common = ["LoadState", "FragmentPath", "DropInPaths", "NeedDaemonReload"]
    for kind, extra in (
        ("timer", ["UnitFileState", "ActiveState"]),
        ("service", ["ActiveState", "Result", *ns["SERVICE_NUMBERS"]]),
    ):
        commands[
            (
                "/usr/bin/systemctl",
                "show",
                name + "." + kind,
                "--no-pager",
                "--property=" + ",".join(common + extra),
            )
        ] = "retention-" + kind + "-state"
    commands[
        (
            "/usr/bin/journalctl",
            "--boot",
            "--unit=" + name + ".service",
            "--lines=100",
            "--output=json",
            "--no-pager",
        )
    ] = "retention-journal"
    return commands


def literals(source):
    return {
        n.value
        for n in ast.walk(ast.parse(source))
        if isinstance(n, ast.Constant)
        and isinstance(n.value, str)
        and re.fullmatch(r"(?:REVIEW11|CREATION_REVIEW11_AGENT)_[A-Z0-9_]{1,80}", n.value)
    }


def error_details(result, allowed):
    codes, classes = set(), set()
    for raw in (result.stdout, result.stderr):
        text = raw[:65536].decode("utf-8", "replace") if isinstance(raw, bytes) else ""
        for line in text.splitlines():
            item = line.strip()
            if item in allowed:
                codes.add(item)
            try:
                payload = json.loads(item)
                if isinstance(payload, dict) and payload.get("code") in allowed:
                    codes.add(payload["code"])
            except (ValueError, TypeError):
                pass
            label = item.split(":", 1)[0]
            if label in EXCEPTIONS:
                classes.add(label)
        for phrase, code in (
            ("Cannot connect to the Docker daemon", "DOCKER_DAEMON_UNAVAILABLE"),
            ("No such image:", "DOCKER_IMAGE_MISSING"),
            ("permission denied", "COMMAND_PERMISSION_DENIED"),
        ):
            if phrase in text:
                codes.add(code)
    return sorted(codes)[:16], sorted(classes)[:4]


def diagnose(raw, runner=subprocess.run):
    receipt = dict(
        diagnosticFormat="ido-parent-command-diagnostic-v1",
        probeSha256=SHA,
        probeBytes=SIZE,
        scope="parent-command-diagnostic",
        rolloutReady=False,
        automaticRetry=False,
        baselineReceiptEmitted=False,
        failedPhase=None,
        errorCodes=[],
        exceptionClass=None,
        baselineStatus="not-observed",
        commandsObserved=0,
    )
    ns = {"__name__": "sealed_parent_diagnostic"}
    output = io.StringIO()
    with redirect_stdout(output), redirect_stderr(io.StringIO()):
        exec(compile(raw, "pinned-parent-probe", "exec"), ns)
        phases = command_phases(ns)
        allowed = CODES | literals(raw) | literals(ns["ENGINE_PROBE"])

        def trace(args, **kwargs):
            phase = phases.get(tuple(args)) if isinstance(args, (list, tuple)) else None
            if phase is None:
                receipt.update(
                    failedPhase="unknown-command", errorCodes=["DIAGNOSTIC_ARGV_REFUSED"]
                )
                raise ValueError("DIAGNOSTIC_ARGV_REFUSED")
            receipt["commandsObserved"] += 1
            try:
                result = runner(
                    args, **kwargs
                )  # Preserve all sealed arguments and isolation flags.
            except Exception as error:
                receipt.update(
                    failedPhase=phase,
                    exceptionClass=type(error).__name__
                    if type(error).__name__ in EXCEPTIONS
                    else "UnclassifiedException",
                )
                raise
            if result.returncode != 0:
                codes, classes = error_details(result, allowed)
                receipt.update(
                    failedPhase=phase,
                    returnCode=result.returncode,
                    errorCodes=codes,
                    exceptionClass=classes[0] if classes else None,
                )
            return result

        ns["subprocess"] = SimpleNamespace(run=trace, TimeoutExpired=subprocess.TimeoutExpired)
        receipt["baselineMainReturnCode"] = ns["main"]()
    try:
        baseline = json.loads(output.getvalue())
        if baseline.get("status") in STATUSES:
            receipt["baselineStatus"] = baseline["status"]
        if baseline.get("code") in allowed:
            receipt["baselineCode"] = baseline["code"]
        if (
            receipt["baselineMainReturnCode"] == 0
            and baseline.get("format") == "ido-review11-parent-baseline-v2"
            and baseline.get("status") in STATUSES - {"creation-review11-parent-baseline-refused"}
            and set(baseline) == BASELINE_FIELDS
            and baseline.get("rolloutReady") is False
        ):
            receipt.update(baselineReceipt=baseline, baselineReceiptEmitted=True)
        elif (
            receipt["baselineMainReturnCode"] == 1
            and baseline.get("status") == "creation-review11-parent-baseline-refused"
            and baseline.get("code") in allowed
        ):
            receipt["baselineReceipt"] = {
                "status": baseline["status"],
                "rolloutReady": False,
                "code": receipt.get("baselineCode", "DIAGNOSTIC_BASELINE_OUTPUT_UNRECOGNIZED"),
            }
            receipt["baselineReceiptEmitted"] = True
    except (ValueError, TypeError, AttributeError):
        receipt["baselineCode"] = "DIAGNOSTIC_BASELINE_OUTPUT_UNRECOGNIZED"
    if not receipt["baselineReceiptEmitted"]:
        receipt["baselineCode"] = "DIAGNOSTIC_BASELINE_OUTPUT_UNRECOGNIZED"
    return receipt


def main():
    try:
        need(
            sys.platform == "linux"
            and os.geteuid() == 0
            and socket.gethostname().split(".")[0] == "ido-staging-app-01",
            "DIAGNOSTIC_WRONG_HOST",
        )
        receipt = diagnose(read_upload())
    except Exception as error:
        code = (
            str(error)
            if str(error)
            in {
                "DIAGNOSTIC_WRONG_HOST",
                "DIAGNOSTIC_UPLOAD_PARENT",
                "DIAGNOSTIC_UPLOAD_FILE",
                "DIAGNOSTIC_UPLOAD_CHANGED",
            }
            else "DIAGNOSTIC_UNAVAILABLE"
        )
        receipt = dict(
            diagnosticFormat="ido-parent-command-diagnostic-v1",
            probeSha256=SHA,
            probeBytes=SIZE,
            scope="parent-command-diagnostic",
            errorCodes=[code],
            rolloutReady=False,
            automaticRetry=False,
            baselineReceiptEmitted=False,
            exceptionClass=type(error).__name__
            if type(error).__name__ in EXCEPTIONS
            else "UnclassifiedException",
        )
    print(json.dumps(receipt, sort_keys=True, indent=2))
    return (
        0 if receipt.get("baselineMainReturnCode") == 0 and receipt["baselineReceiptEmitted"] else 1
    )


if __name__ == "__main__":
    sys.exit(main())
