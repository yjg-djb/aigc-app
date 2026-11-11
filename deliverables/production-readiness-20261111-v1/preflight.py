"""Offline production configuration review. Never contacts a host or reads secrets.

Even a valid document is not deployment authorization or cloud acceptance evidence.
The example deliberately fails until the planned isolated resources have been specified.
"""
import argparse
import hashlib
import ipaddress
import json
from pathlib import Path
import re
import sys
from urllib.parse import urlsplit

FORMAT = "ido-production-preparation-v1"
EXTERNAL_GATES = (
    "cloud-resource-and-network-readonly-verification", "tls-and-domain-ownership",
    "identity-native-login-and-cross-account-isolation", "private-object-access-and-expiry",
    "full-api-agent-startup-and-schema-ledger", "real-alert-delivery-and-acknowledgement",
    "encrypted-two-database-restore-and-key-recovery", "post-restore-deletion-replay",
    "payment-callback-query-refund-reconciliation", "approved-mobile-production-binding",
    "legal-and-public-ai-admission", "capacity-and-failure-rehearsal",
    "host-resource-inventory-and-cross-stack-isolation",
)
SECRET_NAMES = ("appDatabase", "identityDatabase", "oidcSigning", "identityAdmin", "sms", "aiProvider",
                "privateStorage", "publicStorage", "alertDelivery", "backupRecovery", "deletionJournal")


def example():
    return {
        "format": FORMAT,
        "deployment": {"environment": "production", "sourceCommit": None, "namespace": None, "hostname": None,
                       "region": None, "zone": None, "ecsInstanceId": None, "instanceType": None, "vpcId": None,
                       "topology": "existing-stack-promotion", "singleHostRiskAccepted": False},
        "network": {"baseDomain": None, "apiOrigin": None, "managementOrigin": None, "identityOrigin": None,
                    "publicTcpPorts": [443], "adminCidrs": [], "databasesPublic": False,
                    "edgeLoopbackHost": "127.0.0.1", "edgeLoopbackPort": None, "dockerNetworks": []},
        "sharedHost": {"existingHostname": None, "stagingNamespace": None, "stagingDatabaseNames": [],
                       "stagingVolumeNames": [], "stagingNetworkNames": [], "stagingOrigins": [],
                       "stagingBuckets": [], "stagingSecretRefs": [], "stagingLoopbackPorts": [],
                       "capacityEvidence": "pending", "sharedFailureDomainAccepted": False},
        "promotion": {"reviewState": "pending", "retainedResourceBindings": [],
                      "existingRuntimeManifestSha256": None, "keepDataInventoryRef": None,
                      "removeTestDataInventoryRef": None, "backupRestorePlanRef": None,
                      "productionAdmissionPlanRef": None, "identityDomainClientPlanRef": None,
                      "monitoringRecoveryPlanRef": None, "maintenanceRequired": True,
                      "afterPromotionDailyTesting": False},
        "identity": {"realm": None, "issuer": None, "clientId": None, "audience": None, "adminMfa": True},
        "database": {"engineVersion": None, "pgvectorVersion": "0.8.6", "schemaHead": "0148_display_payload_erasure_candidate",
                     "appName": None, "identityName": None, "appVolume": None, "identityVolume": None,
                     "apiRoleIsOwner": False, "apiRoleIsSuperuser": False},
        "storage": {"endpoint": None, "privateBucket": None, "publicProductBucket": None, "backupBucket": None,
                    "privateAcl": "private", "privateViaCdn": False, "backupOffHost": True},
        "secretRefs": {name: None for name in SECRET_NAMES},
        "payments": {"launchCommerce": False, "alipay": {"enabled": False, "appId": None, "notifyUrl": None, "credentialRef": None},
                     "wechat": {"enabled": False, "appId": None, "notifyUrl": None, "credentialRef": None}},
        "observability": {"provider": None, "endpoint": None, "receiverGroup": None, "logsProject": None,
                          "logRetentionDays": None, "redactTokensAndBodies": True, "externalUptimeProbe": True,
                          "alertRules": ["ready-failed", "http-5xx", "payment-callback-failed", "ai-cost-or-failure",
                                         "backup-stale", "disk-low", "tls-expiring", "deletion-worker-failed"]},
        "backup": {"dailyCount": 7, "weeklyCount": 4, "offHostCopy": True, "restoreRpoHours": None,
                   "restoreRtoHours": None, "snapshotPolicyId": None, "recoveryKeyCustodian": None,
                   "journalOutsideDatabaseRestore": True, "restoreAdmissionClosed": True},
        "release": {"apiImageDigest": None, "agentImageDigest": None, "runtimeManifestSha256": None,
                    "clientSupportedSchemas": ["0148_display_payload_erasure_candidate"],
                    "migrationMode": "maintenance-no-writes", "automaticDatabaseRollback": False,
                    "publicAdmissionInitiallyOpen": False},
    }


def load_document(path):
    raw = Path(path).read_bytes()
    if not 0 < len(raw) <= 128 * 1024:
        raise ValueError("CONFIG_SIZE_INVALID")
    def pairs(items):
        value = {}
        for key, item in items:
            if key in value:
                raise ValueError("CONFIG_DUPLICATE_KEY")
            value[key] = item
        return value
    def nonfinite(_):
        raise ValueError("CONFIG_NONFINITE_NUMBER")
    return json.loads(raw, object_pairs_hook=pairs, parse_constant=nonfinite)


def validate(value):
    errors = []
    def error(path, code):
        errors.append({"field": path, "code": code})
    def shape(actual, expected, path=""):
        if type(expected) is dict:
            if type(actual) is not dict:
                error(path, "OBJECT_REQUIRED"); return
            for key in actual.keys() - expected.keys():
                error(path + "." + key, "UNKNOWN_FIELD_NO_INLINE_SECRETS")
            for key, item in expected.items():
                if key not in actual: error(path + "." + key, "FIELD_REQUIRED")
                else: shape(actual[key], item, path + "." + key)
        elif expected is not None and type(actual) is not type(expected):
            error(path, "TYPE_INVALID")
    shape(value, example())
    if errors: return errors
    def at(path):
        node = value
        for key in path.split("."): node = node[key]
        return node
    def require(path, check, code):
        try: ok = check(at(path))
        except (TypeError, ValueError, KeyError, AttributeError): ok = False
        if ok is not True: error(path, code)
    promoting = value["deployment"]["topology"] == "existing-stack-promotion"
    retained_values = {}
    allowed_retained_paths = {
        "deployment.namespace", "network.baseDomain", "network.apiOrigin", "network.managementOrigin",
        "network.identityOrigin", "network.dockerNetworks", "identity.realm", "identity.issuer",
        "identity.clientId", "identity.audience", "database.appName", "database.identityName",
        "database.appVolume", "database.identityVolume", "storage.privateBucket",
        "storage.publicProductBucket", "storage.backupBucket",
    } | {"secretRefs." + name for name in SECRET_NAMES}
    bindings = value["promotion"]["retainedResourceBindings"]
    if promoting:
        if not bindings or len(bindings) > len(allowed_retained_paths):
            error("promotion.retainedResourceBindings", "EXPLICIT_RETAINED_RESOURCE_BINDINGS_REQUIRED")
        for item in bindings:
            if type(item) is not dict or set(item) != {"field", "value"} or type(item["field"]) is not str or item["field"] not in allowed_retained_paths:
                error("promotion.retainedResourceBindings", "RETAINED_RESOURCE_BINDING_INVALID"); continue
            field = item["field"]
            if field in retained_values or item["value"] != at(field) or item["value"] is None:
                error("promotion.retainedResourceBindings", "RETAINED_RESOURCE_BINDING_MISMATCH"); continue
            retained_values[field] = item["value"]
    def retained(path, v):
        if not promoting or path not in retained_values: return False
        expected = retained_values[path]
        return v == expected or (type(expected) is list and v in expected)
    def basic_text(v):
        return type(v) is str and 1 <= len(v) <= 200 and v == v.strip() and not re.search(r"[\x00-\x1f\x7f]", v)
    def resource_text(path, v):
        return text(v) or (retained(path, v) and basic_text(v))
    def text(v):
        return type(v) is str and 1 <= len(v) <= 200 and v == v.strip() and not re.search(r"[\x00-\x1f\x7f]", v) and not re.search(r"(?i)(FILL|TODO|example|staging|candidate)", v)
    def host(v, allow_retained=False):
        return (text(v) or (allow_retained and basic_text(v))) and re.fullmatch(r"[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?", v) is not None and "." in v and ".." not in v and not v.endswith((".local", ".invalid", ".test"))
    def https(v, origin=False, allow_retained=False):
        if not (text(v) or (allow_retained and basic_text(v))): return False
        try:
            url = urlsplit(v)
            if url.scheme != "https" or not host(url.hostname, allow_retained) or url.username or url.password or url.query or url.fragment or url.port not in (None, 443): return False
        except ValueError: return False
        try: ipaddress.ip_address(url.hostname); return False
        except ValueError: pass
        return not origin or url.path in ("", "/")
    def ref(v):
        return type(v) is str and re.fullmatch(r"secret://ido-production/[a-z][a-z0-9/-]{2,100}", v) is not None
    require("format", lambda v: v == FORMAT, "FORMAT_INVALID")
    require("deployment.environment", lambda v: v == "production", "PRODUCTION_REQUIRED")
    require("deployment.sourceCommit", lambda v: type(v) is str and re.fullmatch("[a-f0-9]{40}", v) is not None, "COMMIT_REQUIRED")
    for name in ("namespace", "region", "zone", "ecsInstanceId", "instanceType", "vpcId"):
        require("deployment." + name, lambda v, path="deployment." + name: resource_text(path, v), "ACTUAL_PRODUCTION_RESOURCE_REQUIRED")
    require("deployment.namespace", lambda v: resource_text("deployment.namespace", v) and (v.startswith("ido-production-") or retained("deployment.namespace", v)) and re.fullmatch("[a-z0-9-]+", v) is not None, "ISOLATED_NAMESPACE_REQUIRED")
    shared = value["deployment"]["topology"] == "shared-host-isolated-stacks"
    require("deployment.topology", lambda v: v in ("dedicated-single-ecs", "shared-host-isolated-stacks", "existing-stack-promotion"), "TOPOLOGY_REVIEW_REQUIRED")
    def identifier(v):
        return type(v) is str and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]{0,199}", v) is not None
    require("deployment.hostname", identifier if shared or promoting else text, "ACTUAL_HOST_REQUIRED")
    require("deployment.singleHostRiskAccepted", lambda v: v is True, "SINGLE_HOST_RISK_REVIEW_REQUIRED")
    require("network.baseDomain", lambda v: host(v, retained("network.baseDomain", v)), "OWNED_DOMAIN_REQUIRED")
    origins = []
    for name in ("apiOrigin", "managementOrigin", "identityOrigin"):
        path = "network." + name
        require(path, lambda v: https(v, True, retained(path, v)), "HTTPS_ORIGIN_REQUIRED")
        v = at(path)
        if https(v, True, retained(path, v)):
            origins.append(v.rstrip("/"))
            domain = value["network"]["baseDomain"]
            require(path, lambda v: host(domain, retained("network.baseDomain", domain)) and (urlsplit(v).hostname == domain or urlsplit(v).hostname.endswith("." + domain)), "DOMAIN_SCOPE_MISMATCH")
    if len(origins) != len(set(origins)) and not (promoting and all(retained("network." + name, at("network." + name)) for name in ("apiOrigin", "managementOrigin", "identityOrigin"))):
        error("network", "SEPARATE_SERVICE_ORIGINS_REQUIRED")
    require("network.publicTcpPorts", lambda v: v == [443], "ONLY_PUBLIC_HTTPS_ALLOWED")
    require("network.databasesPublic", lambda v: v is False, "DATABASE_PUBLIC_ACCESS_FORBIDDEN")
    require("network.edgeLoopbackHost", lambda v: v == "127.0.0.1", "EDGE_LOOPBACK_REQUIRED")
    def port(v):
        return type(v) is int and 1024 <= v <= 65535
    def unique_list(v, check, minimum=1):
        return type(v) is list and minimum <= len(v) <= 100 and all(check(item) for item in v) and len(v) == len(set(v))
    require("network.edgeLoopbackPort", port, "EXPLICIT_EDGE_PORT_REQUIRED")
    require("network.dockerNetworks", lambda v: unique_list(v, lambda item: resource_text("network.dockerNetworks", item) and identifier(item) and item.startswith(str(at("deployment.namespace")) + "-")), "ISOLATED_NETWORK_NAMES_REQUIRED")
    require("sharedHost.capacityEvidence", lambda v: v == "pending", "OFFLINE_CAPACITY_NOT_VERIFIED")
    if shared:
        require("sharedHost.existingHostname", lambda v: identifier(v) and v == at("deployment.hostname"), "EXISTING_HOST_BINDING_REQUIRED")
        require("sharedHost.stagingNamespace", lambda v: identifier(v) and v != at("deployment.namespace"), "SEPARATE_STAGING_NAMESPACE_REQUIRED")
        require("sharedHost.sharedFailureDomainAccepted", lambda v: v is True, "SHARED_FAILURE_DOMAIN_REVIEW_REQUIRED")
        def existing_origin(v):
            if type(v) is not str or len(v) > 200: return False
            url = urlsplit(v)
            return url.scheme == "https" and url.hostname is not None and identifier(url.hostname) and "." in url.hostname and url.username is None and url.password is None and url.port in (None, 443) and url.path in ("", "/") and not url.query and not url.fragment
        def existing_ref(v):
            return type(v) is str and re.fullmatch(r"secret://[a-z][a-z0-9/-]{2,180}", v) is not None
        for name, check in (("stagingDatabaseNames", identifier), ("stagingVolumeNames", identifier),
                            ("stagingNetworkNames", identifier), ("stagingOrigins", existing_origin),
                            ("stagingBuckets", identifier), ("stagingSecretRefs", existing_ref), ("stagingLoopbackPorts", port)):
            require("sharedHost." + name, lambda v, fn=check: unique_list(v, fn), "STAGING_INVENTORY_REQUIRED")
        pairs = (
            ("stagingDatabaseNames", [at("database.appName"), at("database.identityName")]),
            ("stagingVolumeNames", [at("database.appVolume"), at("database.identityVolume")]),
            ("stagingNetworkNames", at("network.dockerNetworks")),
            ("stagingOrigins", [at("network.apiOrigin"), at("network.managementOrigin"), at("network.identityOrigin")]),
            ("stagingBuckets", [at("storage.privateBucket"), at("storage.publicProductBucket"), at("storage.backupBucket")]),
            ("stagingSecretRefs", list(at("secretRefs").values()) + [at("payments." + p + ".credentialRef") for p in ("alipay", "wechat")]),
            ("stagingLoopbackPorts", [at("network.edgeLoopbackPort")]),
        )
        for name, planned in pairs:
            existing = at("sharedHost." + name)
            # Origins on the same host share cookies/TLS/routing ownership even if path or slash differs.
            def key(item):
                if name == "stagingOrigins":
                    try: return urlsplit(item).hostname if type(item) is str else None
                    except ValueError: return None
                return item
            if any(item is not None and key(item) == key(old) for item in planned for old in existing):
                error("sharedHost." + name, "CROSS_ENVIRONMENT_RESOURCE_COLLISION")
    else:
        for name, expected in example()["sharedHost"].items():
            if at("sharedHost." + name) != expected:
                error("sharedHost." + name, "SHARED_INVENTORY_REQUIRES_SHARED_TOPOLOGY")
    if promoting:
        require("promotion.reviewState", lambda v: v == "pending", "OFFLINE_PROMOTION_NOT_VERIFIED")
        require("promotion.existingRuntimeManifestSha256", lambda v: type(v) is str and re.fullmatch("[a-f0-9]{64}", v) is not None, "EXISTING_RUNTIME_BINDING_REQUIRED")
        for name in ("keepDataInventoryRef", "removeTestDataInventoryRef", "backupRestorePlanRef",
                     "productionAdmissionPlanRef", "identityDomainClientPlanRef", "monitoringRecoveryPlanRef"):
            require("promotion." + name, lambda v: basic_text(v) and re.fullmatch(r"review://[a-z][a-z0-9/-]{2,180}", v) is not None, "PROMOTION_REVIEW_PLAN_REQUIRED")
        require("promotion.maintenanceRequired", lambda v: v is True, "PROMOTION_MAINTENANCE_REQUIRED")
        require("promotion.afterPromotionDailyTesting", lambda v: v is False, "PROMOTED_STACK_NOT_FOR_DAILY_TESTING")
    else:
        for name, expected in example()["promotion"].items():
            if at("promotion." + name) != expected:
                error("promotion." + name, "PROMOTION_PARAMETERS_REQUIRE_PROMOTION_TOPOLOGY")
    def cidrs(v):
        if not v or len(v) > 10: return False
        for item in v:
            if type(item) is not str: return False
            network = ipaddress.ip_network(item, strict=True)
            if network.prefixlen == 0: return False
        return True
    require("network.adminCidrs", cidrs, "BOUNDED_ADMIN_NETWORK_REQUIRED")
    for name in ("realm", "clientId", "audience"):
        require("identity." + name, lambda v, path="identity." + name: resource_text(path, v), "IDENTITY_BINDING_REQUIRED")
    require("identity.adminMfa", lambda v: v is True, "ADMIN_MFA_REQUIRED")
    require("identity.issuer", lambda v: https(v, allow_retained=retained("identity.issuer", v)) and (v == str(value["network"]["identityOrigin"]).rstrip("/") + "/realms/" + str(value["identity"]["realm"]) or (retained("identity.issuer", v) and urlsplit(v).hostname == urlsplit(str(value["network"]["identityOrigin"])).hostname and urlsplit(v).path.endswith("/realms/" + str(value["identity"]["realm"])))), "ISSUER_BINDING_MISMATCH")
    for name in ("engineVersion", "appName", "identityName", "appVolume", "identityVolume"):
        require("database." + name, lambda v, path="database." + name: resource_text(path, v), "DATABASE_BINDING_REQUIRED")
    require("database.engineVersion", lambda v: type(v) is str and re.fullmatch(r"\d+\.\d+(?:\.\d+)?", v) is not None, "EXACT_DATABASE_VERSION_REQUIRED")
    for first, second in (("appName", "identityName"), ("appVolume", "identityVolume")):
        require("database." + first, lambda v, other=second: v != value["database"][other], "DATABASE_ISOLATION_REQUIRED")
    require("database.pgvectorVersion", lambda v: v == "0.8.6", "PGVECTOR_COMPATIBILITY_REVIEW_REQUIRED")
    for name in ("apiRoleIsOwner", "apiRoleIsSuperuser"):
        require("database." + name, lambda v: v is False, "API_ROLE_OVERPRIVILEGED")
    require("release.clientSupportedSchemas", lambda v: 1 <= len(v) <= 20 and all(type(item) is str and re.fullmatch(r"\d{4}_[a-z0-9_]+", item) for item in v) and len(v) == len(set(v)), "REVIEWED_CLIENT_SCHEMA_LIST_REQUIRED")
    require("database.schemaHead", lambda v: type(v) is str and re.fullmatch(r"\d{4}_[a-z0-9_]+", v) is not None and v in value["release"]["clientSupportedSchemas"], "CLIENT_SCHEMA_INCOMPATIBLE")
    require("storage.endpoint", https, "STORAGE_HTTPS_REQUIRED")
    for name in ("privateBucket", "publicProductBucket", "backupBucket"):
        require("storage." + name, lambda v, path="storage." + name: resource_text(path, v) and re.fullmatch(r"[a-z0-9][a-z0-9-]{1,61}[a-z0-9]", v) is not None, "SEPARATE_BUCKET_REQUIRED")
    buckets = [value["storage"][k] for k in ("privateBucket", "publicProductBucket", "backupBucket")]
    if not all(type(b) is str for b in buckets) or len(set(buckets)) != 3: error("storage", "SEPARATE_BUCKET_REQUIRED")
    require("storage.privateAcl", lambda v: v == "private", "PRIVATE_BUCKET_REQUIRED")
    require("storage.privateViaCdn", lambda v: v is False, "PRIVATE_CDN_FORBIDDEN")
    require("storage.backupOffHost", lambda v: v is True, "OFFHOST_BACKUP_REQUIRED")
    def resource_ref(path, v):
        return ref(v) or (retained(path, v) and type(v) is str and re.fullmatch(r"secret://[a-z][a-z0-9/-]{2,180}", v) is not None)
    for name in SECRET_NAMES:
        require("secretRefs." + name, lambda v, path="secretRefs." + name: resource_ref(path, v), "SECRET_REFERENCE_REQUIRED_NO_VALUE")
    require("secretRefs.appDatabase", lambda v: resource_ref("secretRefs.appDatabase", v) and v != at("secretRefs.identityDatabase"), "DATABASE_CREDENTIAL_ISOLATION_REQUIRED")
    for provider in ("alipay", "wechat"):
        payment = value["payments"][provider]
        if payment["enabled"]:
            require("payments." + provider + ".appId", text, "PAYMENT_APP_REQUIRED")
            require("payments." + provider + ".credentialRef", ref, "PAYMENT_SECRET_REFERENCE_REQUIRED")
            require("payments." + provider + ".notifyUrl", lambda v, p=provider: https(v) and v == str(value["network"]["apiOrigin"]).rstrip("/") + "/api/payments/provider-events/" + p, "CALLBACK_ORIGIN_MISMATCH")
            if provider == "wechat": error("payments.wechat", "WECHAT_PRODUCTION_ADMISSION_NOT_COMPLETED")
        elif any(payment[k] is not None for k in ("appId", "notifyUrl", "credentialRef")):
            error("payments." + provider, "DISABLED_PROVIDER_MUST_NOT_BE_WIRED")
    if value["payments"]["launchCommerce"] and not any(value["payments"][p]["enabled"] for p in ("alipay", "wechat")):
        error("payments", "COMMERCE_REQUIRES_ACCEPTED_PAYMENT_PROVIDER")
    require("observability.provider", lambda v: v == "webhook", "ALERT_CHANNEL_REVIEW_REQUIRED")
    require("observability.endpoint", https, "ALERT_HTTPS_REQUIRED")
    for name in ("receiverGroup", "logsProject"):
        require("observability." + name, text, "ALERT_AND_LOG_OWNER_REQUIRED")
    require("observability.logRetentionDays", lambda v: type(v) is int and 1 <= v <= 365, "RETENTION_DECISION_REQUIRED")
    for name in ("redactTokensAndBodies", "externalUptimeProbe"):
        require("observability." + name, lambda v: v is True, "OBSERVABILITY_SAFETY_REQUIRED")
    require("observability.alertRules", lambda v: v == example()["observability"]["alertRules"], "ALERT_COVERAGE_REQUIRED")
    for key, expected in (("dailyCount", 7), ("weeklyCount", 4)):
        require("backup." + key, lambda v, n=expected: type(v) is int and v == n, "BACKUP_RETENTION_REVIEW_REQUIRED")
    for name in ("offHostCopy", "journalOutsideDatabaseRestore", "restoreAdmissionClosed"):
        require("backup." + name, lambda v: v is True, "RESTORE_SAFETY_REQUIRED")
    for name in ("restoreRpoHours", "restoreRtoHours"):
        require("backup." + name, lambda v: type(v) is int and 1 <= v <= 168, "RECOVERY_TARGET_REQUIRED")
    for name in ("snapshotPolicyId", "recoveryKeyCustodian"):
        require("backup." + name, text, "RECOVERY_EXTERNAL_INPUT_REQUIRED")
    for name in ("apiImageDigest", "agentImageDigest"):
        require("release." + name, lambda v: type(v) is str and re.fullmatch("sha256:[a-f0-9]{64}", v) is not None, "IMMUTABLE_IMAGE_REQUIRED")
    require("release.runtimeManifestSha256", lambda v: type(v) is str and re.fullmatch("[a-f0-9]{64}", v) is not None, "SEALED_MANIFEST_REQUIRED")
    require("release.migrationMode", lambda v: v == "maintenance-no-writes", "CROSS_DATABASE_QUIESCENCE_REQUIRED")
    for name in ("automaticDatabaseRollback", "publicAdmissionInitiallyOpen"):
        require("release." + name, lambda v: v is False, "UNSAFE_ACTIVATION_FORBIDDEN")
    return sorted(errors, key=lambda e: (e["field"], e["code"]))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("configuration")
    args = parser.parse_args()
    try:
        value = load_document(args.configuration)
        issues = validate(value)
        digest = hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()).hexdigest()
        result = {"status": "blocked" if issues else "offline-configuration-valid-not-deployable",
                  "configurationSha256": digest, "issues": issues, "deploymentAllowed": False,
                  "externalChecksPending": list(EXTERNAL_GATES), "networkCalls": 0, "secretValuesRead": 0}
    except (OSError, ValueError, TypeError, RecursionError):
        result = {"status": "blocked", "code": "CONFIG_INPUT_INVALID", "deploymentAllowed": False}
        issues = [True]
    print(json.dumps(result, ensure_ascii=False, sort_keys=True))
    return 1 if issues else 0


if __name__ == "__main__":
    sys.exit(main())
