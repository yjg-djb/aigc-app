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

EXPECTED = {'archivePath': '/home/ecs-user/creation-review11-images-20261021-v1.tar.gz', 'archive': {'bytes': 146350, 'sha256': '169710793a5f38a3d44c33f25a4535e1ba68a7f4c8365defeb191c8a5fe65f70'}, 'inputsSha256': '60b1904d3febc8c33559cabc4753e79c8babd313871fbb320331724b3abd3564', 'unit': 'ido-creation-review11-images-10533ffc414d', 'members': {'build-images.py': {'bytes': 15363, 'sha256': '410ba79c0f6eabe1743147f29ae43484298efc8d05696967b99aadb907a0fe1e'}, 'context/agent/Dockerfile': {'bytes': 1387, 'sha256': 'ec9edb7d1ed7e70de283a9f1cc592602f65806dce4685006681fd0cbdacf65cf'}, 'context/agent/payload/app/agents/design_quality_review.py': {'bytes': 9576, 'sha256': 'e6ec153ed239b8cca40029375734f5cec93a731fbbd1b34bd9ac0ad845901b08'}, 'context/agent/payload/app/agents/image.py': {'bytes': 44317, 'sha256': '8762a32a0c8422044ece8eee5a3cc1b4e121acddf805d0e6ac8b0ad38218f80a'}, 'context/agent/payload/app/agents/image_composition.py': {'bytes': 17448, 'sha256': 'c486cfdf654d73a316abb94d692a2765569123b295836590c5113cf38f42d1d1'}, 'context/agent/payload/app/agents/visual_review.py': {'bytes': 2613, 'sha256': 'a85783541dea9ef393a4d06b5bf513b434abafcaf9bc8286caa3ea0b19fa00f9'}, 'context/agent/payload/app/composition/render.py': {'bytes': 29757, 'sha256': 'a971fdc64e06d3ac0f05f0ffacc722059d17f0c1e462042017c492cf6299e5e2'}, 'context/agent/payload/app/composition/zones.py': {'bytes': 4789, 'sha256': '6bc74994cb0b88b0c820e0ef89663dba68241efe3f642efad5b72e948ebfc1ab'}, 'context/agent/payload/app/schemas/composition.py': {'bytes': 5785, 'sha256': 'a0d436df75969fa2dd3a037c1ebabc755c17ca0d2244def4dd505f3b9fbb19a9'}, 'context/agent/verify-review11-engine-image.py': {'bytes': 99398, 'sha256': '74a3858c2002124b186593434768f509f09279deff78d550242967310e6c102b'}, 'context/api/Dockerfile': {'bytes': 1240, 'sha256': '71d5337a89c23f0f753f4b2cb5a635f511ee77a7f1b8490f41a9001a37e6d13c'}, 'context/api/payload/review11-release-source.json': {'bytes': 83246, 'sha256': 'c2a0faf6b0d7492829dc0d106e76b8d71e1461e1f2a6102b681c1ad81b715f67'}, 'context/api/payload/server/context/design-styles.ts': {'bytes': 9581, 'sha256': 'e330f0ec29df4515e1f0cc3e7017689ab22812e3ad349b5fcebf1413bfcb3fe1'}, 'context/api/payload/server/context/design-zones.ts': {'bytes': 22648, 'sha256': '4cd0f8383f929ed7888a974a7953c6e7f9474ab41659768daeeb98c0e4c387b9'}, 'context/api/payload/verify-api-design-processes.mjs': {'bytes': 7645, 'sha256': '34d9260ea1fa06cf9995ad3278e9278c9d17ea334ec9001b129bcac61a856ed8'}, 'context/api/payload/verify-review11-release-image.mjs': {'bytes': 29235, 'sha256': '0e053722ea29ec71ba9b55af2d3d2139e28b9e5d9d9730f49bee2de876467c6f'}, 'context/engine-image-manifest.json': {'bytes': 72855, 'sha256': '5b2e98b11fa7b22c48c3defea96a263dae520db8af25319ea275f499eac11f0c'}, 'context/inputs.json': {'bytes': 15792, 'sha256': '60b1904d3febc8c33559cabc4753e79c8babd313871fbb320331724b3abd3564'}, 'parent-runtime.py': {'bytes': 22591, 'sha256': '5de33d84fcf5259d52a65a39a441ae2261ced01ddcc31b83d40fd7d68fad04a3'}}}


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
