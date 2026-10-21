"""Pure, per-record old composition schema/process compatibility, not a DB release gate.

The caller must load the fixed old and candidate schema modules and old renderer
from verified source/image bytes. No photos, fonts, network, provider or DB are
accessed. Compatible means equal normalized schema and an old-supported selected
process, not image-dependent render success or whole-database compatibility.
"""

import json
import math

from pydantic import ValidationError

MAX_BYTES = 65536
MAX_NODES = 4096
MAX_DEPTH = 16
OLD_AREA = frozenset({"数码直喷", "热转印", "电脑刺绣", "贴片刺绣", "反光贴膜"})


def result(category, reason):
    return {name: int(name == category) for name in ("compatible", "incompatible", "unknown")} | {
        "reason": reason
    }


def bounded_json(value):
    pending = [(value, 0)]
    nodes = 0
    scalar_bytes = 0

    def byte_length(text):
        if len(text) > MAX_BYTES:
            return MAX_BYTES + 1
        try:
            return len(text.encode("utf-8"))
        except UnicodeError:
            return MAX_BYTES + 1

    while pending:
        item, depth = pending.pop()
        nodes += 1
        if nodes > MAX_NODES or depth > MAX_DEPTH:
            return False
        if type(item) is dict:
            if len(item) + len(pending) + nodes > MAX_NODES or any(
                type(key) is not str for key in item
            ):
                return False
            for key in item:
                scalar_bytes += byte_length(key) + 4
                if scalar_bytes > MAX_BYTES:
                    return False
            pending.extend((child, depth + 1) for child in item.values())
        elif type(item) is list:
            if len(item) + len(pending) + nodes > MAX_NODES:
                return False
            pending.extend((child, depth + 1) for child in item)
        elif type(item) not in (str, int, float, bool, type(None)):
            return False
        elif type(item) is float and not math.isfinite(item):
            return False
        elif type(item) is str:
            scalar_bytes += byte_length(item)
        elif type(item) is int:
            if item.bit_length() > 1024:
                return False
            scalar_bytes += 320
        else:
            scalar_bytes += 32
        if scalar_bytes > MAX_BYTES:
            return False
    try:
        raw = json.dumps(value, ensure_ascii=False, allow_nan=False).encode("utf-8")
    except (ValueError, UnicodeError):
        return False
    return raw if len(raw) <= MAX_BYTES else False


def classify_composition(value, old_schema, candidate_schema, old_renderer):
    """One explicit composition-input record; null/absent handling belongs to its scope.

    A caller supplying unverified modules has not established source provenance.
    Unexpected module/runtime errors propagate, never become compatible counts.
    """
    supported = old_renderer.PRINT_PROCESSES | old_renderer.EMBROIDERY_PROCESSES
    if supported != OLD_AREA:
        raise ValueError("ROLLBACK_OLD_RENDER_CONTRACT_CHANGED")
    raw = bounded_json(value)
    if type(value) is not dict or raw is False:
        return result("unknown", "MALFORMED_OR_LIMITED_INPUT")
    # Two private copies protect the source and prevent one parser affecting the other.
    try:
        candidate = candidate_schema.CompositionInput.model_validate(json.loads(raw))
    except ValidationError:
        return result("unknown", "CANDIDATE_SCHEMA_REJECTED")
    try:
        old = old_schema.CompositionInput.model_validate(json.loads(raw))
    except ValidationError:
        return result("incompatible", "OLD_SCHEMA_REJECTED")
    if old.model_dump(mode="json") != candidate.model_dump(mode="json"):
        return result("incompatible", "NORMALIZED_CONTRACT_CHANGED")
    if old.zone.kind == "area" and old.process not in supported:
        return result("incompatible", "OLD_AREA_RENDERER_UNSUPPORTED")
    if old.zone.kind in ("band", "plate") and old.process != "激光刻字":
        return result("incompatible", "OLD_LETTERING_PROCESS_UNSUPPORTED")
    return result("compatible", "OLD_SCHEMA_AND_PROCESS_PRESERVED")
