"""Fixed candidate private-object audit. No restart, restore, migration or model call."""
import hashlib
import json
import os
import re
import socket
import stat
import subprocess
import types
from pathlib import Path

# __READONLY_BASE__
base = types.SimpleNamespace(**globals())
SQL = "__AUDIT_SQL__"
NODE_SOURCE = "__NODE_SOURCE__"
SOURCE_PINS = "__SOURCE_PINS__"
require = base.require


def unique(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "AUDIT_DUPLICATE_KEY")
        result[key] = value
    return result


def file_identity(item):
    return (item.st_dev, item.st_ino, item.st_mode, item.st_uid, item.st_gid, item.st_nlink,
            item.st_size, item.st_mtime_ns, item.st_ctime_ns)


def storage_credentials():
    # Same encrypted deployment credential used by the live API. Only its OSS
    # pair is forwarded over stdin; no database password or AI key is forwarded.
    path = Path("/etc/ido-mobile-candidate-v1/ai.cred")
    require(not any(p.is_symlink() for p in [path, *path.parents]), "AUDIT_CREDENTIAL_LINK")
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        info = os.fstat(fd)
        require(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and info.st_nlink == 1
                and stat.S_IMODE(info.st_mode) == 0o400 and 0 < info.st_size <= 16384,
                "AUDIT_CREDENTIAL_METADATA")
        encrypted = os.read(fd, 16385)
        require(len(encrypted) == info.st_size and file_identity(os.fstat(fd)) == file_identity(info)
                == file_identity(os.stat(path, follow_symlinks=False)), "AUDIT_CREDENTIAL_CHANGED")
    finally:
        os.close(fd)
    result = subprocess.run(["/usr/bin/systemd-creds", "decrypt", "--name=ai", "--newline=no", "-", "-"],
                            input=encrypted, capture_output=True, check=False, timeout=20, env=base.ENV)
    require(result.returncode == 0 and 0 < len(result.stdout) <= 4096, "AUDIT_CREDENTIAL_UNAVAILABLE")
    raw = bytearray(result.stdout)
    result.stdout = b""
    try:
        value = json.loads(raw, object_pairs_hook=unique)
        require(value["executionId"] == base.ID and value["format"] == "ido-ai-credentials-v1", "AUDIT_CREDENTIAL_BINDING")
        source = value["secrets"]
        access, secret = source["ALIYUN_ACCESS_KEY_ID"], source["ALIYUN_SECRET_ACCESS_KEY"]
        require(isinstance(access, str) and re.fullmatch(r"LTAI[A-Za-z0-9]{4,124}", access)
                and isinstance(secret, str) and re.fullmatch(r"[A-Za-z0-9]{16,256}", secret), "AUDIT_CREDENTIAL_INVALID")
        return {"accessKeyId": access, "secretAccessKey": secret}
    finally:
        raw[:] = b"\0" * len(raw)


def object_audit(container, snapshot):
    credentials = storage_credentials()
    data = json.dumps({**snapshot, "credentials": credentials}, separators=(",", ":"))
    try:
        # Source and pins are public. Private rows and credential values only go to stdin.
        source = NODE_SOURCE + "\nawait main(" + json.dumps(SOURCE_PINS) + ");\n"
        result = subprocess.run(
            ["/usr/bin/docker", "--host", "unix:///var/run/docker.sock", "exec", "-i", container,
             "node", "--experimental-strip-types", "--input-type=module", "-e", source],
            input=data, text=True, encoding="utf-8", capture_output=True, check=False, timeout=115, env=base.ENV)
        require(len(result.stdout.encode("utf-8")) <= 32768, "AUDIT_OBJECT_READ_UNVERIFIED")
        if result.returncode:
            try:
                failure = json.loads(result.stdout)
                known = {"AUDIT_SOURCE_LINK", "AUDIT_SOURCE_CHANGED", "AUDIT_INPUT_LIMIT", "AUDIT_INPUT_INVALID",
                         "AUDIT_TARGET_CHANGED", "AUDIT_STORAGE_CHANGED", "AUDIT_WORK_LIMIT", "AUDIT_READ_SCOPE",
                         "AUDIT_UNVERIFIED"}
                if failure.get("status") == "saved_work_object_audit_failed" and failure.get("code") in known:
                    raise ValueError(failure["code"])
            except json.JSONDecodeError:
                pass
            raise ValueError("AUDIT_OBJECT_READ_UNVERIFIED")
        report = json.loads(result.stdout)
        require(report.get("status") == "saved_work_object_audit", "AUDIT_REPORT_INVALID")
        return report
    finally:
        credentials.clear()
        data = ""


def main():
    stage = "host"
    try:
        require(os.geteuid() == 0 and socket.gethostname().split(".")[0] == "ido-staging-app-01", "WRONG_HOST")
        stage = "runtime"
        base.manifest()
        before = base.inspect()
        container = before["app-db"]["id"]
        stage = "identity"
        require(base.query(container, base.IDENTITY_SQL) == base.EXPECTED_IDENTITY, "DATABASE_IDENTITY_CHANGED")
        stage = "records"
        snapshot = base.query(container, SQL)
        require(snapshot["transactionReadOnly"] == "on" and type(snapshot["count"]) is int
                and 0 <= snapshot["count"] <= 20 and len(snapshot["rows"]) == snapshot["count"], "AUDIT_WORK_LIMIT")
        # This progress line contains no records or secrets.
        print("IDO_SAVED_WORK_AUDIT_READING count=" + str(snapshot["count"]), flush=True)
        stage = "objects"
        report = object_audit(before["api"]["id"], snapshot)
        stage = "recheck"
        again = base.query(container, SQL)
        require(again["transactionReadOnly"] == "on" and again["count"] == snapshot["count"]
                and again["rows"] == snapshot["rows"], "AUDIT_RECORDS_CHANGED")
        require(base.query(container, base.IDENTITY_SQL) == base.EXPECTED_IDENTITY, "DATABASE_IDENTITY_CHANGED")
        require(base.inspect() == before, "RUNTIME_CHANGED")
        base.manifest()
        require(len(report["works"]) == snapshot["count"], "AUDIT_REPORT_COUNT")
        refs = [hashlib.md5(row["generation_id"].encode("ascii")).hexdigest()[:12] for row in snapshot["rows"]]
        require([row["ref"] for row in report["works"]] == refs, "AUDIT_REPORT_BINDING")
        print("IDO_SAVED_WORK_AUDIT_OK")
        print(json.dumps({"checkedAt": snapshot["checkedAt"], "recheckedAt": again["checkedAt"],
                          "summary": report["summary"], "lifecycle": report["lifecycle"],
                          "lifecycleAfter": report["lifecycleAfter"], "lifecycleStable": report["lifecycleStable"],
                          "lifecycleReadyForRetention": report["lifecycleReadyForRetention"]}, separators=(",", ":")))
        for row in report["works"]:
            print("WORK " + json.dumps(row, separators=(",", ":")))
        print("databaseWrites=0 objectWrites=0 servicesRestarted=0 paidAiCalls=0 mobileBuilds=0")
        return 0
    except (ValueError, OSError, KeyError, TypeError, subprocess.SubprocessError) as error:
        code = str(error) if isinstance(error, ValueError) and re.fullmatch("[A-Z0-9_]{1,96}", str(error)) else type(error).__name__
        print(json.dumps({"status": "IDO_SAVED_WORK_AUDIT_FAILED", "stage": stage, "code": code}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
