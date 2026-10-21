"""Bounded, in-memory scan of the six persisted process-bearing table projections.

This module does not connect to a database or authorize a rollback. A later collector
must establish catalog/source bindings and full enumeration in one database snapshot.
Shared DTO and reference integrity checks are outside this module's explicit scope.
Callbacks are trusted, independently authenticated modules, never user-chosen code.
"""

import hashlib
import json
import math

TABLES = (
    "product_templates",
    "ai_designer_turns",
    "ai_designer_generations",
    "ai_generation_jobs",
    "ai_agent_submissions",
    "agent_runtime_tasks",
)
ZONE_TABLES = frozenset(TABLES[:2])
MAX_ROWS = 5000
MAX_BYTES = 24 * 1024 * 1024
# Transport keys share the already enforced SQL single-row byte boundary.
# Domain field allowlists remain the responsibility of the unchanged projectors.
MAX_KEY_BYTES = 1024 * 1024
MAX_NODES = 200000
MAX_DEPTH = 48
MAX_VALUES = 20000


class ScanRefused(ValueError):
    """Contains only a fixed code; never includes a record or parser exception."""


def require(condition, code):
    if not condition:
        raise ScanRefused("REVIEW11_PROCESS_SCAN_" + code)


def copy_json(value):
    stack = [(value, 0)]
    count = 0
    scalar_bytes = 0

    def text_bytes(text):
        require(len(text) <= MAX_BYTES, "INPUT_LIMIT")
        try:
            return len(text.encode("utf-8"))
        except UnicodeError:
            raise ScanRefused("REVIEW11_PROCESS_SCAN_NON_JSON") from None

    while stack:
        current, depth = stack.pop()
        count += 1
        require(count <= MAX_NODES and depth <= MAX_DEPTH, "INPUT_LIMIT")
        kind = type(current)
        if current is None or kind in (str, bool, int, float):
            require(kind is not float or math.isfinite(current), "NON_JSON")
            require(kind is not int or current.bit_length() <= 1024, "INPUT_LIMIT")
            scalar_bytes += text_bytes(current) if kind is str else 320 if kind is int else 32
        elif kind in (dict, list):
            require(len(current) + len(stack) + count <= MAX_NODES, "INPUT_LIMIT")
            if kind is dict:
                require(all(type(key) is str for key in current), "NON_JSON")
                require(all(len(key) <= MAX_KEY_BYTES for key in current), "INPUT_LIMIT")
                for key in current:
                    key_bytes = text_bytes(key)
                    require(key_bytes <= MAX_KEY_BYTES, "INPUT_LIMIT")
                    scalar_bytes += key_bytes + 4
                    require(scalar_bytes <= MAX_BYTES, "INPUT_LIMIT")
                stack.extend((child, depth + 1) for child in current.values())
            else:
                stack.extend((child, depth + 1) for child in current)
        else:
            raise ScanRefused("REVIEW11_PROCESS_SCAN_NON_JSON")
        require(scalar_bytes <= MAX_BYTES, "INPUT_LIMIT")
    try:
        raw = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
        encoded = raw.encode("utf-8")
    except (ValueError, OverflowError, UnicodeError):
        raise ScanRefused("REVIEW11_PROCESS_SCAN_NON_JSON") from None
    require(len(encoded) <= MAX_BYTES, "INPUT_LIMIT")
    return json.loads(raw), hashlib.sha256(encoded).hexdigest()


def classification(value):
    require(
        type(value) is dict
        and set(value) == {"compatible", "incompatible", "unknown", "reason"}
        and all(
            type(value[key]) is int and value[key] in (0, 1)
            for key in ("compatible", "incompatible", "unknown")
        )
        and sum(value[key] for key in ("compatible", "incompatible", "unknown")) == 1
        and type(value["reason"]) is str,
        "CLASSIFIER_RESULT",
    )
    return next(key for key in ("unknown", "incompatible", "compatible") if value[key])


def projected(value, zone):
    field = "zones" if zone else "compositions"
    require(type(value) is dict, "PROJECTOR_RESULT")
    status = value.get("status")
    require(status in ("present", "absent", "unknown"), "PROJECTOR_RESULT")
    require(
        set(value).issubset({"status", "reason", field}) and type(value.get("reason")) is str,
        "PROJECTOR_RESULT",
    )
    if status != "present":
        require(field not in value or value[field] == [], "PROJECTOR_RESULT")
        return status, []
    require(type(value.get(field)) is list, "PROJECTOR_RESULT")
    # A raw-zone array is one independently classified record, including [].
    # A composition projector emits one or more executable inputs, never receipts.
    values = [value[field]] if zone else value[field]
    require(0 < len(values) <= 32, "PROJECTOR_RESULT")
    return status, values


def scan_process_records(
    snapshot, project_zones, project_compositions, classify_zones, classify_composition
):
    """Return aggregate evidence only. Callback exceptions abort with a fixed code."""
    data, digest = copy_json(snapshot)
    require(
        type(data) is dict
        and set(data) == {"format", "tables"}
        and data["format"] == "ido-review11-process-snapshot-v1"
        and type(data["tables"]) is dict
        and set(data["tables"]) == set(TABLES),
        "SNAPSHOT_SCOPE",
    )
    total = 0
    for name in TABLES:
        table = data["tables"][name]
        require(type(table) is dict and set(table) == {"totalRows", "rows"}, "TABLE_SHAPE")
        require(
            type(table["totalRows"]) is int and 0 <= table["totalRows"] <= MAX_ROWS, "ROW_LIMIT"
        )
        require(
            type(table["rows"]) is list and len(table["rows"]) == table["totalRows"], "ROW_COUNT"
        )
        require(all(type(row) is dict for row in table["rows"]), "ROW_SHAPE")
        total += table["totalRows"]
    require(total <= MAX_ROWS, "ROW_LIMIT")
    results = {}
    all_values = 0
    for name in TABLES:
        table = data["tables"][name]
        counts = {
            "rows": table["totalRows"],
            "compatible": 0,
            "incompatible": 0,
            "unknown": 0,
            "absent": 0,
            "valuesClassified": 0,
        }
        zone = name in ZONE_TABLES
        projector = project_zones if zone else project_compositions
        classifier = classify_zones if zone else classify_composition
        for row in table["rows"]:
            try:
                projection = projector(name, row)
            except Exception:
                raise ScanRefused("REVIEW11_PROCESS_SCAN_PROJECTOR_FAILED") from None
            status, values = projected(projection, zone)
            if status != "present":
                counts[status] += 1
                continue
            all_values += len(values)
            require(all_values <= MAX_VALUES, "VALUE_LIMIT")
            outcomes = []
            for value in values:
                try:
                    answer = classifier(value)
                except Exception:
                    raise ScanRefused("REVIEW11_PROCESS_SCAN_CLASSIFIER_FAILED") from None
                outcomes.append(classification(answer))
            outcome = (
                "unknown"
                if "unknown" in outcomes
                else ("incompatible" if "incompatible" in outcomes else "compatible")
            )
            counts[outcome] += 1
            counts["valuesClassified"] += len(values)
        require(
            sum(counts[k] for k in ("compatible", "incompatible", "unknown", "absent"))
            == counts["rows"],
            "ACCOUNTING",
        )
        results[name] = counts
    incompatible = sum(row["incompatible"] for row in results.values())
    unknown = sum(row["unknown"] for row in results.values())
    return {
        "format": "ido-review11-process-scan-v1",
        "status": "process-projections-scanned",
        "scope": "six-table-process-projections-in-memory",
        "snapshotSha256": digest,
        "tables": results,
        "rowsClassified": total,
        "valuesClassified": all_values,
        "incompatibleRows": incompatible,
        "unknownRows": unknown,
        "processBlockersPresent": bool(incompatible or unknown),
        "suppliedRowCountsAccounted": True,
        "databaseEnumerationVerified": False,
        "databaseCatalogVerified": False,
        "moduleProvenanceVerified": False,
        "sharedDtoCompatibilityVerified": False,
        "referenceIntegrityVerified": False,
        "compatibilityScopeComplete": False,
        "writerBarrierEstablished": False,
        "formalPreflightPassed": False,
        "rolloutReady": False,
        "rawRowsEmitted": False,
    }
