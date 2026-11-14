"""Fixed-host read-only inventory for planning 0149; never a release approval.

No SSH, Docker exec/run/build, service mutation, DB query, credential read or
host file write. The historical release chain still needs separate authentication.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import stat
import subprocess
import sys
from datetime import datetime, timezone

ID = "34bcd68236c945dcaa6c181b1d505867"
HOST = "ido-staging-app-01"
PREFIX = "ido-mobile-candidate-v1-" + ID + "-"
RUNTIME = Path("/srv/ido-mobile-candidate-v1/creation-display-20261111-v1")
PRIVATE = Path("/var/lib/ido-ai-deployment-" + ID)
COMPLETE = PRIVATE / "creation-display-switch-20261111-v1/complete.json"
IMAGE_RECEIPT = Path("/var/tmp/ido-creation-display-api-20261111-v1/receipt.json")
BACKUP = Path("/var/lib/ido-db-backups-" + ID)
JOURNAL = Path("/var/lib/ido-account-deletion") / ID / "journal"
KEY = Path("/etc/ido-account-deletion") / ID / "key"
ROLES = ("api", "agent", "app-db", "identity", "identity-db", "edge")
UNITS = ("ido-db-backup-" + ID + ".timer", "ido-db-backup-" + ID + ".service", "certbot.timer")
COMMON_UNIT_PROPERTIES = ("LoadState", "ActiveState", "UnitFileState")
SERVICE_PROPERTIES = (*COMMON_UNIT_PROPERTIES, "Result", "ExecMainStatus")
DOCKER = ("/usr/bin/docker", "--host", "unix:///var/run/docker.sock")
CONTAINER_FORMAT = ('{"id":{{json .Id}},"name":{{json .Name}},"image":{{json .Image}},'
                    '"running":{{json .State.Running}},"status":{{json .State.Status}},'
                    '"health":{{with index .State "Health"}}{{json .Status}}{{else}}null{{end}},'
                    '"restarts":{{json .RestartCount}}}')
IMAGE_FORMAT = ('{"id":{{json .Id}},"os":{{json .Os}},"architecture":{{json .Architecture}},'
                '"layers":{{len .RootFS.Layers}}}')
ADMISSION = (f'{{"executionId":"{ID}","format":"ido-ai-admission-v1","open":true}}\n').encode()
SHA = re.compile(r"[a-f0-9]{64}\Z")
IMAGE = re.compile(r"sha256:[a-f0-9]{64}\Z")
RUN = re.compile(r"[0-9]{8}T[0-9]{6}Z-[a-f0-9]{8}\Z")
MAX_BYTES = 8_000_000


class Refused(ValueError):
    pass


def require(ok, code):
    if ok is not True:
        raise Refused(code)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def decode(raw):
    require(0 < len(raw) <= MAX_BYTES, "JSON_SIZE")
    def unique(pairs):
        result = {}
        for name, value in pairs:
            require(name not in result, "JSON_DUPLICATE_KEY")
            result[name] = value
        return result
    def constant(_):
        raise Refused("JSON_NONFINITE")
    try:
        result = json.loads(raw, object_pairs_hook=unique, parse_constant=constant)
    except (UnicodeError, json.JSONDecodeError, RecursionError):
        raise Refused("JSON_INVALID") from None
    require(type(result) is dict, "JSON_OBJECT")
    return result


def directory_chain(path, owners=(0,)):
    """Check without resolving links; /var/tmp is the sole sticky-parent exception."""
    require(path.is_absolute() and ".." not in path.parts, "PATH_INVALID")
    for parent in reversed((path, *path.parents)):
        info = parent.lstat()
        require(stat.S_ISDIR(info.st_mode) and info.st_uid in owners, "DIRECTORY_METADATA")
        sticky = str(parent) in ("/tmp", "/var/tmp") and bool(info.st_mode & stat.S_ISVTX)
        require(not info.st_mode & 0o022 or sticky, "DIRECTORY_WRITABLE")


def read_metadata(path, modes=(0o400,), owner=0):
    directory_chain(path.parent, (0, owner))
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and before.st_uid == owner
                and stat.S_IMODE(before.st_mode) in modes and 0 < before.st_size <= MAX_BYTES,
                "FILE_METADATA")
        with os.fdopen(fd, "rb", closefd=False) as stream:
            raw = stream.read(MAX_BYTES + 1)
        after = os.fstat(fd)
        current = path.lstat()
        signature = lambda s: (s.st_dev, s.st_ino, s.st_mode, s.st_uid, s.st_gid, s.st_nlink,
                               s.st_size, s.st_mtime_ns, s.st_ctime_ns)
        require(signature(before) == signature(after) == signature(current) and len(raw) == before.st_size,
                "FILE_CHANGED_DURING_READ")
        return raw
    finally:
        os.close(fd)


def projected_container(raw, role):
    value = decode(raw)
    require(set(value) == {"id", "name", "image", "running", "status", "health", "restarts"}, "CONTAINER_FIELDS")
    require(type(value["id"]) is str and SHA.fullmatch(value["id"]) is not None
            and value["name"] == "/" + PREFIX + role
            and type(value["image"]) is str and IMAGE.fullmatch(value["image"]) is not None,
            "CONTAINER_BINDING")
    require(type(value["running"]) is bool and value["status"] in
            ("created", "running", "paused", "restarting", "removing", "exited", "dead")
            and value["health"] in (None, "none", "starting", "healthy", "unhealthy")
            and type(value["restarts"]) is int and value["restarts"] >= 0, "CONTAINER_STATE")
    return value


def projected_image(raw, image):
    value = decode(raw)
    require(set(value) == {"id", "os", "architecture", "layers"} and value["id"] == image,
            "IMAGE_BINDING")
    require(value["os"] == "linux" and value["architecture"] == "amd64"
            and type(value["layers"]) is int and 0 < value["layers"] <= 500, "IMAGE_PLATFORM")
    return value


def unit_properties(unit):
    require(unit in UNITS, "COMMAND_SCOPE")
    # ExecMainStatus belongs to services, not timers. Query only supported fields,
    # then require the complete, exact set for that unit type in the parser.
    return COMMON_UNIT_PROPERTIES if unit.endswith(".timer") else SERVICE_PROPERTIES


def command_args(kind, target):
    if kind == "container":
        require(target in ROLES, "COMMAND_SCOPE")
        return [*DOCKER, "container", "inspect", "--format", CONTAINER_FORMAT, PREFIX + target]
    if kind == "image":
        require(type(target) is str and IMAGE.fullmatch(target) is not None, "COMMAND_SCOPE")
        return [*DOCKER, "image", "inspect", "--format", IMAGE_FORMAT, target]
    require(kind == "unit" and target in UNITS, "COMMAND_SCOPE")
    return ["/usr/bin/systemctl", "show", target, "--no-pager", "--property=" + ",".join(unit_properties(target))]


def run_readonly(kind, target):
    args = command_args(kind, target)
    # An inherited remote Docker context/host or client plugin must not redirect reads.
    env = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C", "LC_ALL": "C"}
    try:
        result = subprocess.run(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                stderr=subprocess.DEVNULL, env=env, timeout=15, check=False)
    except (OSError, subprocess.TimeoutExpired):
        raise Refused("READ_COMMAND_UNAVAILABLE") from None
    require(result.returncode == 0, "READ_COMMAND_FAILED")
    require(0 < len(result.stdout) <= 65536, "READ_COMMAND_SIZE")
    return result.stdout


def unit_state(raw, unit):
    expected = unit_properties(unit)
    values = {}
    for line in raw.decode("ascii").splitlines():
        key, sep, value = line.partition("=")
        require(bool(sep) and key in expected and key not in values, "UNIT_FIELDS")
        require(re.fullmatch(r"[a-z0-9_-]{0,40}", value) is not None, "UNIT_VALUE")
        values[key] = value
    require(set(values) == set(expected), "UNIT_FIELDS")
    return values


def journal_metadata(path, directory=False):
    # Never open/read/hash the key. Metadata does not authenticate its contents.
    directory_chain(path.parent, (0, 1000))
    info = path.lstat()
    expected = stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode)
    good = bool(expected and info.st_uid == 1000
                and stat.S_IMODE(info.st_mode) == (0o700 if directory else 0o400)
                and (directory or info.st_nlink == 1 and info.st_size == 44))
    return {"present": True, "metadataMatches": good, "uid": info.st_uid, "gid": info.st_gid,
            "mode": format(stat.S_IMODE(info.st_mode), "04o"), "links": info.st_nlink,
            "bytes": None if directory else info.st_size, "contentsRead": False}


def backup_summary(raw, name):
    value = decode(raw)
    require(value.get("format") == "ido-db-daily-backup-v1" and value.get("folder") == name
            and value.get("status") == "verified" and type(value.get("run")) is str
            and re.fullmatch(r"[0-9a-f]{32}", value["run"]) is not None
            and value["run"][:8] == name[-8:], "BACKUP_RECEIPT_BINDING")
    created = value.get("created")
    require(type(created) is str and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z", created) is not None,
            "BACKUP_TIME")
    timestamp = datetime.strptime(created, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    require(timestamp.strftime("%Y%m%dT%H%M%SZ") == name[:16], "BACKUP_TIME_BINDING")
    require(all(value.get(key) is True for key in ("encrypted", "keySealedWithHostKey", "restoreContainersRemoved", "databasesSnapshotSeparately"))
            and type(value.get("liveDatabaseWrites")) is int and value["liveDatabaseWrites"] == 0,
            "BACKUP_RECEIPT_STATE")
    databases = value.get("databases")
    require(type(databases) is dict and set(databases) == {"app", "identity"}, "BACKUP_DATABASES")
    result = {}
    for role, item in databases.items():
        require(type(item) is dict and item.get("restoreVerified") is True
                and type(item.get("sha256")) is str and SHA.fullmatch(item["sha256"]) is not None
                and type(item.get("bytes")) is int and item["bytes"] > 0, "BACKUP_DATABASE_STATE")
        result[role] = {"sha256": item["sha256"], "bytes": item["bytes"], "receiptReportsRestoreVerified": True}
    return {"folder": name, "receiptSha256": digest(raw), "created": created, "databases": result,
            "backupFilesVerified": False, "keyRecoveryVerified": False, "coverageBound": False}


class HostReader:
    read = staticmethod(read_metadata)
    command = staticmethod(run_readonly)
    journal = staticmethod(journal_metadata)

    def backup_names(self):
        directory_chain(BACKUP)
        names = []
        for index, item in enumerate(BACKUP.iterdir()):
            require(index < 1000, "BACKUP_DIRECTORY_TOO_LARGE")
            if RUN.fullmatch(item.name):
                names.append(item.name)
        return sorted(names, reverse=True)[:2]

    def disk(self):
        disk = os.statvfs("/var/lib")
        return {"totalBytes": disk.f_blocks * disk.f_frsize, "availableBytes": disk.f_bavail * disk.f_frsize}


def collect(reader, now):
    result = {"format": "ido-launch0149-host-observation-v1", "host": HOST, "deploymentId": ID,
              "observedAt": now.isoformat(), "runtimePath": RUNTIME.as_posix(), "facts": {}, "blockers": [],
              "servicesChanged": False, "databaseWrites": 0, "paidCalls": 0,
              "baselineAuthenticated": False, "writerQuiescenceVerified": False,
              "journalAuthenticated": False, "baselineBackupVerified": False, "deploymentReady": False}
    facts, blockers = result["facts"], result["blockers"]
    def observe(label, fn):
        try:
            value = fn()
            facts[label] = value
            return value
        except Exception as error:
            # No arbitrary exception, subprocess output, metadata or secret-bearing JSON is emitted.
            code = str(error) if isinstance(error, Refused) else "MISSING" if isinstance(error, FileNotFoundError) else "READ_FAILED"
            blockers.append({"check": label, "code": code})
            return None
    containers = {}
    for role in ROLES:
        item = observe("container:" + role, lambda role=role: projected_container(reader.command("container", role), role))
        if item:
            containers[role] = item
            if not item["running"] or item["status"] != "running" or item["health"] in ("unhealthy", "starting"):
                blockers.append({"check": "container:" + role, "code": "CONTAINER_NOT_HEALTHY"})
            if role in ("api", "agent"):
                observe("image:" + role, lambda item=item: projected_image(reader.command("image", item["image"]), item["image"]))
    def bindings():
        manifest_raw = reader.read(RUNTIME / "ai-deployment-manifest.json", (0o444,))
        template_raw = reader.read(RUNTIME / "runtime/linux-runtime-template.json", (0o444,))
        complete_raw = reader.read(COMPLETE)
        receipt_raw = reader.read(IMAGE_RECEIPT, (0o600,))
        manifest, template, complete, receipt = map(decode, (manifest_raw, template_raw, complete_raw, receipt_raw))
        require(manifest.get("executionId") == ID and manifest.get("destination") == RUNTIME.as_posix(), "RUNTIME_SCOPE")
        require(manifest.get("newTemplateSha256") == digest(template_raw), "TEMPLATE_HASH")
        require(manifest.get("schema") == "0148_display_payload_erasure_candidate", "BASELINE_SCHEMA_CHANGED")
        require(complete.get("manifestSha256") == digest(manifest_raw) and complete.get("runtime") == "after"
                and complete.get("imageReceiptSha256") == digest(receipt_raw), "RECEIPT_HASH_BINDING")
        require(complete.get("servicesHealthy") is True and complete.get("admissionOpen") is True, "PRIOR_RELEASE_INCOMPLETE")
        services = template["compose"]["services"]
        require(set(services) == set(ROLES) and set(containers) == set(ROLES), "SERVICE_SET")
        for role in ROLES:
            require(services[role]["image"] == containers[role]["image"]
                    and services[role]["container_name"] == PREFIX + role, "LIVE_IMAGE_TEMPLATE_BINDING")
        require(complete.get("apiImage") == receipt.get("apiImage") == containers["api"]["image"]
                and complete.get("agentImage") == containers["agent"]["image"], "LIVE_IMAGE_RECEIPT_BINDING")
        source = receipt.get("sourceCommit")
        require(type(source) is str and re.fullmatch("[0-9a-f]{40}", source) is not None, "SOURCE_COMMIT")
        return {"manifestSha256": digest(manifest_raw), "templateSha256": digest(template_raw),
                "completeReceiptSha256": digest(complete_raw), "imageReceiptSha256": digest(receipt_raw),
                "apiSourceCommit": source, "recordedSchema": manifest["schema"], "bindingConsistent": True,
                "databaseSchemaRead": False, "fullRuntimeTreeVerified": False, "historicalPublisherAuthenticated": False}
    observe("runtimeBindings", bindings)
    def admission():
        raw = reader.read(RUNTIME / "admission/open.json", (0o444,))
        require(raw == ADMISSION, "ADMISSION_RECORD_CHANGED")
        return {"openRecordPresent": True, "sha256": digest(raw), "httpRoutesVerified": False}
    observe("admission", admission)
    for label, path, directory in (("journal", JOURNAL, True), ("journalKey", KEY, False)):
        item = observe(label, lambda path=path, directory=directory: reader.journal(path, directory))
        if item and item["metadataMatches"] is not True:
            blockers.append({"check": label, "code": "JOURNAL_METADATA_INVALID"})
    def backups():
        names = reader.backup_names()
        require(bool(names), "BACKUP_RECEIPT_MISSING")
        records = [backup_summary(reader.read(BACKUP / name / "receipt.json"), name) for name in names]
        age = (now - datetime.strptime(records[0]["created"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)).total_seconds()
        require(0 <= age <= 48 * 3600, "BACKUP_RECEIPT_STALE_OR_FUTURE")
        return {"recent": records, "latestAgeSeconds": int(age)}
    observe("backups", backups)
    for unit in UNITS:
        state = observe("unit:" + unit, lambda unit=unit: unit_state(reader.command("unit", unit), unit))
        if state and (state["LoadState"] != "loaded" or unit.endswith(".timer") and state["ActiveState"] != "active"):
            blockers.append({"check": "unit:" + unit, "code": "UNIT_NOT_READY"})
    observe("disk", reader.disk)
    result["status"] = "observed-with-blockers" if blockers else "observed-requires-release-review"
    return result


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    require(not argv, "NO_ARGUMENTS_SUPPORTED")
    require(sys.platform == "linux" and os.geteuid() == 0, "ROOT_LINUX_HOST_REQUIRED")
    require(socket.gethostname().split(".")[0] == HOST, "WRONG_HOST")
    result = collect(HostReader(), datetime.now(timezone.utc))
    result["toolSha256"] = digest(Path(__file__).read_bytes())
    print(json.dumps(result, ensure_ascii=True, sort_keys=True))
    return 2 if result["blockers"] else 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as error:
        code = str(error) if isinstance(error, Refused) else "PREFLIGHT_FAILED"
        print(json.dumps({"status": "refused", "code": code, "deploymentReady": False,
                          "servicesChanged": False, "databaseWrites": 0}))
        sys.exit(2)
