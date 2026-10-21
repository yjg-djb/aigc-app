"""Sealed R11 runtime derivation preview; reads private inputs, emits only public digests.

This is NOT a switch preflight. The entry never stages files, invokes runtime code,
Docker/systemd/database commands, decrypts credentials, closes admission or switches
services. Runtime configuration is held only in memory and must never be printed.
"""

import gc
import hashlib
import json
import os
import re
import socket
import stat
import sys
import types
from pathlib import PurePosixPath

DERIVATION_SOURCE = None
SPEC = None
EXPECTED_RECEIPT = None

BEFORE = "/srv/ido-mobile-candidate-v1/creation-review10-20261020-v1"
RECEIPT = "/var/tmp/ido-creation-review11-images-0980bcc4c075/receipt.json"
WEB = "/home/ecs-user/creation-review11-management-web-20261021-v1.tar.gz"
MANIFEST = "ai-deployment-manifest.json"
TEMPLATE = "runtime/linux-runtime-template.json"
WEB_MANIFEST = "management-web/management-web-manifest.json"
PARENT_SHA = "134da01ef409aa50cb8a3861512f3b7a4c9b0996049d2c4b8cc2a050b70fa6b0"
INPUTS_SHA = "9dda1e8ded00b15210a2444ba020ddb039a6b9ec2759a29e91c0ca2812d9242b"
RECEIPT_SHA = "17e5ef00fd4467fcacde990f91d5e8bdecb6f87ae51eb9e16336d1d1fb9e0072"
WEB_SHA = "11dd74579cc84b0f0204a4fd9626ce8c17edcca650ab0c544b8528fa8a4f7172"
WEB_BYTES = 272815
FILE_LIMIT = 8 * 1024 * 1024
TOTAL_LIMIT = 64 * 1024 * 1024
PENDING_CHECKS = [
    "current service selection, health, units, TLS and deployment lease",
    "database identity, recommendation/viewing-history catalogs and idle work",
    "closed-writer snapshot and old-version data compatibility",
    "encrypted backup and isolated restore rehearsal",
    "current retention execution and coordinated timer handover",
    "three-artifact switch and bounded recovery rehearsal",
    "authenticated product flows, browser acceptance and real model quality",
]


def require(ok, code):
    if ok is not True:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def strict_json(raw):
    def pairs(rows):
        result = {}
        for key, value in rows:
            require(key not in result, "REVIEW11_PREVIEW_JSON")
            result[key] = value
        return result

    def constant(_value):
        raise ValueError("REVIEW11_PREVIEW_JSON")

    try:
        result = json.loads(raw.decode("utf-8"), object_pairs_hook=pairs, parse_constant=constant)
    except (ValueError, TypeError, UnicodeError):
        raise ValueError("REVIEW11_PREVIEW_JSON") from None
    require(type(result) is dict, "REVIEW11_PREVIEW_JSON")
    return result


def relative(name):
    require(type(name) is str and 0 < len(name) <= 512, "REVIEW11_PREVIEW_PATH")
    path = PurePosixPath(name)
    require(
        path.as_posix() == name
        and not path.is_absolute()
        and name != "."
        and ".." not in path.parts
        and "\\" not in name
        and ":" not in name
        and all(ord(c) >= 32 and ord(c) != 127 for c in name),
        "REVIEW11_PREVIEW_PATH",
    )
    return path.parts


def identity(info):
    return (info.st_dev, info.st_ino, info.st_mode, info.st_uid, info.st_gid)


def signature(info):
    return (*identity(info), info.st_nlink, info.st_size, info.st_mtime_ns, info.st_ctime_ns)


def directory_policy(path, info, user_uid):
    require(stat.S_ISDIR(info.st_mode), "REVIEW11_PREVIEW_DIRECTORY")
    if path == "/home/ecs-user":
        require(
            info.st_uid in (0, user_uid) and not info.st_mode & 0o022,
            "REVIEW11_PREVIEW_UPLOAD_DIRECTORY",
        )
    elif path == "/var/tmp":
        require(
            info.st_uid == 0 and (not info.st_mode & 0o022 or bool(info.st_mode & stat.S_ISVTX)),
            "REVIEW11_PREVIEW_SHARED_DIRECTORY",
        )
    else:
        require(
            info.st_uid == 0 and not info.st_mode & 0o022,
            "REVIEW11_PREVIEW_DIRECTORY",
        )
    if path == str(PurePosixPath(RECEIPT).parent):
        require(stat.S_IMODE(info.st_mode) == 0o700, "REVIEW11_PREVIEW_RECEIPT_DIRECTORY")


def file_policy(kind, info, user_uid, limit):
    owners = (0, user_uid) if kind == "web" else (0,)
    require(
        stat.S_ISREG(info.st_mode)
        and info.st_uid in owners
        and not info.st_mode & 0o022
        and info.st_nlink == 1
        and 0 <= info.st_size <= limit,
        "REVIEW11_PREVIEW_FILE",
    )
    if kind == "receipt":
        require(
            stat.S_IMODE(info.st_mode) == 0o600 and info.st_size > 0,
            "REVIEW11_PREVIEW_RECEIPT_FILE",
        )


class Snapshot:
    """Bounded no-link reads through held directory/file FDs; no recursive discovery."""

    def __init__(self, user_uid):
        self.user_uid = user_uid
        self.descriptors = []
        self.directories = {}
        self.bindings = []
        self.files = {}
        self.total = 0

    def __enter__(self):
        return self

    def __exit__(self, *_error):
        self.close()

    def close(self):
        for fd in reversed(self.descriptors):
            os.close(fd)
        self.descriptors.clear()
        self.files.clear()
        self.directories.clear()
        self.bindings.clear()

    def _directory(self, path):
        if path in self.directories:
            return self.directories[path]
        flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
        if path == "/":
            fd = os.open("/", flags)
            parent, name = None, "/"
        else:
            p = PurePosixPath(path)
            parent, name = self._directory(str(p.parent)), p.name
            fd = os.open(name, flags, dir_fd=parent)
        self.descriptors.append(fd)
        info = os.fstat(fd)
        directory_policy(path, info, self.user_uid)
        self.directories[path] = fd
        self.bindings.append((parent, name, fd, identity(info)))
        return fd

    def _check_directories(self):
        for parent, name, fd, original in self.bindings:
            named = os.stat(name, dir_fd=parent, follow_symlinks=False)
            require(
                original == identity(os.fstat(fd)) == identity(named),
                "REVIEW11_PREVIEW_DIRECTORY_CHANGED",
            )

    def _read_fd(self, fd, size, limit):
        require(0 <= size <= limit, "REVIEW11_PREVIEW_FILE_LIMIT")
        os.lseek(fd, 0, os.SEEK_SET)
        chunks, remaining = [], size + 1
        while remaining:
            block = os.read(fd, min(remaining, 1024 * 1024))
            if not block:
                break
            chunks.append(block)
            remaining -= len(block)
        raw = b"".join(chunks)
        require(len(raw) == size, "REVIEW11_PREVIEW_FILE_CHANGED")
        return raw

    def read(self, path, kind, limit=FILE_LIMIT):
        require(
            (kind == "runtime" and path.startswith(BEFORE + "/"))
            or (kind == "receipt" and path == RECEIPT)
            or (kind == "web" and path == WEB),
            "REVIEW11_PREVIEW_INPUT_SCOPE",
        )
        relative(path[1:])
        if path in self.files:
            row = self.files[path]
            require(row["kind"] == kind, "REVIEW11_PREVIEW_INPUT_SCOPE")
            return row["raw"]
        require(len(self.files) < 103, "REVIEW11_PREVIEW_FILE_COUNT")
        p = PurePosixPath(path)
        parent = self._directory(str(p.parent))
        fd = os.open(
            p.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=parent
        )
        self.descriptors.append(fd)
        before = os.fstat(fd)
        file_policy(kind, before, self.user_uid, limit)
        require(self.total + before.st_size <= TOTAL_LIMIT, "REVIEW11_PREVIEW_TOTAL_LIMIT")
        raw = self._read_fd(fd, before.st_size, limit)
        original = signature(before)
        require(
            original
            == signature(os.fstat(fd))
            == signature(os.stat(p.name, dir_fd=parent, follow_symlinks=False)),
            "REVIEW11_PREVIEW_FILE_CHANGED",
        )
        self._check_directories()
        self.total += len(raw)
        self.files[path] = {
            "fd": fd,
            "parent": parent,
            "name": p.name,
            "kind": kind,
            "signature": original,
            "sha256": sha(raw),
            "raw": raw,
            "limit": limit,
        }
        return raw

    def verify(self):
        self._check_directories()
        for row in self.files.values():
            before = os.fstat(row["fd"])
            require(
                row["signature"]
                == signature(before)
                == signature(os.stat(row["name"], dir_fd=row["parent"], follow_symlinks=False)),
                "REVIEW11_PREVIEW_INPUT_CHANGED",
            )
            raw = self._read_fd(row["fd"], before.st_size, row["limit"])
            require(
                sha(raw) == row["sha256"]
                and row["signature"]
                == signature(os.fstat(row["fd"]))
                == signature(os.stat(row["name"], dir_fd=row["parent"], follow_symlinks=False)),
                "REVIEW11_PREVIEW_INPUT_CHANGED",
            )
        self._check_directories()


def load_derivation(source):
    require(type(source) is str and 0 < len(source.encode()) <= 128000, "REVIEW11_PREVIEW_UNSEALED")
    module = types.ModuleType("sealed_review11_derivation")
    module.__file__ = "<sealed-review11-derivation>"
    exec(compile(source, module.__file__, "exec"), module.__dict__)
    require(module.BEFORE == BEFORE and module.PARENT == PARENT_SHA, "REVIEW11_PREVIEW_DERIVATION")
    return module


def validate_receipt(raw, expected, spec):
    observed = strict_json(raw)
    require(
        type(expected) is dict
        and sha(canonical(expected)) == spec["imageReceiptSha256"] == RECEIPT_SHA
        and spec["imageInputsSha256"] == INPUTS_SHA
        and canonical(observed) == canonical(expected),
        "REVIEW11_PREVIEW_RECEIPT_CHANGED",
    )
    require(
        observed["status"] == "creation-review11-images-built-not-deployed"
        and observed["sourceCommit"] == spec["sourceCommit"]
        and observed["toolCommit"] == spec["imageToolCommit"]
        and observed["apiImage"] == spec["apiImage"]
        and observed["agentImage"] == spec["agentImage"]
        and observed["servicesChanged"] is False
        and observed["rolloutReady"] is False
        and type(observed["imagesBuilt"]) is int
        and observed["imagesBuilt"] == 2,
        "REVIEW11_PREVIEW_RECEIPT_SCOPE",
    )


def collect(snapshot, source, spec, expected):
    """Testable orchestration; snapshot supplies only fixed-path reads and a final recheck."""
    module = load_derivation(source)
    effective = module.validated_spec(spec)
    web, candidate, parent = {}, {}, {}
    try:
        validate_receipt(snapshot.read(RECEIPT, "receipt", 32768), expected, effective)
        raw_web = snapshot.read(WEB, "web", WEB_BYTES)
        require(
            len(raw_web) == WEB_BYTES and sha(raw_web) == WEB_SHA, "REVIEW11_PREVIEW_WEB_CHANGED"
        )
        web = module.web_from_archive(raw_web)
        parent_raw = snapshot.read(BEFORE + "/" + MANIFEST, "runtime")
        require(sha(parent_raw) == PARENT_SHA, "REVIEW11_PREVIEW_PARENT_CHANGED")
        parent = strict_json(parent_raw)
        pins = parent.get("files")
        require(
            type(pins) is dict and len(pins) == 100 and MANIFEST not in pins,
            "REVIEW11_PREVIEW_PARENT_SCOPE",
        )
        for name, pin in pins.items():
            relative(name)
            require(
                type(pin) is dict
                and set(pin) == {"bytes", "sha256"}
                and type(pin["bytes"]) is int
                and 0 <= pin["bytes"] <= FILE_LIMIT
                and type(pin["sha256"]) is str
                and re.fullmatch("[a-f0-9]{64}", pin["sha256"]) is not None,
                "REVIEW11_PREVIEW_PARENT_SCOPE",
            )
        seen = set()

        def read_parent(name):
            require(name == MANIFEST or name in pins, "REVIEW11_PREVIEW_READ_SCOPE")
            seen.add(name)
            return snapshot.read(BEFORE + "/" + name, "runtime")

        candidate = module.derive(read_parent, web, effective)
        require(seen == set(pins) | {MANIFEST}, "REVIEW11_PREVIEW_PARENT_INCOMPLETE")
        require(type(candidate) is dict, "REVIEW11_PREVIEW_CANDIDATE")
        manifest = strict_json(candidate[MANIFEST])
        template = strict_json(candidate[TEMPLATE])
        release = manifest["creationReview11Release"]
        manifest_pins = manifest["files"]
        require(
            type(manifest_pins) is dict
            and set(candidate) == set(manifest_pins) | {MANIFEST}
            and len(manifest_pins) == 100 - sum(n.startswith("management-web/") for n in pins) + 52
            and manifest["parentManifestSha256"] == PARENT_SHA
            and manifest["newTemplateSha256"] == sha(candidate[TEMPLATE])
            and release["servedWebManifestSha256"] == sha(candidate[WEB_MANIFEST])
            and release["apiImage"] == effective["apiImage"]
            and release["agentImage"] == effective["agentImage"]
            and template["compose"]["services"]["api"]["image"] == effective["apiImage"]
            and template["compose"]["services"]["agent"]["image"] == effective["agentImage"],
            "REVIEW11_PREVIEW_CANDIDATE",
        )
        for name, raw in candidate.items():
            relative(name)
            require(type(raw) is bytes, "REVIEW11_PREVIEW_CANDIDATE")
            if name != MANIFEST:
                require(
                    manifest_pins[name] == {"bytes": len(raw), "sha256": sha(raw)},
                    "REVIEW11_PREVIEW_CANDIDATE",
                )
        snapshot.verify()
        validate_receipt(snapshot.read(RECEIPT, "receipt", 32768), expected, effective)
        # Whitelist only public IDs, hashes and counts; never return release/template objects.
        return {
            "format": "ido-review11-runtime-preview-v1",
            "status": "creation-review11-runtime-preview-passed",
            "partialScope": "runtime-derivation-preview",
            "sourceCommit": effective["sourceCommit"],
            "imageToolCommit": effective["imageToolCommit"],
            "imageInputsSha256": INPUTS_SHA,
            "imageReceiptCanonicalSha256": RECEIPT_SHA,
            "derivationSourceSha256": sha(source.encode()),
            "parentManifestSha256": PARENT_SHA,
            "candidate": {
                "apiImage": effective["apiImage"],
                "agentImage": effective["agentImage"],
                "templateSha256": sha(candidate[TEMPLATE]),
                "manifestSha256": sha(candidate[MANIFEST]),
                "builtWebManifestSha256": sha(web["management-web-manifest.json"]),
                "servedWebManifestSha256": sha(candidate[WEB_MANIFEST]),
                "webArchiveSha256": WEB_SHA,
            },
            "counts": {
                "parentManifestFiles": len(pins),
                "parentFilesRead": len(seen),
                "candidateManifestFiles": len(manifest_pins),
                "candidateFiles": len(candidate),
                "webFilesIncludingManifest": len(web),
            },
            "inspectionScope": "manifest-listed-files",
            "manifestScopedFilesVerified": True,
            "inputsStableDuringPreview": True,
            "runtimeConfigurationRead": True,
            "candidateRuntimeWritten": False,
            "credentialsDecrypted": False,
            "rawRuntimeConfigurationEmitted": False,
            "filesWritten": 0,
            "servicesChanged": False,
            "databaseWrites": 0,
            "paidCalls": 0,
            "mobileBuilds": 0,
            "imagesBuilt": 0,
            "formalPreflightPassed": False,
            "rolloutReady": False,
            "pendingChecks": list(PENDING_CHECKS),
        }
    finally:
        web.clear()
        candidate.clear()
        parent.clear()
        gc.collect()  # Drop references; immutable Python bytes are not a secure-erasure guarantee.


def main():
    try:
        require(
            sys.platform == "linux"
            and os.geteuid() == 0
            and socket.gethostname().split(".")[0] == "ido-staging-app-01",
            "REVIEW11_PREVIEW_WRONG_HOST",
        )
        import pwd
        import resource

        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        require(
            DERIVATION_SOURCE is not None and SPEC is not None and EXPECTED_RECEIPT is not None,
            "REVIEW11_PREVIEW_UNSEALED",
        )
        with Snapshot(pwd.getpwnam("ecs-user").pw_uid) as snapshot:
            result = collect(snapshot, DERIVATION_SOURCE, SPEC, EXPECTED_RECEIPT)
        print(json.dumps(result, sort_keys=True, ensure_ascii=False))
        return 0
    except Exception as error:
        code = str(error) if isinstance(error, ValueError) else ""
        if re.fullmatch("REVIEW11_[A-Z0-9_]{1,80}", code) is None:
            code = "REVIEW11_PREVIEW_REFUSED"
        print(
            json.dumps(
                {
                    "status": "creation-review11-runtime-preview-refused",
                    "code": code,
                    "partialScope": "runtime-derivation-preview",
                    "filesWritten": 0,
                    "servicesChanged": False,
                    "databaseWrites": 0,
                    "paidCalls": 0,
                    "mobileBuilds": 0,
                    "credentialsDecrypted": False,
                    "rawRuntimeConfigurationEmitted": False,
                    "candidateRuntimeWritten": False,
                    "formalPreflightPassed": False,
                    "rolloutReady": False,
                },
                sort_keys=True,
            )
        )
        return 1


if __name__ == "__main__":
    sys.exit(main())
