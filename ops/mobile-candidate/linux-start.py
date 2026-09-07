"""Bounded public mount inspection and one-use private startup streams."""
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path, PurePosixPath
import selectors
import signal
import subprocess
import sys
import tarfile
import tempfile
import time

SPEC = importlib.util.spec_from_file_location("ido_start_docker", Path(__file__).with_name("linux-docker.py"))
DOCKER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(DOCKER)
FRAME_LIMIT = 32768
ARCHIVE_LIMIT = 65536


class StartError(Exception):
    """Only constant public error codes are allowed."""


def require(value, code):
    if not value:
        raise StartError(code)


def verify_copied_file(raw, target, expected):
    """Read one bounded regular TAR member in memory, never extract to a path."""
    require(isinstance(raw, bytes) and 0 < len(raw) <= ARCHIVE_LIMIT, "START_MOUNT_ARCHIVE_LIMIT")
    require(isinstance(target, str) and target.startswith("/") and ".." not in PurePosixPath(target).parts, "START_MOUNT_TARGET_INVALID")
    try:
        with tarfile.open(fileobj=io.BytesIO(raw), mode="r:") as archive:
            members = archive.getmembers()
            require(len(members) == 1, "START_MOUNT_ARCHIVE_MEMBERS")
            member = members[0]
            require(member.isfile() and not member.issparse() and not member.linkname
                    and member.name == PurePosixPath(target).name, "START_MOUNT_ARCHIVE_MEMBER_INVALID")
            require(0 < member.size == expected["bytes"] <= FRAME_LIMIT, "START_MOUNT_FILE_SIZE")
            with archive.extractfile(member) as stream:
                data = stream.read(FRAME_LIMIT + 1)
            require(len(data) == expected["bytes"] and hashlib.sha256(data).hexdigest() == expected["sha256"], "START_MOUNT_FILE_DIGEST")
    except StartError:
        raise
    except (OSError, ValueError, TypeError, KeyError, tarfile.TarError):
        raise StartError("START_MOUNT_ARCHIVE_INVALID") from None
    return {"target": target, "bytes": len(data), "sha256": expected["sha256"]}


def inspect_public_mounts(command, container, service, release_files):
    identifier = DOCKER.resource_id(container["Id"])
    expected = {item["name"]: item for item in release_files}
    result = []
    for mount in service.get("volumes", []):
        if mount["type"] != "bind":
            continue
        spec = expected.get(PurePosixPath(mount["source"]).name)
        require(spec is not None and mount["read_only"] is True, "START_MOUNT_SPEC_INVALID")
        raw = command(["container", "cp", identifier + ":" + mount["target"], "-"])
        result.append(verify_copied_file(raw, mount["target"], spec))
    return result


def validate_frame(frame, role, execution_id):
    DOCKER.RUNTIME.identifier(execution_id)
    require(isinstance(frame, bytearray) and 0 < len(frame) <= FRAME_LIMIT, "START_FRAME_LIMIT")
    if role == "edge":
        try:
            value = DOCKER.RUNTIME.decode(frame, FRAME_LIMIT)
            require(isinstance(value, dict) and set(value) == {"id", "origin", "key", "certificate"}, "START_FRAME_SCHEMA")
            require(value["id"] == execution_id and value["origin"] == "https://staging.fcztcx.com", "START_FRAME_BINDING")
            require(isinstance(value["key"], str) and isinstance(value["certificate"], str), "START_FRAME_SCHEMA")
        except DOCKER.RUNTIME.RuntimePlanError:
            raise StartError("START_FRAME_SCHEMA") from None
    else:
        require(role in ("api", "app-db", "identity-db", "identity"), "START_FRAME_ROLE")
        rows = frame.split(b"\n")
        count = 3 if role == "identity" else 1
        require(len(rows) == count + 1 and rows[-1] == b"" and
                all(len(row) == 64 and all(byte in b"0123456789abcdef" for byte in row) for row in rows[:-1]), "START_FRAME_SCHEMA")


class Attachment:
    """Linux Docker attach client. Stopping this client alone does not stop Docker.

    The supervising owner must stop the independently verified container before
    closing an attachment on normal shutdown, and must close the ingress on failure.
    """
    def __init__(self, identifier):
        DOCKER.resource_id(identifier)
        require(sys.platform == "linux", "START_LINUX_REQUIRED")
        self._sent = False
        self._closed = False
        self._config = tempfile.TemporaryDirectory(prefix="ido-attach-")
        try:
            self._process = subprocess.Popen(["/usr/bin/docker", "--config", self._config.name,
                "--host", "unix:///var/run/docker.sock", "container", "start", "--attach", "--interactive", identifier],
                env=DOCKER.ENVIRONMENT, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                start_new_session=True, bufsize=0)
        except (OSError, ValueError):
            self._config.cleanup()
            raise StartError("START_ATTACH_FAILED") from None

    def __repr__(self):
        return "<Attachment startup-input-redacted>"

    def send(self, frame, role, execution_id, timeout=8):
        try:
            return self._send(frame, role, execution_id, timeout)
        finally:
            if isinstance(frame, bytearray):
                frame[:] = b"\0" * len(frame)

    def _send(self, frame, role, execution_id, timeout):
        require(not self._closed and not self._sent, "START_INPUT_ALREADY_USED")
        validate_frame(frame, role, execution_id)
        require(0 < timeout <= 8, "START_INPUT_TIMEOUT_INVALID")
        self._sent = True
        end = time.monotonic() + timeout
        try:
            handle = self._process.stdin.fileno()
            os.set_blocking(handle, False)
            offset = 0
            with selectors.DefaultSelector() as selector:
                selector.register(handle, selectors.EVENT_WRITE)
                while offset < len(frame):
                    remaining = end - time.monotonic()
                    require(remaining > 0 and selector.select(remaining), "START_INPUT_TIMEOUT")
                    require(self._process.poll() is None, "START_ATTACH_EXITED")
                    try:
                        count = os.write(handle, memoryview(frame)[offset:offset + 4096])
                    except BlockingIOError:
                        continue
                    require(count > 0, "START_INPUT_WRITE_FAILED")
                    offset += count
            self._process.stdin.close()
        except StartError:
            raise
        except (OSError, ValueError):
            raise StartError("START_INPUT_WRITE_FAILED") from None

    def poll(self):
        return self._process.poll()

    def close(self):
        if self._closed:
            return
        try:
            if not self._process.stdin.closed:
                self._process.stdin.close()
            try:
                os.killpg(self._process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            self._process.wait(timeout=2)
        except (OSError, subprocess.SubprocessError):
            raise StartError("START_ATTACH_CLOSE_UNCONFIRMED") from None
        finally:
            self._config.cleanup()
        self._closed = True


def main(args=None):
    args = sys.argv[1:] if args is None else args
    require(not args, "START_INVOCATION_INVALID")
    print(json.dumps({"status": "preview", "credentialsRead": False, "containersStarted": False, "deploymentReady": False}))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        print(json.dumps({"status": "startup-input-failed", "code": "START_INVOCATION_FAILED", "deploymentReady": False}))
        sys.exit(1)
