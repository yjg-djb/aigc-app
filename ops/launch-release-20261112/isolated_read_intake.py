"""Accept a restored Shenzhen job for publisher review without creating a maintenance operation."""
import ctypes
import fcntl
import json
import os
from pathlib import Path
import re
import socket
import ssl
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
RELEASE = "09c0f5160c870e03add9d9765dc1ceae1f2318aa8989b448bfa04041f18d8f43"
EDGE_IMAGE = "sha256:a9f5f7c91a432850b2a8a7797adf5eadb6c733ceed61167806cee7ea7fbc29df"
CONTAINER_PREFIX = "ido-iso6296-" + JOB.replace("-", "") + "-"
EDGE_NAME = CONTAINER_PREFIX + "edge"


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


def live_gateway():
    fmt = ('{"id":{{json .Id}},"name":{{json .Name}},"running":{{json .State.Running}},'
           '"job":{{json (index .Config.Labels "' + LABEL + '")}},"image":{{json .Image}},'
           '"ports":{{json .NetworkSettings.Ports}}}')
    result = subprocess.run(["/usr/bin/docker", "--host", "unix:///var/run/docker.sock", "inspect",
                             "--type=container", "--format", fmt, EDGE_NAME], capture_output=True,
                            stdin=subprocess.DEVNULL, timeout=10, env={"PATH": "/usr/bin:/bin", "LC_ALL": "C"})
    require(result.returncode == 0 and len(result.stdout) <= 2048, "EDGE_INSPECTION")
    return json.loads(result.stdout)


def check_candidate_release():
    names = [CONTAINER_PREFIX + role for role in ("api", "agent", "identity")]
    fmt = ('{{.Name}} {{.State.Running}} {{index .Config.Labels "' + LABEL + '"}} '
           '{{index .Config.Labels "' + LABEL + '.candidate"}}')
    result = subprocess.run(["/usr/bin/docker", "--host", "unix:///var/run/docker.sock", "inspect",
                             "--type=container", "--format", fmt, *names], capture_output=True,
                            stdin=subprocess.DEVNULL, timeout=10, env={"PATH": "/usr/bin:/bin", "LC_ALL": "C"})
    expected = [("/" + name + " true " + JOB + " " + RELEASE).encode("ascii") for name in names]
    require(result.returncode == 0 and result.stdout.splitlines() == expected, "CANDIDATE_RELEASE_CHANGED")


def read_scope():
    registration = registered_job()
    check_candidate_release()
    receipt = json.loads(E.read(RESTORE / "gateway" / "verified.json", 16384, owner=0, mode=0o600))
    gateway = live_gateway()
    require(gateway["running"] is True and gateway["name"] == "/" + EDGE_NAME and gateway["job"] == JOB
            and gateway["image"] == EDGE_IMAGE and re.fullmatch(r"[0-9a-f]{64}", gateway["id"]) is not None
            and {k: v for k, v in gateway["ports"].items() if v}
            == {"8443/tcp": [{"HostIp": EDGE["address"], "HostPort": str(EDGE["port"])}]}, "EDGE_CHANGED")
    ca = E.read(RESTORE / "gateway" / "tls" / "ca.pem", 8192, owner=0).decode("ascii")
    fingerprint = E.sha(ssl.PEM_cert_to_DER_cert(ca))
    require(receipt["status"] == "isolated-edge-verified" and receipt["job"] == JOB
            and receipt["port"] == EDGE["port"] and receipt["authoritySha256"] == fingerprint
            and receipt["container"] == gateway["id"], "EDGE_RECEIPT_CHANGED")
    return dict(format="ido-isolated-read-resume-v1", job=JOB, source=SOURCE,
                registrationSha256=E.sha(E.canonical(registration)), databases=registration["databases"],
                boot=registration["boot"], edge=EDGE, gatewayName=EDGE_NAME, authoritySha256=fingerprint,
                release=RELEASE, method="GET", paths=list(SCOPE)), gateway["id"]


def adopted_job():
    """An issuer must still authenticate the operator and bind the current gateway."""
    scope, gateway = read_scope()
    record = PUBLISHER / "isolated-read-requests" / (JOB + ".resume.json")
    require(E.read(record, 32768, owner=0, mode=0o400) == E.canonical(scope), "RESUME_CONFLICT")
    return scope, gateway


def resume():
    """Attach the publisher to the verified restore without starting maintenance."""
    require(sys.platform == "linux" and os.getuid() == os.geteuid() == os.getgid() == os.getegid() == 0 and
            socket.gethostname().split(".")[0] == "ido-staging-app-01", "FIXED_ROOT_HOST")
    area = PUBLISHER / "isolated-read-requests"
    require(area.resolve(strict=True) == area, "REQUEST_DIRECTORY")
    fd = os.open(area, os.O_DIRECTORY | os.O_NOFOLLOW | os.O_RDONLY)
    try:
        meta = os.fstat(fd)
        require(meta.st_uid == 0 and stat.S_IMODE(meta.st_mode) == 0o700, "REQUEST_DIRECTORY")
        fcntl.flock(fd, fcntl.LOCK_EX)
        scope, gateway = read_scope()
        raw = E.canonical(scope)
        path = area / (JOB + ".resume.json")
        if not os.path.lexists(path):
            with tempfile.NamedTemporaryFile(dir=area, delete=False) as stream:
                temporary = Path(stream.name)
                try:
                    stream.write(raw)
                    stream.flush()
                    os.fchmod(stream.fileno(), 0o400)
                    os.fsync(stream.fileno())
                    os.rename(temporary, path)
                finally:
                    temporary.unlink(missing_ok=True)
            os.fsync(fd)
        require(adopted_job() == (scope, gateway) and os.path.samestat(meta, area.lstat()), "RESUME_CHANGED")
        return dict(status="isolated-job-attached", job=JOB, gateway=gateway, scopeSha256=E.sha(raw),
                    registrationSha256=scope["registrationSha256"], deploymentReady=False)
    finally:
        os.close(fd)


R3_PREDECESSOR = "46b31f17-e302-4adc-965b-435aca0824fd"
R3_PREDECESSOR_ROOT = Path("/var/lib/ido-launch0149-execution-" + R3_PREDECESSOR.replace("-", ""))
R3_REQUEST = "041f8b1a0c2c198af15583a8cedbd6b11564d3b4171262a03c3b13bce4e6f048"
R3_PAIR_SHA = "0ad1675949cd9445bab2e050af0c7e765fefbf866aa9a63dcc17be76a0cf1e1c"
R3_WITHDRAWAL_REQUEST = "3d20b615449c4b071ea9879a37b9a5d9c0468fdc79b9bb996ab0a1332a1f2cf6"


def r3_attachment_request(directory):
    snapshot = registered_job()
    pair = E.read(directory / ("r3-certificate-pair-" + R3_REQUEST + ".json"), 4096, owner=0, mode=0o600)
    require(E.sha(pair) == R3_PAIR_SHA, "R3_PAIR_CONFIGURATION_CHANGED")
    declaration = json.loads(pair)
    require(declaration["job"] == JOB and declaration["databaseContainer"] == snapshot["databases"]["identity-db"]
            and declaration["requestSha256"] == R3_REQUEST, "R3_OTHER_DATABASE")
    target = E.read(directory / ("phone-r3-withdrawal-request-" + R3_REQUEST + ".json"), 4096, owner=0, mode=0o600)
    require(E.sha(target) == R3_WITHDRAWAL_REQUEST, "R3_OTHER_CHECK_PROGRAM")
    check = json.loads(target)
    require(check["job"] == JOB and check["databaseContainer"] == declaration["databaseContainer"]
            and check["containerName"] == declaration["clientContainer"] and check["recoveryAuthorized"] is False,
            "R3_OTHER_CHECK_PROGRAM")
    predecessor = json.loads(E.read(R3_PREDECESSOR_ROOT / "capsule.json", 16384, owner=0, mode=0o400))
    closed = json.loads(E.read(R3_PREDECESSOR_ROOT / "stop-result.json", 16384, owner=0, mode=0o400))
    require(predecessor["operationId"] == R3_PREDECESSOR != JOB
            and all(closed.get(key) is True for key in ("admissionClosed", "grantRevoked", "ownerUnitStopped")),
            "R3_PREDECESSOR_NOT_CLOSED")
    return dict(format="ido-6296-r3-controller-intake-v1", status="awaiting-authenticated-publisher",
                job=JOB, databaseContainer=declaration["databaseContainer"], restoredSha256=snapshot["restoredSha256"],
                boot=snapshot["boot"], source=check["source"], databaseRole=check["databaseRole"],
                maximumWindowSeconds=check["maximumWindowSeconds"], maximumCertificateSeconds=check["maximumCertificateSeconds"],
                checkRequestSha256=R3_WITHDRAWAL_REQUEST, originalCertificateConfigurationSha256=R3_PAIR_SHA,
                closedPredecessor=R3_PREDECESSOR, databaseAccessGranted=False, formalRecoveryAuthorized=False)


def publish_receipt(directory_fd, temporary, destination):
    """Atomically publish a single-link receipt without replacing an existing entry."""
    rename = ctypes.CDLL(None, use_errno=True).renameat2
    rename.argtypes = (ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint)
    rename_noreplace = 1
    if rename(directory_fd, os.fsencode(temporary), directory_fd, os.fsencode(destination), rename_noreplace) != 0:
        error = ctypes.get_errno()
        raise OSError(error, os.strerror(error), destination)


def controller_attachment(*, submit):
    """Submit to the original release inbox. A request cannot install, start or authorize a controller."""
    require(sys.platform == "linux" and os.getuid() == os.geteuid() == os.getgid() == os.getegid() == 0
            and socket.gethostname().split(".")[0] == "ido-staging-app-01", "FIXED_ROOT_HOST")
    area = PUBLISHER / "isolated-identity-requests"
    require(area.resolve(strict=True) == area, "REQUEST_DIRECTORY")
    fd = os.open(area, os.O_DIRECTORY | os.O_NOFOLLOW | os.O_RDONLY)
    try:
        meta = os.fstat(fd)
        require(meta.st_uid == 0 and stat.S_IMODE(meta.st_mode) == 0o700, "REQUEST_DIRECTORY")
        fcntl.flock(fd, fcntl.LOCK_EX if submit else fcntl.LOCK_SH)
        request = r3_attachment_request(area)
        raw = E.canonical(request)
        path = area / ("controller-attachment-" + R3_WITHDRAWAL_REQUEST + ".json")
        registered = os.path.lexists(path)
        issued = area / ("r3-certificate-issued-" + R3_REQUEST + ".json")
        if not registered:
            require(not os.path.lexists(issued), "R3_ISSUANCE_ALREADY_EXISTS")
        if submit and not registered:
            with tempfile.NamedTemporaryFile(dir=area, delete=False) as pending:
                temporary = Path(pending.name)
                try:
                    pending.write(raw)
                    pending.flush()
                    os.fchmod(pending.fileno(), 0o400)
                    os.fsync(pending.fileno())
                    require(os.path.samestat(meta, area.lstat()) and r3_attachment_request(area) == request,
                            "R3_TARGET_CHANGED")
                    require(not os.path.lexists(issued), "R3_ISSUANCE_ALREADY_EXISTS")
                    publish_receipt(fd, temporary.name, path.name)
                finally:
                    temporary.unlink(missing_ok=True)
        present = os.path.lexists(path)
        if present:
            require(E.read(path, 4096, owner=0, mode=0o400) == raw, "R3_ATTACHMENT_CONFLICT")
            os.fsync(fd)
        require(os.path.samestat(meta, area.lstat()) and r3_attachment_request(area) == request, "R3_TARGET_CHANGED")
        return dict(request=request, registered=present, requestSha256=E.sha(raw))
    finally:
        os.close(fd)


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
