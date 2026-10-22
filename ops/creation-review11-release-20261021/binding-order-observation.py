"""Canonicalize only the two already validated database mount arrays.

This helper performs no I/O.  The installed wrapper always delegates to the
original binding validator before copying or normalizing its returned object.
All fields, entries and other array ordering remain part of the binding proof.
"""
import copy
import json

TARGETS = frozenset(("/candidate-start.sh", "/var/lib/postgresql/data"))
LISTS = (("mounts", "Destination"), ("configuredMounts", "Target"))
FIELDS = {
    "container": (
        "id", "name", "image", "configuredImage", "running", "paused", "restarting",
        "oomKilled", "dead", "started", "restartCount", "deployment", "role", "mounts",
        "configuredMounts", "networkMode", "networks", "portBindings",
    ),
    "volume": ("name", "driver", "scope", "mountpoint", "created", "optionCount", "deployment", "role"),
    "network": ("id", "name", "driver", "scope", "internal", "deployment", "role"),
}


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def normalize(value):
    """Copy a validated binding and sort exactly two fixed-target mount arrays."""
    if type(value) is not dict or any(type(value.get(group)) is not dict for group in FIELDS):
        raise ValueError("REVIEW11_DATABASE_BINDING_NORMALIZATION_SHAPE")
    for key, target in LISTS:
        entries = value["container"].get(key)
        if (
            type(entries) is not list
            or len(entries) != 2
            or any(type(item) is not dict or type(item.get(target)) is not str for item in entries)
            or {item[target] for item in entries} != TARGETS
        ):
            raise ValueError("REVIEW11_DATABASE_BINDING_NORMALIZATION_SHAPE")
    result = copy.deepcopy(value)
    for key, target in LISTS:
        result["container"][key].sort(key=lambda item: item[target])
    return result


def _changed(left, right, key):
    return (key in left) != (key in right) or canonical(left.get(key)) != canonical(right.get(key))


def _differences(before, after):
    changed = []
    unknown = any(_changed(before, after, key) for key in (set(before) | set(after)) - set(FIELDS))
    for group, fields in FIELDS.items():
        left, right = before[group], after[group]
        changed.extend(group + "." + key for key in fields if _changed(left, right, key))
        extras = (set(left) | set(right)) - set(fields)
        unknown = unknown or any(_changed(left, right, key) for key in extras)
    return changed, unknown


def compare(before, after):
    """Emit only static field labels and booleans, never binding keys or values."""
    normalized_before, normalized_after = normalize(before), normalize(after)
    changed, unknown = _differences(before, after)
    normalized_changed, normalized_unknown = _differences(normalized_before, normalized_after)
    order_only, ordering_changed = {}, {}
    for key, target in LISTS:
        left, right = before["container"][key], after["container"][key]
        ordering_changed[key] = [item[target] for item in left] != [item[target] for item in right]
        order_only[key] = canonical(left) != canonical(right) and sorted(map(canonical, left)) == sorted(map(canonical, right))
    return {
        "changedFields": changed,
        "unknownFieldChanged": unknown,
        "listOrderOnly": order_only,
        "rawOrderingChanged": ordering_changed,
        "normalizedChanged": canonical(normalized_before) != canonical(normalized_after),
        "normalizedChangedFields": normalized_changed,
        "normalizedUnknownFieldChanged": normalized_unknown,
    }


def install(namespace, observations):
    """Wrap the existing validator; preserve its exceptions and every proof field."""
    if type(namespace) is not dict or not callable(namespace.get("binding")) or type(observations) is not list:
        raise ValueError("REVIEW11_DATABASE_BINDING_NORMALIZATION_INSTALL")
    original = namespace["binding"]
    first = None
    calls = 0

    def binding(*args, **kwargs):
        nonlocal first, calls
        value = original(*args, **kwargs)
        normalized = normalize(value)
        calls += 1
        detail = {
            "check": calls,
            "orderNormalizationApplied": [
                "container." + key for key, _ in LISTS
                if canonical(value["container"][key]) != canonical(normalized["container"][key])
            ],
        }
        if first is None:
            first = copy.deepcopy(value)
            detail["baselineCaptured"] = True
        else:
            detail.update(compare(first, value))
        observations.append(detail)
        return normalized

    namespace["binding"] = binding
