"""Authenticate EA transfer on its host; publish new fixed directories without replacement.

No unit/host-key/nginx mutation. An independent SHA256 receipt is mandatory.
The credential directory is the commit point; a crash can leave an unused public
CA directory, never a partially populated credential directory. Existing paths
are refused, including remnants from an interrupted attempt.
"""
import base64
import ctypes
import datetime
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import secrets
import select
import stat
import sys
import time

SPEC = importlib.util.spec_from_file_location("ido_receive_seal", Path(__file__).with_name("linux-seal.py"))
S = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(S)
Error = S.SealError
require = S.require
LIMIT = 65535
CREDENTIAL_PARENT = "/etc"
CREDENTIAL_DIRECTORY = "ido-mobile-candidate-v1"
AUTHORITY_PARENT = "/etc/nginx"
AUTHORITY_DIRECTORY = "ido-mobile-candidate"
FLAGS = {"hostKeyCreated": False, "credentialsInstalled": False,
         "pythonDumpableDisabled": True, "execMemoryDumpFilterZero": True,
         "privilegedHostDumpAndSwapProtectionVerified": False, "servicesStarted": False,
         "encryptedServiceActivationVerified": False, "deploymentReady": False}


def read_input(fd, timeout=15):
    require(not os.isatty(fd), "RECEIVE_TTY_REFUSED")
    result = bytearray()
    deadline = time.monotonic() + timeout
    while len(result) <= LIMIT:
        remaining = deadline - time.monotonic()
        require(remaining > 0 and select.select([fd], [], [], remaining)[0], "RECEIVE_INPUT_TIMEOUT")
        chunk = os.read(fd, min(4096, LIMIT + 1 - len(result)))
        if not chunk:
            require(bool(result), "RECEIVE_EMPTY_INPUT")
            return result
        result.extend(chunk)
    raise Error("RECEIVE_INPUT_LIMIT")


def parse_bundle(raw, identifier, pin, receipt):
    S.binding(identifier, pin)
    S.binding(identifier, receipt)
    require(isinstance(raw, (bytes, bytearray)) and 1 <= len(raw) <= LIMIT, "RECEIVE_INPUT_LIMIT")
    require(hashlib.sha256(raw).hexdigest() == receipt, "RECEIVE_RECEIPT_MISMATCH")
    try:
        value = json.loads(raw, object_pairs_hook=S.sibling("linux-credentials").unique_object)
        require(isinstance(value, dict) and set(value) ==
                {"format", "status", "executionId", "authorityPin", "encrypted", "authorityPem", "tlsReport", *FLAGS},
                "RECEIVE_SCHEMA_INVALID")
        require(value["format"] == "ido-linux-sealed-bundle-v1" and value["status"] == "sealed-transfer-only"
                and value["executionId"] == identifier and value["authorityPin"] == pin, "RECEIVE_BINDING_MISMATCH")
        require(all(value[key] is expected for key, expected in FLAGS.items()), "RECEIVE_FLAGS_INVALID")
        encrypted = value["encrypted"]
        require(isinstance(encrypted, dict) and set(encrypted) == {"runtime", "tls"}, "RECEIVE_PAIR_REQUIRED")
        for cipher in encrypted.values():
            require(isinstance(cipher, str) and 44 <= len(cipher) <= 49152
                    and re.fullmatch(r"[A-Za-z0-9+/=]+(?:\n[A-Za-z0-9+/=]+)*\n?", cipher), "RECEIVE_CIPHER_FORMAT")
            compact = cipher.replace("\n", "")
            binary = base64.b64decode(compact, validate=True)
            require(32 <= len(binary) <= 32768 and base64.b64encode(binary).decode("ascii") == compact,
                    "RECEIVE_CIPHER_FORMAT")
        tls = S.sibling("linux-tls")
        _, authorities = tls.certificates(value["authorityPem"], 1)
        require(hashlib.sha256(authorities[0]).hexdigest() == pin, "RECEIVE_AUTHORITY_MISMATCH")
        require(isinstance(value["tlsReport"], dict), "RECEIVE_REPORT_INVALID")
        return value
    except Error:
        raise
    except Exception:
        raise Error("RECEIVE_BUNDLE_INVALID") from None


def verify_bundle(raw, identifier, pin, receipt):
    """Return public/ciphertext data only, after actual authenticated host decryption."""
    S.harden_process()
    value = parse_bundle(raw, identifier, pin, receipt)
    S.require_readonly_host_view()
    recovered = []
    material = None
    try:
        with S.HostKeyGuard() as guard:
            for name in ("runtime", "tls"):
                guard.verify()
                recovered.append(S.run_command(["/usr/bin/systemd-creds", "decrypt", "--name=" + name,
                                                "--newline=no", "-", "-"], value["encrypted"][name].encode("ascii")))
            # Reuse validators, including duplicate fields, execution IDs, password
            # independence, exact SAN, chain, key, CA pin and remaining validity.
            credentials = S.sibling("linux-credentials")
            runtime = credentials.parse_credentials(recovered[0], identifier)
            runtime.close()
            validator = S.sibling("linux-tls")
            material = validator.validate_tls(recovered[1], identifier, pin)
            private_tls = validator.parse_tls(recovered[1], identifier, pin)
            require(private_tls["authorityPem"] == value["authorityPem"], "RECEIVE_PUBLIC_AUTHORITY_MISMATCH")
            report = material.report
            claimed = value["tlsReport"]
            require(set(claimed) == set(report), "RECEIVE_REPORT_INVALID")
            for field in report:
                if field != "validatedAtUtc":
                    require(type(claimed[field]) is type(report[field]) and claimed[field] == report[field],
                            "RECEIVE_REPORT_MISMATCH")
            stamp = datetime.datetime.fromisoformat(claimed["validatedAtUtc"])
            require(stamp.tzinfo is not None and report["notBeforeEpoch"] <= stamp.timestamp() <= time.time() + 5,
                    "RECEIVE_REPORT_TIME_INVALID")
            guard.verify()
        return value
    except Error:
        raise
    except Exception:
        raise Error("RECEIVE_AUTHENTICATION_FAILED") from None
    finally:
        if material is not None:
            material.close()
        for data in recovered:
            data[:] = b"\0" * len(data)


class Directory:
    """Pinned root-owned ancestry; names and handles must still identify each other."""
    def __init__(self, path):
        self.entries = []
        try:
            current = None
            for name in ("/", *Path(path).parts[1:]):
                fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC | os.O_NOFOLLOW, dir_fd=current)
                info = os.fstat(fd)
                self.entries.append((current, name, fd, (info.st_dev, info.st_ino)))
                current = fd
            self.fd = current
            self.check()
        except BaseException:
            self.close()
            raise

    def check(self):
        for parent, name, fd, identity in self.entries:
            for item in (os.fstat(fd), os.stat(name, dir_fd=parent, follow_symlinks=False)):
                require(stat.S_ISDIR(item.st_mode) and item.st_uid == 0 and item.st_gid == 0
                        and not stat.S_IMODE(item.st_mode) & 0o022
                        and (item.st_dev, item.st_ino) == identity, "RECEIVE_DIRECTORY_UNSAFE")

    def close(self):
        for _, _, fd, _ in reversed(self.entries):
            os.close(fd)
        self.entries = []


def rename_new(parent, source, destination):
    libc = ctypes.CDLL(None, use_errno=True)
    rename = libc.renameat2
    rename.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
    rename.restype = ctypes.c_int
    require(rename(parent, source.encode("ascii"), parent, destination.encode("ascii"), 1) == 0,
            "RECEIVE_DESTINATION_EXISTS_OR_RENAME_FAILED")


class NewDirectory:
    def __init__(self, parent, final, files, mode):
        self.parent, self.final, self.mode = parent, final, mode
        self.name = ".ido-receive-" + secrets.token_hex(16)
        self.fd, self.identity, self.files, self.published = None, None, {}, False
        try:
            os.mkdir(self.name, 0o700, dir_fd=parent.fd)
            self.fd = os.open(self.name, os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC | os.O_NOFOLLOW, dir_fd=parent.fd)
            os.fchown(self.fd, 0, 0)
            self.identity = os.fstat(self.fd).st_ino
            for name, (data, permissions) in files.items():
                fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_CLOEXEC | os.O_NOFOLLOW,
                             permissions, dir_fd=self.fd)
                try:
                    self.files[name] = os.fstat(fd).st_ino
                    os.fchown(fd, 0, 0)
                    os.fchmod(fd, permissions)
                    offset = 0
                    while offset < len(data):
                        count = os.write(fd, data[offset:])
                        require(count > 0, "RECEIVE_WRITE_FAILED")
                        offset += count
                    os.fsync(fd)
                finally:
                    os.close(fd)
            os.fchmod(self.fd, mode)
            os.fsync(self.fd)
        except BaseException:
            self.rollback()
            self.close()
            raise

    def publish(self):
        self.parent.check()
        require(os.stat(self.name, dir_fd=self.parent.fd, follow_symlinks=False).st_ino == self.identity,
                "RECEIVE_STAGE_CHANGED")
        rename_new(self.parent.fd, self.name, self.final)
        self.name, self.published = self.final, True
        os.fsync(self.parent.fd)

    def rollback(self):
        # Delete only files created by this transaction, through the still-pinned
        # directory. Refuse interference rather than deleting any replacement.
        if self.fd is None:
            return
        self.parent.check()
        item = os.stat(self.name, dir_fd=self.parent.fd, follow_symlinks=False)
        require(stat.S_ISDIR(item.st_mode) and item.st_ino == self.identity, "RECEIVE_ROLLBACK_CHANGED")
        require(set(os.listdir(self.fd)) == set(self.files), "RECEIVE_ROLLBACK_CHANGED")
        for name, inode in self.files.items():
            item = os.stat(name, dir_fd=self.fd, follow_symlinks=False)
            require(stat.S_ISREG(item.st_mode) and item.st_ino == inode and item.st_nlink == 1,
                    "RECEIVE_ROLLBACK_CHANGED")
        for name in self.files:
            os.unlink(name, dir_fd=self.fd)
        os.rmdir(self.name, dir_fd=self.parent.fd)
        os.fsync(self.parent.fd)

    def close(self):
        if self.fd is not None:
            os.close(self.fd)
            self.fd = None


def install(raw, identifier, pin, receipt):
    require(S.target_matches(), "RECEIVE_TARGET_MISMATCH")
    value = verify_bundle(raw, identifier, pin, receipt)
    parents, stages = [], []
    try:
        for path, name in ((AUTHORITY_PARENT, AUTHORITY_DIRECTORY), (CREDENTIAL_PARENT, CREDENTIAL_DIRECTORY)):
            parent = Directory(path)
            parents.append(parent)
            try:
                os.stat(name, dir_fd=parent.fd, follow_symlinks=False)
            except FileNotFoundError:
                pass
            else:
                raise Error("RECEIVE_DESTINATION_EXISTS")
        authority = NewDirectory(parents[0], AUTHORITY_DIRECTORY,
                                 {"authority.pem": (value["authorityPem"].encode("ascii"), 0o444)}, 0o755)
        stages.append(authority)
        record = json.dumps({"format": "ido-linux-received-v1", "executionId": identifier,
                             "authorityPin": pin, "bundleSha256": receipt, "deploymentReady": False},
                            separators=(",", ":")).encode("ascii") + b"\n"
        credentials = NewDirectory(parents[1], CREDENTIAL_DIRECTORY,
                                   {**{name + ".cred": (cipher.encode("ascii"), 0o400)
                                       for name, cipher in value["encrypted"].items()},
                                    "receipt.json": (record, 0o400)}, 0o700)
        stages.append(credentials)
        authority.publish()
        credentials.publish()
        for parent in parents:
            parent.check()
        return {"status": "installed-not-activated", "executionId": identifier, "bundleSha256": receipt,
                "authorityPin": pin, "authenticatedBindingsVerified": True, "servicesStarted": False,
                "deploymentReady": False}
    except BaseException:
        # Once the credential commit is visible, keep the complete installation
        # for inspection (e.g. fsync failure); never report success or remove it.
        if not (len(stages) == 2 and stages[1].published):
            for stage in reversed(stages):
                stage.rollback()
        raise
    finally:
        for stage in reversed(stages):
            stage.close()
        for parent in reversed(parents):
            parent.close()


def main(args=None):
    args = sys.argv[1:] if args is None else args
    if not args:
        print(json.dumps({"status": "preview", "inputRead": False, "credentialsInstalled": False,
                          "servicesStarted": False, "deploymentReady": False}))
        return 0
    require(len(args) == 4 and args[0] in ("--install", "--inside-install"), "RECEIVE_INVOCATION_INVALID")
    S.binding(args[1], args[2])
    S.binding(args[1], args[3])
    require(S.target_matches(), "RECEIVE_TARGET_MISMATCH")
    require(not sys.stdin.isatty(), "RECEIVE_TTY_REFUSED")
    S.harden_process()
    if args[0] == "--install":
        output = S.run_command(["/usr/bin/unshare", "--mount", "--net", "--fork", "--kill-child",
                                "/usr/bin/python3", "-I", "-B", str(Path(__file__).resolve()),
                                "--inside-install", *args[1:]], timeout=60, inherited_stdin=True)
        print(output.decode("ascii").strip())
        return 0
    S.prepare_namespace()
    raw = read_input(sys.stdin.fileno())
    print(json.dumps(install(raw, *args[1:])))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as error:
        print(json.dumps({"status": "receive-failed", "code": str(error) if isinstance(error, Error)
                          else "RECEIVE_UNEXPECTED_FAILURE", "deploymentReady": False}))
        sys.exit(1)
