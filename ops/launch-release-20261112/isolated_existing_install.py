"""Install the fixed r3 artifact set through an already admitted original publisher."""
import json
import os
from pathlib import Path
import re
import secrets
import select
import socket
import stat
import struct
import subprocess
import sys
import tempfile
import time

import execution_bundle as E
import isolated_read_intake as intake

JOB = intake.JOB
DATABASE = "ac4554353282b38b399c6a119c8970569291f12e4b77a66fed96533d14fa1194"
ROOT = Path("/var/lib/ido-launch0149-execution-" + JOB.replace("-", ""))
INBOX = Path("/home/ecs-user/0149-package")
FILES = (
    ("ido-6296-identity-change-d6e55ae79bc5.pyz", 109845, "d6e55ae79bc599fd94121b9eca9ca9533017d91ce9c78a6ea830c20716c56415"),
    ("ido-6296-db-peers-be9a0db17d.pyz", 52288, "be9a0db17d0afd2a12286f58a3a1159fd82899ad807dbe231ad8d3b276975107"),
    ("ido-6296-r3-host-intake-f8ffcf815bed.zip", 14577, "f8ffcf815bed563985bd873a31a9d74179effeb43b9e22840f13825cd033dee6"),
)
PINS = {name: dict(bytes=size, sha256=digest) for name, size, digest in FILES}
SET = E.sha(E.canonical(PINS))
LIMIT = 65 + sum(size for _, size, _ in FILES)
PUBLISHER_REQUESTS = {
    "register-existing-r3-db-publisher": (b"register-db-publisher", "database-publisher-identity-registered"),
    "read-existing-r3-db-publisher": (b"read-db-publisher", "database-publisher-identity-verified"),
}


def need(ok, code):
    E.require(ok, "EXISTING_R3_" + code)


def private_root():
    st = ROOT.lstat()
    need(ROOT.resolve(strict=True) == ROOT and stat.S_ISDIR(st.st_mode)
         and st.st_uid == st.st_gid == 0 and stat.S_IMODE(st.st_mode) == 0o700, "JOB_DIRECTORY")


def manager():
    unit = "ido-launch0149-guardian-" + JOB.replace("-", "") + ".service"
    reply = subprocess.run(["/usr/bin/systemctl", "show", "--no-pager",
        "--property=Id,LoadState,ActiveState,MainPID,InvocationID", "--", unit],
        stdin=subprocess.DEVNULL, capture_output=True, timeout=5, check=True)
    fields = dict(line.split("=", 1) for line in reply.stdout.decode("ascii").splitlines())
    need(fields["Id"] == unit and fields["LoadState"] == "loaded" and fields["ActiveState"] == "active"
         and int(fields["MainPID"]) > 1 and re.fullmatch("[0-9a-f]{32}", fields["InvocationID"]) is not None,
         "LIVE_ORIGINAL_OWNER_REQUIRED")
    return int(fields["MainPID"]), fields["InvocationID"]


def endpoint(invocation):
    return str(ROOT / ("r3-" + invocation[:16] + ".sock"))


def peer(channel):
    return struct.unpack("3i", channel.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))


def read_set(directory, owner):
    data = []
    for name, size, digest in FILES:
        raw = E.read(directory / name, size, owner=owner, mode=0o400 if owner == 0 else None)
        need(len(raw) == size and E.sha(raw) == digest, "ARTIFACT_DIGEST")
        data.append(raw)
    return data


def commit_set(payload, binding, authenticate, *, directory_root=None, handoff=None):
    need(len(payload) == LIMIT - 65, "ARTIFACT_BYTES")
    root = ROOT if directory_root is None else directory_root
    destination = root / ("r3-release-" + SET)
    value = dict(job=JOB, database=DATABASE, artifacts=PINS)
    if handoff is not None:
        value["installationHandoff"] = handoff
    manifest = E.canonical(value)
    def verify(directory):
        need(directory.resolve(strict=True) == directory and
             {p.name for p in directory.iterdir()} == set(PINS) | {"release.json"}, "RELEASE_MEMBERS")
        need(E.read(directory / "release.json", 4096, owner=0, mode=0o400) == manifest, "RELEASE_MANIFEST")
        read_set(directory, 0)
    with tempfile.TemporaryDirectory(dir=root, prefix=".r3-install-") as temp:
        staged = Path(temp) / "release"
        staged.mkdir(mode=0o700)
        offset = 0
        for name, size, digest in FILES:
            raw = payload[offset:offset+size]
            need(E.sha(raw) == digest, "ARTIFACT_DIGEST")
            E.write(staged / name, raw)
            offset += size
        E.write(staged / "release.json", manifest)
        verify(staged)
        need(authenticate() == binding, "OWNER_CHANGED")
        fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            try:
                # Includes an empty destination. A losing writer must verify the winner's content.
                intake.publish_receipt(fd, os.path.relpath(staged, root), destination.name)
            except FileExistsError:
                pass
            os.fsync(fd)
        finally:
            os.close(fd)
    verify(destination)
    need(authenticate() == binding, "OWNER_CHANGED")


def binding_for(guardian):
    owner = guardian.selected_owner
    need(guardian.operation == JOB and guardian.package.value["operationId"] == JOB
         and guardian.package.root == ROOT and owner is not None and owner.s["operationId"] == JOB,
         "OTHER_PUBLISHER")
    need(guardian.authenticate(guardian.config["selection"]) is True and not guardian.restore_attempted,
         "OWNER_NOT_ADMITTED")
    observed = owner.verify_ready(owner.resources.read_state(owner.newer))
    target = intake.registered_job()
    need(observed == owner.server.ready and observed["databaseReady"] is True
         and observed["databaseIds"] == target["databases"] and target["databases"]["identity-db"] == DATABASE
         and target["job"] == JOB and guardian.context.newer.modules["linux-admission"].verify() is False,
         "ORIGINAL_TARGET_REQUIRED")
    native = guardian.package.self_unit("serve")
    return dict(job=JOB, database=DATABASE, boot=target["boot"], invocation=native["InvocationID"],
                publisherPid=os.getpid(), ownerProcess=guardian.process, capsuleSha256=guardian.package.digest,
                releaseSha256=guardian.package.value["bundleSha256"], artifacts=PINS)


def installed_handoff():
    """Verify the installed files as provenance. Their installation conveys no runtime authority."""
    import isolated_cloud_install as cloud
    directory = cloud.AREA / ("r3-release-" + SET)
    cloud.protected(cloud.AREA)
    cloud.protected(directory)
    manifest = cloud.read(directory, "release.json")
    claim = manifest["installationHandoff"]
    need(manifest == dict(job=JOB, database=DATABASE, artifacts=PINS, installationHandoff=claim)
         and claim["job"] == JOB and claim["database"] == DATABASE, "INSTALLED_RELEASE")
    nonce = claim["challenge"]
    need(re.fullmatch("[0-9a-f]{32}", nonce) is not None
         and re.fullmatch("p-[A-Za-z0-9]{1,64}", claim["parameterId"]) is not None, "INSTALL_HANDOFF")
    for suffix in (".accepted.json", ".reviewed.json", ".used.json"):
        need(cloud.read(cloud.AREA, nonce + suffix) == claim, "INSTALL_HISTORY_CHANGED")
    declaration = cloud.read(cloud.AREA, nonce + ".json")
    target = dict(cloud.target(claim["publisherSha256"]), challenge=nonce)
    need(declaration == dict(binding=target, parameter="ido-6296-d31fae06-install-" + nonce,
                             value=E.canonical(target).decode("ascii").strip())
         and claim["handoffSha256"] == E.sha(E.canonical(target)), "INSTALL_TARGET_CHANGED")
    read_set(directory, 0)
    return claim["parameterId"]


def database_publisher(guardian):
    """Ask the live original release owner for its identity while its database pair is healthy."""
    import production_owner_v2
    import release_activation
    import root_runtime_control
    binding = binding_for(guardian)
    owner, _ = production_owner_v2.live(guardian.context)
    manager_state = release_activation.systemd_identity()
    current = root_runtime_control.peer_process(int(manager_state["MainPID"]), 1000, manager_state["InvocationID"])
    need(owner is guardian.selected_owner and owner.server.ready["databaseIds"]["identity-db"] == DATABASE
         and manager_state["User"] == release_activation.SERVICE_USER and current == binding["ownerProcess"]
         and current["bootId"] == binding["boot"] and int(owner.server.ready["mainPid"]) == current["pid"],
         "DATABASE_OWNER_CHANGED")
    return dict(binding, executionId=owner.s["executionId"], authoritySha256=owner.s["authoritySha256"])


def publisher_receipt(register, authenticate):
    import isolated_cloud_install as cloud
    private_root()
    proof = authenticate()
    invocation = proof["invocation"]
    need(re.fullmatch("[0-9a-f]{32}", invocation) is not None, "PUBLISHER_INVOCATION")
    name = "r3-db-publisher-" + invocation + ".json"
    record = dict(format="ido-existing-r3-database-publisher-v1", binding=proof,
                  instance=cloud.INSTANCE, installationParameterId=installed_handoff(),
                  artifactSetSha256=SET, databaseAccessGranted=False, preflightReady=False,
                  formalRecoveryAuthorized=False)
    need(authenticate() == proof, "DATABASE_OWNER_CHANGED")
    if register and not os.path.lexists(ROOT/name):
        try:
            cloud.persist(ROOT, name, record)
        except FileExistsError:
            pass  # A concurrent registration must have published the identical record.
    need(cloud.read(ROOT, name) == record and authenticate() == proof, "PUBLISHER_RECORD_CHANGED")
    status = "database-publisher-identity-registered" if register else "database-publisher-identity-verified"
    return dict(status=status, **record)


class Installation:
    """Lives only in the original guardian. Accepts inspection or one immutable data set."""
    def __init__(self, authenticate):
        self.authenticate = authenticate
        self.token = self.binding = None
        self.until = 0

    def respond(self, packet):
        binding = self.authenticate()
        if packet == b"inspect":
            if self.binding != binding or time.monotonic() >= self.until:
                self.binding, self.token = binding, secrets.token_hex(32)
                self.until = time.monotonic() + 600
            return dict(status="original-publisher-confirmed", binding=binding, ticket=self.token)
        need(len(packet) == LIMIT and packet[:1] == b"P" and binding == self.binding
             and time.monotonic() < self.until and self.token is not None
             and secrets.compare_digest(packet[1:65], self.token.encode("ascii")), "REVIEW_REQUIRED")
        def still_admitted():
            need(time.monotonic() < self.until, "REVIEW_EXPIRED")
            return self.authenticate()
        commit_set(packet[65:], binding, still_admitted)
        return dict(status="original-publisher-artifacts-installed", binding=binding,
                    artifactSetSha256=SET, databaseAccessGranted=False, preflightStarted=False)


def serve(guardian):
    state = Installation(lambda: binding_for(guardian))
    original_poll = guardian.poll_maintenance_and_authenticate
    with socket.socket(socket.AF_UNIX, socket.SOCK_SEQPACKET) as listener:
        try:
            private_root()
            pid, invocation = manager()
            need(pid == os.getpid() and invocation == os.environ["INVOCATION_ID"], "NOT_ORIGINAL_PROCESS")
            path = endpoint(invocation)
            listener.bind(path)
        except (OSError, ValueError, KeyError, subprocess.SubprocessError):
            print("EXISTING_R3_INSTALL_ENDPOINT_UNAVAILABLE", file=sys.stderr, flush=True)
            return guardian.run()
        bound = os.lstat(path)
        try:
            listener.listen(1)
            def poll():
                result = original_poll()
                if result is True and select.select([listener], [], [], 0)[0]:
                    connection, _ = listener.accept()
                    with connection:
                        try:
                            connection.settimeout(1)
                            need(peer(connection)[1:] == (0, 0), "HOST_OPERATOR_REQUIRED")
                            packet, _, flags, _ = connection.recvmsg(LIMIT)
                            need(not flags & (socket.MSG_TRUNC | socket.MSG_CTRUNC), "OVERSIZE_REQUEST")
                            if packet in (b"register-db-publisher", b"read-db-publisher"):
                                reply = publisher_receipt(packet == b"register-db-publisher",
                                                          lambda: database_publisher(guardian))
                            else:
                                reply = state.respond(packet)
                        except (OSError, ValueError, KeyError, RuntimeError, subprocess.SubprocessError):
                            reply = dict(status="installation-refused")
                        try:
                            connection.sendall(E.canonical(reply))
                        except OSError:
                            pass  # A disconnected requester can query or retry its identical package set.
                return result
            guardian.poll_maintenance_and_authenticate = poll
            try:
                return guardian.run()
            finally:
                guardian.poll_maintenance_and_authenticate = original_poll
        finally:
            if os.path.lexists(path) and os.path.samestat(bound, os.lstat(path)):
                os.unlink(path)


def exchange(packet, pid, invocation, release_digest, expected_status):
    with socket.socket(socket.AF_UNIX, socket.SOCK_SEQPACKET) as channel:
        channel.settimeout(45)
        channel.setsockopt(socket.SOL_SOCKET, socket.SO_SNDBUF, LIMIT + 4096)
        channel.connect(endpoint(invocation))
        need(peer(channel) == (pid, 0, 0), "WRONG_NATIVE_PEER")
        need(channel.send(packet) == len(packet), "INCOMPLETE_REQUEST")
        raw, _, flags, _ = channel.recvmsg(8192)
        need(not flags & (socket.MSG_TRUNC | socket.MSG_CTRUNC), "REPLY_TRUNCATED")
    reply = json.loads(raw)
    need(isinstance(reply, dict) and E.canonical(reply) == raw
         and reply.get("status") == expected_status, "NO_OWNER_RECEIPT")
    proof = reply["binding"]
    need(proof["job"] == JOB and proof["database"] == DATABASE and proof["releaseSha256"] == release_digest
         and proof["artifacts"] == PINS and (proof["publisherPid"], proof["invocation"]) == (pid, invocation)
         and manager() == (pid, invocation), "OWNER_CHANGED")
    return reply


def request(action, release_digest, ticket=None):
    pid, invocation = manager()
    private_root()
    if action in PUBLISHER_REQUESTS:
        need(ticket is None, "ACTION")
        packet, status = PUBLISHER_REQUESTS[action]
        reply = exchange(packet, pid, invocation, release_digest, status)
        need(reply["artifactSetSha256"] == SET and reply["databaseAccessGranted"] is False
             and reply["preflightReady"] is False and reply["formalRecoveryAuthorized"] is False,
             "PUBLISHER_RECEIPT")
        return reply
    inspected = exchange(b"inspect", pid, invocation, release_digest, "original-publisher-confirmed")
    if action == "review-existing-r3":
        need(ticket is None, "ACTION")
        return inspected
    need(action == "install-existing-r3" and isinstance(ticket, str)
         and re.fullmatch("[a-f0-9]{64}", ticket) is not None
         and secrets.compare_digest(ticket, inspected["ticket"]), "REVIEW_REQUIRED")
    packet = b"P" + ticket.encode("ascii") + b"".join(read_set(INBOX, 1000))
    reply = exchange(packet, pid, invocation, release_digest, "original-publisher-artifacts-installed")
    need(reply["artifactSetSha256"] == SET and reply["binding"] == inspected["binding"]
         and reply["databaseAccessGranted"] is False and reply["preflightStarted"] is False, "INSTALL_RECEIPT")
    return reply
