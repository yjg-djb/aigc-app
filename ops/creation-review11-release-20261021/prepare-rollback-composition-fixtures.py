"""Export only six committed pure schema/render sources; no application checkout or execution."""

import argparse
import hashlib
import json
import subprocess
from pathlib import Path

COMMITS = ("72f56d825eb9724bd47c2dcf6f92e37c156c98a2", "631f201c90eafcd9560931a756e0b5f4a7f4556c")
FILES = ("app/composition/zones.py", "app/composition/render.py", "app/schemas/composition.py")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    if args.out.exists():
        raise ValueError("FIXTURE_ALREADY_EXISTS")
    manifest, files = {}, {}
    for commit in COMMITS:
        manifest[commit] = {}
        for relative in FILES:
            raw = subprocess.run(
                [
                    "git",
                    "-C",
                    str(args.repo),
                    "show",
                    commit + ":ido-ai-engine/backend/" + relative,
                ],
                capture_output=True,
                check=True,
            ).stdout
            if not 0 < len(raw) <= 100000:
                raise ValueError("FIXTURE_SOURCE_SIZE")
            manifest[commit][relative] = {
                "bytes": len(raw),
                "sha256": hashlib.sha256(raw).hexdigest(),
            }
            files[(commit, relative)] = raw
    args.out.mkdir(parents=True)
    for (commit, relative), raw in files.items():
        path = args.out / commit / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(raw)
    (args.out / "manifest.json").write_bytes(
        (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode()
    )
    print(
        json.dumps(
            {"commits": list(COMMITS), "sourceFiles": len(files), "applicationExecuted": False}
        )
    )


if __name__ == "__main__":
    main()
