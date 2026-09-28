"""Load only a complete, externally pinned tool bundle into private memory.

No executable CLI, implicit consent, adjacent imports, or extraction to disk.
The caller must verify this loader's delivery hash before invoking it.
"""
import base64
import hashlib
import json
import re
import types

SOURCES = {
    "loader": "ops/review-policy/loader.py",
    "host_loader": "ops/review-policy/host_loader.py",
    "delivery": "ops/review-policy/delivery.py",
    "recovery": "ops/review-policy/recovery.py",
    "inspection": "ops/review-policy/inspection.py",
    "cleanup": "ops/review-policy/cleanup.py",
    "quiesce": "ops/review-policy/quiesce.py",
    "maintenance_owner": "ops/review-policy/maintenance_owner.py",
    "database": "ops/review-policy/database.py",
    "poststop": "ops/review-policy/poststop.py",
    "reacquire": "ops/review-policy/reacquire.py",
    "selection_repair": "ops/review-policy/selection_repair.py",
    "resolution": "ops/review-policy/resolution.py",
    "queries": "ops/review-policy/queries.py",
    "drain": "ops/review-policy/drain.py",
    "snapshot": "ops/review-policy/snapshot.py",
    "lifecycle": "ops/review-policy/lifecycle.py",
    "host_database": "ops/review-policy/host_database.py",
    "switch": "ops/review-policy/switch.py",
    "drain_sql": "ops/review-policy/drain.sql",
    "runtime_bridge": "ops/creation-display-repair/switch.py",
    "runtime_schema": "ops/creation-display-repair/schema-check.py",
    "stage_support": "ops/display-repair/stage.py",
    "stage_controller": "ops/creation-display-repair/control-template.py",
    "operations_support": "ops/display-repair/switch.py",
}


def require(value, code="REVIEW_TOOLS_REFUSED"):
    if value is not True:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def unique(pairs):
    value = {}
    for key, item in pairs:
        require(key not in value, "REVIEW_TOOLS_DUPLICATE_KEY")
        value[key] = item
    return value


def invalid_constant(_value):
    raise ValueError("REVIEW_TOOLS_NONFINITE")


def unpack(raw, expected, *, syntax=True):
    require(type(raw) is bytes and 0 < len(raw) <= 2 * 1024 * 1024)
    require(type(expected) is str and re.fullmatch(r"[a-f0-9]{64}", expected) is not None
            and sha(raw) == expected, "REVIEW_TOOLS_DIGEST_CHANGED")
    value = json.loads(raw, object_pairs_hook=unique, parse_constant=invalid_constant)
    require(set(value) == {"format", "sourceCommit", "files"}
            and value["format"] == "ido-review-policy-tools-v1"
            and type(value["sourceCommit"]) is str
            and re.fullmatch(r"[a-f0-9]{40}", value["sourceCommit"]) is not None)
    require(set(value["files"]) == set(SOURCES), "REVIEW_TOOLS_FILE_SET")
    files = {}
    for name, path in SOURCES.items():
        item = value["files"][name]
        require(set(item) == {"path", "bytes", "sha256", "data"} and item["path"] == path
                and type(item["bytes"]) is int and 0 < item["bytes"] <= 256 * 1024)
        content = base64.b64decode(item["data"], validate=True)
        require(len(content) == item["bytes"] and sha(content) == item["sha256"], "REVIEW_TOOLS_FILE_CHANGED")
        files[name] = content
    # Syntax-check every source before executing even the first module.
    if syntax:
        for name, content in files.items():
            if name != "drain_sql":
                compile(content, SOURCES[name], "exec")
    return value["sourceCommit"], files


def module(name, raw, path):
    value = types.ModuleType("review_sealed_" + name)
    value.__file__ = "/verified-memory/" + path
    exec(compile(raw, value.__file__, "exec"), value.__dict__)  # noqa: S102 - whole-bundle and per-file pins checked before loading.
    return value


class Bundle:
    def __init__(self, raw, expected, loader_raw):
        self._raw, self.digest = raw, expected
        self.source, self._files = unpack(raw, expected)
        require(self._files["loader"] == loader_raw, "REVIEW_LOADER_CHANGED")

    def verify(self, expected):
        require(expected == self.digest, "REVIEW_PLAN_TOOLS_CHANGED")
        # The constructor checked syntax before any module execution. Every
        # boundary still revalidates the entire sealed bytes and each payload,
        # but need not recompile all modules for every host observation.
        source, files = unpack(self._raw, expected, syntax=False)
        require(source == self.source and files == self._files)
        return True

    def modules(self):
        self.verify(self.digest)
        # Each invocation receives private module instances; legacy globals cannot
        # leak from staging, a previous operation or another loaded tool bundle.
        return {name: module(name, raw, SOURCES[name]) for name, raw in self._files.items()
                if name not in ("loader", "drain_sql")}

    def run(self, mode, plan, authorization):
        require(mode in ("stage", "check", "apply"))
        require(plan["host"]["tools_sha256"] == self.digest, "REVIEW_PLAN_TOOLS_CHANGED")
        own = self.modules()
        # Validate full-plan consent before any host discovery, lease or effects.
        require(authorization == own["switch"].authorization_digest(plan), "REVIEW_SWITCH_AUTHORIZATION_REQUIRED")
        return own["host_loader"].run(mode, own, plan, authorization, self.verify,
                                      self._files["drain_sql"].decode())

    def inspect(self, request, authorization):
        require(request["tools_sha256"] == self.digest, "REVIEW_PLAN_TOOLS_CHANGED")
        own = self.modules()
        frozen = own["inspection"].validate(request, authorization, own)
        return own["host_loader"].inspect(own, frozen, authorization, self.verify,
                                          self._files["drain_sql"].decode())

    def observe_helpers(self, request, authorization):
        require(request["tools_sha256"] == self.digest, "REVIEW_PLAN_TOOLS_CHANGED")
        own = self.modules()
        frozen = own["inspection"].validate(request, authorization, own)
        return own["host_loader"].inspect(own, frozen, authorization, self.verify,
                                          self._files["drain_sql"].decode(), helpers_only=True)

    def quiesce(self, mode, plan, authorization):
        require(mode in ("check", "apply"))
        require(plan["tools_sha256"] == self.digest, "REVIEW_PLAN_TOOLS_CHANGED")
        own = self.modules()
        frozen = own["quiesce"].validate(plan, authorization, own)
        return own["host_loader"].quiesce(mode, own, frozen, authorization, self.verify,
                                          self._files["drain_sql"].decode())

    def cleanup(self, mode, plan, authorization):
        require(mode in ("check", "apply"))
        require(plan["tools_sha256"] == self.digest, "REVIEW_PLAN_TOOLS_CHANGED")
        own = self.modules()
        frozen = own["cleanup"].validate(plan, authorization, own)
        return own["host_loader"].cleanup(mode, own, frozen, authorization, self.verify,
                                          self._files["drain_sql"].decode())

    def reacquire(self, mode, plan, authorization):
        require(mode in ("check", "apply"))
        require(plan["tools_sha256"] == self.digest, "REVIEW_PLAN_TOOLS_CHANGED")
        own = self.modules()
        frozen = own["reacquire"].validate(plan, authorization, own)
        return own["host_loader"].reacquire(mode, own, frozen, authorization, self.verify,
                                           self._files["drain_sql"].decode())

    def align_selection(self, mode, plan, authorization):
        require(mode in ("check", "apply"))
        require(plan["tools_sha256"] == self.digest, "REVIEW_PLAN_TOOLS_CHANGED")
        own = self.modules()
        frozen = own["selection_repair"].validate(plan, authorization, own)
        return own["host_loader"].align_selection(mode, own, frozen, authorization, self.verify,
                                                self._files["drain_sql"].decode())
