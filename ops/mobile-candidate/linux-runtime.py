"""Pure public runtime planning. No Docker calls, credential reads or deployment writes."""
import hashlib
import hmac
import ipaddress
import json
import os
from pathlib import Path
import re
import stat
import sys

TEMPLATE_SHA256 = "36d4e06427d67e97d01924f32cbb97f1f80522a72baaebe4d9a4da393be6e7da"
TEMPLATE_LIMIT = 32768
PLAN_LIMIT = 65536
PROJECT = "ido-mobile-candidate-v1"
PRIVATE_NETWORKS = tuple(ipaddress.ip_network(value) for value in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"))


class RuntimePlanError(Exception):
    """Only constant public error codes cross the CLI boundary."""


def identifier(value):
    if not isinstance(value, str) or not re.fullmatch(r"[a-f0-9]{32}", value):
        raise RuntimePlanError("RUNTIME_EXECUTION_ID_INVALID")
    return value


def digest(value):
    if not isinstance(value, str) or not re.fullmatch(r"[a-f0-9]{64}", value):
        raise RuntimePlanError("RUNTIME_DIGEST_INVALID")
    return value


def proxy_address(value):
    try:
        if not isinstance(value, str):
            raise ValueError()
        address = ipaddress.IPv4Address(value)
        if str(address) != value or not any(address in network for network in PRIVATE_NETWORKS):
            raise ValueError()
        return value
    except (ValueError, TypeError):
        raise RuntimePlanError("RUNTIME_PROXY_ADDRESS_INVALID") from None


def unique_object(pairs):
    value = {}
    for name, item in pairs:
        if name in value:
            raise RuntimePlanError("RUNTIME_DUPLICATE_KEY")
        value[name] = item
    return value


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True, allow_nan=False).encode("ascii")


def decode(raw, limit):
    if not isinstance(raw, (bytes, bytearray)) or not 1 <= len(raw) <= limit:
        raise RuntimePlanError("RUNTIME_INPUT_LIMIT")
    def reject_constant(_value):
        raise RuntimePlanError("RUNTIME_JSON_INVALID")
    try:
        return json.loads(raw, object_pairs_hook=unique_object, parse_constant=reject_constant)
    except RuntimePlanError:
        raise
    except (ValueError, TypeError, RecursionError, UnicodeError):
        raise RuntimePlanError("RUNTIME_JSON_INVALID") from None


def load_template():
    try:
        flags = os.O_RDONLY | getattr(os, "O_CLOEXEC", 0) | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
        handle = os.open(Path(__file__).with_name("linux-runtime-template.json"), flags)
        with os.fdopen(handle, "rb") as stream:
            metadata = os.fstat(stream.fileno())
            if not stat.S_ISREG(metadata.st_mode) or not 1 <= metadata.st_size <= TEMPLATE_LIMIT:
                raise RuntimePlanError("RUNTIME_TEMPLATE_FILE_INVALID")
            value = decode(stream.read(TEMPLATE_LIMIT + 1), TEMPLATE_LIMIT)
        if not hmac.compare_digest(hashlib.sha256(canonical(value)).hexdigest(), TEMPLATE_SHA256):
            raise RuntimePlanError("RUNTIME_TEMPLATE_MISMATCH")
        return value
    except (OSError, ValueError, TypeError, RecursionError):
        raise RuntimePlanError("RUNTIME_TEMPLATE_UNAVAILABLE") from None


def render_template(execution_id, authority_sha256, proxy=None):
    identifier(execution_id)
    digest(authority_sha256)
    if proxy is not None:
        proxy_address(proxy)
    replacements = {"@EXECUTION_ID@": execution_id, "@TLS_AUTHORITY_SHA256@": authority_sha256}
    if proxy is not None:
        replacements["@PROXY_ADDRESS@"] = proxy

    def visit(value):
        if isinstance(value, dict):
            return {name: visit(item) for name, item in value.items()}
        if isinstance(value, list):
            return [visit(item) for item in value]
        if isinstance(value, str):
            for name, item in replacements.items():
                value = value.replace(name, item)
        return value
    return visit(load_template())


def edge_bootstrap(execution_id, authority_sha256):
    """The edge must start before its actual backend IP can be bound to Keycloak."""
    value = render_template(execution_id, authority_sha256)
    return {"format": "ido-linux-edge-bootstrap-v1", "executionId": execution_id,
            "target": value["target"], "credentials": value["credentials"],
            "releaseDirectory": value["releaseDirectory"],
            "launcher": next(item for item in value["launchers"] if item["name"] == "remote-edge.mjs"),
            "compose": {"name": PROJECT, "services": {"edge": value["compose"]["services"]["edge"]},
                        "networks": {role: value["compose"]["networks"][role] for role in ("edge", "backend")}},
            "networks": {role: value["networks"][role] for role in ("edge", "backend")},
            "deploymentReady": False, "proxyAddressKnown": False}


def build_runtime_plan(execution_id, proxy, authority_sha256):
    proxy_address(proxy)
    value = render_template(execution_id, authority_sha256, proxy)
    realm_bytes = canonical(value["realm"]) + b"\n"
    value["releaseFiles"] = [*value["launchers"], {"name": f"ido-candidate-{execution_id}-realm.json",
        "bytes": len(realm_bytes), "sha256": hashlib.sha256(realm_bytes).hexdigest()}]
    # A syntactically private address is not proof of Docker network membership.
    # The supervisor must inspect and bind the running, owned edge before using this plan.
    return value


def encode_runtime_plan(value):
    return canonical(value) + b"\n"


def validate_runtime_plan(raw, execution_id, proxy, authority_sha256, expected_plan_sha256):
    expected = build_runtime_plan(execution_id, proxy, authority_sha256)
    digest(expected_plan_sha256)
    value = decode(raw, PLAN_LIMIT)
    if not hmac.compare_digest(hashlib.sha256(raw).hexdigest(), expected_plan_sha256):
        raise RuntimePlanError("RUNTIME_PLAN_DIGEST_MISMATCH")
    try:
        if not hmac.compare_digest(canonical(value), canonical(expected)):
            raise RuntimePlanError("RUNTIME_PLAN_CONTENT_MISMATCH")
    except (ValueError, TypeError, RecursionError, UnicodeError):
        raise RuntimePlanError("RUNTIME_PLAN_CONTENT_MISMATCH") from None
    # Return an independently constructed value, never an input object with mutable aliases.
    return expected


def main(args=None):
    args = sys.argv[1:] if args is None else args
    if not args:
        print(json.dumps({"status": "preview", "deploymentReady": False, "credentialsRead": False,
                          "dockerActionsExecuted": False, "filesWritten": False}))
        return 0
    if len(args) == 3 and args[0] == "--edge-bootstrap":
        sys.stdout.buffer.write(encode_runtime_plan(edge_bootstrap(args[1], args[2])))
        return 0
    if len(args) == 4 and args[0] == "--render":
        sys.stdout.buffer.write(encode_runtime_plan(build_runtime_plan(args[1], args[2], args[3])))
        return 0
    if len(args) == 5 and args[0] == "--check":
        identifier(args[1]); proxy_address(args[2]); digest(args[3]); digest(args[4])
        # The caller supplies a bounded pipe and deadline; this CLI never starts services.
        raw = sys.stdin.buffer.read(PLAN_LIMIT + 1)
        validate_runtime_plan(raw, args[1], args[2], args[3], args[4])
        print(json.dumps({"status": "public-runtime-plan-validated", "deploymentReady": False,
                          "remoteVerified": False, "proxyAddressVerified": False, "dockerActionsExecuted": False}))
        return 0
    raise RuntimePlanError("RUNTIME_INVOCATION_INVALID")


if __name__ == "__main__":
    try:
        sys.exit(main())
    except RuntimePlanError as error:
        print(json.dumps({"status": "runtime-plan-failed", "code": str(error), "deploymentReady": False}))
        sys.exit(1)
    except Exception:
        print(json.dumps({"status": "runtime-plan-failed", "code": "RUNTIME_UNEXPECTED_FAILURE", "deploymentReady": False}))
        sys.exit(1)
