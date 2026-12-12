"""Render the management route delta for the production HTTPS configuration, offline."""
from pathlib import Path
import argparse
import hashlib
import re

from routes import PAGES, check_source

MAP = "map $request_uri $ido_production_api_canonical {"
METHOD = "map $request_method $ido_production_manage_read { default 0; GET 1; HEAD 1; }"
DENY = re.compile(r'''(?m)^    if \(\$ido_production_api_canonical = 0\) \{\s*return 404 '\{"error":"ENTRY_PATH_REJECTED"\}';\s*\}$''')


def additions():
    entries, rewrites = [], []
    for scope, sections in PAGES.items():
        # Match exactly the existing menu and registration pages; query text is never part of a file name.
        root = "/manage/" + scope
        names = "|".join(name for name in sections if name != "register")
        pattern = rf"^{root}/(?:(?:{names})/?|register)?"
        entries.append(f'    "~{pattern}(?:[?].*)?$" $ido_production_manage_read;')
        rewrites.append(f'    rewrite "{pattern}$" {root} last;')
    return METHOD + "\n" + MAP + "\n" + "\n".join(entries), "\n" + "\n".join(rewrites)


def render(text):
    mapping, rewrite = additions()
    if text.count(MAP) != 1 or len(DENY.findall(text)) != 1:
        raise ValueError("Unexpected canonical path gate")
    gate = DENY.search(text)
    prefix = text[text.index(MAP):gate.start()]
    if ("server_name api.fcztcx.com;" not in prefix or "ENTRY_AUTHORITY_REJECTED" not in prefix
            or "/manage/" not in text or "/app-api/" not in text):
        raise ValueError("Missing production HTTPS or management entry")
    if "$ido_production_manage_read" in text:
        if text.count(mapping) == 1 and text.count(gate[0] + rewrite) == 1:
            return text
        raise ValueError("Existing management route delta differs")
    # Reuse the live root handlers. Internal rewrites preserve the browser's path,
    # query and OIDC fragment. No new upstream, static directory or auth exception.
    updated = text[:gate.end()] + rewrite + text[gate.end():]
    return updated.replace(MAP, mapping, 1)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("source", type=Path)
    cli.add_argument("output", type=Path)
    cli.add_argument("--sha256", required=True)
    args = cli.parse_args()
    check_source(Path(__file__).resolve().parents[2])
    before = args.source.read_bytes()
    if hashlib.sha256(before).hexdigest() != args.sha256:
        raise SystemExit("Unexpected source digest")
    after = render(before.decode()).encode()
    with args.output.open("xb") as handle:
        handle.write(after)
    print("candidate sha256", hashlib.sha256(after).hexdigest())
