"""Linux systemd credential intake for the candidate supervisor, without Docker actions."""
import json
import os
import re
import socket
import stat
import struct
import sys

CREDENTIAL_DIRECTORY = "/run/credentials/ido-mobile-candidate-v1.service"
LIMIT = 4096
FILE_LIMITS = {"runtime": LIMIT, "tls": 32768}
NAMES = ("CANDIDATE_APP_DB_PASSWORD", "CANDIDATE_IDENTITY_DB_PASSWORD", "CANDIDATE_A_PASSWORD", "CANDIDATE_B_PASSWORD")
ROLE_KEYS = {"app-db": (0,), "identity-db": (1,), "api": (0,), "identity": (1, 2, 3)}


class CredentialError(Exception):
    """Only owned constant error codes may cross the caller boundary."""


def execution_id(value):
    if not isinstance(value, str) or not re.fullmatch(r"[a-f0-9]{32}", value):
        raise CredentialError("CREDENTIAL_EXECUTION_ID_INVALID")
    return value


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise CredentialError("CREDENTIAL_DUPLICATE_KEY")
        result[key] = value
    return result


class RuntimeCredentials:
    def __init__(self, identifier, values):
        self.execution_id = identifier
        self._values = [bytearray(value, "ascii") for value in values]
        self._closed = False

    def __repr__(self):
        return "<RuntimeCredentials redacted>"

    def frame(self, role):
        if self._closed:
            raise CredentialError("CREDENTIAL_ALREADY_CLOSED")
        if not isinstance(role, str) or role not in ROLE_KEYS:
            raise CredentialError("CREDENTIAL_ROLE_INVALID")
        result = bytearray()
        for index in ROLE_KEYS[role]:
            result.extend(self._values[index])
            result.append(10)
        return result

    def close(self):
        for value in self._values:
            value[:] = b"\0" * len(value)
        self._closed = True


def parse_credentials(raw, expected_id):
    execution_id(expected_id)
    if not isinstance(raw, (bytes, bytearray)) or not 1 <= len(raw) <= LIMIT:
        raise CredentialError("CREDENTIAL_INPUT_LIMIT")
    try:
        data = json.loads(raw, object_pairs_hook=unique_object)
        if not isinstance(data, dict) or set(data) != {"format", "executionId", "secrets"}:
            raise CredentialError("CREDENTIAL_SCHEMA_INVALID")
        if data["format"] != "ido-linux-runtime-credentials-v1" or data["executionId"] != expected_id:
            raise CredentialError("CREDENTIAL_BINDING_MISMATCH")
        secrets = data["secrets"]
        if not isinstance(secrets, dict) or set(secrets) != set(NAMES):
            raise CredentialError("CREDENTIAL_SCHEMA_INVALID")
        values = [secrets[name] for name in NAMES]
        if any(not isinstance(value, str) or not re.fullmatch(r"[a-f0-9]{64}", value) for value in values):
            raise CredentialError("CREDENTIAL_PASSWORD_INVALID")
        if len(set(values)) != 4:
            raise CredentialError("CREDENTIAL_PASSWORD_REUSE")
        return RuntimeCredentials(expected_id, values)
    except CredentialError:
        raise
    except (ValueError, TypeError, RecursionError, UnicodeError):
        raise CredentialError("CREDENTIAL_JSON_INVALID") from None


def systemd_user_acl(uid):
    """Linux POSIX ACL: root and this named user may read; no group/other access."""
    undefined = 0xffffffff
    return struct.pack("<I", 2) + b"".join(struct.pack("<HHI", *entry) for entry in
        ((1, 4, undefined), (2, 4, uid), (4, 0, undefined), (16, 4, undefined), (32, 0, undefined)))


def check_metadata(item, uid, directory=False, maximum=LIMIT, acl=None):
    if item.st_uid not in (0, uid):
        raise CredentialError("CREDENTIAL_OWNER_INVALID")
    if directory:
        if not stat.S_ISDIR(item.st_mode) or stat.S_IMODE(item.st_mode) & 0o022:
            raise CredentialError("CREDENTIAL_DIRECTORY_UNSAFE")
    elif (not stat.S_ISREG(item.st_mode) or
          (stat.S_IMODE(item.st_mode) & 0o177 and not
           (uid != 0 and item.st_uid == 0 and stat.S_IMODE(item.st_mode) == 0o440 and acl == systemd_user_acl(uid)))
          or item.st_nlink != 1 or not 1 <= item.st_size <= maximum):
        raise CredentialError("CREDENTIAL_FILE_UNSAFE")


def identity(item):
    return (item.st_dev, item.st_ino, item.st_mode, item.st_uid, item.st_gid, item.st_nlink,
            item.st_size, item.st_mtime_ns, item.st_ctime_ns)


def read_private_credential(name):
    """Walk fixed directories by fd; no symlink following and no inherited path override."""
    if not isinstance(name, str) or name not in FILE_LIMITS:
        raise CredentialError("CREDENTIAL_NAME_INVALID")
    maximum = FILE_LIMITS[name]
    if sys.platform != "linux":
        raise CredentialError("CREDENTIAL_LINUX_REQUIRED")
    descriptors = []
    raw = bytearray()
    try:
        uid = os.geteuid()
        directory_flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
        parent = os.open("/", directory_flags)
        descriptors.append(parent)
        check_metadata(os.fstat(parent), uid, directory=True)
        for component in CREDENTIAL_DIRECTORY.strip("/").split("/"):
            parent = os.open(component, directory_flags, dir_fd=parent)
            descriptors.append(parent)
            check_metadata(os.fstat(parent), uid, directory=True)
        # NONBLOCK avoids hanging before fstat if a FIFO was substituted for the credential.
        handle = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC | os.O_NONBLOCK, dir_fd=parent)
        descriptors.append(handle)
        before = os.fstat(handle)
        # systemd may retain root ownership and grant only the service uid an ACL.
        # 0440 alone is insufficient: its group bits may instead grant a real group access.
        acl = os.getxattr(handle, "system.posix_acl_access") if stat.S_IMODE(before.st_mode) == 0o440 else None
        check_metadata(before, uid, maximum=maximum, acl=acl)
        while len(raw) <= maximum:
            chunk = os.read(handle, min(1024, maximum + 1 - len(raw)))
            if not chunk:
                break
            raw.extend(chunk)
        after = os.fstat(handle)
        at_path = os.stat(name, dir_fd=parent, follow_symlinks=False)
        if identity(before) != identity(after) or identity(after) != identity(at_path) or len(raw) != before.st_size:
            raise CredentialError("CREDENTIAL_CHANGED_DURING_READ")
        return bytearray(raw)
    except CredentialError:
        raise
    except (OSError, ValueError):
        raise CredentialError("CREDENTIAL_READ_FAILED") from None
    finally:
        raw[:] = b"\0" * len(raw)
        for handle in reversed(descriptors):
            os.close(handle)


def read_credentials(expected_id):
    execution_id(expected_id)
    raw = read_private_credential("runtime")
    try:
        return parse_credentials(raw, expected_id)
    finally:
        raw[:] = b"\0" * len(raw)


def target_matches():
    if sys.platform != "linux":
        return False
    import pwd
    return socket.gethostname().split(".")[0] == "ido-staging-app-01" and pwd.getpwuid(os.geteuid()).pw_name == "ecs-user"


def main(args=None):
    args = sys.argv[1:] if args is None else args
    if not args:
        print(json.dumps({"status": "preview", "credentialsRead": False, "deploymentReady": False}))
        return 0
    if len(args) != 2 or args[0] != "--check":
        raise CredentialError("CREDENTIAL_INVOCATION_INVALID")
    execution_id(args[1])
    if not target_matches():
        raise CredentialError("CREDENTIAL_TARGET_MISMATCH")
    credential = read_credentials(args[1])
    try:
        print(json.dumps({"status": "credentials-validated-only", "deploymentReady": False,
                          "servicesStarted": False, "tlsValidated": False}))
        return 0
    finally:
        credential.close()


if __name__ == "__main__":
    try:
        sys.exit(main())
    except CredentialError as error:
        print(json.dumps({"status": "credential-check-failed", "code": str(error), "deploymentReady": False}))
        sys.exit(1)
    except Exception:
        print(json.dumps({"status": "credential-check-failed", "code": "CREDENTIAL_UNEXPECTED_FAILURE", "deploymentReady": False}))
        sys.exit(1)
