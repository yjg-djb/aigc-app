"""Prepare the one-line round-ten retention scratch-directory repair; never install or run it."""

import argparse
import ast
import base64
import copy
import gzip
import hashlib
import io
import json
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SELF = "ops/creation-review11-release-20261021/prepare-retention-tmpdir-repair.py"
PARENT_ARCHIVE = (
    "deliverables/creation-review10-release-20261020-switch-v1/"
    "creation-review10-switch-20261020-v1.py.gz"
)
PARENT_ARCHIVE_SHA = "94e29de2829493440329d0373b92860e596cf76922f83b3930d1873188a5cb80"
PARENT_RAW_SHA = "f7f11637eac493efae0b4ce069423479252d707a3f3df7fa07f263cae6deac4b"
PARENT_SOURCE_COMMIT = "6823496e2f3b1ec1ee3ce0a7c8b4da8cba8c740f"
PARENT_COMMON_SHA = "087c757c62e93992b041b44af16ebe4730d073e9900d6f4d0dd48fb1972c7e07"
COMMON = "deployment-common.py"
CONSTANTS = {"BUNDLE", "BUNDLE_SHA", "SOURCE_COMMIT"}
PAYLOAD_KEYS = {"files", "pins", "imageInputs", "imageReceipt", "runtimeManifestSha256"}
OLD_LINE = b"    with tempfile.TemporaryDirectory(prefix='ido-ai-docker-', dir='/run') as config:\n"
NEW_LINE = (
    b"    with tempfile.TemporaryDirectory(prefix='ido-ai-docker-', "
    b"dir=PRIVATE) as config:\n"
)
LIMIT = 4 * 1024 * 1024


class RepairError(ValueError):
    """Only fixed diagnostic codes may leave the preparer."""


def require(value, code):
    if not value:
        raise RepairError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("ascii")


def commit(value):
    require(
        isinstance(value, str) and re.fullmatch("[a-f0-9]{40}", value) is not None,
        "RETENTION_REPAIR_SOURCE_COMMIT",
    )
    return value


def decompress(packed):
    with gzip.GzipFile(fileobj=io.BytesIO(packed)) as stream:
        raw = stream.read(LIMIT + 1)
    require(len(raw) <= LIMIT, "RETENTION_REPAIR_SIZE")
    return raw


def stable_gzip(raw):
    # Python 3.11 may expose zlib's OS byte for mtime=0. Fix it across Python/OS versions.
    packed = bytearray(gzip.compress(raw, mtime=0))
    packed[9] = 255
    return bytes(packed)


def unpack_parent(packed):
    require(isinstance(packed, bytes) and sha(packed) == PARENT_ARCHIVE_SHA,
            "RETENTION_REPAIR_PARENT_ARCHIVE_CHANGED")
    raw = decompress(packed)
    require(sha(raw) == PARENT_RAW_SHA, "RETENTION_REPAIR_PARENT_SOURCE_CHANGED")
    return raw


def literal_nodes(raw):
    require(isinstance(raw, bytes) and len(raw) <= LIMIT, "RETENTION_REPAIR_SIZE")
    tree = ast.parse(raw)
    found = {}
    for node in tree.body:
        if not isinstance(node, ast.Assign):
            continue
        names = [target.id for target in node.targets if isinstance(target, ast.Name)]
        for name in set(names) & CONSTANTS:
            require(
                names == [name] and len(node.targets) == 1 and name not in found,
                "RETENTION_REPAIR_LITERAL_STRUCTURE",
            )
            value = ast.literal_eval(node.value)
            require(isinstance(value, str), "RETENTION_REPAIR_LITERAL_TYPE")
            found[name] = node.value
    require(set(found) == CONSTANTS, "RETENTION_REPAIR_LITERAL_SCOPE")
    return tree, found


def replace_literals(raw, values):
    _, nodes = literal_nodes(raw)
    require(set(values) <= CONSTANTS, "RETENTION_REPAIR_LITERAL_SCOPE")
    lines = raw.splitlines(keepends=True)
    replacements = []
    for name, value in values.items():
        node = nodes[name]
        start = sum(map(len, lines[:node.lineno - 1])) + node.col_offset
        end = sum(map(len, lines[:node.end_lineno - 1])) + node.end_col_offset
        replacements.append((start, end, repr(value).encode("ascii")))
    for start, end, value in sorted(replacements, reverse=True):
        raw = raw[:start] + value + raw[end:]
    return raw


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "RETENTION_REPAIR_DUPLICATE_KEY")
        result[key] = value
    return result


def unseal(raw):
    _, nodes = literal_nodes(raw)
    values = {name: ast.literal_eval(node) for name, node in nodes.items()}
    commit(values["SOURCE_COMMIT"])
    packed = base64.b85decode(values["BUNDLE"])
    bundle = decompress(packed)
    require(sha(bundle) == values["BUNDLE_SHA"], "RETENTION_REPAIR_BUNDLE_HASH")
    payload = json.loads(bundle, object_pairs_hook=unique_object)
    require(
        isinstance(payload, dict) and set(payload) == PAYLOAD_KEYS
        and isinstance(payload["files"], dict) and isinstance(payload["pins"], dict)
        and set(payload["files"]) == set(payload["pins"]),
        "RETENTION_REPAIR_BUNDLE_SCOPE",
    )
    files = {}
    for name, encoded in payload["files"].items():
        require(isinstance(name, str) and isinstance(encoded, str), "RETENTION_REPAIR_FILE_FORMAT")
        content = base64.b64decode(encoded, validate=True)
        require(
            isinstance(payload["pins"][name], str)
            and sha(content) == payload["pins"][name],
            "RETENTION_REPAIR_FILE_HASH",
        )
        files[name] = content
    require(COMMON in files and len(files) == 23, "RETENTION_REPAIR_FILE_SCOPE")
    require(canonical(payload) == bundle, "RETENTION_REPAIR_BUNDLE_ENCODING")
    return values, payload, files


def verify_common_delta(before, after):
    require(sha(before) == PARENT_COMMON_SHA, "RETENTION_REPAIR_PARENT_COMMON_CHANGED")
    require(before.count(OLD_LINE) == 1 and after == before.replace(OLD_LINE, NEW_LINE),
            "RETENTION_REPAIR_COMMON_DELTA")
    tree = ast.parse(before)
    functions = [
        node for node in tree.body
        if isinstance(node, ast.FunctionDef) and node.name == "docker"
    ]
    require(len(functions) == 1, "RETENTION_REPAIR_DOCKER_FUNCTION")
    calls = [
        node for node in ast.walk(functions[0])
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)
        and isinstance(node.func.value, ast.Name) and node.func.value.id == "tempfile"
        and node.func.attr == "TemporaryDirectory"
    ]
    require(len(calls) == 1, "RETENTION_REPAIR_TEMPORARY_DIRECTORY")
    keywords = [keyword for keyword in calls[0].keywords if keyword.arg == "dir"]
    require(
        len(keywords) == 1 and isinstance(keywords[0].value, ast.Constant)
        and keywords[0].value.value == "/run",
        "RETENTION_REPAIR_TEMPORARY_DIRECTORY",
    )
    keywords[0].value = ast.Name(id="PRIVATE", ctx=ast.Load())
    require(ast.dump(tree) == ast.dump(ast.parse(after)), "RETENTION_REPAIR_COMMON_AST_DELTA")


def verify_delta(original, candidate, source_commit):
    before_values, before, before_files = unseal(original)
    after_values, after, after_files = unseal(candidate)
    require(
        before_values["SOURCE_COMMIT"] == PARENT_SOURCE_COMMIT, "RETENTION_REPAIR_PARENT_COMMIT"
    )
    require(after_values["SOURCE_COMMIT"] == source_commit, "RETENTION_REPAIR_SOURCE_COMMIT")
    require(set(before_files) == set(after_files), "RETENTION_REPAIR_FILE_SCOPE")
    require(
        all(before_files[name] == after_files[name] for name in before_files if name != COMMON),
        "RETENTION_REPAIR_OTHER_FILE_CHANGED",
    )
    verify_common_delta(before_files[COMMON], after_files[COMMON])
    expected = copy.deepcopy(before)
    expected["files"][COMMON] = base64.b64encode(after_files[COMMON]).decode("ascii")
    expected["pins"][COMMON] = sha(after_files[COMMON])
    require(after == expected, "RETENTION_REPAIR_PAYLOAD_DELTA")
    # Everything outside these exact three literal spans stays byte-for-byte identical.
    neutral = {name: "sealed-literal" for name in CONSTANTS}
    require(
        replace_literals(original, neutral) == replace_literals(candidate, neutral),
        "RETENTION_REPAIR_ENTRY_DELTA",
    )
    return after_values, after_files


def transform(original, source_commit):
    """Pure transform of the pinned parent into candidate bytes and a public manifest."""
    commit(source_commit)
    require(
        isinstance(original, bytes) and sha(original) == PARENT_RAW_SHA,
        "RETENTION_REPAIR_PARENT_SOURCE_CHANGED",
    )
    values, payload, files = unseal(original)
    require(values["SOURCE_COMMIT"] == PARENT_SOURCE_COMMIT, "RETENTION_REPAIR_PARENT_COMMIT")
    before = files[COMMON]
    after = before.replace(OLD_LINE, NEW_LINE)
    verify_common_delta(before, after)
    payload["files"][COMMON] = base64.b64encode(after).decode("ascii")
    payload["pins"][COMMON] = sha(after)
    bundle = canonical(payload)
    candidate = replace_literals(original, {
        "BUNDLE": base64.b85encode(stable_gzip(bundle)).decode("ascii"),
        "BUNDLE_SHA": sha(bundle),
        "SOURCE_COMMIT": source_commit,
    })
    verified, _ = verify_delta(original, candidate, source_commit)
    manifest = {
        "format": "ido-retention-tmpdir-repair-v1",
        "status": "creation-review10-retention-tmpdir-repair-prepared",
        "sourceCommit": source_commit,
        "parentSourceCommit": PARENT_SOURCE_COMMIT,
        "parentArchive": PARENT_ARCHIVE,
        "parentArchiveSha256": PARENT_ARCHIVE_SHA,
        "parentMaintenanceSha256": PARENT_RAW_SHA,
        "parentCommonSha256": PARENT_COMMON_SHA,
        "maintenanceSha256": sha(candidate),
        "maintenanceBytes": len(candidate),
        "commonSha256": sha(after),
        "bundleSha256": verified["BUNDLE_SHA"],
        "changedBundleFiles": [COMMON],
        "change": "docker TemporaryDirectory dir='/run' -> dir=PRIVATE",
        "installed": False,
        "rolloutReady": False,
        "unitChanged": False,
        "permissionsChanged": False,
        "sqlChanged": False,
        "servicesChanged": False,
        "retentionSqlExecuted": False,
        "databaseWrites": 0,
        "paidCalls": 0,
    }
    return candidate, manifest


def read_blob(source_commit, name):
    result = subprocess.run(
        ["git", "show", commit(source_commit) + ":" + name],
        cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, check=False,
    )
    require(result.returncode == 0, "RETENTION_REPAIR_COMMITTED_INPUT_MISSING")
    require(len(result.stdout) <= LIMIT, "RETENTION_REPAIR_SIZE")
    return result.stdout


def write_outputs(output, candidate, manifest):
    output = Path(output).absolute()
    require(all(not path.is_symlink() for path in (output, *output.parents)),
            "RETENTION_REPAIR_OUTPUT_LINK")
    require(not output.exists() or output.is_dir(), "RETENTION_REPAIR_OUTPUT_DIRECTORY")
    contents = {"maintenance.py": candidate, "repair-manifest.json": canonical(manifest) + b"\n"}
    # Check every existing destination before writing either file; never overwrite different bytes.
    for name, raw in contents.items():
        path = output / name
        require(not path.is_symlink(), "RETENTION_REPAIR_OUTPUT_LINK")
        if path.exists():
            require(path.is_file() and path.read_bytes() == raw, "RETENTION_REPAIR_OUTPUT_OCCUPIED")
    output.mkdir(parents=True, exist_ok=True)
    for name, raw in contents.items():
        path = output / name
        if path.exists():
            continue
        with path.open("xb") as stream:
            stream.write(raw)
            stream.flush()
            os.fsync(stream.fileno())
    return output


def prepare(source_commit, output):
    commit(source_commit)
    require(read_blob(source_commit, SELF) == Path(__file__).read_bytes(),
            "RETENTION_REPAIR_PREPARER_NOT_COMMITTED")
    original = unpack_parent(read_blob(source_commit, PARENT_ARCHIVE))
    candidate, manifest = transform(original, source_commit)
    write_outputs(output, candidate, manifest)
    return manifest


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--commit", required=True, help="Full committed repair source SHA.")
    parser.add_argument(
        "--output", required=True, type=Path, help="Local candidate output directory."
    )
    args = parser.parse_args(argv)
    try:
        manifest = prepare(args.commit, args.output)
    except Exception as error:
        code = (
            str(error) if isinstance(error, RepairError) else "RETENTION_REPAIR_PREPARATION_FAILED"
        )
        print(json.dumps({"status": "retention-repair-refused", "code": code}), file=sys.stderr)
        return 1
    print(json.dumps({
        "status": manifest["status"], "sourceCommit": manifest["sourceCommit"],
        "maintenanceSha256": manifest["maintenanceSha256"],
        "installed": False, "rolloutReady": False, "files": 2,
    }, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
