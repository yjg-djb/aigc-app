"""Public runtime configuration contracts; no Docker, credentials or target host access."""
import copy
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "ops/mobile-candidate/linux-runtime.py"
SPEC = importlib.util.spec_from_file_location("candidate_linux_runtime", SOURCE)
RUNTIME = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(RUNTIME)
ID, PROXY, PIN = "a" * 32, "172.19.0.4", "b" * 64


class RuntimeContract(unittest.TestCase):
    def setUp(self):
        self.plan = RUNTIME.build_runtime_plan(ID, PROXY, PIN)

    def validate(self, value):
        raw = RUNTIME.encode_runtime_plan(value)
        return RUNTIME.validate_runtime_plan(raw, ID, PROXY, PIN, hashlib.sha256(raw).hexdigest())

    def test_fixed_target_origin_issuer_and_database(self):
        value = self.plan
        self.assertEqual(value["target"], {"platform": "linux", "host": "ido-staging-app-01", "user": "ecs-user", "dockerEndpoint": "unix:///var/run/docker.sock"})
        api = value["compose"]["services"]["api"]["environment"]
        identity = value["compose"]["services"]["identity"]["environment"]
        issuer = f"https://staging.fcztcx.com/mobile-candidate/auth/realms/ido-candidate-{ID}"
        self.assertEqual(api["OIDC_ISSUER_URL"], issuer)
        self.assertEqual(api["APP_ORIGIN"], value["origin"])
        self.assertEqual(api["CANDIDATE_DATABASE_NAME"], f"ido_mobile_candidate_{ID}")
        self.assertEqual(api["OIDC_JWKS_URL"], issuer.replace("https://staging.fcztcx.com", "http://identity:8080") + "/protocol/openid-connect/certs")
        self.assertEqual(identity["KC_HOSTNAME"], value["origin"] + "/mobile-candidate/auth")
        self.assertEqual(identity["KC_PROXY_TRUSTED_ADDRESSES"], PROXY)
        self.assertEqual(value["credentials"]["tlsAuthoritySha256"], PIN)
        self.assertFalse(any(value["acceptance"].values()))

    def test_four_pinned_images_and_five_exact_owned_roles(self):
        services = self.plan["compose"]["services"]
        self.assertEqual(set(services), {"edge", "api", "identity", "app-db", "identity-db"})
        self.assertEqual(len({item["image"] for item in services.values()}), 4)
        for role, item in services.items():
            self.assertRegex(item["image"], r"^sha256:[a-f0-9]{64}$")
            self.assertEqual(item["container_name"], f"ido-mobile-candidate-v1-{ID}-{role}")
            self.assertEqual(item["labels"]["io.ido.mobile-candidate-deployment"], ID)
            self.assertEqual(item["labels"]["io.ido.mobile-candidate-role"], role)
            self.assertEqual(item["platform"], "linux/amd64")
            self.assertEqual(item["pull_policy"], "never")
            self.assertEqual(item["restart"], "no")
            self.assertTrue(item["stdin_open"])
        self.assertEqual(services["edge"]["image"], "sha256:a9f5f7c91a432850b2a8a7797adf5eadb6c733ceed61167806cee7ea7fbc29df")
        self.assertEqual(services["api"]["image"], "sha256:1b9ab89182f2bd7f0ae0a5c102d2bb1139cbfb5dd9fe661a859f09c3e722cc37")

    def test_network_members_and_single_loopback_ingress(self):
        expected = {"edge": ["edge", "backend"], "api": ["backend", "app-data"], "identity": ["backend", "identity-data"],
                    "app-db": ["app-data"], "identity-db": ["identity-data"]}
        for role, item in self.plan["compose"]["services"].items():
            self.assertEqual(item["networks"], expected[role])
            if role == "edge":
                self.assertEqual(item["ports"], [{"target": 8443, "published": "18443", "host_ip": "127.0.0.1", "protocol": "tcp"}])
            else:
                self.assertNotIn("ports", item)
        for role, network in self.plan["networks"].items():
            self.assertEqual(network["internal"], role != "edge")
            self.assertEqual(self.plan["compose"]["networks"][role], {"external": True, "name": network["name"]})

    def test_persistent_volumes_and_shutdown_preserve_data(self):
        self.assertEqual(set(self.plan["volumes"]), {"app-db", "identity-db"})
        for role, volume in self.plan["volumes"].items():
            self.assertEqual(volume["driver"], "local")
            self.assertEqual(self.plan["compose"]["volumes"][role], {"external": True, "name": volume["name"]})
        self.assertEqual(self.plan["lifecycle"]["stopOrder"], ["edge", "api", "identity", "app-db", "identity-db"])
        self.assertFalse(self.plan["lifecycle"]["dataRemovalAllowed"])

    def test_resource_limits_and_log_rotation(self):
        expected = {"edge": "128m", "api": "512m", "identity": "1g", "app-db": "256m", "identity-db": "256m"}
        for role, service in self.plan["compose"]["services"].items():
            self.assertEqual(service["mem_limit"], expected[role])
            self.assertEqual(service["logging"], {"driver": "local", "options": {"max-size": "10m", "max-file": "3"}})
        for role in ("edge", "api"):
            item = self.plan["compose"]["services"][role]
            self.assertEqual(item["user"], "1000:1000")
            self.assertTrue(item["read_only"])
            self.assertEqual(item["cap_drop"], ["ALL"])

    def test_no_secret_values_or_secret_env_inputs(self):
        forbidden = {"DATABASE_URL", "POSTGRES_PASSWORD", "KC_DB_PASSWORD", "CANDIDATE_A_PASSWORD", "CANDIDATE_B_PASSWORD"}
        for service in self.plan["compose"]["services"].values():
            self.assertFalse(forbidden.intersection(service.get("environment", {})))
        api = self.plan["compose"]["services"]["api"]["environment"]
        for name in ("AI_ENGINE_ENABLED", "AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED", "AI_INLINE_WORKER", "PAYMENT_QUERY_INLINE_WORKER", "REFUND_COMMAND_INLINE_WORKER"):
            self.assertEqual(api[name], "false")
        realm = self.plan["realm"]
        self.assertEqual(realm["sslRequired"], "all")
        self.assertFalse(realm["clients"][0]["directAccessGrantsEnabled"])
        self.assertEqual([user["credentials"][0]["value"] for user in realm["users"]], ["${CANDIDATE_A_PASSWORD}", "${CANDIDATE_B_PASSWORD}"])

    def test_release_paths_and_exact_new_edge_hash(self):
        files = self.plan["releaseFiles"]
        self.assertEqual(len(files), 4)
        self.assertEqual(files[0]["name"], "remote-edge.mjs")
        self.assertEqual(files[0]["sha256"], "b18889c55f97da77ad4095b7e73c577d82d005a1b8f4e708e4819e102bd3bb9c")
        data = RUNTIME.canonical(self.plan["realm"]) + b"\n"
        self.assertEqual(files[-1]["sha256"], hashlib.sha256(data).hexdigest())
        self.assertEqual(files[-1]["bytes"], len(data))
        for service in self.plan["compose"]["services"].values():
            for mount in service.get("volumes", []):
                if mount["type"] == "bind":
                    self.assertTrue(mount["source"].startswith(self.plan["releaseDirectory"] + "/"))
                    self.assertTrue(mount["read_only"])
                    self.assertEqual(mount["bind"], {"create_host_path": False})

    def test_bootstrap_has_no_invented_proxy_address_or_backends(self):
        bootstrap = RUNTIME.edge_bootstrap(ID, PIN)
        self.assertFalse(bootstrap["proxyAddressKnown"])
        self.assertFalse(bootstrap["deploymentReady"])
        self.assertEqual(set(bootstrap["compose"]["services"]), {"edge"})
        self.assertEqual(set(bootstrap["networks"]), {"edge", "backend"})
        self.assertNotIn("@PROXY_ADDRESS@", json.dumps(bootstrap))
        self.assertEqual(bootstrap["compose"]["services"]["edge"], self.plan["compose"]["services"]["edge"])

    def test_invalid_inputs_fail_before_template_read(self):
        with mock.patch.object(RUNTIME, "load_template", side_effect=AssertionError("template read")):
            for bad in ["", "a" * 31, "A" * 32, "a" * 32 + "/", None, True]:
                with self.subTest(id=bad), self.assertRaises(RUNTIME.RuntimePlanError):
                    RUNTIME.build_runtime_plan(bad, PROXY, PIN)
            for bad in ["", "b" * 63, "B" * 64, None, 123]:
                with self.subTest(pin=bad), self.assertRaises(RUNTIME.RuntimePlanError):
                    RUNTIME.build_runtime_plan(ID, PROXY, bad)

    def test_proxy_requires_canonical_rfc1918_ipv4(self):
        for valid in ["10.1.2.3", "172.16.0.1", "172.31.255.254", "192.168.1.2"]:
            self.assertEqual(RUNTIME.proxy_address(valid), valid)
        for bad in ["127.0.0.1", "0.0.0.0", "169.254.1.1", "203.0.113.1", "100.64.0.1", "172.15.1.1", "172.32.1.1",
                    "192.168.001.2", "192.168.1.2/24", "192.168.1.2:8080", "::1", "10.0.0.1 ", 123, None]:
            with self.subTest(address=bad), self.assertRaises(RUNTIME.RuntimePlanError):
                RUNTIME.proxy_address(bad)

    def test_round_trip_and_fresh_objects(self):
        restored = self.validate(self.plan)
        restored["compose"]["services"]["api"]["environment"]["AI_ENGINE_ENABLED"] = "true"
        self.assertEqual(self.plan, RUNTIME.build_runtime_plan(ID, PROXY, PIN))
        self.assertEqual(self.validate(self.plan), self.plan)

    def test_digest_and_execution_ca_proxy_bindings(self):
        raw = RUNTIME.encode_runtime_plan(self.plan)
        correct = hashlib.sha256(raw).hexdigest()
        for identifier, proxy, pin, sha in [(ID, PROXY, PIN, "c" * 64), ("d" * 32, PROXY, PIN, correct),
                                            (ID, "10.0.0.8", PIN, correct), (ID, PROXY, "c" * 64, correct)]:
            with self.subTest(), self.assertRaises(RUNTIME.RuntimePlanError):
                RUNTIME.validate_runtime_plan(raw, identifier, proxy, pin, sha)

    def test_recomputed_digest_does_not_authorize_changed_content(self):
        paths = [("target", "dockerEndpoint"), ("target", "host"), ("origin",), ("releaseDirectory",), ("proxyAddress",),
                 ("compose", "services", "api", "image"), ("compose", "services", "api", "environment", "AI_ENGINE_ENABLED"),
                 ("compose", "services", "identity", "environment", "KC_HOSTNAME"),
                 ("compose", "services", "edge", "restart"), ("compose", "services", "edge", "ports", 0, "host_ip"),
                 ("compose", "services", "edge", "volumes", 0, "source"), ("networks", "backend", "internal"),
                 ("lifecycle", "dataRemovalAllowed"), ("acceptance", "deploymentReady"), ("launchers", 0, "sha256")]
        for path in paths:
            value = copy.deepcopy(self.plan); parent = value
            for key in path[:-1]: parent = parent[key]
            parent[path[-1]] = "changed"
            with self.subTest(path=path), self.assertRaisesRegex(RUNTIME.RuntimePlanError, "RUNTIME_PLAN_CONTENT_MISMATCH"):
                self.validate(value)
        for value in [{**self.plan, "shell": "injected"}, {**self.plan, "acceptance": {**self.plan["acceptance"], "deploymentReady": 0}}]:
            with self.assertRaises(RUNTIME.RuntimePlanError): self.validate(value)

    def test_duplicate_keys_nonfinite_truncated_and_oversized_json(self):
        for raw in [b'{"x":1,"x":2}', b'{"x":NaN}', b'{"x":Infinity}', b'{', b'\xff', b'', b' ' * 65537]:
            with self.subTest(raw=raw[:30]), self.assertRaises(RUNTIME.RuntimePlanError):
                RUNTIME.validate_runtime_plan(raw, ID, PROXY, PIN, hashlib.sha256(raw).hexdigest())

    def test_template_digest_rejects_semantic_tampering(self):
        value = RUNTIME.load_template(); value["compose"]["services"]["api"]["environment"]["AI_ENGINE_ENABLED"] = "true"
        with tempfile.TemporaryDirectory() as directory:
            Path(directory, "linux-runtime-template.json").write_bytes(RUNTIME.canonical(value))
            with mock.patch.object(RUNTIME, "__file__", str(Path(directory, "linux-runtime.py"))):
                with self.assertRaisesRegex(RUNTIME.RuntimePlanError, "RUNTIME_TEMPLATE_MISMATCH"):
                    RUNTIME.build_runtime_plan(ID, PROXY, PIN)

    def test_preview_and_bad_invocation_have_no_template_or_docker_access(self):
        with mock.patch.object(RUNTIME, "load_template", side_effect=AssertionError("read")), mock.patch("sys.stdout", new_callable=io.StringIO) as output:
            self.assertEqual(RUNTIME.main([]), 0)
            self.assertFalse(json.loads(output.getvalue())["dockerActionsExecuted"])
            with self.assertRaises(RUNTIME.RuntimePlanError): RUNTIME.main(["--run"])

    def test_actual_cli_render_validate_and_sanitized_failure(self):
        run = lambda args, raw=None: subprocess.run([sys.executable, "-I", "-B", str(SOURCE), *args], input=raw, capture_output=True, timeout=10)
        result = run(["--render", ID, PROXY, PIN]); self.assertEqual(result.returncode, 0); self.assertFalse(result.stderr)
        checked = run(["--check", ID, PROXY, PIN, hashlib.sha256(result.stdout).hexdigest()], result.stdout)
        self.assertEqual(checked.returncode, 0)
        self.assertFalse(json.loads(checked.stdout)["deploymentReady"])
        bad = run(["--check", ID, PROXY, PIN, PIN], b'{"private":"synthetic-not-for-output"}')
        self.assertEqual(bad.returncode, 1)
        self.assertNotIn(b"synthetic-not-for-output", bad.stdout + bad.stderr)

    @unittest.skipUnless(sys.platform == "linux", "requires Linux no-follow/nonblocking file flags")
    def test_linux_template_fifo_and_symlink_refused(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory, "linux-runtime-template.json")
            with mock.patch.object(RUNTIME, "__file__", str(Path(directory, "linux-runtime.py"))):
                os.mkfifo(target)
                with self.assertRaises(RUNTIME.RuntimePlanError): RUNTIME.load_template()
                target.unlink(); target.symlink_to(SOURCE.with_name("linux-runtime-template.json"))
                with self.assertRaises(RUNTIME.RuntimePlanError): RUNTIME.load_template()


if __name__ == "__main__":
    unittest.main()
