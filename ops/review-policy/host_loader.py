"""Fixed-host composition; never invoke legacy apply, recovery, or policy replay."""
import copy
import os
import socket
import sys
from pathlib import Path

OLD = Path("/srv/ido-mobile-candidate-v1/ai-operations-maintenance-20260923-v1")
OLD_MANIFEST = "3663489e2252fa596ea64a22d0384f551771f582db65f94cde0670c395738adc"
INSTALLED = {
    "installer": ("designer-orders/maintenance-installation.py", "f57344aeb7864f6a8176f870905755c364a3610bec6a9be8e331b668fe1bb6f3"),
    "config": ("management/ai-operations-installation.py", "5a474979500f8c5e1dc5d36e56576a727969c757592f8470e00ae1c3c3b80f5c"),
}


def require(value, code="REVIEW_HOST_LOADER_REFUSED"):
    if value is not True:
        raise ValueError(code)


def candidate(own, plan, read):
    direction = (plan["before_version"], plan["after_version"])
    require(direction in ((3, 4), (4, 3)), "REVIEW_DELIVERY_DIRECTION_INVALID")
    forward = own["delivery"].Derivation(plan["candidate"], plan["host"]["operation"])
    files = forward.derive(read)
    _, historical = own["delivery"].parent_files(read)
    historical["ai-deployment-manifest.json"] = read("ai-deployment-manifest.json")
    require(forward.sha(historical["ai-deployment-manifest.json"]) == own["delivery"].PARENT)
    runtime = forward.runtime(files)
    if direction == (3, 4):
        require("recovery" not in plan)
        require(runtime == plan["runtime"], "REVIEW_PLAN_RUNTIME_CHANGED")
        forward.source_files = historical
        return forward, files
    require("recovery" in plan, "REVIEW_REVERSE_CONTEXT_REQUIRED")
    own["recovery"].validate(plan, own["switch"].authorization_digest)
    require(plan["runtime"] == {"before": runtime["after"], "after": runtime["before"]}, "REVIEW_PLAN_RUNTIME_CHANGED")
    reverse = own["recovery"].reverse_delivery(forward, files, historical, plan["host"]["operation"])
    return reverse, historical


def installed_runtime(own, derive, files):
    helper, controller = own["stage_support"], own["stage_controller"]
    def load_pin(name):
        path, expected = INSTALLED[name]
        raw = helper.safe_read(OLD / path, protected=True)
        require(derive.sha(raw) == expected, "REVIEW_INSTALLED_TOOL_CHANGED")
        return controller.module("review_private_" + name, raw, OLD / path)
    installer, config = load_pin("installer"), load_pin("config")
    config.configure(installer)
    original = installer.verify(OLD_MANIFEST)
    def load(name):
        require(installer.verify(OLD_MANIFEST) == original)
        return controller.module("review_private_" + name.replace("/", "_"), original[name], OLD / name)
    entry = load("designer-orders/maintenance-host-entry.py")
    base = load("management/switch-management-login-runtime.py")
    host = own["runtime_bridge"].host_class(base, derive, files, own["operations_support"], own["runtime_schema"])
    class VerifiedSourceHost(host):
        def verify_delivery(self):
            require(super().verify_delivery() is True)
            # Reverse target is historical v3; verify every v4 source file too,
            # before any runtime/state module is executed by the original owner.
            require(all(self.C.read(Path(derive.BEFORE) / name, mode=0o444) == raw
                        for name, raw in derive.source_files.items()), "REVIEW_SOURCE_FILES_CHANGED")
            return True
    runtime = VerifiedSourceHost(entry, installer, OLD_MANIFEST, derive)
    try:
        own["maintenance_owner"].configure(runtime)
        return runtime
    except BaseException:
        runtime.close()
        raise


def run(mode, own, plan, authorization, verify, drain_sql):
    plan = copy.deepcopy(plan)
    require(mode in ("stage", "check", "apply"))
    require(authorization == own["switch"].authorization_digest(plan), "REVIEW_SWITCH_AUTHORIZATION_REQUIRED")
    require(verify(plan["host"]["tools_sha256"]) is True)
    require(sys.platform == "linux" and sys.version_info >= (3, 11) and os.geteuid() == 0
            and socket.gethostname().split(".")[0] == "ido-staging-app-01", "REVIEW_HOST_TARGET_REQUIRED")
    derive, files = candidate(own, plan, lambda name: own["stage_support"].safe_read(
        Path(own["delivery"].BEFORE) / name, protected=True))
    if mode == "stage":
        require(plan["before_version"] == 3, "REVIEW_REVERSE_ALREADY_STAGED")
        # Re-run the actual image verifiers in network-none containers and bind
        # the returned bytes to this candidate, not merely its recorded claims.
        controller = own["stage_controller"]
        def proof(bound, role, observed):
            require(bound is derive)
            own["delivery"].verify_proof(role, observed)
            require(observed == plan["candidate"]["proofs"][role], "REVIEW_STAGE_PROOF_CHANGED")
        controller.verify_image_proof = proof
        result = controller.stage(own["stage_support"], derive, files)
        return {**result, "status": "review-policy-staged-not-active", "aiPolicyMigrated": False}
    runtime = installed_runtime(own, derive, files)
    life = None
    try:
        lifecycle = own["lifecycle"].Lifecycle
        if plan["before_version"] == 4:
            lifecycle = own["recovery"].lifecycle_class(lifecycle)
        life = lifecycle(runtime, plan, authorization, own, verify, drain_sql)
        if mode == "check" and plan["before_version"] == 4:
            require(not life.folder.exists() and not life.folder.is_symlink())
            return life.check_entry()
        if mode == "check":
            life.verify_delivery(plan)
            require(runtime.lease() is True and runtime.selected() == "before"
                    and runtime.health.verify_ready("before", True) is True)
            require(runtime.gates["after"].verify() is False and runtime.verify_release_inputs() is True)
            runtime.live_database()
            life.database().verify_snapshot(plan["before"])
            own["drain"].require_drained(life.database().drain())
            require(not life.folder.exists() and not life.folder.is_symlink())
            return {"status": "review-policy-preflight-passed", "aiOperationsEnabled": False,
                    "databaseWrites": 0, "paidCalls": 0}
        host = own["host_database"].DatabasePhaseHost(life, plan, authorization, life.database)
        return own["switch"].switch(host, plan, authorization, drain_validator=own["drain"])
    finally:
        if life is None:
            runtime.close()
        else:
            life.close()


def inspect(own, request, authorization, verify, drain_sql, *, helpers_only=False):
    require(type(helpers_only) is bool)
    request = own["inspection"].validate(request, authorization, own)
    require(verify(request["tools_sha256"]) is True)
    require(sys.platform == "linux" and sys.version_info >= (3, 11) and os.geteuid() == 0
            and socket.gethostname().split(".")[0] == "ido-staging-app-01", "REVIEW_HOST_TARGET_REQUIRED")
    derive, files = candidate(own, request["prior_plan"], lambda name: own["stage_support"].safe_read(
        Path(own["delivery"].BEFORE) / name, protected=True))
    runtime = installed_runtime(own, derive, files)
    try:
        inspector = own["inspection"].Inspector(runtime, request, authorization, own, verify, drain_sql)
        return inspector.observe_helpers() if helpers_only else inspector.inspect()
    finally:
        runtime.close()


def cleanup(mode, own, plan, authorization, verify, drain_sql):
    require(mode in ("check", "apply"))
    plan = own["cleanup"].validate(plan, authorization, own)
    require(verify(plan["tools_sha256"]) is True)
    require(sys.platform == "linux" and sys.version_info >= (3, 11) and os.geteuid() == 0
            and socket.gethostname().split(".")[0] == "ido-staging-app-01", "REVIEW_HOST_TARGET_REQUIRED")
    derive, files = candidate(own, plan["inspection"]["prior_plan"], lambda name: own["stage_support"].safe_read(
        Path(own["delivery"].BEFORE) / name, protected=True))
    runtime = installed_runtime(own, derive, files)
    try:
        cleanup = own["cleanup"].Cleanup(runtime, plan, authorization, own, verify, drain_sql)
        return cleanup.preflight() if mode == "check" else cleanup.apply()
    finally:
        runtime.close()


def quiesce(mode, own, plan, authorization, verify, drain_sql):
    require(mode in ("check", "apply"))
    plan = own["quiesce"].validate(plan, authorization, own)
    require(verify(plan["tools_sha256"]) is True)
    require(sys.platform == "linux" and sys.version_info >= (3, 11) and os.geteuid() == 0
            and socket.gethostname().split(".")[0] == "ido-staging-app-01", "REVIEW_HOST_TARGET_REQUIRED")
    derive, files = candidate(own, plan["inspection"]["prior_plan"], lambda name: own["stage_support"].safe_read(
        Path(own["delivery"].BEFORE) / name, protected=True))
    runtime = installed_runtime(own, derive, files)
    try:
        operation = own["quiesce"].quiesce_class(own["cleanup"].Cleanup)(
            runtime, plan, authorization, own, verify, drain_sql)
        return operation.preflight() if mode == "check" else operation.apply()
    finally:
        runtime.close()


def reacquire(mode, own, plan, authorization, verify, drain_sql):
    require(mode in ("check", "apply"))
    plan = own["reacquire"].validate(plan, authorization, own)
    require(verify(plan["tools_sha256"]) is True)
    require(sys.platform == "linux" and sys.version_info >= (3, 11) and os.geteuid() == 0
            and socket.gethostname().split(".")[0] == "ido-staging-app-01", "REVIEW_HOST_TARGET_REQUIRED")
    derive, files = candidate(own, plan["inspection"]["prior_plan"], lambda name: own["stage_support"].safe_read(
        Path(own["delivery"].BEFORE) / name, protected=True))
    runtime = installed_runtime(own, derive, files)
    try:
        operation = own["reacquire"].reacquisition_class(own["cleanup"].Cleanup)(
            runtime, plan, authorization, own, verify, drain_sql)
        return operation.preflight() if mode == "check" else operation.apply()
    finally:
        runtime.close()


def align_selection(mode, own, plan, authorization, verify, drain_sql):
    require(mode in ("check", "apply"))
    plan = own["selection_repair"].validate(plan, authorization, own)
    require(verify(plan["tools_sha256"]) is True)
    require(sys.platform == "linux" and sys.version_info >= (3, 11) and os.geteuid() == 0
            and socket.gethostname().split(".")[0] == "ido-staging-app-01", "REVIEW_HOST_TARGET_REQUIRED")
    derive, files = candidate(own, plan["inspection"]["prior_plan"], lambda name: own["stage_support"].safe_read(
        Path(own["delivery"].BEFORE) / name, protected=True))
    runtime = installed_runtime(own, derive, files)
    try:
        operation = own["selection_repair"].repair_class(own["cleanup"].Cleanup)(
            runtime, plan, authorization, own, verify, drain_sql)
        return operation.preflight() if mode == "check" else operation.apply()
    finally:
        runtime.close()
