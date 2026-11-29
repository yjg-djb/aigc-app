"""Accept a restored Shenzhen job for publisher review without creating a maintenance operation."""
import fcntl
import json
import os
from pathlib import Path
import re
import socket
import stat
import subprocess
import sys
import tempfile

import execution_bundle as E


JOB = "d31fae06-dd10-4433-912c-27dff468f83d"
SOURCE = "c81c31d9-4ad0-4a84-a6cd-d0ba7276bf27"
REQUEST_SHA = "b49b0bfaee56590a24a12da3ee419adc2826c988725b5c3f58ad6ad76105b496"
RESTORE = Path("/var/lib/ido-0149-isolated-6296")
ACCEPTED = Path("/var/lib/ido-launch0149-execution-" + SOURCE.replace("-", "")) / "recovery-accepted.json"
PUBLISHER = Path("/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867")
ROLES = ("app-db", "identity-db")
SCOPE = ("/mobile-candidate/app-api/api/product-categories?limit=1",
         "/mobile-candidate/app-api/api/crowdfunding?filter=live&limit=1")
EDGE = {"address": "127.0.0.1", "port": 60831}
LABEL = "io.ido.isolated-6296"


def require(ok, code):
    if not ok:
        raise ValueError("ISOLATED_INTAKE_" + code)


def live_databases(container_ids):
    # Restrict Docker's response to the public identity fields used below.
    fmt = ('{"id":{{json .Id}},"running":{{json .State.Running}},"started":{{json .State.StartedAt}},'
           '"job":{{json (index .Config.Labels "' + LABEL + '")}},"mounts":{{json .Mounts}}}')
    result = subprocess.run(["/usr/bin/docker", "--host", "unix:///var/run/docker.sock", "inspect",
                             "--type=container", "--format", fmt, *container_ids],
                            stdin=subprocess.DEVNULL, capture_output=True, timeout=20,
                            env={"PATH": "/usr/bin:/bin", "LC_ALL": "C"})
    require(result.returncode == 0 and len(result.stdout) <= 32768, "DATABASE_INSPECTION")
    return [json.loads(line) for line in result.stdout.splitlines()]


def inspect_job():
    request_raw = E.read(RESTORE / "request.json", 32768, owner=0, mode=0o600)
    require(E.sha(request_raw) == REQUEST_SHA, "RESTORE_REQUEST")
    request = json.loads(request_raw)
    state = json.loads(E.read(RESTORE / "job.json", 32768, owner=0, mode=0o600))
    restored_raw = E.read(RESTORE / "restored.json", 32768, owner=0, mode=0o600)
    restored = json.loads(restored_raw)
    accepted = json.loads(E.read(ACCEPTED, 16384, owner=0, mode=0o400))
    require(accepted == dict(operationId=SOURCE, status="independent-recovery-accepted", deploymentReady=False),
            "SOURCE_RECEIPT")
    require(request["job"] == state["job"] == restored["job"] == JOB and
            request["source"] == restored["source"] == SOURCE and restored["status"] == "signed-databases-restored" and
            request["edge"] == state["edge"] == EDGE and
            state["boot"] == Path("/proc/sys/kernel/random/boot_id").read_text().strip(), "RESTORE_BINDING")
    volumes, databases = restored["volumes"], restored["databases"]
    require(request["volumes"] == state["volumes"] == volumes and
            set(volumes) == set(databases) == set(state["containers"]) == set(ROLES), "RESTORE_ROLES")
    ids = [databases[role]["container"] for role in ROLES]
    require(len(set(ids)) == 2 and all(isinstance(cid, str) and re.fullmatch("[a-f0-9]{64}", cid) for cid in ids),
            "DATABASE_IDS")
    live = live_databases(ids)
    require(len(live) == len(ROLES), "DATABASE_INSPECTION")
    for role, cid, row in zip(ROLES, ids, live):
        data = [mount for mount in row["mounts"] if mount["Type"] != "tmpfs"]
        expected_name = "ido-iso6296-" + JOB.replace("-", "") + "-" + role
        require(row["id"] == cid == state["containers"][role] and row["running"] is True and row["job"] == JOB and
                row["started"] == databases[role]["startedAt"] and len(data) == 1 and data[0]["Type"] == "volume" and
                data[0]["Destination"] == "/var/lib/postgresql/data" and
                data[0]["Name"] == volumes[role]["name"] == expected_name, "DATABASE_CHANGED")
    return dict(format="ido-isolated-read-request-v1", status="pending-publisher-approval", job=JOB, source=SOURCE,
                boot=state["boot"], receiverSha256=REQUEST_SHA, restoredSha256=E.sha(restored_raw),
                databases=state["containers"], edge=EDGE, method="GET", paths=list(SCOPE))


def registered_job():
    """Re-read the pending registration against both live databases before issuance."""
    snapshot = inspect_job()
    path = PUBLISHER / "isolated-read-requests" / (JOB + ".json")
    require(E.read(path, 32768, owner=0, mode=0o400) == E.canonical(snapshot), "REQUEST_CONFLICT")
    return snapshot


def register():
    """An intake receipt records a request. It carries no admission or signing authority."""
    require(sys.platform == "linux" and os.getuid() == os.geteuid() == os.getgid() == os.getegid() == 0 and
            socket.gethostname().split(".")[0] == "ido-staging-app-01", "FIXED_ROOT_HOST")
    snapshot = inspect_job()
    require(PUBLISHER.resolve(strict=True) == PUBLISHER, "PUBLISHER_PATH")
    meta = PUBLISHER.stat()
    require(stat.S_ISDIR(meta.st_mode) and meta.st_uid == 0 and stat.S_IMODE(meta.st_mode) == 0o700,
            "PUBLISHER_DIRECTORY")
    parent = os.open(PUBLISHER, os.O_DIRECTORY | os.O_NOFOLLOW | os.O_RDONLY)
    try:
        name = "isolated-read-requests"
        try:
            os.mkdir(name, 0o700, dir_fd=parent)
        except FileExistsError:
            pass
        os.fsync(parent)
        directory = os.open(name, os.O_DIRECTORY | os.O_NOFOLLOW | os.O_RDONLY, dir_fd=parent)
    finally:
        os.close(parent)
    try:
        area = PUBLISHER / name
        meta = os.fstat(directory)
        require(meta.st_uid == 0 and stat.S_IMODE(meta.st_mode) == 0o700 and
                os.path.samestat(meta, area.lstat()), "REQUEST_DIRECTORY")
        fcntl.flock(directory, fcntl.LOCK_EX | fcntl.LOCK_NB)
        path = area / (JOB + ".json")
        raw = E.canonical(snapshot)
        require(inspect_job() == snapshot, "RESTORE_CHANGED")
        if not os.path.lexists(path):
            with tempfile.NamedTemporaryFile(dir=area, delete=False) as pending:
                temporary = Path(pending.name)
                try:
                    pending.write(raw)
                    pending.flush()
                    os.fchmod(pending.fileno(), 0o400)
                    os.fsync(pending.fileno())
                    os.rename(temporary, path)
                finally:
                    temporary.unlink(missing_ok=True)
        os.fsync(directory)
        require(E.read(path, 32768, owner=0, mode=0o400) == raw and
                os.path.samestat(meta, area.lstat()), "REQUEST_CONFLICT")
        return dict(job=JOB, status=snapshot["status"], requestSha256=E.sha(raw), deploymentReady=False)
    finally:
        os.close(directory)
