"""Read-only evidence for the pinned round-nine engine before a round-eleven overlay.

The host must first check the immutable parent image ID and its original round-nine proof.
This template checks only six files to replace, absence of one added module, and dependency
compatibility. It does not run app modules, models, services or successor-feature checks.
prepare-readiness.py seals SOURCE_COMMIT and FILES from committed Git source.
"""

import hashlib
import importlib.metadata
import json
import platform
import re
import sys
from pathlib import Path

ROOT = Path("/app")
SOURCE_COMMIT = None
FILES = None
PARENT_SOURCE_COMMIT = "72f56d825eb9724bd47c2dcf6f92e37c156c98a2"
REPLACED = (
    "app/agents/image.py",
    "app/agents/image_composition.py",
    "app/agents/visual_review.py",
    "app/composition/render.py",
    "app/composition/zones.py",
    "app/schemas/composition.py",
)
ADDED = ("app/agents/design_quality_review.py",)


class ProbeError(ValueError):
    """A closed code only; no filesystem, provider or configuration text is emitted."""


def require(ok, code):
    if not ok:
        raise ProbeError(code)


def dependency_versions():
    try:
        return {
            "python": platform.python_version(),
            "Pillow": importlib.metadata.version("Pillow"),
            "pydantic": importlib.metadata.version("pydantic"),
        }
    except importlib.metadata.PackageNotFoundError:
        raise ProbeError("CREATION_REVIEW11_AGENT_DEPENDENCY_MISSING") from None


def approved_dependencies(versions):
    """Allow only the unchanged source requirements used by this overlay.

    Python >= 3.11 in the current Python 3 runtime; Pillow is pinned exactly in pyproject.toml.
    Pydantic's admitted range is >= 2.9 and < 3. Prerelease or nonversion text is not evidence.
    """
    require(
        isinstance(versions, dict)
        and set(versions) == {"python", "Pillow", "pydantic"},
        "CREATION_REVIEW11_AGENT_DEPENDENCY_VERSION",
    )
    parsed = {}
    for name, value in versions.items():
        require(
            isinstance(value, str)
            and len(value) <= 32
            and re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", value) is not None,
            "CREATION_REVIEW11_AGENT_DEPENDENCY_VERSION",
        )
        parsed[name] = tuple(int(part) for part in value.split("."))
    require(
        parsed["python"][0] == 3
        and parsed["python"] >= (3, 11, 0)
        and parsed["Pillow"] == (12, 3, 0)
        and (2, 9, 0) <= parsed["pydantic"] < (3, 0, 0),
        "CREATION_REVIEW11_AGENT_DEPENDENCY_VERSION",
    )
    return versions


def sealed_files():
    require(
        isinstance(SOURCE_COMMIT, str)
        and re.fullmatch(r"[a-f0-9]{40}", SOURCE_COMMIT) is not None
        and isinstance(FILES, dict),
        "CREATION_REVIEW11_AGENT_UNSEALED",
    )
    require(set(FILES) == set(REPLACED + ADDED), "CREATION_REVIEW11_AGENT_FILE_SCOPE")
    for name, pins in FILES.items():
        require(
            isinstance(pins, dict) and set(pins) == {"parent"},
            "CREATION_REVIEW11_AGENT_PIN_FORMAT",
        )
        parents = pins["parent"]
        if name in ADDED:
            require(parents is None, "CREATION_REVIEW11_AGENT_PIN_FORMAT")
        else:
            require(
                isinstance(parents, list)
                and 1 <= len(parents) <= 2
                and all(
                    isinstance(value, str)
                    and re.fullmatch(r"[a-f0-9]{64}", value) is not None
                    for value in parents
                )
                and len(set(parents)) == len(parents),
                "CREATION_REVIEW11_AGENT_PIN_FORMAT",
            )
    return FILES


def checked_path(root, name):
    current = root
    for part in Path(name).parts:
        current = current / part
        # includes broken links and symlinked parent directories, not only the final file.
        require(not current.is_symlink(), "CREATION_REVIEW11_AGENT_FILE_TYPE")
    return current


def check_parent(root=ROOT):
    """root is a test seam only; the command line always uses the fixed /app path."""
    files = sealed_files()
    require(root.is_dir() and not root.is_symlink(), "CREATION_REVIEW11_AGENT_ROOT")
    for name, pins in sorted(files.items()):
        path = checked_path(root, name)
        if pins["parent"] is None:
            require(not path.exists(), "CREATION_REVIEW11_AGENT_ADDED_PRESENT")
            continue
        require(path.is_file(), "CREATION_REVIEW11_AGENT_FILE_TYPE")
        try:
            digest = hashlib.sha256(path.read_bytes()).hexdigest()
        except OSError:
            raise ProbeError("CREATION_REVIEW11_AGENT_FILE_READ_FAILED") from None
        require(digest in pins["parent"], "CREATION_REVIEW11_AGENT_PARENT_CHANGED")
    versions = approved_dependencies(dependency_versions())
    return {
        "status": "creation-review11-engine-parent-ready",
        "sourceCommit": SOURCE_COMMIT,
        "parentSourceCommit": PARENT_SOURCE_COMMIT,
        "files": len(files),
        "replacedFiles": len(REPLACED),
        "addedFilesAbsent": len(ADDED),
        "dependencyVersions": versions,
        "paidCalls": 0,
        "databaseWrites": 0,
    }


def main():
    try:
        require(len(sys.argv) == 1, "CREATION_REVIEW11_AGENT_ARGUMENTS")
        result = check_parent()
    except Exception as error:
        code = (
            str(error)
            if isinstance(error, ProbeError)
            else "CREATION_REVIEW11_AGENT_PROBE_FAILED"
        )
        print(
            json.dumps(
                {
                    "status": "creation-review11-engine-parent-refused",
                    "code": code,
                    "paidCalls": 0,
                    "databaseWrites": 0,
                },
                sort_keys=True,
            ),
            file=sys.stderr,
        )
        return 1
    print(json.dumps(result, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
