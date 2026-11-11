"""Synthetic offline checks; no cloud acceptance, service changes or database restore."""
import copy
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


P = load("production_preflight", HERE / "preflight.py")


def fixture():
    value = P.example()
    value["deployment"].update(sourceCommit="a" * 40, namespace="ido-production-synthetic", hostname="ido-prod-synthetic",
                               region="cn-shenzhen", zone="cn-shenzhen-f", ecsInstanceId="i-synthetic", instanceType="ecs-synthetic",
                               vpcId="vpc-synthetic", topology="dedicated-single-ecs", singleHostRiskAccepted=True)
    value["network"].update(baseDomain="fcztcx.com", apiOrigin="https://api-prod-check.fcztcx.com",
                            managementOrigin="https://manage-prod-check.fcztcx.com", identityOrigin="https://auth-prod-check.fcztcx.com",
                            adminCidrs=["192.0.2.1/32"], edgeLoopbackPort=18444,
                            dockerNetworks=["ido-production-synthetic-edge", "ido-production-synthetic-backend"])
    value["identity"].update(realm="ido-production", issuer="https://auth-prod-check.fcztcx.com/realms/ido-production",
                             clientId="ido-mobile-production", audience="ido-api-production")
    value["database"].update(engineVersion="16.6", appName="ido_prod_app", identityName="ido_prod_identity",
                             appVolume="ido-prod-app-volume", identityVolume="ido-prod-identity-volume")
    value["storage"].update(endpoint="https://oss-cn-shenzhen.aliyuncs.com", privateBucket="ido-prod-private-synthetic",
                            publicProductBucket="ido-prod-public-synthetic", backupBucket="ido-prod-backup-synthetic")
    for index, key in enumerate(value["secretRefs"]): value["secretRefs"][key] = "secret://ido-production/ref-" + str(index)
    value["observability"].update(provider="webhook", endpoint="https://alerts.fcztcx.com/ido", receiverGroup="production-oncall",
                                  logsProject="ido-production-logs", logRetentionDays=30)
    value["backup"].update(restoreRpoHours=24, restoreRtoHours=8, snapshotPolicyId="sp-synthetic", recoveryKeyCustodian="two-maintainers")
    value["release"].update(apiImageDigest="sha256:" + "1" * 64, agentImageDigest="sha256:" + "2" * 64, runtimeManifestSha256="3" * 64)
    return value


def shared_fixture():
    value = fixture()
    value["deployment"].update(topology="shared-host-isolated-stacks", hostname="ido-staging-app-01")
    value["sharedHost"].update(
        existingHostname="ido-staging-app-01", stagingNamespace="ido-mobile-candidate-v1",
        stagingDatabaseNames=["ido_stage_app", "ido_stage_identity"],
        stagingVolumeNames=["ido-stage-app-volume", "ido-stage-identity-volume"],
        stagingNetworkNames=["ido-stage-edge", "ido-stage-backend"],
        stagingOrigins=["https://staging.fcztcx.com"], stagingBuckets=["ido-stage-private", "ido-stage-public", "ido-stage-backup"],
        stagingSecretRefs=["secret://ido-staging/database", "secret://ido-staging/identity"],
        stagingLoopbackPorts=[18443], sharedFailureDomainAccepted=True)
    return value


def promotion_fixture():
    value = fixture()
    value["deployment"].update(topology="existing-stack-promotion", hostname="ido-staging-app-01", namespace="ido-mobile-candidate-v1")
    value["network"].update(apiOrigin="https://staging.fcztcx.com", managementOrigin="https://staging.fcztcx.com",
                            identityOrigin="https://staging.fcztcx.com", edgeLoopbackPort=18443,
                            dockerNetworks=["ido-mobile-candidate-v1-edge", "ido-mobile-candidate-v1-backend"])
    value["identity"].update(realm="ido-candidate-synthetic", issuer="https://staging.fcztcx.com/mobile-candidate/auth/realms/ido-candidate-synthetic")
    value["database"].update(appName="ido_candidate_app", identityName="ido_candidate_identity",
                             appVolume="ido-candidate-app-volume", identityVolume="ido-candidate-identity-volume")
    value["storage"]["privateBucket"] = "ido-candidate-private"
    value["secretRefs"]["appDatabase"] = "secret://ido-staging/database"
    fields = ["deployment.namespace", "network.apiOrigin", "network.managementOrigin", "network.identityOrigin", "network.dockerNetworks",
              "identity.realm", "identity.issuer", "database.appName", "database.identityName", "database.appVolume", "database.identityVolume",
              "storage.privateBucket", "secretRefs.appDatabase"]
    bindings = []
    for path in fields:
        group, key = path.split(".")
        bindings.append({"field": path, "value": copy.deepcopy(value[group][key])})
    value["promotion"].update(retainedResourceBindings=bindings, existingRuntimeManifestSha256="4" * 64,
        keepDataInventoryRef="review://promotion/keep-data", removeTestDataInventoryRef="review://promotion/test-data",
        backupRestorePlanRef="review://promotion/backup-restore", productionAdmissionPlanRef="review://promotion/public-admission",
        identityDomainClientPlanRef="review://promotion/identity-clients", monitoringRecoveryPlanRef="review://promotion/monitoring-recovery")
    return value


class PreflightTests(unittest.TestCase):
    def test_example_is_blocked(self):
        self.assertGreater(len(P.validate(P.example())), 20)

    def test_fully_synthetic_document_is_only_offline_valid(self):
        self.assertEqual(P.validate(fixture()), [])
        self.assertIn("post-restore-deletion-replay", P.EXTERNAL_GATES)

    def test_unsafe_variations_fail_closed(self):
        changes = [
            ("deployment", "environment", "staging"), ("deployment", "namespace", "ido-mobile-candidate-v1"),
            ("deployment", "singleHostRiskAccepted", False), ("network", "publicTcpPorts", [443, 5432]),
            ("network", "databasesPublic", True), ("network", "adminCidrs", ["0.0.0.0/0"]),
            ("network", "apiOrigin", "https://staging.fcztcx.com"),
            ("network", "apiOrigin", "https://user:secret@api-prod-check.fcztcx.com"),
            ("network", "apiOrigin", "https://api-prod-check.fcztcx.com:wrong"),
            ("network", "identityOrigin", "https://foreign.invalid"),
            ("identity", "issuer", "https://auth-prod-check.fcztcx.com/realms/other"),
            ("identity", "adminMfa", False), ("database", "pgvectorVersion", "0.8.7"),
            ("database", "schemaHead", "0149_unreviewed"), ("database", "apiRoleIsSuperuser", True),
            ("database", "appVolume", "ido-prod-identity-volume"), ("storage", "privateAcl", "public-read"),
            ("storage", "privateViaCdn", True), ("storage", "privateBucket", {}),
            ("secretRefs", "appDatabase", "inline-password-must-never-print"),
            ("secretRefs", "appDatabase", "secret://ido-production/ref-1"),
            ("observability", "redactTokensAndBodies", False), ("observability", "logRetentionDays", True),
            ("observability", "externalUptimeProbe", False), ("backup", "snapshotPolicyId", None),
            ("backup", "offHostCopy", False), ("backup", "journalOutsideDatabaseRestore", False),
            ("release", "apiImageDigest", "latest"), ("release", "automaticDatabaseRollback", True),
            ("release", "publicAdmissionInitiallyOpen", True), ("payments", "launchCommerce", True),
        ]
        for group, name, wrong in changes:
            with self.subTest(group=group, field=name):
                value = fixture(); value[group][name] = wrong
                errors = P.validate(value)
                self.assertTrue(errors)
                self.assertNotIn("inline-password-must-never-print", json.dumps(errors))

    def test_missing_or_unknown_fields_rejected(self):
        value = fixture(); del value["identity"]["issuer"]
        self.assertTrue(P.validate(value))
        value = fixture(); value["secretRefs"]["password"] = "NEVER_ECHO"
        result = P.validate(value)
        self.assertTrue(result); self.assertNotIn("NEVER_ECHO", json.dumps(result))

    def test_payment_requires_exact_production_origin(self):
        value = fixture(); value["payments"]["launchCommerce"] = True
        value["payments"]["alipay"].update(enabled=True, appId="202611110001", notifyUrl="https://api-prod-check.fcztcx.com/api/payments/provider-events/alipay",
                                             credentialRef="secret://ido-production/payment/alipay")
        self.assertEqual(P.validate(value), [])
        value["payments"]["alipay"]["notifyUrl"] = "https://api-prod-check.fcztcx.com.attacker.org/api/payments/alipay/notify"
        self.assertTrue(P.validate(value))

    def test_disabled_payment_not_partially_wired(self):
        value = fixture(); value["payments"]["wechat"]["appId"] = "wx-synthetic"
        self.assertTrue(P.validate(value))

    def test_duplicate_keys_and_nonfinite_input_rejected(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "input.json"
            for raw in (b'{"a":1,"a":2}', b'{"a":NaN}', b'{"a":Infinity}'):
                path.write_bytes(raw)
                with self.assertRaises(ValueError): P.load_document(path)


    def test_shared_host_preserves_real_hostname_with_isolated_stacks(self):
        self.assertEqual(P.validate(shared_fixture()), [])
        self.assertEqual(shared_fixture()["sharedHost"]["capacityEvidence"], "pending")
        self.assertIn("host-resource-inventory-and-cross-stack-isolation", P.EXTERNAL_GATES)

    def test_shared_collisions_fail_closed(self):
        changes = [
            ("sharedHost", "existingHostname", "other-host"),
            ("sharedHost", "stagingNamespace", "ido-production-synthetic"),
            ("sharedHost", "stagingDatabaseNames", ["ido_prod_app"]),
            ("sharedHost", "stagingVolumeNames", ["ido-prod-identity-volume"]),
            ("sharedHost", "stagingNetworkNames", ["ido-production-synthetic-backend"]),
            ("sharedHost", "stagingOrigins", ["https://api-prod-check.fcztcx.com/"]),
            ("sharedHost", "stagingBuckets", ["ido-prod-private-synthetic"]),
            ("sharedHost", "stagingSecretRefs", ["secret://ido-production/ref-0"]),
            ("sharedHost", "stagingLoopbackPorts", [18444]),
            ("sharedHost", "sharedFailureDomainAccepted", False),
            ("sharedHost", "capacityEvidence", "verified"),
            ("network", "edgeLoopbackHost", "0.0.0.0"),
            ("network", "edgeLoopbackPort", True),
            ("network", "dockerNetworks", ["ido-stage-edge"]),
            ("deployment", "topology", "just-reuse-everything"),
        ]
        for group, field, wrong in changes:
            with self.subTest(field=field):
                value = shared_fixture(); value[group][field] = wrong
                self.assertTrue(P.validate(value))

    def test_shared_inventory_is_required_and_cannot_contain_credentials(self):
        for name in ("stagingDatabaseNames", "stagingVolumeNames", "stagingNetworkNames", "stagingOrigins", "stagingBuckets", "stagingSecretRefs", "stagingLoopbackPorts"):
            value = shared_fixture(); value["sharedHost"][name] = []
            self.assertTrue(P.validate(value), name)
        for name, invalid in (("stagingOrigins", "https://user:password@staging.fcztcx.com"),
                              ("stagingSecretRefs", "inline-password-must-never-print")):
            value = shared_fixture(); value["sharedHost"][name] = [invalid]
            issues = P.validate(value)
            self.assertTrue(issues)
            self.assertNotIn("password", json.dumps(issues))

    def test_dedicated_mode_cannot_hide_a_shared_host(self):
        value = shared_fixture(); value["deployment"]["topology"] = "dedicated-single-ecs"
        self.assertTrue(P.validate(value))
        value = fixture(); value["deployment"]["hostname"] = "ido-staging-app-01"
        self.assertTrue(P.validate(value))

    def test_shared_report_never_allows_deployment(self):
        import contextlib
        import io
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as folder:
            config = Path(folder) / "synthetic.json"
            config.write_text(json.dumps(shared_fixture()), encoding="utf-8")
            stream = io.StringIO()
            with patch("sys.argv", ["preflight.py", str(config)]), contextlib.redirect_stdout(stream):
                self.assertEqual(P.main(), 0)
            report = json.loads(stream.getvalue())
            self.assertFalse(report["deploymentAllowed"])
            self.assertIn("capacity-and-failure-rehearsal", report["externalChecksPending"])

    def test_existing_stack_promotion_retains_reviewed_resources_without_renaming(self):
        self.assertEqual(P.validate(promotion_fixture()), [])
        self.assertEqual(P.example()["deployment"]["topology"], "existing-stack-promotion")

    def test_promotion_requires_each_staging_resource_to_be_bound(self):
        value = promotion_fixture()
        value["promotion"]["retainedResourceBindings"] = []
        self.assertTrue(P.validate(value))
        for name in ("network.apiOrigin", "identity.issuer", "database.appVolume", "secretRefs.appDatabase"):
            with self.subTest(name=name):
                value = promotion_fixture()
                value["promotion"]["retainedResourceBindings"] = [r for r in value["promotion"]["retainedResourceBindings"] if r["field"] != name]
                self.assertTrue(P.validate(value))

    def test_promotion_blocks_missing_plans_unsafe_activation_and_unknown_bindings(self):
        for name in ("existingRuntimeManifestSha256", "keepDataInventoryRef", "removeTestDataInventoryRef", "backupRestorePlanRef",
                     "productionAdmissionPlanRef", "identityDomainClientPlanRef", "monitoringRecoveryPlanRef"):
            value = promotion_fixture(); value["promotion"][name] = None
            self.assertTrue(P.validate(value), name)
        for name, wrong in (("maintenanceRequired", False), ("afterPromotionDailyTesting", True), ("reviewState", "verified")):
            value = promotion_fixture(); value["promotion"][name] = wrong
            self.assertTrue(P.validate(value), name)
        for item in ({"field": "release.publicAdmissionInitiallyOpen", "value": False},
                     {"field": "database.appName", "value": "other"},
                     {"field": "secretRefs.appDatabase", "value": "inline-secret"},
                     {"field": ["database.appName"], "value": "bad"}):
            value = promotion_fixture(); value["promotion"]["retainedResourceBindings"].append(item)
            issues = P.validate(value)
            self.assertTrue(issues)
            self.assertNotIn("inline-secret", json.dumps(issues))

    def test_promotion_rejects_secret_values_even_if_explicitly_bound(self):
        value = promotion_fixture()
        value["secretRefs"]["appDatabase"] = "inline-secret"
        for item in value["promotion"]["retainedResourceBindings"]:
            if item["field"] == "secretRefs.appDatabase": item["value"] = "inline-secret"
        self.assertTrue(P.validate(value))
        value = promotion_fixture(); value["deployment"]["topology"] = "dedicated-single-ecs"
        self.assertTrue(P.validate(value))

    def test_promotion_never_reports_real_readiness(self):
        import contextlib
        import io
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as folder:
            config = Path(folder) / "promotion.json"
            config.write_text(json.dumps(promotion_fixture()), encoding="utf-8")
            stream = io.StringIO()
            with patch("sys.argv", ["preflight.py", str(config)]), contextlib.redirect_stdout(stream):
                self.assertEqual(P.main(), 0)
            report = json.loads(stream.getvalue())
            self.assertFalse(report["deploymentAllowed"])
            self.assertEqual(report["status"], "offline-configuration-valid-not-deployable")
            self.assertIn("legal-and-public-ai-admission", report["externalChecksPending"])

    def test_existing_backup_crypto_authenticates_bytes_and_scope(self):
        B = load("existing_backup", ROOT / "ops/management/backup-rehearsal.py")
        # This is a format-sized synthetic payload, NOT a restorable database dump.
        payload = b"PGDMP" + b"synthetic-offline-crypto-only" * 8
        key = b"K" * 32; aad = b"synthetic production preparation"
        encrypted = B.encrypt(payload, key, aad)
        self.assertEqual(B.decrypt(encrypted, key, aad), payload)
        for data, used_key, scope in ((encrypted[:-1] + bytes([encrypted[-1] ^ 1]), key, aad),
                                      (encrypted, b"X" * 32, aad), (encrypted, key, b"different scope")):
            with self.assertRaises(Exception): B.decrypt(data, used_key, scope)

    def test_component_pins_still_match_reviewed_sources(self):
        import hashlib
        pins = json.loads((HERE / "component-pins.json").read_bytes())
        self.assertEqual(pins["normalization"], "CRLF-to-LF")
        for name, expected in pins["files"].items():
            raw = (ROOT / name).read_bytes().replace(b"\r\n", b"\n")
            self.assertEqual(hashlib.sha256(raw).hexdigest(), expected, name)


if __name__ == "__main__":
    unittest.main()
