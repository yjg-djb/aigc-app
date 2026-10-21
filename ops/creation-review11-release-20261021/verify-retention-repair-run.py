"""One manual retention-service acceptance run. No retries, timer changes or release approval."""
import hashlib
import json
import os
import re
import socket
import stat
import subprocess
import sys
import time
from pathlib import Path

NAME = "ido-creation-review10-retention-34bcd68236c945dcaa6c181b1d505867"
ROOT = Path("/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867")
TARGET = ROOT / "creation-review10-switch-20261020-v1/maintenance.py"
UNITS = Path("/etc/systemd/system")
SOURCE = "39b09227d344c52cfb43e08d7da7980337dfce3c"
PINS = {"maintenance": "c13bd118a90cdd809a5b602c22899931608e474d454fe6776004237b5185b8c2",
        "service": "c06699056c392fd6ac67f23e24996a870571b5292adaa8f738e9fc6d14f7fbc8",
        "timer": "bc9fa470cd2e668f626bd39d52a986f69b31d0c60744f7c0a06ba6d64812e46a"}
COMPLETE = "creation-review10-retention-complete"
ACTIVE_TIMER = {"ActiveState": "active", "UnitFileState": "enabled"}
FIELDS = ("pruned", "viewingHistoryPruned", "retentionDays", "viewingHistoryRetentionDays")
STATUSES = {COMPLETE, "creation-review10-retention-skipped-maintenance-busy",
            "creation-review10-switch-failed"}
CODES = {"PermissionError", "FileNotFoundError", "FileExistsError", "NotADirectoryError",
         "IsADirectoryError", "OSError", "ValueError", "TypeError", "KeyError", "IndexError",
         "AttributeError", "RuntimeError", "TimeoutError", "TimeoutExpired", "CalledProcessError",
         "JSONDecodeError", "UnicodeDecodeError", "SSLError", "SSLCertVerificationError",
         "ConnectionRefusedError", "ConnectionResetError", "BrokenPipeError", "ModuleNotFoundError",
         "ImportError", "SyntaxError", "NameError"}
NUMBERS = ("MainPID", "ExecMainPID", "ExecMainCode", "ExecMainStatus",
           "ExecMainStartTimestampMonotonic")


class Refused(Exception):
    pass


def need(ok, code):
    if not ok:
        raise Refused(code)


def files():
    need(stat.S_IMODE(ROOT.lstat().st_mode) == 0o700, "PRIVATE_MODE_CHANGED")
    for kind, pin in PINS.items():
        path, mode = (TARGET, 0o400) if kind == "maintenance" else (UNITS / f"{NAME}.{kind}", 0o644)
        for parent in path.parents:
            m = parent.lstat()
            need(stat.S_ISDIR(m.st_mode) and m.st_uid == 0
                 and not m.st_mode & 0o022, "UNSAFE_PARENT")
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
        with os.fdopen(fd, "rb") as stream:
            m = os.fstat(stream.fileno())
            need(stat.S_ISREG(m.st_mode) and m.st_uid == 0 and m.st_nlink == 1
                 and stat.S_IMODE(m.st_mode) == mode and 0 < m.st_size < 2000000, "UNSAFE_FILE")
            raw = stream.read(2000000)
            def signature(s):
                return (s.st_dev, s.st_ino, s.st_mode, s.st_uid, s.st_gid, s.st_nlink,
                        s.st_size, s.st_mtime_ns, s.st_ctime_ns)
            need(len(raw) == m.st_size and signature(m) == signature(os.fstat(stream.fileno()))
                 == signature(path.lstat()) and hashlib.sha256(raw).hexdigest() == pin,
                 "FILE_CHANGED")


def call(args, timeout=20):
    return subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          timeout=timeout, check=False)


def state(kind):
    unit = NAME + "." + kind
    common = "LoadState,FragmentPath,DropInPaths,NeedDaemonReload,ActiveState,"
    props = common + (",".join(NUMBERS) + ",Result" if kind == "service" else "UnitFileState")
    result = call(["/usr/bin/systemctl", "show", unit, "--no-pager", "--property=" + props])
    need(result.returncode == 0 and len(result.stdout) <= 32768, "STATE_UNAVAILABLE")
    rows = result.stdout.decode().splitlines()
    value = dict(row.split("=", 1) for row in rows)
    need(len(value) == len(rows) and set(value) == set(props.split(",")), "STATE_FIELDS")
    need(value["LoadState"] == "loaded" and value["FragmentPath"] == str(UNITS / unit)
         and value["DropInPaths"] == "" and value["NeedDaemonReload"] == "no",
         "UNIT_BINDING_CHANGED")
    active = value["ActiveState"]
    need(active in ("active", "inactive", "failed", "activating", "deactivating"), "STATE_FIELDS")
    if kind == "timer":
        return {"ActiveState": active, "UnitFileState": "enabled"
                if value["UnitFileState"] == "enabled"
                else "not-enabled"}
    need(all(value[k].isascii() and value[k].isdigit() and len(value[k]) <= 20 for k in NUMBERS),
         "STATE_FIELDS")
    return {**{key: int(value[key]) for key in NUMBERS}, "ActiveState": active,
            "Result": value["Result"] if value["Result"] in ("success", "exit-code", "timeout",
                      "signal", "core-dump", "resources", "start-limit-hit", "oom-kill")
                      else "unknown"}


def records(before, pid):
    result = call(["/usr/bin/journalctl", "--boot", "--unit=" + NAME + ".service",
                   "--no-pager", "--output=json", "--lines=100"])
    need(result.returncode == 0 and len(result.stdout) <= 2000000, "JOURNAL_UNAVAILABLE")
    lines = result.stdout.splitlines()
    need(len(lines) <= 100, "JOURNAL_LIMIT")
    safe, complete = [], 0
    for line in lines:
        row = json.loads(line)
        stamp, owner = row.get("__MONOTONIC_TIMESTAMP"), row.get("_PID")
        if not (isinstance(stamp, str) and stamp.isascii() and stamp.isdigit()
                and isinstance(owner, str) and owner == str(pid) and pid > 0
                and int(stamp) >= before and row.get("_SYSTEMD_UNIT") == NAME + ".service"):
            continue
        try:
            value = json.loads(row.get("MESSAGE", ""))
        except (ValueError, TypeError):
            continue
        if not isinstance(value, dict) or value.get("status") not in STATUSES:
            continue
        item = {"status": value["status"]}
        if "code" in value:
            code = value["code"]
            allowed = isinstance(code, str) and (code in CODES or re.fullmatch(
                r"(?:MAINLINE|REVIEW|SESSION|AI_DEPLOY|ONBOARDING_WEB)_[A-Z0-9_]{1,80}", code))
            item["code"] = code if allowed else "UNRECOGNIZED_CODE"
        for key in FIELDS:
            if type(value.get(key)) is int and value[key] >= 0:
                item[key] = value[key]
        if value.get("controllerCommit") == SOURCE:
            item["controllerCommit"] = SOURCE
        valid = (set(value) == {"status", "controllerCommit", *FIELDS}
                 and item.get("retentionDays") == 30
                 and item.get("viewingHistoryRetentionDays") == 90
                 and item.get("controllerCommit") == SOURCE
                 and "pruned" in item and "viewingHistoryPruned" in item)
        complete += int(value["status"] == COMPLETE and valid)
        safe.append(item)
    return safe, complete


def main():
    receipt = dict(manualRunRequested=False, retentionVerified=False, rolloutReady=False,
                   automaticRetry=False, databaseOutcome="unconfirmed", records=[])
    try:
        need(os.geteuid() == 0 and socket.gethostname().split(".")[0] == "ido-staging-app-01",
             "WRONG_HOST")
        files()
        old, timer = state("service"), state("timer")
        need(old["ActiveState"] in ("failed", "inactive") and old["MainPID"] == 0, "SERVICE_BUSY")
        need(timer == ACTIVE_TIMER, "TIMER_NOT_ACTIVE")
        before = time.clock_gettime_ns(time.CLOCK_MONOTONIC) // 1000
        receipt.update(beforeMonotonicUs=before, manualRunRequested=True)
        try:
            receipt["startReturnCode"] = call(["/usr/bin/systemctl", "start", NAME + ".service"],
                                               timeout=150).returncode
        except subprocess.TimeoutExpired:
            receipt["startTimedOut"] = True
        current = state("service")
        receipt["service"] = current
        receipt["records"], complete = records(
            max(before, current["ExecMainStartTimestampMonotonic"]), current["ExecMainPID"]
        )
        receipt["timer"] = state("timer")
        files()
        need(receipt["timer"] == ACTIVE_TIMER, "TIMER_CHANGED")
        receipt["retentionVerified"] = (
            receipt.get("startReturnCode") == 0 and not receipt.get("startTimedOut", False)
            and current["ExecMainStartTimestampMonotonic"] >= before
            and current["ExecMainStartTimestampMonotonic"] > old["ExecMainStartTimestampMonotonic"]
            and current["ActiveState"] == "inactive" and current["MainPID"] == 0
            and current["Result"] == "success" and current["ExecMainCode"] == 1
            and current["ExecMainStatus"] == 0 and len(receipt["records"]) == complete == 1)
        if receipt["retentionVerified"]:
            receipt["databaseOutcome"] = "verified-complete"
    except Exception as error:
        receipt["code"] = str(error) if isinstance(error, Refused) else "OBSERVATION_FAILED"
    print(json.dumps(receipt, sort_keys=True, indent=2))
    return 0 if receipt["retentionVerified"] else 1


if __name__ == "__main__":
    sys.exit(main())
