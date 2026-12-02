"""One owner-issued Alibaba Cloud handoff for installation of the fixed artifact set."""
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import fcntl
import http.client
import io
import importlib.util
import json
import os
from pathlib import Path
import re
import secrets
import socket
import stat
import sys
import tempfile
import time
import zipfile

import execution_bundle as E
import isolated_read_intake as intake
import isolated_existing_install as release

INSTANCE = "i-wz919b31ce7q9lh9mp6b"
REGION = "cn-shenzhen"
ROLE = "ido-6296-d31fae06-install-read"
ACCOUNT = "1124450751804435"
SDK = ("ido-6296-cloud-issuer-e1ffa20aa11e.pyz", 9914645,
       "e1ffa20aa11e9cef1b1fceec1405b1d6464c0af8ad22aa40e8fc8b106931208f")
AREA = intake.PUBLISHER / ("r3-package-install-" + intake.JOB)


def need(ok, reason):
    E.require(ok, "CLOUD_INSTALL_" + reason)


def metadata(method, path, headers):
    connection = http.client.HTTPConnection("100.100.100.200", timeout=3)
    try:
        connection.request(method, path, headers=headers)
        response = connection.getresponse()
        data = response.read(2049)
        need(response.status == 200 and 0 < len(data) <= 2048, "INSTANCE_METADATA")
        return data.decode("ascii").strip()
    finally:
        connection.close()


def target(publisher):
    token = metadata("PUT", "/latest/api/token", {"X-aliyun-ecs-metadata-token-ttl-seconds":"60"})
    instance = metadata("GET", "/latest/meta-data/instance-id", {"X-aliyun-ecs-metadata-token": token})
    job = intake.registered_job()
    need(instance == INSTANCE and job["job"] == intake.JOB and job["databases"]["identity-db"] == release.DATABASE
         and re.fullmatch("[0-9a-f]{64}",publisher) is not None, "OTHER_TARGET")
    return dict(purpose="first-install-existing-job-artifacts-once", instance=instance, region=REGION,
                job=intake.JOB, database=release.DATABASE, boot=job["boot"], restoredSha256=job["restoredSha256"],
                publisherSha256=publisher, artifacts=release.PINS, maximumSeconds=600, maximumInstalls=1,
                databaseAccessGranted=False, preflightAuthorized=False, formalRecoveryAuthorized=False)


def protected(directory):
    st = directory.lstat()
    need(directory.resolve(strict=True) == directory and stat.S_ISDIR(st.st_mode)
         and st.st_uid == st.st_gid == 0 and stat.S_IMODE(st.st_mode) == 0o700, "INSTALL_DIRECTORY")


def persist(directory, name, value):
    """Publish a complete record once; the reader never observes an empty intent."""
    raw = E.canonical(value)
    with tempfile.TemporaryDirectory(dir=directory, prefix=".pending-") as tmp:
        leaf = Path(tmp)/"record"
        E.write(leaf, raw)
        fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            intake.publish_receipt(fd, os.path.relpath(leaf, directory), name)
            os.fsync(fd)
        finally:
            os.close(fd)


def read(directory, name):
    return json.loads(E.read(directory/name,8192,owner=0,mode=0o400))


def prepare(publisher):
    value = target(publisher)
    protected(AREA.parent)
    AREA.mkdir(mode=0o700, exist_ok=True)
    protected(AREA)
    nonce = secrets.token_hex(16)
    name = "ido-6296-d31fae06-install-" + nonce
    value["challenge"] = nonce
    # OOS compares the canonical string, including the exact package sizes and hashes.
    declaration = dict(parameter=name, value=E.canonical(value).decode("ascii").strip(), binding=value)
    persist(AREA, nonce + ".json", declaration)
    return dict(status="awaiting-owner-installation-handoff", **declaration, readerRole=ROLE)


def owner_record(record, declaration, now):
    user = "root(" + ACCOUNT + ")"
    need(record["Name"] == declaration["parameter"] and record["Value"] == declaration["value"]
         and type(record["ParameterVersion"]) is int and record["ParameterVersion"] == 1
         and record["ShareType"] == "Private" and record["Type"] == "String"
         and record["CreatedBy"] == record["UpdatedBy"] == user
         and record["CreatedDate"] == record["UpdatedDate"] and re.fullmatch(r"p-[A-Za-z0-9]{1,64}",record["Id"])
         is not None, "INVALID_OWNER_RECORD")
    stamp = record["CreatedDate"]
    need(re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z",stamp) is not None, "INVALID_TIME")
    created = datetime.fromisoformat(stamp[:-1]+"+00:00")
    need(timedelta(0) <= now-created < timedelta(seconds=600), "EXPIRED_OWNER_RECORD")
    return dict(parameterId=record["Id"],confirmedAt=stamp)


@contextmanager
def owner_reader():
    """Use the deployed, pinned SDK and only the named instance role on the Shenzhen endpoint."""
    name, size, digest = SDK
    raw = E.read(release.INBOX/name,size,owner=1000)
    need(len(raw)==size and E.sha(raw)==digest, "CHANGED_READER")
    # Use the installed OS crypto provider. /run holds Python sources and data only.
    spec = importlib.util.find_spec("cryptography")
    need(spec is not None and spec.origin is not None, "SYSTEM_CRYPTO_MISSING")
    system_file = Path(spec.origin).resolve(strict=True)
    need(Path("/usr") in system_file.parents, "SYSTEM_CRYPTO_PATH")
    for part in (system_file, *system_file.parents):
        info = part.stat()
        need(info.st_uid == 0 and not info.st_mode & 0o022, "SYSTEM_CRYPTO_OWNER")
    from cryptography.hazmat.primitives import hashes
    test_hash = hashes.Hash(hashes.SHA256())
    test_hash.update(b"")
    need(test_hash.finalize().hex() == E.sha(b""), "SYSTEM_CRYPTO_UNAVAILABLE")
    with tempfile.TemporaryDirectory(dir="/run") as tmp:
        root = Path(tmp)
        with zipfile.ZipFile(io.BytesIO(raw)) as sdk:
            for member in sdk.namelist():
                if reader_member(member):
                    sdk.extract(member, root)
        libs = str(root/"lib")
        sys.path.insert(0,libs)
        try:
            from alibabacloud_credentials.client import Client as Credentials
            from alibabacloud_credentials.models import Config as CredentialsConfig
            from alibabacloud_oos20190601.client import Client
            from alibabacloud_oos20190601.models import GetParameterRequest
            from alibabacloud_tea_openapi.models import Config
            credentials = Credentials(CredentialsConfig(type="ecs_ram_role",role_name=ROLE,disable_imds_v1=True))
            client = Client(Config(credential=credentials,region_id=REGION,protocol="HTTPS",
                endpoint="oos.cn-shenzhen.aliyuncs.com",connect_timeout=3000,read_timeout=5000))
            def observe(declaration):
                query = GetParameterRequest(region_id=REGION,name=declaration["parameter"])
                record = client.get_parameter(query).body.to_map()["Parameter"]
                return owner_record(record,declaration,datetime.now(timezone.utc))
            yield observe
        finally:
            sys.path.remove(libs)


def reader_member(member):
    parts = member.split("/")
    if len(parts) < 2 or parts[0] != "lib" or parts[1] in {"cryptography", "cffi"}:
        return False
    if parts[1].startswith(("cryptography-", "cffi-", "_cffi_backend")):
        return False
    # SDK distribution metadata, the CA bundle, and timezone data are runtime resources.
    return (member.endswith(".py") or member == "lib/certifi/cacert.pem" or
            parts[1:3] == ["tzdata", "zoneinfo"] or
            (len(parts) == 3 and parts[1].endswith(".dist-info") and
             parts[2] in {"METADATA", "entry_points.txt"}))


def process(action, publisher, nonce, observe):
    need(action in ("enroll","read","install") and re.fullmatch("[0-9a-f]{32}",nonce) is not None,"ACTION")
    protected(AREA)
    fd = os.open(AREA,os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        declaration = read(AREA,nonce+".json")
        binding = dict(target(publisher),challenge=nonce)
        need(declaration == dict(parameter="ido-6296-d31fae06-install-"+nonce,
             value=E.canonical(binding).decode("ascii").strip(),binding=binding), "CHALLENGE_CHANGED")
        claim_name = nonce+".accepted.json"
        claim = read(AREA,claim_name) if os.path.lexists(AREA/claim_name) else None
        destination = AREA/("r3-release-"+release.SET)
        if os.path.lexists(destination):
            need(action == "read" and claim is not None, "ALREADY_INSTALLED")
            manifest = read(destination,"release.json")
            need(manifest == dict(job=intake.JOB,database=release.DATABASE,artifacts=release.PINS,
                                  installationHandoff=claim), "DIFFERENT_INSTALLATION")
            release.read_set(destination,0)
            return dict(status="cloud-handoff-artifacts-installed", installationHandoff=claim,
                        artifactSetSha256=release.SET, databaseAccessGranted=False, preflightStarted=False)
        def fresh():
            need(dict(target(publisher),challenge=nonce) == binding, "TARGET_CHANGED")
            return observe(declaration)
        started = time.monotonic_ns()
        first = fresh()
        stamp = datetime.fromisoformat(first["confirmedAt"].replace("Z","+00:00"))
        seconds = (stamp + timedelta(seconds=600) - datetime.now(timezone.utc)).total_seconds()
        need(0 < seconds <= 600, "EXPIRED")
        if claim is None:
            need(action == "enroll" and fresh() == first, "ENROLLMENT_REQUIRED")
            claim = dict(parameterId=first["parameterId"], confirmedAt=first["confirmedAt"],
                         expiresAt=(stamp+timedelta(seconds=600)).isoformat(),
                         handoffSha256=E.sha(E.canonical(binding)),publisherSha256=publisher,
                         challenge=nonce,job=intake.JOB,database=release.DATABASE,
                         monotonicEndNs=started+int(seconds*1e9))
            persist(AREA,claim_name,claim)
        need(claim["parameterId"] == first["parameterId"] and claim["confirmedAt"] == first["confirmedAt"]
             and claim["handoffSha256"] == E.sha(E.canonical(binding)) and claim["challenge"] == nonce
             and claim["publisherSha256"] == publisher and time.monotonic_ns()<claim["monotonicEndNs"], "OTHER_ENROLLMENT")
        def check():
            current = fresh()
            need(current == first and time.monotonic_ns()<claim["monotonicEndNs"],"HANDOFF_CHANGED_OR_EXPIRED")
            return claim
        check()
        if action != "install":
            need(not os.path.lexists(AREA/(nonce+".used.json")), "HANDOFF_SPENT")
            if action == "read" and not os.path.lexists(AREA/(nonce+".reviewed.json")):
                # An independent readback must precede delivery of the package set.
                persist(AREA,nonce+".reviewed.json",claim)
            status = "cloud-install-owner-read-back" if action == "read" else "cloud-install-owner-enrolled"
            return dict(status=status,installationHandoff=claim,artifacts=release.PINS,
                        instance=INSTANCE,databaseAccessGranted=False,preflightStarted=False)
        need(read(AREA,nonce+".reviewed.json")==claim and not os.path.lexists(AREA/(nonce+".used.json")),"READBACK_REQUIRED")
        payload = b"".join(release.read_set(release.INBOX,1000))
        check()
        persist(AREA,nonce+".used.json",claim)
        release.commit_set(payload,claim,check,directory_root=AREA,handoff=claim)
        return dict(status="cloud-handoff-artifacts-installed",installationHandoff=claim,
                    artifactSetSha256=release.SET,databaseAccessGranted=False,preflightStarted=False)
    finally:
        os.close(fd)


def dispatch(arguments, publisher):
    need(sys.platform == "linux" and sys.flags.isolated and not sys.flags.optimize
         and os.geteuid() == os.getuid() == os.getegid() == os.getgid() == 0
         and socket.gethostname().split(".")[0] == "ido-staging-app-01", "ORIGINAL_HOST_REQUIRED")
    need(re.fullmatch("[a-f0-9]{64}",publisher) is not None, "PUBLISHER_DIGEST")
    os.umask(0o077)
    if arguments == ["prepare"]:
        with owner_reader():  # Check the installed SDK before requesting a personal handoff.
            return prepare(publisher)
    need(len(arguments)==2 and arguments[0] in ("enroll","read","install"),"ACTION")
    with owner_reader() as observe:
        return process(arguments[0],publisher,arguments[1],observe)
