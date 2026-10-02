"""Package the fixed read-only audit. Uses exact deployed Git source pins."""
import ast
import hashlib
import json
import pprint
import re
import subprocess
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parents[2]
DEPLOYED = "b01fd674f8d74110cd941208b6fc8c4076d0e35f"


def render():
    folder = ROOT / "ops/designer-workspace"
    source = (folder / "saved-work-object-audit.py").read_text(encoding="utf-8")
    base = (folder / "flow-records-readonly.py").read_text(encoding="utf-8").split("\ndef main():", 1)[0]
    if source.count("# __READONLY_BASE__") != 1:
        raise ValueError("AUDIT_BASE_MARKER")
    source = source.replace("# __READONLY_BASE__", base)
    pins = {}
    queue = ["server/engines/oss-private-result-storage.ts", "server/engines/oss-private-transport.ts",
             "server/context/ai-private-storage-identity.ts"]
    while queue:
        name = queue.pop()
        if name in pins:
            continue
        raw = subprocess.run(["git", "show", DEPLOYED + ":" + name], cwd=ROOT,
                             check=True, capture_output=True).stdout
        pins[name] = hashlib.sha256(raw).hexdigest()
        for dependency in re.findall(r'from\s+["\x27](\.[^"\x27]+)["\x27]', raw.decode("utf-8")):
            path = PurePosixPath(name).parent / dependency
            # Normalize dot segments without touching the filesystem.
            parts = []
            for part in path.parts:
                if part == "..":
                    parts.pop()
                elif part != ".":
                    parts.append(part)
            normalized = "/".join(parts)
            if normalized.endswith((".ts", ".mjs")):
                queue.append(normalized)
    values = {
        "SQL": (folder / "saved-work-object-audit.sql").read_text(encoding="utf-8"),
        "NODE_SOURCE": (folder / "saved-work-object-audit.mjs").read_text(encoding="utf-8"),
        "SOURCE_PINS": pins,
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
    return "sudo -n python3 -I -B - <<'IDO_SAVED_WORK_AUDIT'\n" + source + "IDO_SAVED_WORK_AUDIT\n"


if __name__ == "__main__":
    path = ROOT / "docs/optimizations/2026-10-02/saved-work-object-audit-command.txt"
    path.write_text(render(), encoding="utf-8", newline="\n")
    print(path)
