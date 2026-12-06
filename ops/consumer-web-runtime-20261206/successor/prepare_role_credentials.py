"""Prepare restartable host-encrypted inputs for the existing Shenzhen job."""
import argparse
import fcntl
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import stat
import subprocess
import tempfile

from successor_contract import AGENT, CHANNELS, DB, LOGIN, WEB

DESTINATION = Path("/etc/ido-mobile-candidate-v1/successor")
LOGINS = {"web-db": WEB, "agent-db": AGENT, **{"db-" + service: role for service, role in LOGIN.items()}}
NAMES = (*LOGINS, *("token-" + key for key in CHANNELS if key != "management-web"))


def material(name):
    value = secrets.token_hex(32)
    if name in LOGINS and name not in ("web-db", "agent-db"):
        value = f"postgresql://{LOGINS[name]}:{value}@app-db:5432/{DB}"
    return (value + "\n").encode("ascii")


def unpack(name, value):
    if name in ("web-db", "agent-db") or name.startswith("token-"):
        pattern = rb"([a-f0-9]{64})\n"
    else:
        pattern = (rb"postgresql://" + LOGINS[name].encode() + rb":([a-f0-9]{64})@app-db:5432/" + DB.encode() + rb"\n")
    result = re.fullmatch(pattern, value)
    if not result:
        raise ValueError("INCORRECT_CREDENTIAL_FORMAT")
    return result[1]


def systemd(operation, name, data):
    options = ["--with-key=host"] if operation == "encrypt" else []
    args = ["/usr/bin/systemd-creds", operation, *options, "--name=" + name, "-", "-"]
    result = subprocess.run(args, input=data, capture_output=True, timeout=20, check=False)
    if result.returncode or not 0 < len(result.stdout) < 16384:
        raise ValueError("HOST_CREDENTIAL_" + operation.upper() + "_FAILED")
    return result.stdout


def protected(path, directory):
    info = path.lstat()
    right_type = stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode)
    if not right_type or info.st_uid != 0 or info.st_gid != 0 or info.st_mode & 0o022:
        raise ValueError("UNSAFE_CREDENTIAL_PATH")
    if not directory and (stat.S_IMODE(info.st_mode) != 0o400 or info.st_nlink != 1 or not 0 < info.st_size < 16384):
        raise ValueError("UNSAFE_CREDENTIAL_FILE")


def validate_folder(folder, crypt):
    protected(folder, True)
    if stat.S_IMODE(folder.stat().st_mode) != 0o700 or {p.name for p in folder.iterdir()} != {n + ".cred" for n in NAMES}:
        raise ValueError("CREDENTIAL_SET_INCOMPLETE")
    distinct = set()
    for name in NAMES:
        file = folder / (name + ".cred")
        protected(file, False)
        distinct.add(unpack(name, crypt("decrypt", name, file.read_bytes())))
    if len(distinct) != len(NAMES):
        raise ValueError("CREDENTIALS_NOT_INDEPENDENT")


def seal(folder, create, crypt=systemd):
    for parent in folder.parents:
        protected(parent, True)
    descriptor = os.open(folder.parent, os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        fcntl.flock(descriptor, fcntl.LOCK_EX)
        if folder.exists() or folder.is_symlink():
            validate_folder(folder, crypt)
            return "verified-existing"
        if not create:
            raise ValueError("CREDENTIALS_MISSING")
        pending = Path(tempfile.mkdtemp(prefix=".pending-role-inputs-", dir=folder.parent))
        try:
            for name in NAMES:
                plain = material(name)
                encrypted = crypt("encrypt", name, plain)
                if not hmac.compare_digest(crypt("decrypt", name, encrypted), plain):
                    raise ValueError("HOST_ROUNDTRIP_MISMATCH")
                with (pending / (name + ".cred")).open("xb") as out:
                    os.fchmod(out.fileno(), 0o400)
                    out.write(encrypted)
                    out.flush()
                    os.fsync(out.fileno())
            validate_folder(pending, crypt)
            staging_fd = os.open(pending, os.O_DIRECTORY | os.O_NOFOLLOW)
            try:
                os.fsync(staging_fd)
            finally:
                os.close(staging_fd)
            os.rename(pending, folder)
            os.fsync(descriptor)
        finally:
            if pending.exists():
                for name in NAMES:
                    (pending / (name + ".cred")).unlink(missing_ok=True)
                pending.rmdir()
        return "sealed"
    finally:
        os.close(descriptor)


if __name__ == "__main__":
    from public_database_binding import bindings
    from derive_owner import SITE, read_public, sha

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("seal", "verify"))
    args = parser.parse_args()
    if os.getuid() != 0:
        raise SystemExit("ORIGINAL_HOST_OWNER_REQUIRED")
    os.umask(0o077)
    root = Path("/srv/ido-mobile-candidate-v1/launch-readiness-staged-20261114-v1")
    member = "runtime/linux-runtime-template.json"
    raw = read_public(root, member)
    manifest = read_public(root, "ai-deployment-manifest.json")
    if sha(manifest) != SITE["manifest"] or sha(raw) != SITE["template"] or bindings(json.loads(raw))["expected_db"] != DB:
        raise SystemExit("ORIGINAL_JOB_MISMATCH")
    try:
        status = seal(DESTINATION, args.action == "seal")
    except (OSError, ValueError, subprocess.SubprocessError):
        raise SystemExit("HOST_CREDENTIAL_PREPARATION_FAILED") from None
    print(json.dumps({"status": status, "databaseRoles": len(LOGINS), "channelTokens": len(NAMES) - len(LOGINS)}))
