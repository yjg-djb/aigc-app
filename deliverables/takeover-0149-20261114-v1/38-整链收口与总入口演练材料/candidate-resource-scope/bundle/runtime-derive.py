"""Derive an actual 0149 runtime from the pinned creation/display runtime.

Pure derivation never starts services, migrates a database or enables a policy.
The CLI is deliberately local-only; its output is not a server deployment receipt.
"""
import argparse
import ast
import copy
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import stat

ID = "34bcd68236c945dcaa6c181b1d505867"
BEFORE = "/srv/ido-mobile-candidate-v1/creation-display-20261111-v1"
AFTER = "/srv/ido-mobile-candidate-v1/launch-readiness-20261112-v1"
OLD_SCHEMA = "0148_display_payload_erasure_candidate"
NEW_SCHEMA = "0149_ai_experience_admission"
LOCAL_PINS = {
    "manifest": "8ecd7cbb7f1237909cb33dddeab747000f591c0aeb5323ccc036a539dea0f49a",
    "template": "962cde5c3cb82b131f04e476c82c4df6371f91d66da656f2ea02ae27c0e50f28",
}
OLD_LEDGER_SHA256 = "d61a57291f34ede1b287285ff0b4e3335545c20dd3365a00ec9cf3d0de0dd2a5"
NEW_LEDGER_SHA256 = "1beac190f9d8c208f2f7652ef8c164a1337a8cad03d801c6ec10fd2a7bb49c36"
POLICY_SHA256 = "7d99c0366ca02b056563af2608fe642234cfcec1b07090a3eae9577d0a05340a"
RUNTIME_SHA256 = "f991db14aca334cacf6b7c626bb9e26c82bcf7aa72d6b07bbd1760cc45d44c99"
PREFIX = f"release/{ID}/"
TEMPLATE = "runtime/linux-runtime-template.json"
MANIFEST = "ai-deployment-manifest.json"
LEDGER_FILE = "operations/launch0149-ledger.json"
JOURNAL_CONTROL_FILE = "operations/deletion-journal-control.mjs"
JOURNAL_HOST_DIRECTORY = f"/var/lib/ido-account-deletion/{ID}/journal"
JOURNAL_HOST_KEY_PATH = f"/etc/ido-account-deletion/{ID}/key"
JOURNAL_SCOPE = hashlib.sha256(("ido-account-deletion-recovery-v1:" + ID).encode()).hexdigest()
JOURNAL_ENV = {
    "ACCOUNT_DELETION_RECOVERY_REQUIRED": "true",
    "ACCOUNT_DELETION_JOURNAL_DIRECTORY": "/var/lib/ido-account-deletion/journal",
    "ACCOUNT_DELETION_JOURNAL_KEY_PATH": "/run/ido-account-deletion/key",
    "ACCOUNT_DELETION_JOURNAL_SCOPE": JOURNAL_SCOPE,
}
JOURNAL_MOUNTS = [
    {"type": "bind", "source": JOURNAL_HOST_DIRECTORY,
     "target": JOURNAL_ENV["ACCOUNT_DELETION_JOURNAL_DIRECTORY"], "read_only": False,
     "bind": {"create_host_path": False}},
    {"type": "bind", "source": JOURNAL_HOST_KEY_PATH,
     "target": JOURNAL_ENV["ACCOUNT_DELETION_JOURNAL_KEY_PATH"], "read_only": True,
     "bind": {"create_host_path": False}},
]



def require(ok, code):
    if ok is not True:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def pin(raw):
    return {"bytes": len(raw), "sha256": sha(raw)}


def unique(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "LAUNCH_DUPLICATE_JSON_KEY")
        result[key] = value
    return result


def decode(raw):
    def invalid(_):
        raise ValueError("LAUNCH_JSON_CONSTANT")
    return json.loads(raw, object_pairs_hook=unique, parse_constant=invalid)


def safe_name(name):
    require(isinstance(name, str), "LAUNCH_PATH_INVALID")
    path = PurePosixPath(name)
    require(bool(name) and not path.is_absolute() and path.as_posix() == name
            and ".." not in path.parts and "\\" not in name and ":" not in name,
            "LAUNCH_PATH_INVALID")
    return path


def replace_once(raw, old, new):
    require(raw.count(old) == 1, "LAUNCH_ANCHOR_CHANGED")
    return raw.replace(old, new, 1)


def runtime_pins(files):
    return {"manifest": sha(files[MANIFEST]), "template": sha(files[TEMPLATE])}


def capture_ledger(ledger):
    require(type(ledger) is list and len(ledger) == 137, "LAUNCH_LEDGER_LENGTH")
    require(all(type(row) is dict and set(row) == {"id", "checksum"}
                and isinstance(row["id"], str)
                and isinstance(row["checksum"], str)
                and re.fullmatch("[a-f0-9]{64}", row["checksum"]) is not None
                for row in ledger), "LAUNCH_LEDGER_STRUCTURE")
    require(ledger[-2]["id"] == OLD_SCHEMA and ledger[-1]["id"] == NEW_SCHEMA,
            "LAUNCH_LEDGER_HEAD")
    require(sha(canonical(ledger[:-1])) == OLD_LEDGER_SHA256
            and sha(canonical(ledger)) == NEW_LEDGER_SHA256,
            "LAUNCH_LEDGER_CHANGED")
    return copy.deepcopy(ledger)


def verify_baseline(before, expected_pins):
    require(type(expected_pins) is dict and set(expected_pins) == {"manifest", "template"},
            "LAUNCH_BASELINE_PINS_REQUIRED")
    require(runtime_pins(before) == expected_pins, "LAUNCH_BASELINE_PIN_CHANGED")
    manifest = decode(before[MANIFEST])
    require(manifest["destination"] == BEFORE and manifest["executionId"] == ID
            and manifest["schema"] == OLD_SCHEMA
            and manifest["newTemplateSha256"] == expected_pins["template"],
            "LAUNCH_BASELINE_SCOPE")
    require(set(manifest["files"]) == set(before) - {MANIFEST}, "LAUNCH_BASELINE_FILE_SET")
    for name, expected in manifest["files"].items():
        safe_name(name)
        require(pin(before[name]) == expected, "LAUNCH_BASELINE_FILE_CHANGED")
    template = decode(before[TEMPLATE])
    require(template["executionId"] == ID
            and template["releaseDirectory"] == BEFORE + "/release/" + ID,
            "LAUNCH_BASELINE_TEMPLATE_SCOPE")
    for row in template["launchers"]:
        require(pin(before[PREFIX + row["name"]]) == {k: row[k] for k in ("bytes", "sha256")},
                "LAUNCH_BASELINE_LAUNCHER_CHANGED")
    return manifest, template


def derive_runtime(before, expected_pins, *, source_commit, api_image, agent_image, ledger):
    """Return complete runtime bytes; image IDs must come from the caller's verified build."""
    require(isinstance(source_commit, str) and re.fullmatch("[a-f0-9]{40}", source_commit) is not None,
            "LAUNCH_SOURCE_COMMIT_REQUIRED")
    require(all(isinstance(value, str) and re.fullmatch("sha256:[a-f0-9]{64}", value) is not None
                for value in (api_image, agent_image)), "LAUNCH_IMAGE_DIGEST_REQUIRED")
    ledger = capture_ledger(ledger)
    parent, old_template = verify_baseline(before, expected_pins)
    old_services = old_template["compose"]["services"]
    old_env = old_services["api"]["environment"]
    require(old_env["APP_SCHEMA_VERSION"] == OLD_SCHEMA
            and old_env["CANDIDATE_DESIGNER_ORDER_HOST_PROFILE"] == "display-products-0148"
            and old_env["CANDIDATE_DESIGNER_DEPLOYMENT_PROFILE"] == "staging-edge-0148"
            and old_env["AI_ENGINE_ENABLED"] == "false"
            and old_env["AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED"] == "false",
            "LAUNCH_BASELINE_API_PROFILE")
    for service in ("api", "agent"):
        require(not any(k.startswith("AI_SERVICE_") for k in old_services[service]["environment"]),
                "LAUNCH_BASELINE_ADMISSION_CHANGED")
        require(not any(k.startswith("ACCOUNT_DELETION_JOURNAL_") or k == "ACCOUNT_DELETION_RECOVERY_REQUIRED"
                        for k in old_services[service]["environment"]), "LAUNCH_BASELINE_JOURNAL_CHANGED")
    require(api_image != old_services["api"]["image"]
            and agent_image != old_services["agent"]["image"], "LAUNCH_NEW_IMAGE_PAIR_REQUIRED")
    old_contract = decode(before[PREFIX + "designer-deployment-contract.json"])
    expected_contract = {
        "format": "ido-designer-edge-contract-v1", "sourceCommit": old_env["APP_RELEASE_SHA"],
        "submissionScope": old_env["CANDIDATE_PRIVATE_OPERATIONS_SCOPE"], "schema": OLD_SCHEMA,
        "api": {"host": "0.0.0.0", "port": 8787, "publishedPorts": []},
        "edge": {"host": "127.0.0.1", "port": 18443, "admission": "required"},
    }
    require(old_contract == expected_contract
            and sha(before[PREFIX + "designer-deployment-contract.json"])
            == old_env["DESIGNER_DEPLOYMENT_CONTRACT_SHA256"], "LAUNCH_BASELINE_CONTRACT")

    # Relocation is the only change to unrelated files, including payment and identity.
    moved = {name: raw.replace(BEFORE.encode(), AFTER.encode()) for name, raw in before.items()}
    after = dict(moved)
    release_name = "runtime/linux-release.py"
    text = moved[release_name].decode()
    nodes = [n for n in ast.walk(ast.parse(text)) if isinstance(n, ast.Assign)
             and any(isinstance(t, ast.Name) and t.id == "ROOT_PARTS" for t in n.targets)]
    require(len(nodes) == 1 and ast.literal_eval(nodes[0].value)
            == ("srv", "ido-mobile-candidate-v1", PurePosixPath(BEFORE).name, "release"),
            "LAUNCH_RELEASE_ROOT_CHANGED")
    segment = ast.get_source_segment(text, nodes[0].value)
    after[release_name] = replace_once(
        text.encode(), segment.encode(),
        repr(("srv", "ido-mobile-candidate-v1", PurePosixPath(AFTER).name, "release")).encode())
    after[PREFIX + "api-start.mjs"] = replace_once(
        moved[PREFIX + "api-start.mjs"], OLD_SCHEMA.encode(), NEW_SCHEMA.encode())
    after[PREFIX + "designer-bind-resources.mjs"] = replace_once(
        moved[PREFIX + "designer-bind-resources.mjs"], b"display-products-0148", b"display-products-0149")
    contract = copy.deepcopy(expected_contract)
    contract.update(sourceCommit=source_commit, schema=NEW_SCHEMA)
    # Deployment validator compares JSON.stringify(expected): property order is part of the contract.
    after[PREFIX + "designer-deployment-contract.json"] = json.dumps(
        contract, separators=(",", ":"), allow_nan=False).encode()
    contract_sha = sha(after[PREFIX + "designer-deployment-contract.json"])
    template = decode(moved[TEMPLATE])
    original = copy.deepcopy(template)
    services = template["compose"]["services"]
    services["api"]["image"] = api_image
    services["agent"]["image"] = agent_image
    env_changes = {
        "APP_RELEASE_SHA": source_commit, "APP_SCHEMA_VERSION": NEW_SCHEMA,
        "CANDIDATE_DESIGNER_ORDER_HOST_PROFILE": "display-products-0149",
        "CANDIDATE_DESIGNER_DEPLOYMENT_PROFILE": "staging-edge-0149",
        "DESIGNER_DEPLOYMENT_CONTRACT_SHA256": contract_sha,
        "AI_SERVICE_MODE": "internal-test",
    }
    env_changes.update(JOURNAL_ENV)
    require(not any(row.get("target") in {item["target"] for item in JOURNAL_MOUNTS}
                    for row in services["api"]["volumes"]), "LAUNCH_JOURNAL_MOUNT_CONFLICT")
    services["api"]["volumes"].extend(copy.deepcopy(JOURNAL_MOUNTS))
    services["api"]["environment"].update(env_changes)
    services["agent"]["environment"]["AI_SERVICE_MODE"] = "internal-test"
    # pg_isready briefly opens a real backend. Probe the built-in postgres
    # database so it cannot race the strict application-DB quiescence check.
    # Application DB identity/schema/readiness remain separately verified.
    for role in ("app-db", "identity-db"):
        service = services[role]
        user, database = (service["environment"][k] for k in ("POSTGRES_USER", "POSTGRES_DB"))
        require(service["healthcheck"]["test"] == ["CMD-SHELL", f"pg_isready -U {user} -d {database}"],
                "LAUNCH_DATABASE_HEALTH_BASELINE_CHANGED")
        service["healthcheck"]["test"] = ["CMD-SHELL", f"pg_isready -U {user} -d postgres"]
    for row in template["launchers"]:
        row.update(pin(after[PREFIX + row["name"]]))
    restored = copy.deepcopy(template)
    for service in ("api", "agent"):
        restored["compose"]["services"][service]["image"] = old_services[service]["image"]
        del restored["compose"]["services"][service]["environment"]["AI_SERVICE_MODE"]
    for key in env_changes:
        if key != "AI_SERVICE_MODE":
            if key in old_env:
                restored["compose"]["services"]["api"]["environment"][key] = old_env[key]
            else:
                del restored["compose"]["services"]["api"]["environment"][key]
    require(restored["compose"]["services"]["api"]["volumes"][-2:] == JOURNAL_MOUNTS,
            "LAUNCH_JOURNAL_MOUNTS_CHANGED")
    del restored["compose"]["services"]["api"]["volumes"][-2:]
    for role in ("app-db", "identity-db"):
        restored["compose"]["services"][role]["healthcheck"] = copy.deepcopy(original["compose"]["services"][role]["healthcheck"])
    for row in restored["launchers"]:
        row.update(pin(before[PREFIX + row["name"]]))
    require(restored == original, "LAUNCH_UNEXPECTED_TEMPLATE_DELTA")
    after[TEMPLATE] = canonical(template)
    after["runtime/linux-runtime.py"] = replace_once(
        moved["runtime/linux-runtime.py"], expected_pins["template"].encode(), sha(after[TEMPLATE]).encode())
    after[LEDGER_FILE] = canonical({
        "format": "ido-launch0149-ledger-v1", "sourceCommit": source_commit,
        "beforeSchema": OLD_SCHEMA, "afterSchema": NEW_SCHEMA,
        "beforeLedgerSha256": OLD_LEDGER_SHA256, "afterLedgerSha256": NEW_LEDGER_SHA256,
        "experiencePolicySha256": POLICY_SHA256, "experienceRuntimeSha256": RUNTIME_SHA256,
        "ledger": ledger, "migrationExecuted": False, "policyPublished": False,
    })
    control_path = Path(__file__).with_name("journal-control.mjs")
    require(control_path.is_file() and not control_path.is_symlink(), "LAUNCH_JOURNAL_CONTROL_MISSING")
    control = control_path.read_bytes()
    require(1 <= len(control) <= 32768, "LAUNCH_JOURNAL_CONTROL_SIZE")
    after[JOURNAL_CONTROL_FILE] = control
    manifest = decode(moved[MANIFEST])
    manifest.update(destination=AFTER, schema=NEW_SCHEMA, apiSourceCommit=source_commit,
                    parentManifestSha256=expected_pins["manifest"],
                    oldTemplateSha256=expected_pins["template"],
                    newTemplateSha256=sha(after[TEMPLATE]), deploymentReady=False)
    manifest["launch0149Release"] = {
        "sourceCommit": source_commit, "apiImage": api_image, "agentImage": agent_image,
        "previousApiImage": old_services["api"]["image"], "previousAgentImage": old_services["agent"]["image"],
        "schema": NEW_SCHEMA, "beforeSchema": OLD_SCHEMA, "ledgerSha256": NEW_LEDGER_SHA256,
        "contractSha256": contract_sha, "aiServiceMode": "internal-test",
        "migrationRequired": True, "migrationExecuted": False, "policyPublished": False,
        "policyTarget": {"dailyTotal": 30, "timezone": "Asia/Shanghai", "hour": 0},
        "webChanged": False, "edgeChanged": False, "paymentChanged": False, "identityChanged": False,
        "mobileBuilds": 0, "automaticDatabaseRestore": False,
        "databaseHealthProbeDatabase": "postgres", "applicationQuiescenceCheckUnchanged": True,
        "inheritedReleaseRecordsAreProvenance": True,
        "accountDeletionRecovery": {
            "required": True, "scope": JOURNAL_SCOPE,
            "journalHostDirectory": JOURNAL_HOST_DIRECTORY, "keyHostPath": JOURNAL_HOST_KEY_PATH,
            "control": JOURNAL_CONTROL_FILE, "controlSha256": sha(control),
            "automaticInitialization": False, "keyIncluded": False,
            "hostProvisioningVerified": False, "coverageVerified": False, "baselineBackupVerified": False,
        },
    }
    manifest["files"] = {n: pin(b) for n, b in sorted(after.items()) if n != MANIFEST}
    after[MANIFEST] = canonical(manifest)
    allowed = {MANIFEST, TEMPLATE, release_name, "runtime/linux-runtime.py", LEDGER_FILE, JOURNAL_CONTROL_FILE,
               PREFIX + "api-start.mjs", PREFIX + "designer-bind-resources.mjs",
               PREFIX + "designer-deployment-contract.json"}
    require(set(after) == set(before) | {LEDGER_FILE, JOURNAL_CONTROL_FILE}, "LAUNCH_OUTPUT_FILE_SET")
    require({n for n, b in after.items() if moved.get(n) != b} == allowed, "LAUNCH_OUTPUT_DELTA")
    for name, raw in after.items():
        if name.endswith(".py"):
            compile(raw, name, "exec")
    return after


def read_runtime(directory, expected_pins):
    root = directory.resolve(strict=True)
    require(directory.is_dir() and not directory.is_symlink(), "LAUNCH_BASELINE_DIRECTORY")
    def read(name):
        safe_name(name)
        target = root / name
        require(target.resolve(strict=True).is_relative_to(root)
                and stat.S_ISREG(target.lstat().st_mode) and not target.is_symlink(), "LAUNCH_INPUT_FILE")
        return target.read_bytes()
    raw = read(MANIFEST)
    require(sha(raw) == expected_pins["manifest"], "LAUNCH_BASELINE_PIN_CHANGED")
    parent = decode(raw)
    files = {name: read(name) for name in parent["files"]}
    files[MANIFEST] = raw
    verify_baseline(files, expected_pins)
    return files


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", type=Path, required=True)
    parser.add_argument("--ledger", type=Path, required=True, help="JSON array exported from the sealed API migration module")
    parser.add_argument("--source-commit", required=True)
    parser.add_argument("--api-image", required=True)
    parser.add_argument("--agent-image", required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    repo = Path(__file__).resolve().parents[2]
    output = args.out.resolve()
    require(output.is_relative_to((repo / ".tmp").resolve()) and not output.exists(), "LAUNCH_LOCAL_OUTPUT_REQUIRED")
    files = derive_runtime(read_runtime(args.baseline, LOCAL_PINS), LOCAL_PINS,
                           source_commit=args.source_commit, api_image=args.api_image,
                           agent_image=args.agent_image, ledger=decode(args.ledger.read_bytes()))
    output.mkdir(parents=True, exist_ok=False)
    for name, raw in files.items():
        target = output / name
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open("xb") as stream:
            stream.write(raw)
    print(json.dumps({"status": "launch0149-runtime-derived-local-only", "pins": runtime_pins(files),
                      "files": len(files), "localImages": {"api": args.api_image, "agent": args.agent_image},
                      "serverImages": None, "serverDeploymentVerified": False,
                      "imageVerification": "caller-build-and-startup-proof-required",
                      "schema": NEW_SCHEMA, "migrationExecuted": False, "policyPublished": False,
                      "webUpdated": False, "deploymentReady": False, "mobileBuilds": 0}))


if __name__ == "__main__":
    main()

