"""Resource contracts from normalized real inspect output; Linux child I/O tests."""
import copy
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("candidate_linux_docker", ROOT / "ops/mobile-candidate/linux-docker.py")
DOCKER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(DOCKER)
ID, PROXY, PIN = "a" * 32, "172.19.0.4", "b" * 64


class ResourceContract(unittest.TestCase):
    def setUp(self):
        self.data = json.loads((ROOT / "tests/fixtures/mobile-candidate-docker-inspect.json").read_text())
        self.plan = DOCKER.RUNTIME.build_runtime_plan(ID, PROXY, PIN)

    def container(self, role, value=None):
        return DOCKER.verify_container(value or self.data["containers"][role], self.plan, role,
            self.data["images"][role], self.data["networks"], self.data["volumes"])

    def edge(self):
        return DOCKER.verified_edge_address(self.data["edgeRunning"], self.plan, self.data["images"]["edge"],
            self.data["liveNetworks"], self.data["volumes"])

    def test_actual_created_metadata_and_running_edge_baseline(self):
        for role in self.plan["compose"]["services"]:
            self.assertEqual(self.container(role), self.data["containers"][role]["Id"])
        for role, item in self.data["networks"].items():
            DOCKER.verify_network(item, self.plan["networks"][role], {})
        for role, item in self.data["volumes"].items():
            DOCKER.verify_volume(item, self.plan["volumes"][role])
        self.assertEqual(self.edge(), self.data["actualProxyAddress"])

    def test_image_pin_platform_and_returned_copy(self):
        image = self.data["images"]["api"]
        accepted = DOCKER.verify_image(image, self.plan["compose"]["services"]["api"]["image"])
        accepted["Config"]["Env"].append("CHANGED=true")
        self.assertNotEqual(image, accepted)
        for field, bad in (("Id", "sha256:" + "c" * 64), ("Os", "windows"), ("Architecture", "arm64")):
            value = copy.deepcopy(image); value[field] = bad
            with self.subTest(field=field), self.assertRaises(DOCKER.DockerError):
                DOCKER.verify_image(value, image["Id"])

    def test_name_image_and_all_owner_labels_required(self):
        for role in self.plan["compose"]["services"]:
            for field in ("Name", "Image", "Id"):
                value = copy.deepcopy(self.data["containers"][role]); value[field] = "foreign"
                with self.subTest(role=role, field=field), self.assertRaises(DOCKER.DockerError): self.container(role, value)
            for field in self.plan["compose"]["services"][role]["labels"]:
                value = copy.deepcopy(self.data["containers"][role]); value["Config"]["Labels"][field] = "foreign"
                with self.subTest(role=role, label=field), self.assertRaises(DOCKER.DockerError): self.container(role, value)

    def test_credentials_extra_env_duplicates_and_real_traffic_refused(self):
        for extra in ("DATABASE_URL=postgres://private", "POSTGRES_PASSWORD=private", "AI_ENGINE_ENABLED=true", "PATH=other"):
            value = copy.deepcopy(self.data["containers"]["api"]); value["Config"]["Env"].append(extra)
            with self.subTest(extra=extra.split("=")[0]), self.assertRaises(DOCKER.DockerError): self.container("api", value)
        for role, name in (("api", "OIDC_ISSUER_URL"), ("identity", "KC_PROXY_TRUSTED_ADDRESSES")):
            value = copy.deepcopy(self.data["containers"][role])
            value["Config"]["Env"] = [item if not item.startswith(name + "=") else name + "=foreign" for item in value["Config"]["Env"]]
            with self.subTest(role=role), self.assertRaises(DOCKER.DockerError): self.container(role, value)

    def test_entrypoint_command_workdir_user_and_stdin_contract(self):
        for field, bad in (("Entrypoint", ["sh"]), ("Cmd", ["evil"]), ("User", "0"), ("WorkingDir", "/tmp"),
                           ("OpenStdin", False), ("StdinOnce", False), ("Tty", True)):
            value = copy.deepcopy(self.data["containers"]["edge"]); value["Config"][field] = bad
            with self.subTest(field=field), self.assertRaises(DOCKER.DockerError): self.container("edge", value)

    def test_privileges_resources_and_restart_cannot_drift(self):
        cases = {"Privileged": True, "ReadonlyRootfs": False, "AutoRemove": True, "Memory": 0, "MemorySwap": -1,
            "PidsLimit": -1, "OomKillDisable": True, "CapAdd": ["SYS_ADMIN"], "CapDrop": [], "Init": True,
            "SecurityOpt": [], "PidMode": "host", "IpcMode": "host", "UsernsMode": "host", "CgroupnsMode": "host",
            "Runtime": "other", "Devices": [{"PathOnHost": "/dev/sda"}], "ExtraHosts": ["identity:1.1.1.1"],
            "Dns": ["1.1.1.1"], "VolumesFrom": ["foreign"], "MaskedPaths": [], "ReadonlyPaths": [],
            "RestartPolicy": {"Name": "always", "MaximumRetryCount": 0}, "LogConfig": {"Type": "json-file", "Config": {}}}
        for field, bad in cases.items():
            value = copy.deepcopy(self.data["containers"]["edge"]); value["HostConfig"][field] = bad
            with self.subTest(field=field), self.assertRaises(DOCKER.DockerError): self.container("edge", value)

    def test_tmpfs_healthcheck_and_exposed_ports_cannot_drift(self):
        api = copy.deepcopy(self.data["containers"]["api"]); api["HostConfig"]["Tmpfs"]["/tmp"] = "rw,exec"
        with self.assertRaises(DOCKER.DockerError): self.container("api", api)
        pg = copy.deepcopy(self.data["containers"]["app-db"]); pg["Config"]["Healthcheck"]["Test"] = ["CMD", "true"]
        with self.assertRaises(DOCKER.DockerError): self.container("app-db", pg)
        api = copy.deepcopy(self.data["containers"]["api"]); api["Config"]["ExposedPorts"]["22/tcp"] = {}
        with self.assertRaises(DOCKER.DockerError): self.container("api", api)

    def test_public_port_and_implicit_publication_refused(self):
        edge = copy.deepcopy(self.data["containers"]["edge"])
        edge["HostConfig"]["PortBindings"]["8443/tcp"][0]["HostIp"] = "0.0.0.0"
        with self.assertRaises(DOCKER.DockerError): self.container("edge", edge)
        api = copy.deepcopy(self.data["containers"]["api"]); api["HostConfig"]["PublishAllPorts"] = True
        with self.assertRaises(DOCKER.DockerError): self.container("api", api)
        self.data["edgeRunning"]["NetworkSettings"]["Ports"]["8443/tcp"][0]["HostIp"] = "::"
        with self.assertRaises(DOCKER.DockerError): self.edge()

    def test_public_mounts_exact_readonly_no_options_or_extra_mounts(self):
        original = self.data["containers"]["edge"]
        for field, bad in (("Source", "/etc/shadow"), ("RW", True), ("Propagation", "rshared"), ("Type", "volume")):
            value = copy.deepcopy(original); value["Mounts"][0][field] = bad
            with self.subTest(field=field), self.assertRaises(DOCKER.DockerError): self.container("edge", value)
        for field, bad in (("ReadOnly", False), ("BindOptions", {"Propagation": "shared"})):
            value = copy.deepcopy(original); value["HostConfig"]["Mounts"][0][field] = bad
            with self.subTest(configured=field), self.assertRaises(DOCKER.DockerError): self.container("edge", value)
        value = copy.deepcopy(original); value["Mounts"].append(copy.deepcopy(value["Mounts"][0]))
        with self.assertRaises(DOCKER.DockerError): self.container("edge", value)

    def test_persistent_volume_owner_driver_options_and_mount_binding(self):
        for field, bad in (("Name", "foreign"), ("Driver", "nfs"), ("Scope", "global"), ("Options", {"device": "/"}), ("Labels", {})):
            value = copy.deepcopy(self.data["volumes"]["app-db"]); value[field] = bad
            with self.subTest(field=field), self.assertRaises(DOCKER.DockerError): DOCKER.verify_volume(value, self.plan["volumes"]["app-db"])
        pg = copy.deepcopy(self.data["containers"]["app-db"])
        next(item for item in pg["Mounts"] if item["Type"] == "volume")["Name"] = "foreign"
        with self.assertRaises(DOCKER.DockerError): self.container("app-db", pg)

    def test_network_ownership_isolation_options_and_public_subnet(self):
        for field, bad in (("Name", "foreign"), ("Labels", {}), ("Internal", False), ("EnableIPv6", True),
                           ("Options", {"com.docker.network.bridge.enable_icc": "true"}), ("ConfigOnly", True)):
            value = copy.deepcopy(self.data["networks"]["backend"]); value[field] = bad
            with self.subTest(field=field), self.assertRaises(DOCKER.DockerError): DOCKER.verify_network(value, self.plan["networks"]["backend"], {})
        value = copy.deepcopy(self.data["networks"]["backend"])
        value["IPAM"]["Config"] = [{"Subnet": "8.8.8.0/24", "Gateway": "8.8.8.1"}]
        with self.assertRaises(DOCKER.DockerError): DOCKER.verify_network(value, self.plan["networks"]["backend"], {})

    def test_docker_29_empty_ip_range_is_unset_but_custom_ranges_are_refused(self):
        value = copy.deepcopy(self.data["networks"]["backend"])
        value["IPAM"]["Config"][0]["IPRange"] = ""
        DOCKER.verify_network(value, self.plan["networks"]["backend"], {})
        for invalid in (None, False, "172.19.0.0/24", [], {}):
            value["IPAM"]["Config"][0]["IPRange"] = invalid
            with self.subTest(value=invalid), self.assertRaises(DOCKER.DockerError):
                DOCKER.verify_network(value, self.plan["networks"]["backend"], {})

    def test_foreign_network_members_and_aliases_refused(self):
        value = copy.deepcopy(self.data["networks"]["backend"]); value["Containers"] = {"f" * 64: {"Name": "foreign"}}
        with self.assertRaisesRegex(DOCKER.DockerError, "DOCKER_FOREIGN_NETWORK_MEMBER"):
            DOCKER.verify_network(value, self.plan["networks"]["backend"], {})
        edge = copy.deepcopy(self.data["containers"]["edge"])
        next(iter(edge["NetworkSettings"]["Networks"].values()))["Aliases"].append("identity")
        with self.assertRaises(DOCKER.DockerError): self.container("edge", edge)

    def test_actual_edge_ip_requires_membership_subnet_and_same_network_id(self):
        original = copy.deepcopy(self.data)
        name = self.plan["networks"]["backend"]["name"]
        for field, bad in (("NetworkID", "f" * 64), ("IPAddress", "172.31.0.8"), ("IPPrefixLen", 24), ("DNSNames", ["foreign"])):
            self.data = copy.deepcopy(original); self.data["edgeRunning"]["NetworkSettings"]["Networks"][name][field] = bad
            with self.subTest(field=field), self.assertRaises(DOCKER.DockerError): self.edge()
        self.data = copy.deepcopy(original); self.data["liveNetworks"]["backend"]["Containers"] = {}
        with self.assertRaisesRegex(DOCKER.DockerError, "DOCKER_EDGE_MEMBER_MISSING"): self.edge()
        self.data = copy.deepcopy(original); self.data["liveNetworks"]["backend"]["Internal"] = False
        with self.assertRaises(DOCKER.DockerError): self.edge()

    def test_running_paused_restarting_oom_and_created_states_distinct(self):
        for field, bad in (("Status", "exited"), ("Running", False), ("Paused", True), ("Restarting", True), ("OOMKilled", True), ("Error", "untrusted")):
            original = copy.deepcopy(self.data["edgeRunning"]); self.data["edgeRunning"]["State"][field] = bad
            with self.subTest(field=field), self.assertRaises(DOCKER.DockerError): self.edge()
            self.data["edgeRunning"] = original
        with self.assertRaises(DOCKER.DockerError): self.container("edge", self.data["edgeRunning"])

    def test_invalid_metadata_is_sanitized(self):
        for value in ({}, [], None, {"Id": "SECRET"}):
            with self.subTest(value=value), self.assertRaisesRegex(DOCKER.DockerError, "^DOCKER_(INSPECT_INVALID|RESOURCE_MISMATCH)$"):
                DOCKER.verify_image(value, self.plan["compose"]["services"]["edge"]["image"])

    def test_existing_stopped_container_refused_before_mutation(self):
        calls = []
        def command(args):
            calls.append(args)
            if args[:2] == ["image", "inspect"]: return json.dumps([self.data["images"]["edge"]]).encode()
            self.assertEqual(args[:3], ["container", "ls", "--all"])
            return json.dumps({"Names": self.plan["compose"]["services"]["edge"]["container_name"]}).encode()
        client = DOCKER.Resources(ID, PROXY, PIN, command)
        with self.assertRaisesRegex(DOCKER.DockerError, "DOCKER_NAME_ALREADY_EXISTS"):
            client.create_container("edge", self.data["networks"], self.data["volumes"])
        self.assertEqual(len(calls), 2)

    def test_foreign_network_rejected_before_create(self):
        calls = []
        def command(args):
            calls.append(args)
            if args[:2] == ["image", "inspect"]: return json.dumps([self.data["images"]["edge"]]).encode()
            if args[:2] == ["container", "ls"]: return b""
            if args[:2] == ["network", "inspect"]:
                item = copy.deepcopy(self.data["networks"]["edge"]); item["Labels"] = {}
                return json.dumps([item]).encode()
            self.fail("mutation before ownership check")
        with self.assertRaises(DOCKER.DockerError): DOCKER.Resources(ID, PROXY, PIN, command).create_container("edge", self.data["networks"], self.data["volumes"])
        self.assertEqual(len(calls), 3)

    def test_bad_input_and_preview_do_not_access_docker(self):
        command = mock.Mock(side_effect=AssertionError("unexpected Docker action"))
        with self.assertRaises(DOCKER.RUNTIME.RuntimePlanError): DOCKER.Resources(ID, "8.8.8.8", PIN, command)
        with mock.patch.object(DOCKER, "bounded_command", command), mock.patch("sys.stdout", new_callable=io.StringIO) as stream:
            self.assertEqual(DOCKER.main([]), 0)
        self.assertFalse(json.loads(stream.getvalue())["dockerActionsExecuted"])
        command.assert_not_called()

    def test_bootstrap_only_becomes_full_plan_after_owned_actual_edge_binding(self):
        edge = self.data["edgeRunning"]
        def command(args):
            if args[:2] == ["container", "inspect"]: return json.dumps([edge]).encode()
            if args[:2] == ["image", "inspect"]: return json.dumps([self.data["images"]["edge"]]).encode()
            if args[:2] == ["network", "inspect"]:
                return json.dumps([next(item for item in self.data["liveNetworks"].values() if item["Id"] == args[2])]).encode()
            self.fail("unexpected mutation")
        client = DOCKER.Resources(ID, None, PIN, command)
        self.assertEqual(set(client.plan["compose"]["services"]), {"edge"})
        self.assertFalse(client.plan["proxyAddressKnown"])
        with self.assertRaisesRegex(DOCKER.DockerError, "DOCKER_EDGE_NOT_OWNED"):
            client.bind_running_edge(edge["Id"], self.data["liveNetworks"])
        client._containers[edge["Id"]] = edge["Name"][1:]
        actual = client.bind_running_edge(edge["Id"], self.data["liveNetworks"])
        self.assertEqual(actual, self.data["actualProxyAddress"])
        self.assertEqual(len(client.plan["compose"]["services"]), 5)
        self.assertEqual(client.plan["compose"]["services"]["identity"]["environment"]["KC_PROXY_TRUSTED_ADDRESSES"], actual)


@unittest.skipUnless(sys.platform == "linux", "Linux selector/process-group checks require Linux")
class BoundedLinuxCommand(unittest.TestCase):
    def run_child(self, code, timeout=2):
        original = subprocess.Popen
        def spawn(args, **kwargs):
            self.assertEqual(args[0], "/usr/bin/docker")
            self.assertEqual(args[3:5], ["--host", "unix:///var/run/docker.sock"])
            self.assertEqual(list(Path(args[2]).iterdir()), [])
            self.assertEqual(Path(args[2]).stat().st_mode & 0o777, 0o700)
            self.assertEqual(kwargs["env"], DOCKER.ENVIRONMENT)
            self.assertEqual(kwargs["stdin"], subprocess.DEVNULL)
            self.config = args[2]
            self.process = original([sys.executable, "-I", "-B", "-c", code], **kwargs)
            return self.process
        with mock.patch.object(DOCKER.subprocess, "Popen", side_effect=spawn):
            try: return DOCKER.bounded_command(["version"], timeout)
            finally:
                self.assertFalse(Path(self.config).exists())
                self.assertIsNotNone(self.process.poll())
                self.assertTrue(self.process.stdout.closed)

    def test_small_success_and_stderr_suppressed(self):
        self.assertEqual(self.run_child("import sys;sys.stderr.write('PRIVATE');print('public')"), b"public\n")

    def test_limit_enforced_while_reading(self):
        with self.assertRaisesRegex(DOCKER.DockerError, "^DOCKER_OUTPUT_LIMIT$"):
            self.run_child("import os;\nwhile True: os.write(1,b'x'*8192)")

    def test_exact_limit_allowed(self):
        self.assertEqual(len(self.run_child("import sys;sys.stdout.buffer.write(b'x'*1048576)")), DOCKER.LIMIT)

    def test_nonzero_exit_sanitized(self):
        with self.assertRaisesRegex(DOCKER.DockerError, "^DOCKER_COMMAND_FAILED$"):
            self.run_child("import sys;sys.stderr.write('PRIVATE');sys.exit(17)")

    def test_timeout_kills_sleeping_child(self):
        start = time.monotonic()
        with self.assertRaisesRegex(DOCKER.DockerError, "^DOCKER_COMMAND_TIMEOUT$"):
            self.run_child("import time;time.sleep(30)", .15)
        self.assertLess(time.monotonic() - start, 3)

    def test_timeout_when_exited_parent_leaves_stdout_in_descendant(self):
        start = time.monotonic()
        with tempfile.TemporaryDirectory(prefix="ido-child-test-") as directory:
            marker = Path(directory) / "pid"
            code = "import os,time,pathlib;\nif os.fork(): os._exit(0)\npathlib.Path(" + repr(str(marker)) + ").write_text(str(os.getpid()))\ntime.sleep(30)"
            with self.assertRaisesRegex(DOCKER.DockerError, "^DOCKER_COMMAND_TIMEOUT$"):
                self.run_child(code, .3)
            pid = int(marker.read_text())
            deadline = time.monotonic() + 1
            while True:
                try:
                    state = Path(f"/proc/{pid}/stat").read_text().split(")", 1)[1].split()[0]
                    if state == "Z": break  # killed, awaiting the namespace init reaper
                except (FileNotFoundError, ProcessLookupError):
                    break
                self.assertLess(time.monotonic(), deadline, "descendant survived its process-group SIGKILL")
                time.sleep(.01)
        self.assertLess(time.monotonic() - start, 3)

    def test_stdout_eof_does_not_allow_unbounded_wait(self):
        start = time.monotonic()
        with self.assertRaisesRegex(DOCKER.DockerError, "^DOCKER_COMMAND_TIMEOUT$"):
            self.run_child("import os,time;os.close(1);time.sleep(30)", .15)
        self.assertLess(time.monotonic() - start, 3)


if __name__ == "__main__":
    unittest.main()
