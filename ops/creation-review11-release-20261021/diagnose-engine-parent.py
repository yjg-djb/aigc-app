"""Inspect the fixed parent's missing files without executing any image build."""

import hashlib
import json
import os
import socket
import stat
import types
from pathlib import Path

JOB = Path("/var/tmp/ido-creation-review11-images-10533ffc414d")
IMAGE = "sha256:efc51913a7ef432cbbd7a867d324188237f67cbdd72c58b740b0a08384e67d49"
RUNNER = (15363, "410ba79c0f6eabe1743147f29ae43484298efc8d05696967b99aadb907a0fe1e")
VERIFIER = (99398, "74a3858c2002124b186593434768f509f09279deff78d550242967310e6c102b")
PROBE = """
def diagnose():
    files = sealed_files()
    expected = set(files) - {ADDED}
    found = tree_names(ROOT)
    matched, changed, unreadable, changed_pins = 0, [], [], []
    for name in sorted(found & expected):
        pins = files[name]["parent"]
        try:
            actual = read_pin(ROOT / name, 16 * 1024 * 1024, False)
            if actual in pins:
                matched += 1
            else:
                changed.append(name)
                changed_pins.append(dict(path=name, **actual))
        except ProofError:
            unreadable.append(name)
        except OSError:
            unreadable.append(name)
    try:
        versions = dependency_versions()
        dependencies_match = True
    except (ProofError, OSError):
        versions, dependencies_match = None, False
    return dict(status="creation-review11-engine-parent-diagnosed",
        expectedFiles=len(expected), observedFiles=len(found), matchingFiles=matched,
        missingFiles=sorted(expected - found), changedFiles=changed,
        changedFilePins=changed_pins,
        unreadableFiles=unreadable, unknownFileCount=len(found - expected),
        dependenciesMatch=dependencies_match, dependencyVersions=versions,
        image= PARENT_IMAGE, diagnosticContainerOnly=True,
        buildsTriggered=0, servicesChanged=False, databaseWrites=0,
        paidCalls=0, rolloutReady=False)
try:
    result = diagnose()
except Exception:
    result = dict(status="creation-review11-engine-diagnostic-refused",
        code="REVIEW11_PARENT_DIAGNOSTIC_REFUSED", rolloutReady=False)
print(json.dumps(result, sort_keys=True))
"""


def held(path, size, digest):
    for parent in path.parents:
        info = parent.lstat()
        if not stat.S_ISDIR(info.st_mode) or info.st_uid != 0:
            raise ValueError("REVIEW11_DIAGNOSTIC_PARENT")
        if parent != Path("/var/tmp") and info.st_mode & 0o022:
            raise ValueError("REVIEW11_DIAGNOSTIC_PARENT")
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    with os.fdopen(fd, "rb") as stream:
        info = os.fstat(stream.fileno())
        if not (
            stat.S_ISREG(info.st_mode)
            and info.st_uid == 0
            and info.st_nlink == 1
            and stat.S_IMODE(info.st_mode) == 0o400
            and info.st_size == size
        ):
            raise ValueError("REVIEW11_DIAGNOSTIC_FILE")
        raw = stream.read(size + 1)
    if len(raw) != size or hashlib.sha256(raw).hexdigest() != digest:
        raise ValueError("REVIEW11_DIAGNOSTIC_DIGEST")
    return raw


def run():
    if os.geteuid() != 0 or socket.gethostname().split(".")[0] != "ido-staging-app-01":
        raise ValueError("REVIEW11_DIAGNOSTIC_HOST")
    info = JOB.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != 0 or stat.S_IMODE(info.st_mode) != 0o700:
        raise ValueError("REVIEW11_DIAGNOSTIC_JOB")
    raw = held(JOB / "build-images.py", *RUNNER)
    verifier = held(JOB / "context/agent/verify-review11-engine-image.py", *VERIFIER)
    runner = types.ModuleType("fixed_review11_runner")
    exec(compile(raw, "verified-review11-runner", "exec"), runner.__dict__)
    probe = b"__name__='review11_parent_diagnostic'\n" + verifier + PROBE.encode()
    return runner.offline(IMAGE, "python", "-I", "-B", "-", script=probe)


if __name__ == "__main__":
    try:
        print(json.dumps(run(), sort_keys=True, indent=2))
    except Exception:
        raise SystemExit("REVIEW11_PARENT_DIAGNOSTIC_FAILED") from None
