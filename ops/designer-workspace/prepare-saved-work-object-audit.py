"""Package a fixed read-only audit using byte-exact deployed image inventories."""
import ast
import hashlib
import json
import pprint
import re
import subprocess
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parents[2]
DEPLOYED = "b01fd674f8d74110cd941208b6fc8c4076d0e35f"
MIRROR = ROOT / ".tmp/draft-race-api-source-rehearsal-20261002"
INVENTORIES = {
    "ai-operations-source.json": "4c4be8f6d96805b1a6ff97d6ae82673e5c43cc7ebbfc953c4d2323dc2a406e2a",
    "designer-flow-source.json": "61cf89d1340ab9a68336eca6e56da54fb2494f3f38a88b6a03aacfc93754f86d",
}
MARKER = "IDO_SAVED_WORK_AUDIT_V2"
OUTPUT = ROOT / "docs/optimizations/2026-10-02/saved-work-object-audit-v2-command.txt"


def pin(raw):
    return {"bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}


def deployed_read(name):
    path = PurePosixPath(name)
    if path.is_absolute() or ".." in path.parts or "\\" in name or str(path) != name:
        raise ValueError("AUDIT_MIRROR_PATH")
    target = MIRROR / name
    if any(p.is_symlink() for p in [target, *target.parents]) or not target.is_file():
        raise ValueError("AUDIT_MIRROR_PATH")
    with target.open("rb") as stream:
        raw = stream.read(2 * 1024 * 1024 + 1)
    if not 0 < len(raw) <= 2 * 1024 * 1024:
        raise ValueError("AUDIT_MIRROR_SIZE")
    return raw


def deployed_pins():
    # The running API is an overlay, not a checkout of DEPLOYED. Its two exact
    # inventories bind inherited CRLF files and later LF patches separately.
    inventory = {}
    for name, digest in INVENTORIES.items():
        raw = deployed_read(name)
        if pin(raw)["sha256"] != digest:
            raise ValueError("AUDIT_DEPLOYED_INVENTORY_CHANGED")
        value = json.loads(raw)
        if name == "ai-operations-source.json":
            inventory = {v["path"]: {"bytes": v["bytes"], "sha256": v["sha256"]} for v in value["files"]}
            if len(inventory) != len(value["files"]):
                raise ValueError("AUDIT_DUPLICATE_SOURCE")
        else:
            if value["sourceCommit"] != DEPLOYED or value["role"] != "api":
                raise ValueError("AUDIT_DEPLOYED_SOURCE_CHANGED")
            inventory.update(value["patches"])
    pins = {}
    queue = ["server/engines/oss-private-result-storage.ts", "server/engines/oss-private-transport.ts",
             "server/context/ai-private-storage-identity.ts"]
    while queue:
        name = queue.pop()
        if name in pins:
            continue
        raw = deployed_read(name)
        expected = inventory.get(name)
        if pin(raw) != expected:
            raise ValueError("AUDIT_DEPLOYED_FILE_CHANGED")
        git_raw = subprocess.run(["git", "show", DEPLOYED + ":" + name], cwd=ROOT,
                                 check=True, capture_output=True).stdout
        # This is a packaging-time equivalence check only. Runtime verification
        # hashes exact image bytes; it never normalizes or accepts both formats.
        if raw.replace(b"\r\n", b"\n") != git_raw:
            raise ValueError("AUDIT_DEPLOYED_CODE_DIFFERS")
        pins[name] = expected
        for dependency in re.findall(r'from\s+["\x27](\.[^"\x27]+)["\x27]', raw.decode("utf-8")):
            path = PurePosixPath(name).parent / dependency
            parts = []
            for part in path.parts:
                if part == "..":
                    if not parts:
                        raise ValueError("AUDIT_DEPENDENCY_PATH")
                    parts.pop()
                elif part != ".":
                    parts.append(part)
            normalized = "/".join(parts)
            if normalized.endswith((".ts", ".mjs")):
                queue.append(normalized)
    return pins


def render():
    folder = ROOT / "ops/designer-workspace"
    source = (folder / "saved-work-object-audit.py").read_text(encoding="utf-8")
    base = (folder / "flow-records-readonly.py").read_text(encoding="utf-8").split("\ndef main():", 1)[0]
    if source.count("# __READONLY_BASE__") != 1:
        raise ValueError("AUDIT_BASE_MARKER")
    source = source.replace("# __READONLY_BASE__", base)
    values = {
        "SQL": (folder / "saved-work-object-audit.sql").read_text(encoding="utf-8"),
        "NODE_SOURCE": (folder / "saved-work-object-audit.mjs").read_text(encoding="utf-8"),
        "SOURCE_PINS": deployed_pins(),
    }
    placeholders = {"SQL": "__AUDIT_SQL__",
                    "NODE_SOURCE": "__NODE_SOURCE__", "SOURCE_PINS": "__SOURCE_PINS__"}
    for name, value in values.items():
        old = name + " = " + json.dumps(placeholders[name])
        if source.count(old) != 1:
            raise ValueError("AUDIT_PACKAGE_SOURCE_INVALID")
        literal = ("(\n" + "\n".join("    " + repr(line) for line in value.splitlines(keepends=True)) + "\n)") if isinstance(value, str) else pprint.pformat(value, width=120, sort_dicts=True)
        source = source.replace(old, name + " = " + literal)
    ast.parse(source)
    return "sudo -n python3 -I -B - <<'" + MARKER + "'\n" + source + MARKER + "\n"


if __name__ == "__main__":
    OUTPUT.write_text(render(), encoding="utf-8", newline="\n")
    print(OUTPUT)
