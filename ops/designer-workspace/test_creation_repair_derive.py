"""Offline scope proof against the pinned restriction host-runtime successor.

No Docker, credentials, sockets, database, model call, or runtime activation.
The archived public snapshot is a local acceptance input, not reconstructed data.
"""
import ast
import copy
import hashlib
import importlib.util
import json
from pathlib import Path
from unittest.mock import patch

import pytest

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
BASE = ROOT / ".tmp/saved-work-live-20261002/host-runtime"
TEMPLATE = "runtime/linux-runtime-template.json"
MANIFEST = "ai-deployment-manifest.json"
PATH_ONLY = {"runtime/linux-admission.py", "runtime/linux-service.py", "runtime/linux-start.py"}


def load(path):
    spec = importlib.util.spec_from_file_location("scope_" + path.stem.replace("-", "_"), path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


@pytest.fixture(scope="module")
def proof():
    if not (BASE / MANIFEST).is_file():
        pytest.skip("Pinned public saved-work host-runtime snapshot is required")
    derive = load(HERE / "creation-repair-derive.py")
    # Reproduce the committed public parent, then require both observed hashes.
    # This is not a synthetic replacement of live runtime or database evidence.
    previous = load(HERE / "restriction-derive.py")
    before = previous.derive(lambda name: (BASE / name).read_bytes())
    assert hashlib.sha256(before[MANIFEST]).hexdigest() == derive.PARENT
    assert hashlib.sha256(before[TEMPLATE]).hexdigest() == derive.OLD_TEMPLATE
    after = derive.derive(before.__getitem__)
    return derive, before, after


def test_actual_parent_and_every_file_match_sealed_bytes(proof):
    derive, before, after = proof
    parent = json.loads(before[MANIFEST])
    assert hashlib.sha256(before[MANIFEST]).hexdigest() == derive.PARENT
    assert hashlib.sha256(before[TEMPLATE]).hexdigest() == derive.OLD_TEMPLATE
    assert set(before) == set(after)
    assert len(after) == 90
    for name, pin in parent["files"].items():
        assert {"bytes": len(before[name]), "sha256": hashlib.sha256(before[name]).hexdigest()} == pin
    for name, pin in json.loads(after[MANIFEST])["files"].items():
        assert {"bytes": len(after[name]), "sha256": hashlib.sha256(after[name]).hexdigest()} == pin


def test_only_seven_known_bindings_change_and_all_other_bytes_are_identical(proof):
    derive, before, after = proof
    changed = {name for name in before if before[name] != after[name]}
    assert changed == PATH_ONLY | {TEMPLATE, MANIFEST, "runtime/linux-release.py", "runtime/linux-runtime.py"}
    for name in PATH_ONLY:
        assert after[name] == before[name].replace(derive.BEFORE.encode(), derive.AFTER.encode())
    for name in set(before) - changed:
        assert after[name] == before[name]
    # Release verification logic stays identical; only its exact owned directory moves.
    release_before = before["runtime/linux-release.py"].decode()
    old = repr(("srv", "ido-mobile-candidate-v1", Path(derive.BEFORE).name, "release"))
    new = repr(("srv", "ido-mobile-candidate-v1", Path(derive.AFTER).name, "release"))
    assert after["runtime/linux-release.py"].decode() == release_before.replace(old, new)
    template_sha = hashlib.sha256(after[TEMPLATE]).hexdigest()
    assert after["runtime/linux-runtime.py"] == before["runtime/linux-runtime.py"].replace(
        derive.OLD_TEMPLATE.encode(), template_sha.encode())


def test_template_changes_are_exactly_two_images_and_bound_paths(proof):
    derive, before, after = proof
    original = json.loads(before[TEMPLATE].replace(derive.BEFORE.encode(), derive.AFTER.encode()))
    expected = copy.deepcopy(original)
    for role, digest in derive.IMAGES.items():
        assert expected["compose"]["services"][role]["image"] == derive.OLD_IMAGES[role]
        expected["compose"]["services"][role]["image"] = digest
    assert expected["compose"]["services"]["api"]["environment"][derive.FLAG] == "true"
    actual = json.loads(after[TEMPLATE])
    assert actual == expected
    services = actual["compose"]["services"]
    assert [role for role, service in services.items() if derive.FLAG in service.get("environment", {})] == ["api"]
    for role, service in original["compose"]["services"].items():
        old_env = service.get("environment", {})
        new_env = services[role].get("environment", {})
        assert new_env == old_env
    # Strings themselves stay byte-equivalent: no parsing/re-serializing prices or policy.
    policies = original["compose"]["services"]["api"]["environment"]["AGENT_APP_POLICIES"]
    assert services["api"]["environment"]["AGENT_APP_POLICIES"] == policies
    assert all(row["undeliveredPolicy"] == "release_undelivered_v1" for row in json.loads(policies).values())


def test_launchers_web_operations_and_existing_schema_policy_inputs_do_not_drift(proof):
    derive, before, after = proof
    old, new = json.loads(before[TEMPLATE]), json.loads(after[TEMPLATE])
    assert old["launchers"] == new["launchers"]
    for item in new["launchers"]:
        name = "release/" + derive.ID + "/" + item["name"]
        assert before[name] == after[name]
        assert {"bytes": len(after[name]), "sha256": hashlib.sha256(after[name]).hexdigest()} == {
            key: item[key] for key in ("bytes", "sha256")
        }
    for name in before:
        if name.startswith(("management-web/", "operations/", "release/")):
            assert before[name] == after[name]


def test_manifest_preserves_prior_evidence_and_pins_new_extension_metadata(proof):
    derive, before, after = proof
    parent, result = json.loads(before[MANIFEST]), json.loads(after[MANIFEST])
    changed = {name for name in parent.keys() | result.keys() if parent.get(name) != result.get(name)}
    assert changed == {"destination", "parentManifestSha256", "oldTemplateSha256",
                       "newTemplateSha256", "workspaceDelivery", "files"}
    assert result["destination"] == derive.AFTER
    assert result["oldTemplateSha256"] == derive.OLD_TEMPLATE
    assert result["parentManifestSha256"] == derive.PARENT
    assert result["newTemplateSha256"] == hashlib.sha256(after[TEMPLATE]).hexdigest()
    delivery = result["workspaceDelivery"]
    assert delivery["images"] == derive.IMAGES
    assert delivery["imageSources"] == {"api": derive.SOURCE, "agent": derive.SOURCE}
    assert delivery["policyVersion"] == "2026-10-03-v7"
    assert delivery["schemaChecksum"] == derive.OUTPUT_REVIEW_SCHEMA
    assert delivery["generationSchemaChecksum"] == derive.GENERATION_SCHEMA
    assert delivery["workspaceSchemaChecksum"] == derive.SCHEMA
    assert delivery["savedWorkSchemaChecksum"] == derive.SAVED_WORK_SCHEMA
    assert delivery["additiveSchema"] is False
    assert delivery["schemaChanged"] is False
    assert delivery["schemaActivation"] == "none"
    assert delivery["savedWorkRetentionEnabled"] is True
    assert delivery["outputReviewEnabled"] is True
    assert delivery["retainSchemaOnRollback"] is True
    assert delivery["automaticDatabaseRestore"] is False
    assert delivery["historicalBackfill"] is False
    assert delivery["paidCalls"] == delivery["mobileBuilds"] == 0


@pytest.fixture
def runtime(proof, tmp_path):
    _, _, after = proof
    directory = tmp_path / "runtime"
    directory.mkdir()
    for name in ("linux-runtime.py", "linux-runtime-template.json", "linux-release.py"):
        (directory / name).write_bytes(after["runtime/" + name])
    return load(directory / "linux-runtime.py"), load(directory / "linux-release.py")


def test_actual_runtime_and_release_template_accept_explicit_flag(proof, runtime):
    derive, _, after = proof
    planning, release = runtime
    authority = "1" * 64
    plan = planning.build_runtime_plan(derive.ID, "172.25.0.2", authority)
    raw = planning.encode_runtime_plan(plan)
    verified = planning.validate_runtime_plan(raw, derive.ID, "172.25.0.2", authority, hashlib.sha256(raw).hexdigest())
    assert verified == plan
    assert verified["compose"]["services"]["api"]["environment"][derive.FLAG] == "true"
    assert release.ROOT_PARTS == ("srv", "ido-mobile-candidate-v1", Path(derive.AFTER).name, "release")
    # This is release's actual template loader, not a stub. Linux /srv file ownership
    # checks are deliberately not impersonated on the Windows developer host.
    release_template = release.RUNTIME.render_template(derive.ID, authority)
    assert release_template["compose"]["services"] == planning.render_template(derive.ID, authority)["compose"]["services"]
    for item in release_template["launchers"]:
        content = after["release/" + derive.ID + "/" + item["name"]]
        assert len(content) == item["bytes"] and hashlib.sha256(content).hexdigest() == item["sha256"]


@pytest.mark.parametrize("mutation", ["missing-flag", "false-flag", "agent-flag", "changed-policy"])
def test_runtime_rejects_unapproved_environment_even_with_matching_plan_digest(proof, runtime, mutation):
    derive, _, _ = proof
    planning, _ = runtime
    plan = planning.build_runtime_plan(derive.ID, "172.25.0.2", "1" * 64)
    services = plan["compose"]["services"]
    if mutation == "missing-flag":
        del services["api"]["environment"][derive.FLAG]
    elif mutation == "false-flag":
        services["api"]["environment"][derive.FLAG] = "false"
    elif mutation == "agent-flag":
        services["agent"]["environment"][derive.FLAG] = "true"
    else:
        services["api"]["environment"]["AGENT_APP_POLICIES"] = "{}"
    raw = planning.encode_runtime_plan(plan)
    with pytest.raises(planning.RuntimePlanError, match="RUNTIME_PLAN_CONTENT_MISMATCH"):
        planning.validate_runtime_plan(raw, derive.ID, "172.25.0.2", "1" * 64, hashlib.sha256(raw).hexdigest())


@pytest.mark.parametrize("name", [MANIFEST, TEMPLATE, "runtime/linux-runtime.py", "runtime/linux-release.py"])
def test_derivation_rejects_changed_parent_source(proof, name):
    derive, before, _ = proof
    damaged = {**before, name: before[name] + b"\n"}
    with pytest.raises(ValueError, match="PARENT_(MANIFEST|FILE)_CHANGED"):
        derive.derive(damaged.__getitem__)


def test_pure_derivation_never_calls_external_io_and_is_deterministic(proof):
    derive, before, after = proof
    # Actual derive accepts only the verified read callback and returns bytes.
    # Patch these accidental escape hatches without patching derivation checks.
    with patch("subprocess.run", side_effect=AssertionError("subprocess")), \
            patch("socket.create_connection", side_effect=AssertionError("network")), \
            patch.object(Path, "write_bytes", side_effect=AssertionError("file write")):
        assert derive.derive(before.__getitem__) == after
    assert all(isinstance(raw, bytes) for raw in after.values())
    # AST also catches accidental top-level shell or service-control statements.
    tree = ast.parse((HERE / "creation-repair-derive.py").read_bytes())
    imports = {alias.name for node in ast.walk(tree) if isinstance(node, ast.Import) for alias in node.names}
    assert imports <= {"ast", "copy", "hashlib", "json"}
