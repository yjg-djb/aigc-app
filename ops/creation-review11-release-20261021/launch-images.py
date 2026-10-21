"""Verify one uploaded package, extract to an exclusive root-owned job and launch once."""

import hashlib
import io
import json
import os
import re
import socket
import stat
import subprocess
import tarfile
from pathlib import Path, PurePosixPath

EXPECTED = None


def require(ok, code):
    if not ok:
        raise ValueError(code)


def pin(raw):
    return {"bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}


def held_archive():
    fd = os.open(
        EXPECTED["archivePath"], os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC
    )
    with os.fdopen(fd, "rb") as stream:
        info = os.fstat(stream.fileno())
        require(
            stat.S_ISREG(info.st_mode)
            and info.st_nlink == 1
            and info.st_size == EXPECTED["archive"]["bytes"],
            "REVIEW11_UPLOAD_FILE",
        )
        raw = stream.read(EXPECTED["archive"]["bytes"] + 1)
    require(pin(raw) == EXPECTED["archive"], "REVIEW11_UPLOAD_CHANGED")
    return raw


def unpacked(raw):
    result = {}
    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz") as archive:
        members = archive.getmembers()
        require(
            0 < len(members) <= 100 and sum(m.size for m in members) <= 8_000_000,
            "REVIEW11_UPLOAD_LIMIT",
        )
        for member in members:
            name = member.name
            path = PurePosixPath(name)
            require(
                member.isfile()
                and 0 <= member.size <= 4_000_000
                and path.as_posix() == name
                and not path.is_absolute()
                and ".." not in path.parts
                and name not in result
                and not any(c in name for c in ("\\", ":", "\0", "\r", "\n")),
                "REVIEW11_UPLOAD_PATH",
            )
            content = archive.extractfile(member).read()
            require(pin(content) == EXPECTED["members"].get(name), "REVIEW11_UPLOAD_MEMBER")
            result[name] = content
    require(
        set(result) == set(EXPECTED["members"])
        and "build-images.py" in result
        and "parent-runtime.py" in result
        and "context/inputs.json" in result,
        "REVIEW11_UPLOAD_MEMBERSHIP",
    )
    require(
        pin(result["context/inputs.json"])["sha256"] == EXPECTED["inputsSha256"],
        "REVIEW11_UPLOAD_INPUTS",
    )
    return result


def launch():
    require(
        os.geteuid() == 0 and socket.gethostname().split(".")[0] == "ido-staging-app-01",
        "REVIEW11_BUILD_WRONG_HOST",
    )
    require(
        isinstance(EXPECTED, dict)
        and re.fullmatch("ido-creation-review11-images-[a-f0-9]{12}", EXPECTED["unit"]),
        "REVIEW11_LAUNCHER_UNSEALED",
    )
    contents = unpacked(held_archive())
    base = Path("/var/tmp")
    base_info = base.lstat()
    require(stat.S_ISDIR(base_info.st_mode) and base_info.st_uid == 0, "REVIEW11_JOB_PARENT")
    folder = base / EXPECTED["unit"]
    os.umask(0o077)
    folder.mkdir(mode=0o700)
    for name, raw in sorted(contents.items()):
        path = folder / name
        path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        fd = os.open(
            path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o400
        )
        with os.fdopen(fd, "wb") as stream:
            stream.write(raw)
            stream.flush()
            os.fsync(stream.fileno())
    with (folder / "progress.log").open("x"):
        pass
    result = subprocess.run(
        [
            "/usr/bin/systemd-run",
            "--unit=" + EXPECTED["unit"],
            "--property=Type=exec",
            "--property=User=root",
            "--property=Restart=no",
            "--property=UMask=0077",
            "--property=RuntimeMaxSec=3600",
            "--property=StandardInput=null",
            "--property=StandardOutput=append:" + str(folder / "progress.log"),
            "--property=StandardError=append:" + str(folder / "progress.log"),
            "/usr/bin/python3",
            "-I",
            "-B",
            "-u",
            str(folder / "build-images.py"),
            str(folder / "context"),
            EXPECTED["inputsSha256"],
            str(folder / "receipt.json"),
        ],
        capture_output=True,
        timeout=20,
        env={"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8"},
    )
    require(result.returncode == 0, "REVIEW11_LAUNCH_UNCONFIRMED_CHECK_STATUS_DO_NOT_RETRY")
    return {
        "status": "creation-review11-images-launched",
        "unit": EXPECTED["unit"],
        "log": str(folder / "progress.log"),
        "automaticRetry": False,
        "rolloutReady": False,
    }


if __name__ == "__main__":
    try:
        print(json.dumps(launch(), sort_keys=True))
    except Exception as error:
        code = (
            str(error)
            if isinstance(error, ValueError)
            else "REVIEW11_LAUNCH_FAILED_CHECK_STATUS_DO_NOT_RETRY"
        )
        if not re.fullmatch("[A-Z0-9_]{1,120}", code):
            code = "REVIEW11_LAUNCH_FAILED_CHECK_STATUS_DO_NOT_RETRY"
        raise SystemExit(code) from None
