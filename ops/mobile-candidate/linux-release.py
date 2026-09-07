"""Verify the four public bind-mount inputs without reading credentials or running Docker."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import stat
import sys

SPEC = importlib.util.spec_from_file_location("ido_release_runtime", Path(__file__).with_name("linux-runtime.py"))
RUNTIME = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(RUNTIME)
ROOT_PARTS = ("srv", "ido", "mobile-candidate-v1", "release")
FILE_LIMIT = 32768


class ReleaseError(Exception):
    """Only constant public error codes are reported."""


def identity(item):
    return (item.st_dev, item.st_ino, item.st_mode, item.st_uid, item.st_gid,
            item.st_nlink, item.st_size, item.st_mtime_ns, item.st_ctime_ns)


def checked_metadata(item, directory=False):
    if item.st_uid not in (0, os.geteuid()) or stat.S_IMODE(item.st_mode) & 0o022:
        raise ReleaseError("RELEASE_OWNERSHIP_OR_MODE_INVALID")
    if directory:
        if not stat.S_ISDIR(item.st_mode):
            raise ReleaseError("RELEASE_DIRECTORY_INVALID")
    elif not stat.S_ISREG(item.st_mode) or item.st_nlink != 1 or not 1 <= item.st_size <= FILE_LIMIT:
        raise ReleaseError("RELEASE_FILE_INVALID")
    return item


class VerifiedRelease:
    def __init__(self, identifier, directories, files):
        self.execution_id = identifier
        self._directories = directories
        self._files = files
        self._closed = False

    def __repr__(self):
        return "<VerifiedRelease public-mount-inputs-only>"

    def recheck(self):
        if self._closed:
            raise ReleaseError("RELEASE_ALREADY_CLOSED")
        try:
            for parent, name, handle, snapshot in self._directories:
                current = checked_metadata(os.fstat(handle), directory=True)
                # Directory contents may change; the directory identity and access boundary may not.
                if (current.st_dev, current.st_ino, current.st_mode, current.st_uid, current.st_gid) != snapshot:
                    raise ReleaseError("RELEASE_DIRECTORY_CHANGED")
                entry = checked_metadata(os.stat(name, dir_fd=parent, follow_symlinks=False), directory=True)
                if (entry.st_dev, entry.st_ino, entry.st_mode, entry.st_uid, entry.st_gid) != snapshot:
                    raise ReleaseError("RELEASE_DIRECTORY_CHANGED")
            for row in self._files:
                current = checked_metadata(os.fstat(row["handle"]))
                entry = checked_metadata(os.stat(row["name"], dir_fd=self._directories[-1][2], follow_symlinks=False))
                if identity(current) != row["snapshot"] or identity(entry) != row["snapshot"]:
                    raise ReleaseError("RELEASE_FILE_CHANGED")
            return self.report
        except ReleaseError:
            raise
        except OSError:
            raise ReleaseError("RELEASE_RECHECK_FAILED") from None

    @property
    def report(self):
        if self._closed:
            raise ReleaseError("RELEASE_ALREADY_CLOSED")
        return {"status": "public-release-inputs-verified", "executionId": self.execution_id,
                "files": [{"name": row["name"], "bytes": row["bytes"], "sha256": row["sha256"]} for row in self._files],
                "scope": "four-public-bind-mount-files", "credentialsRead": False, "dockerActionsExecuted": False,
                "dockerMountedFilesVerified": False, "deploymentReady": False}

    def close(self):
        if self._closed:
            return
        self._closed = True
        for row in reversed(self._files):
            os.close(row["handle"])
        for _parent, _name, handle, _snapshot in reversed(self._directories):
            os.close(handle)


def verify_release(execution_id, proxy_address, authority_sha256):
    # Reject unsupported platforms and malformed caller input before /srv or template access.
    RUNTIME.identifier(execution_id); RUNTIME.proxy_address(proxy_address); RUNTIME.digest(authority_sha256)
    return verify_release_inputs(execution_id, authority_sha256)


def verify_release_inputs(execution_id, authority_sha256):
    """Public input bytes depend on the ID, not the not-yet-created edge address."""
    RUNTIME.identifier(execution_id); RUNTIME.digest(authority_sha256)
    if sys.platform != "linux":
        raise ReleaseError("RELEASE_LINUX_REQUIRED")
    template = RUNTIME.render_template(execution_id, authority_sha256)
    realm = RUNTIME.canonical(template["realm"]) + b"\n"
    expected = [*template["launchers"], {"name": f"ido-candidate-{execution_id}-realm.json",
        "bytes": len(realm), "sha256": hashlib.sha256(realm).hexdigest()}]
    directories, files = [], []
    root_fd = None
    try:
        flags = os.O_RDONLY | os.O_CLOEXEC | os.O_NOFOLLOW | os.O_DIRECTORY
        root_fd = os.open("/", flags)
        root_metadata = checked_metadata(os.fstat(root_fd), directory=True)
        root_snapshot = (root_metadata.st_dev, root_metadata.st_ino, root_metadata.st_mode, root_metadata.st_uid, root_metadata.st_gid)
        # Keep every parent descriptor, including /, until the caller closes the verification handle.
        directories.append((root_fd, ".", root_fd, root_snapshot))
        parent = root_fd
        root_fd = None
        for name in (*ROOT_PARTS, execution_id):
            handle = os.open(name, flags, dir_fd=parent)
            try:
                item = checked_metadata(os.fstat(handle), directory=True)
                snapshot = (item.st_dev, item.st_ino, item.st_mode, item.st_uid, item.st_gid)
                directories.append((parent, name, handle, snapshot))
            except BaseException:
                os.close(handle)
                raise
            parent = handle
        for spec in expected:
            # Names originate only from the content-pinned runtime template plus a strict execution ID.
            if Path(spec["name"]).name != spec["name"] or not 1 <= spec["bytes"] <= FILE_LIMIT:
                raise ReleaseError("RELEASE_SPEC_INVALID")
            handle = os.open(spec["name"], os.O_RDONLY | os.O_CLOEXEC | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
            try:
                before = checked_metadata(os.fstat(handle))
                if before.st_size != spec["bytes"]:
                    raise ReleaseError("RELEASE_SIZE_MISMATCH")
                content = bytearray()
                while len(content) <= spec["bytes"]:
                    chunk = os.read(handle, min(4096, spec["bytes"] + 1 - len(content)))
                    if not chunk:
                        break
                    content.extend(chunk)
                if len(content) != spec["bytes"] or hashlib.sha256(content).hexdigest() != spec["sha256"]:
                    raise ReleaseError("RELEASE_DIGEST_MISMATCH")
                after = checked_metadata(os.fstat(handle))
                entry = checked_metadata(os.stat(spec["name"], dir_fd=parent, follow_symlinks=False))
                if identity(before) != identity(after) or identity(entry) != identity(after):
                    raise ReleaseError("RELEASE_FILE_CHANGED")
                files.append({**spec, "handle": handle, "snapshot": identity(after)})
            except BaseException:
                os.close(handle)
                raise
        result = VerifiedRelease(execution_id, directories, files)
        result.recheck()
        directories, files = [], []
        return result
    except ReleaseError:
        raise
    except OSError:
        raise ReleaseError("RELEASE_FILES_UNAVAILABLE") from None
    finally:
        for row in reversed(files):
            os.close(row["handle"])
        for _parent, _name, handle, _snapshot in reversed(directories):
            os.close(handle)
        if root_fd is not None:
            os.close(root_fd)


def main(args=None):
    args = sys.argv[1:] if args is None else args
    if not args:
        print(json.dumps({"status": "preview", "filesRead": False, "credentialsRead": False, "deploymentReady": False}))
        return 0
    if len(args) != 4 or args[0] != "--check":
        raise ReleaseError("RELEASE_INVOCATION_INVALID")
    RUNTIME.identifier(args[1]); RUNTIME.proxy_address(args[2]); RUNTIME.digest(args[3])
    if sys.platform != "linux":
        raise ReleaseError("RELEASE_TARGET_MISMATCH")
    import pwd
    import socket
    if socket.gethostname().split(".")[0] != "ido-staging-app-01" or pwd.getpwuid(os.geteuid()).pw_name != "ecs-user":
        raise ReleaseError("RELEASE_TARGET_MISMATCH")
    verified = verify_release(args[1], args[2], args[3])
    try:
        print(json.dumps(verified.recheck()))
        return 0
    finally:
        verified.close()


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ReleaseError, RUNTIME.RuntimePlanError) as error:
        print(json.dumps({"status": "release-check-failed", "code": str(error), "deploymentReady": False}))
        sys.exit(1)
    except Exception:
        print(json.dumps({"status": "release-check-failed", "code": "RELEASE_UNEXPECTED_FAILURE", "deploymentReady": False}))
        sys.exit(1)
