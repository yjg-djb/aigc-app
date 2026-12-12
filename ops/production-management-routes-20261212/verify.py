"""Read-only HTTPS smoke test for the production management UI, no credentials."""
import argparse
import concurrent.futures
import hashlib
from collections import Counter
import re
import subprocess

from routes import ROOTS, CHILDREN, QUERIES, check_source

ORIGIN = "https://api.fcztcx.com"
ABSENT = ["/manage/store/not-a-page", "/manage/platform/not-a-page", "/manage/assets/missing.js"]


def get(path):
    result = subprocess.run(
        ["curl", "-q", "-sS", "--max-time", "14", "-w", "\n%{http_code} %{content_type}",
         ORIGIN + path], capture_output=True)
    if result.returncode:
        return "network-error", str(result.returncode)
    data, _, meta = result.stdout.rpartition(b"\n")
    code, _, content = meta.partition(b" ")
    if content.startswith(b"text/html") and re.search(rb'/manage/assets/[^"\s]+\.js', data):
        kind = "manager-html"
    elif b"ENTRY_PATH_REJECTED" in data:
        kind = "path-rejected"
    else:
        kind = content.split(b";")[0].decode("ascii", "replace")
    return code.decode() + "-" + kind, hashlib.sha256(data).hexdigest()


def verify(baseline):
    check_source(".")
    pages = ROOTS + CHILDREN + QUERIES
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        results = dict(zip(pages + ABSENT, pool.map(get, pages + ABSENT)))
    expected = results[ROOTS[0]]
    for group, paths in [("roots", ROOTS), ("children", CHILDREN), ("query", QUERIES), ("absent", ABSENT)]:
        print(group, dict(Counter(results[path][0] for path in paths)))
    for path in ["/manage/platform/stores", "/manage/store/products"]:
        print(path, results[path][0])
    print("index sha256", expected[1])
    failed = [path for path in pages if results[path] != expected or expected[0] != "200-manager-html"]
    failed.extend(path for path in ABSENT if not results[path][0].startswith("404-"))
    if failed and not baseline:
        print("unexpected", failed)
        raise SystemExit(1)
    if not baseline:
        print("PASS", len(pages), "pages match the existing entry and", len(ABSENT), "missing paths return 404")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--baseline", action="store_true", help="report pre-change behaviour only")
    verify(parser.parse_args().baseline)
