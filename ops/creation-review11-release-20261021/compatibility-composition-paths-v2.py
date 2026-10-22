"""Pure projections of fixed 631f201 persisted inputs; no DB, DTO or render validation.

Rows are exact projections: snapshot; request_body; or kind/input/prompt/agent_binding.
Job binding is {count: 0} or {count: 1, agent: creative|display}, independently joined
from ai_agent_app_tasks. Missing binding evidence is unknown. All statuses are read.
Limits are safety bounds, not business validity. Unknown must block the outer scan.
"""

import copy
import json
import math

SOURCE_COMMIT = "631f201c90eafcd9560931a756e0b5f4a7f4556c"
MAX_BYTES, MAX_NODES, MAX_DEPTH = 32 * 1024 * 1024, 50_000, 48
PRODUCTION = {"creative", "image", "presentation", "skip_presentation"}
IMAGE = {
    "prompt_id",
    "prompt_version",
    "prompt_variables",
    "provider",
    "model",
    "count",
    "width",
    "height",
    "reference_images",
    "composition",
}
SNAPSHOT = {
    "task_id",
    "task_version",
    "workflow",
    "status",
    "context",
    "result",
    "error",
    "created_at",
    "updated_at",
}
CONTEXT = {
    "task_id",
    "project_id",
    "user_id",
    "category",
    "input",
    "intermediate_results",
    "status",
    "metadata",
    "updated_at",
}


def require(ok, code="ROOT_SHAPE"):
    if not ok:
        raise ValueError(code)


def bounded(value):
    nodes, size = 0, 0

    def visit(item, depth):
        nonlocal nodes, size
        nodes += 1
        require(nodes <= MAX_NODES and depth <= MAX_DEPTH, "INPUT_LIMIT")
        kind = type(item)
        if kind is str:
            require(len(item) <= MAX_BYTES, "INPUT_LIMIT")
            size += len(item.encode("utf-8"))
        elif kind is dict:
            for key, child in item.items():
                require(type(key) is str, "JSON_SHAPE")
                visit(key, depth + 1)
                visit(child, depth + 1)
        elif kind is list:
            for child in item:
                visit(child, depth + 1)
        else:
            require(item is None or kind in (bool, int, float), "JSON_SHAPE")
            require(kind is not float or math.isfinite(item), "JSON_SHAPE")
            size += 32
        require(size <= MAX_BYTES, "INPUT_LIMIT")

    visit(value, 0)


def obj(value, required=(), allowed=None):
    require(type(value) is dict)
    require(set(required) <= value.keys())
    require(allowed is None or value.keys() <= set(allowed))
    return value


def parse(text, limit=MAX_BYTES):
    require(type(text) is str, "JSON_SHAPE")
    require(len(text) <= limit and len(text.encode("utf-8")) <= limit, "INPUT_LIMIT")

    def pairs(items):
        result = {}
        for key, value in items:
            require(key not in result, "JSON_DUPLICATE_KEY")
            result[key] = value
        return result

    try:
        value = json.loads(text, object_pairs_hook=pairs)
    except json.JSONDecodeError:
        raise ValueError("JSON_INVALID") from None
    bounded(value)
    return value


def same(left, right):
    if type(left) in (int, float) and type(right) in (int, float):
        return left == right
    if type(left) is not type(right):
        return False
    if type(left) is dict:
        return left.keys() == right.keys() and all(same(left[k], right[k]) for k in left)
    if type(left) is list:
        return len(left) == len(right) and all(same(a, b) for a, b in zip(left, right, strict=True))
    return left == right


def production(value, api=False, submission=False):
    extras = {"project_id", "idempotency_key"} if api else set()
    extras = {"project_id", "user_id"} if submission else extras
    root = obj(value, {"creative"} | extras, PRODUCTION | extras)
    require(bool(obj(root["creative"])))
    require(all(type(root[key]) is str and bool(root[key]) for key in extras))
    if "skip_presentation" in root:
        require(type(root["skip_presentation"]) is bool)
    if "presentation" in root:
        obj(root["presentation"])
    if "image" not in root:
        return []
    image = obj(root["image"], allowed=IMAGE)
    if "composition" not in image or image["composition"] is None:
        return []
    return [obj(image["composition"])]


def wrapped(value, agent):
    if agent == "creative":
        root = obj(value, {"creative_agent"}, {"creative_agent", "designer_origin"})
        if "designer_origin" in root:
            obj(root["designer_origin"])
        return production(root["creative_agent"], api=True)
    root = obj(value, {"display_agent"}, {"display_agent"})
    intent = obj(root["display_agent"], {"projectId"})
    if "mode" in intent:
        obj(
            intent,
            {"mode", "items", "modelId", "scene"},
            {"projectId", "mode", "items", "modelId", "scene"},
        )
        require(intent["mode"] == "try_on" and type(intent["items"]) is list)
    else:
        obj(intent, {"selection", "modelId"}, {"projectId", "selection", "modelId"})
        obj(intent["selection"])
    return []


def designer(row):
    # Historical producers emitted precisely these three root shapes. Optional
    # reference metadata is not defaulted or treated as evidence of its validity.
    # Only the already persisted command is projected for process compatibility.
    base = {"template", "attributes", "design", "command"}
    with_catalog = base | {"referenceCatalog"}
    with_materials = with_catalog | {"referenceMaterialIds"}
    snap = obj(row["snapshot"], base)
    require(set(snap) in (base, with_catalog, with_materials))
    for key in ("template", "attributes", "design"):
        obj(snap[key])
    if "referenceCatalog" in snap:
        require(snap["referenceCatalog"] is None or type(snap["referenceCatalog"]) is dict)
    if "referenceMaterialIds" in snap:
        require(type(snap["referenceMaterialIds"]) is list)
    keys = {"id", "agent", "projectId", "expectedPriceVersion", "input", "fingerprint"}
    command = obj(snap["command"], keys, keys)
    require(command["agent"] == "creative", "AGENT_BINDING")
    return wrapped(command["input"], "creative")


def job(row):
    require(row["kind"] in ("product", "scene"))
    source = obj(row["input"])
    binding = obj(row["agent_binding"], {"count"}, {"count", "agent"})
    count = binding["count"]
    require(type(count) is int and count in (0, 1), "AGENT_BINDING")
    if count == 0:
        require(set(binding) == {"count"}, "AGENT_BINDING")
        require(
            not {"creative_agent", "display_agent", "image", "composition"} & source.keys(),
            "UNBOUND_AGENT_INPUT",
        )
        require(
            all(
                type(source.get(k)) is str and bool(source[k].strip())
                for k in ("title", "productType", "prompt")
            )
        )
        require(type(row["prompt"]) is str and bool(row["prompt"].strip()))
        return []
    require(set(binding) == {"count", "agent"}, "AGENT_BINDING")
    agent = binding["agent"]
    require(agent in ("creative", "display"), "AGENT_BINDING")
    require(row["kind"] == {"creative": "product", "display": "scene"}[agent], "AGENT_BINDING")
    require(same(source, parse(row["prompt"])), "PROMPT_INPUT_MISMATCH")
    return wrapped(source, agent)


def runtime(row):
    snap = obj(row["snapshot"], SNAPSHOT, SNAPSHOT)
    require(snap["status"] in ("queued", "running", "completed", "failed"), "TASK_STATUS")
    context = obj(snap["context"], CONTEXT, CONTEXT)
    require(
        context["status"] in ("received", "context_loaded", "executing", "completed", "failed"),
        "TASK_STATUS",
    )
    require(type(snap["task_version"]) is int and snap["task_version"] >= 1)
    require(context["task_id"] == snap["task_id"] and type(snap["task_id"]) is str)
    obj(context["intermediate_results"])
    obj(context["metadata"])
    require(snap["result"] is None or type(snap["result"]) is dict)
    branch = (snap["workflow"], context["category"])
    if branch == ("creative_runtime_v3", "creative_production"):
        return production(context["input"])
    if branch == ("presentation_runtime_v1", "presentation_generation"):
        root = obj(
            context["input"],
            allowed={"design_asset", "design_brief", "try_on", "options", "provider", "model"},
        )
        require((root.get("design_asset") is not None) != (root.get("try_on") is not None))
        require(root.get("try_on") is None or root.get("design_brief") is None)
        for key in ("design_asset", "design_brief", "try_on", "options"):
            if root.get(key) is not None:
                obj(root[key])
        return []
    raise ValueError("RUNTIME_BRANCH")


def project_compositions(table, row):
    """Return copied executable inputs only; callers must block every unknown result."""
    try:
        bounded(row)
        if table == "ai_designer_generations":
            obj(row, {"snapshot"}, {"snapshot"})
            values = designer(row)
        elif table == "ai_generation_jobs":
            keys = {"kind", "input", "prompt", "agent_binding"}
            obj(row, keys, keys)
            values = job(row)
        elif table == "ai_agent_submissions":
            obj(row, {"request_body"}, {"request_body"})
            values = production(parse(row["request_body"], 262144), submission=True)
        elif table == "agent_runtime_tasks":
            obj(row, {"snapshot"}, {"snapshot"})
            values = runtime(row)
        else:
            raise ValueError("TABLE_UNSUPPORTED")
        return {
            "status": "present" if values else "absent",
            "reason": "COMPOSITION_INPUT" if values else "KNOWN_INPUT_WITHOUT_COMPOSITION",
            "compositions": copy.deepcopy(values),
        }
    except (ValueError, TypeError, RecursionError, UnicodeError) as error:
        codes = {
            "ROOT_SHAPE",
            "INPUT_LIMIT",
            "JSON_SHAPE",
            "JSON_DUPLICATE_KEY",
            "JSON_INVALID",
            "AGENT_BINDING",
            "UNBOUND_AGENT_INPUT",
            "PROMPT_INPUT_MISMATCH",
            "TASK_STATUS",
            "RUNTIME_BRANCH",
            "TABLE_UNSUPPORTED",
        }
        reason = str(error) if type(error) is ValueError and str(error) in codes else "JSON_SHAPE"
        return {"status": "unknown", "reason": reason, "compositions": []}
