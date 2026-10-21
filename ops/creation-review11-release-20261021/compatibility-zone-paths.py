"""Project two source-backed JSON paths, not whole-row/DB or old-parser compatibility.

Only the internal `zones` result may contain user values. Callers must classify it and
emit counts/reason codes, never log it. No normalization, filtering or zone truncation.
Absent validates the known container shape; other guide DTO fields remain out of scope.
"""

import math

MAX_NODES = 8192
MAX_DEPTH = 16
MAX_BYTES = 262144
MAX_STRING = 32768
MAX_ARRAY = 256
MAX_ZONES = 64  # Preserve >12 for the actual old parser's truncation classifier.
RULE_KEYS = {"allowed_processes", "required_materials", "forbidden_changes", "quality_checks"}
MANUFACTURING_KEYS = {
    "source",
    "verifiedByStore",
    "allowedProcesses",
    "materials",
    "materialsRequired",
    "fixedAttributes",
    "editableAttributes",
    "forbiddenChanges",
    "limitations",
}
ZONE_KEYS = {"geometry", "photo", "kind", "option", "processes"}


class InvalidProjection(ValueError):
    pass


def result(status, reason, zones=None):
    output = {"status": status, "reason": reason}
    if status == "present":
        output["zones"] = zones
    return output


def clone_json(value):
    """Bound traversal and encoded JSON size before retaining a private deep copy."""
    budget = [MAX_NODES, MAX_BYTES]

    def clone(item, depth):
        budget[0] -= 1
        if depth > MAX_DEPTH or budget[0] < 0:
            raise InvalidProjection("ZONE_PATH_RESOURCE_LIMIT")
        kind = type(item)
        if kind is str:
            if len(item) > MAX_STRING:
                raise InvalidProjection("ZONE_PATH_RESOURCE_LIMIT")
            try:
                # Escaped JSON can use six bytes per Unicode/control character.
                cost = 2 + sum(
                    max(len(c.encode("utf-8")), 6 if ord(c) < 32 else 1) + (1 if c in '\\"' else 0)
                    for c in item
                )
            except UnicodeError as error:
                raise InvalidProjection("ZONE_PATH_NON_JSON") from error
            copied = item
        elif item is None or kind is bool:
            copied, cost = item, 5
        elif kind in (int, float):
            if (kind is float and not math.isfinite(item)) or abs(item) > 2**53 - 1:
                raise InvalidProjection("ZONE_PATH_NON_JSON")
            copied, cost = item, 32
        elif kind is list:
            if len(item) > MAX_ARRAY:
                raise InvalidProjection("ZONE_PATH_RESOURCE_LIMIT")
            copied, cost = [clone(child, depth + 1) for child in item], 2 + len(item)
        elif kind is dict:
            if len(item) > 128 or any(type(key) is not str for key in item):
                raise InvalidProjection("ZONE_PATH_NON_JSON")
            copied = {clone(key, depth + 1): clone(child, depth + 1) for key, child in item.items()}
            cost = 2 + 2 * len(item)
        else:
            raise InvalidProjection("ZONE_PATH_NON_JSON")
        budget[1] -= cost
        if budget[1] < 0:
            raise InvalidProjection("ZONE_PATH_RESOURCE_LIMIT")
        return copied

    return clone(value, 0)


def text(value, maximum):
    return type(value) is str and 0 < len(value) <= maximum and value == value.strip()


def strings(value, maximum=30, width=80):
    return (
        type(value) is list and len(value) <= maximum and all(text(item, width) for item in value)
    )


def attributes(value, fixed):
    if type(value) is not list or len(value) > 20:
        return False
    for item in value:
        expected = {"label", "value" if fixed else "options"}
        if type(item) is not dict or set(item) != expected or not text(item["label"], 60):
            return False
        if fixed:
            if not text(item["value"], 160):
                return False
        elif not strings(item["options"]) or not item["options"]:
            return False
    return True


def guide_shape(value):
    if type(value) is not dict or value.get("source") not in ("verified_product", "local_template"):
        return False
    for key, maximum in (
        ("templateId", 200),
        ("title", 160),
        ("productType", 120),
        ("prompt", 5000),
    ):
        if not text(value.get(key), maximum):
            return False
    attrs, history = value.get("attributes"), value.get("history")
    if (
        type(attrs) is not dict
        or len(attrs) > 20
        or any(not text(k, 64) or not text(v, 300) for k, v in attrs.items())
    ):
        return False
    if type(history) is not list or len(history) > 10:
        return False
    for item in history:
        if (
            type(item) is not dict
            or set(item) != {"role", "content"}
            or item["role"] not in ("user", "assistant")
            or not text(item["content"], 2000)
        ):
            return False
    return sum(len(item["content"]) for item in history) <= 12000


def manufacturing_shape(value):
    if type(value) is not dict or not MANUFACTURING_KEYS <= set(value):
        return False
    if set(value) - MANUFACTURING_KEYS - {"compositionPositions", "designZones"}:
        return False
    if value["source"] not in ("product_template", "store_profile", "platform_category", "none"):
        return False
    if any(type(value[key]) is not bool for key in ("verifiedByStore", "materialsRequired")):
        return False
    for key in ("allowedProcesses", "materials", "forbiddenChanges", "limitations"):
        if not strings(value[key]):
            return False
    if not attributes(value["fixedAttributes"], True) or not attributes(
        value["editableAttributes"], False
    ):
        return False
    if "compositionPositions" in value and not strings(value["compositionPositions"], 12, 40):
        return False
    if value["source"] == "none":
        return (
            set(value) == MANUFACTURING_KEYS
            and not value["verifiedByStore"]
            and not value["materialsRequired"]
            and all(
                not value[key]
                for key in MANUFACTURING_KEYS - {"source", "verifiedByStore", "materialsRequired"}
            )
        )
    return bool(value["allowedProcesses"])


def project_zones(table: str, row: dict) -> dict:
    """An absent result proves absence only at these two known raw-zone paths."""
    if type(table) is not str or table not in ("product_templates", "ai_designer_turns"):
        return result("unknown", "ZONE_PATH_UNSUPPORTED_TABLE")
    column = "manufacturing_rules" if table == "product_templates" else "input"
    if type(row) is not dict or len(row) != 1 or column not in row:
        return result("unknown", "ZONE_PATH_ROW_SHAPE")
    try:
        value = clone_json(row[column])
    except InvalidProjection as error:
        return result("unknown", str(error))
    if type(value) is not dict:
        return result("unknown", "ZONE_PATH_COLUMN_SHAPE")
    if table == "product_templates":
        if set(value) - RULE_KEYS - {"design_zones"}:
            return result("unknown", "ZONE_PATH_RULES_SHAPE")
        if any(not strings(value[key]) for key in RULE_KEYS & set(value)):
            return result("unknown", "ZONE_PATH_RULES_SHAPE")
        if "design_zones" not in value:
            return result("absent", "ZONE_PATH_TEMPLATE_WITHOUT_ZONES")
        zones = value["design_zones"]
        reason = "ZONE_PATH_TEMPLATE_RAW"
    else:
        if not guide_shape(value):
            return result("unknown", "ZONE_PATH_GUIDE_SHAPE")
        if "manufacturing" not in value:
            return result("absent", "ZONE_PATH_GUIDE_WITHOUT_MANUFACTURING")
        manufacturing = value["manufacturing"]
        if not manufacturing_shape(manufacturing):
            return result("unknown", "ZONE_PATH_MANUFACTURING_SHAPE")
        if "designZones" not in manufacturing:
            return result("absent", "ZONE_PATH_GUIDE_WITHOUT_ZONES")
        if manufacturing["source"] != "product_template":
            return result("unknown", "ZONE_PATH_UNEXPECTED_ZONE_SOURCE")
        zones = manufacturing["designZones"]
        reason = "ZONE_PATH_HISTORICAL_PARSED"
    if type(zones) is not list:
        return result("unknown", "ZONE_PATH_ZONES_SHAPE")
    if len(zones) > MAX_ZONES:
        return result("unknown", "ZONE_PATH_RESOURCE_LIMIT")
    if reason == "ZONE_PATH_HISTORICAL_PARSED":
        converted = []
        for zone in zones:
            if (
                type(zone) is not dict
                or set(zone) != ZONE_KEYS
                or type(zone["geometry"]) is not dict
                or type(zone["photo"]) is not dict
                or zone["kind"] not in ("area", "band", "plate")
                or not text(zone["option"], 40)
                or not strings(zone["processes"], 10)
                or not zone["processes"]
            ):
                return result("unknown", "ZONE_PATH_PARSED_ZONE_SHAPE")
            converted.append(
                {
                    **zone["geometry"],
                    **{key: zone[key] for key in ("kind", "option", "processes", "photo")},
                }
            )
        zones = converted
    # Conversion may duplicate values formerly shared between geometry and envelope.
    try:
        output = clone_json(result("present", reason, zones))
    except InvalidProjection as error:
        return result("unknown", str(error))
    return output
