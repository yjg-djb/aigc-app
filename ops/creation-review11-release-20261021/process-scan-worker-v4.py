"""Offline worker for six process projections; extract-zones is a private pipe protocol.

Only fixed public source is loaded from /proof. stdin contains at most 24 MiB and
scan emits counts only. Node verdicts are supplied by the trusted outer runner;
digest binding does not authenticate Node execution or establish a writer barrier.
"""

import contextlib
import hashlib
import importlib.metadata
import io
import json
import os
import stat
import sys
import types
from functools import lru_cache
from pathlib import Path

COMPONENT_ROOT = Path("/proof/process-components")
FIXTURE_ROOT = Path("/proof/composition-fixtures")
# The zone projector and composition classifier retain their original commit/pins.
LEGACY_COMPONENT_COMMIT = "85e36d1808d62fa237be3b9f0789edabe7748bf1"
# The aggregator uses the SQL row byte bound for transport keys; business
# classifiers are unchanged. The composition projector also accepts the three
# source-proven historical snapshot layouts without adding any missing fields.
# Both revised modules are sealed from the exporter tool commit and checked below.
AGGREGATE_PARENT_COMMIT = LEGACY_COMPONENT_COMMIT
OLD = "72f56d825eb9724bd47c2dcf6f92e37c156c98a2"
NEW = "631f201c90eafcd9560931a756e0b5f4a7f4556c"
MAX_BYTES = 24 * 1024 * 1024
COMPONENT_PINS = {
    "compatibility-zone-paths.py": (
        9347,
        "8e76a960b894e6d1af94cdf9752b5ab5ecd909e1fe0c54661f9ebde90b71275f",
    ),
    "compatibility-composition-paths.py": (
        10237,
        "d0722f53634e0bef53bfea8ee24d1637bdd3621868ee911fd1ddbb7fa5610518",
    ),
    "compatibility-process-scan.py": (
        8592,
        "f677588f9dc2df676b22d24df7e7d9739d48b7dbca4c8e2f0f91d3dc34e6aee8",
    ),
    "rollback-composition-compatibility.py": (
        4164,
        "26b7d6e4e14c6dc6036ebe01cc190d07fb5d1c71fb0159b44602dfc0ff29081b",
    ),
}
SOURCE_PINS = {
    OLD: {
        "app/composition/zones.py": (
            3672,
            "c8e293f88b5a667bd64d69b1072c4e593ad9010c20c332f15993e99d37ac0648",
        ),
        "app/composition/render.py": (
            24131,
            "1fd38fa39d877cd863e49d16e074624e2d6124b11f3c6aa6e96e17d7cd2b6515",
        ),
        "app/schemas/composition.py": (
            5570,
            "a5196200794284eafd724b10aabaa33ac8e6e6b2465f69cdfa2da42885ab1e7d",
        ),
    },
    NEW: {
        "app/composition/zones.py": (
            4789,
            "6bc74994cb0b88b0c820e0ef89663dba68241efe3f642efad5b72e948ebfc1ab",
        ),
        "app/composition/render.py": (
            29757,
            "a971fdc64e06d3ac0f05f0ffacc722059d17f0c1e462042017c492cf6299e5e2",
        ),
        "app/schemas/composition.py": (
            5785,
            "a0d436df75969fa2dd3a037c1ebabc755c17ca0d2244def4dd505f3b9fbb19a9",
        ),
    },
}
ZONE_REASONS = {
    "compatible": {"OLD_PARSER_PRESERVED", "EMPTY_ZONES"},
    "incompatible": {
        "OLD_PARSER_CHANGED_FIELDS",
        "OLD_PARSER_TRUNCATED",
        "NEW_PROCESS",
        "OLD_PARSER_DROPPED",
    },
    "unknown": {
        "OLD_MODULE_UNAVAILABLE",
        "INPUT_LIMIT",
        "MALFORMED_JSON",
        "NOT_ARRAY",
        "MALFORMED_ZONE",
        "MALFORMED_PROCESSES",
        "MALFORMED_PHOTO",
        "UNKNOWN_PHOTO_FIELD",
        "UNKNOWN_PROCESS",
        "INVALID_GEOMETRY",
        "OLD_MODULE_RESULT",
        "MALFORMED_NEW_PROCESS_ZONE",
        "OLD_MODULE_FAILURE",
    },
}


class WorkerRefused(ValueError):
    pass


def require(ok, code):
    if not ok:
        raise WorkerRefused("REVIEW11_PROCESS_WORKER_" + code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(
        value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False
    ).encode()


def source_bytes(path, pin):
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
        with os.fdopen(fd, "rb") as stream:
            info = os.fstat(stream.fileno())
            require(
                stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_size == pin[0],
                "SOURCE_FILE",
            )
            raw = stream.read(pin[0] + 1)
    except OSError:
        raise WorkerRefused("REVIEW11_PROCESS_WORKER_SOURCE_FILE") from None
    require(len(raw) == pin[0] and sha(raw) == pin[1], "SOURCE_HASH")
    return raw


def execute(raw, name):
    module = types.ModuleType(name)
    module.__package__ = name.rpartition(".")[0]
    sys.modules[name] = module
    exec(compile(raw, "verified-public-source", "exec"), module.__dict__)
    return module


@lru_cache(maxsize=1)
def components():
    require(sys.version_info[:3] == (3, 12, 14), "DEPENDENCY_VERSION")
    require(
        importlib.metadata.version("pydantic") == "2.13.4"
        and importlib.metadata.version("Pillow") == "12.3.0",
        "DEPENDENCY_VERSION",
    )
    return {
        name: execute(
            source_bytes(COMPONENT_ROOT / name, pin), "review11_" + name[:-3].replace("-", "_")
        )
        for name, pin in COMPONENT_PINS.items()
    }


@lru_cache(maxsize=2)
def contracts(commit):
    require(commit in SOURCE_PINS, "SOURCE_COMMIT")
    saved = {
        key: value for key, value in sys.modules.items() if key == "app" or key.startswith("app.")
    }
    for key in saved:
        del sys.modules[key]
    try:
        for key in ("app", "app.composition", "app.schemas"):
            package = types.ModuleType(key)
            package.__path__ = []
            sys.modules[key] = package
        loaded = {}
        for relative, pin in SOURCE_PINS[commit].items():
            name = relative[:-3].replace("/", ".")
            loaded[relative] = execute(source_bytes(FIXTURE_ROOT / commit / relative, pin), name)
        return loaded["app/schemas/composition.py"], loaded["app/composition/render.py"]
    finally:
        for key in list(sys.modules):
            if key == "app" or key.startswith("app."):
                del sys.modules[key]
        sys.modules.update(saved)


def validated(snapshot):
    aggregate = components()["compatibility-process-scan.py"]
    try:
        data, digest = aggregate.copy_json(snapshot)
        require(
            type(data) is dict
            and set(data) == {"format", "tables"}
            and data["format"] == "ido-review11-process-snapshot-v1",
            "SNAPSHOT",
        )
        require(
            type(data["tables"]) is dict and set(data["tables"]) == set(aggregate.TABLES),
            "SNAPSHOT",
        )
        total = 0
        for table in data["tables"].values():
            require(type(table) is dict and set(table) == {"totalRows", "rows"}, "SNAPSHOT")
            require(
                type(table["totalRows"]) is int
                and 0 <= table["totalRows"] <= aggregate.MAX_ROWS
                and type(table["rows"]) is list
                and len(table["rows"]) == table["totalRows"]
                and all(type(row) is dict for row in table["rows"]),
                "SNAPSHOT",
            )
            total += table["totalRows"]
        require(total <= aggregate.MAX_ROWS, "SNAPSHOT")
        return data, digest
    except aggregate.ScanRefused:
        raise WorkerRefused("REVIEW11_PROCESS_WORKER_INPUT_LIMIT_OR_SHAPE") from None


def zone_digest(snapshot_digest, table, row_index, zones):
    return sha(
        canonical(
            {
                "snapshotSha256": snapshot_digest,
                "table": table,
                "rowIndex": row_index,
                "zones": zones,
            }
        )
    )


def zone_inputs(data, digest):
    modules = components()
    aggregate = modules["compatibility-process-scan.py"]
    output = []
    for table in aggregate.TABLES[:2]:
        for index, row in enumerate(data["tables"][table]["rows"]):
            projection = modules["compatibility-zone-paths.py"].project_zones(table, row)
            if projection["status"] == "present":
                zones = projection["zones"]
                output.append(
                    {
                        "table": table,
                        "rowIndex": index,
                        "zones": zones,
                        "sha256": zone_digest(digest, table, index, zones),
                    }
                )
    return bounded(output)


def bounded(value):
    aggregate = components()["compatibility-process-scan.py"]
    try:
        return aggregate.copy_json(value)[0]
    except aggregate.ScanRefused:
        raise WorkerRefused("REVIEW11_PROCESS_WORKER_INPUT_LIMIT_OR_SHAPE") from None


def prepare_zone_inputs(snapshot):
    """Private data for a trusted pipe, never a user-facing receipt."""
    return zone_inputs(*validated(snapshot))


def scan(snapshot, answers):
    envelope = bounded({"snapshot": snapshot, "rawZoneVerdicts": answers})
    snapshot, answers = envelope["snapshot"], envelope["rawZoneVerdicts"]
    data, digest = validated(snapshot)
    expected = zone_inputs(data, digest)
    require(type(answers) is list and len(answers) == len(expected), "VERDICT_COUNT")
    positions = {(item["table"], item["rowIndex"]): item for item in expected}
    bound = {}
    for answer in answers:
        require(
            type(answer) is dict and set(answer) == {"table", "rowIndex", "sha256", "verdict"},
            "VERDICT_SHAPE",
        )
        require(type(answer["table"]) is str and type(answer["rowIndex"]) is int, "VERDICT_SHAPE")
        key = (answer["table"], answer["rowIndex"])
        require(key in positions and key not in bound, "VERDICT_POSITION")
        require(answer["sha256"] == positions[key]["sha256"], "VERDICT_DIGEST")
        verdict = answer["verdict"]
        require(
            type(verdict) is dict
            and set(verdict) == {"compatible", "incompatible", "unknown", "reason"},
            "VERDICT_SHAPE",
        )
        require(
            all(type(verdict[k]) is int and verdict[k] in (0, 1) for k in ZONE_REASONS)
            and sum(verdict[k] for k in ZONE_REASONS) == 1,
            "VERDICT_SHAPE",
        )
        category = next(k for k in ZONE_REASONS if verdict[k])
        require(
            type(verdict["reason"]) is str and verdict["reason"] in ZONE_REASONS[category],
            "VERDICT_REASON",
        )
        bound[key] = verdict
    queue = iter(expected)
    consumed = 0

    def classify_zones(zones):
        nonlocal consumed
        item = next(queue)
        require(
            item["sha256"] == zone_digest(digest, item["table"], item["rowIndex"], zones),
            "VERDICT_DIGEST",
        )
        consumed += 1
        return bound[(item["table"], item["rowIndex"])]

    modules = components()
    old_schema, old_render = contracts(OLD)
    new_schema, _ = contracts(NEW)
    classify = modules["rollback-composition-compatibility.py"].classify_composition
    result = modules["compatibility-process-scan.py"].scan_process_records(
        data,
        modules["compatibility-zone-paths.py"].project_zones,
        modules["compatibility-composition-paths.py"].project_compositions,
        classify_zones,
        lambda value: classify(value, old_schema, new_schema, old_render),
    )
    require(consumed == len(expected) and result["snapshotSha256"] == digest, "ACCOUNTING")
    result.update(
        pythonModuleProvenanceVerified=True,
        rawZoneVerdictsDigestBound=True,
        rawZoneVerdictCount=consumed,
        nodeModuleProvenanceVerified=False,
        workerFormat="ido-review11-process-worker-v1",
    )
    return result


def decode(raw):
    require(type(raw) is bytes and len(raw) <= MAX_BYTES, "INPUT_LIMIT")

    def pairs(items):
        result = {}
        for key, value in items:
            require(key not in result, "DUPLICATE_KEY")
            result[key] = value
        return result

    try:
        return json.loads(
            raw, object_pairs_hook=pairs, parse_constant=lambda _: require(False, "NON_JSON")
        )
    except (json.JSONDecodeError, UnicodeError, RecursionError, ValueError) as error:
        if isinstance(error, WorkerRefused):
            raise
        raise WorkerRefused("REVIEW11_PROCESS_WORKER_JSON") from None


def main(argv=None):
    try:
        args = sys.argv[1:] if argv is None else argv
        require(args in (["extract-zones"], ["scan"]), "COMMAND")
        value = decode(sys.stdin.buffer.read(MAX_BYTES + 1))
        keys = {"snapshot"} if args[0] == "extract-zones" else {"snapshot", "rawZoneVerdicts"}
        require(type(value) is dict and set(value) == keys, "ENVELOPE")
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            if args[0] == "extract-zones":
                data, digest = validated(value["snapshot"])
                output = {
                    "format": "ido-review11-private-zone-inputs-v1",
                    "snapshotSha256": digest,
                    "zoneInputs": zone_inputs(data, digest),
                    "internalPipeOnly": True,
                    "rolloutReady": False,
                }
            else:
                output = scan(value["snapshot"], value["rawZoneVerdicts"])
        raw = canonical(bounded(output))
        require(len(raw) <= MAX_BYTES, "OUTPUT_LIMIT")
        sys.stdout.buffer.write(raw + b"\n")
        return 0
    except Exception as error:
        code = str(error) if type(error) is WorkerRefused else "REVIEW11_PROCESS_WORKER_REFUSED"
        sys.stdout.write(
            json.dumps({"status": "refused", "code": code, "rolloutReady": False}) + "\n"
        )
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
