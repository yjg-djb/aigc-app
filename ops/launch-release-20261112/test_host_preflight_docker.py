"""Opt-in Windows Docker Desktop regression using real inspect, not JSON stubs.

Set IDO_PREFLIGHT_LOCAL_DOCKER_TEST=1. Own containers have a unique label, no
network or mounts, and only a synthetic sleeping node process for health state.
"""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import unittest
import uuid

SPEC = importlib.util.spec_from_file_location("host_preflight_real_docker", Path(__file__).with_name("host-preflight.py"))
M = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(M)
DOCKER = "C:/Program Files/Docker/Docker/resources/bin/docker.exe"
API_IMAGE = "sha256:ba285b744c7e413a9680f19df66860c4d8cb40f3c1cc4a127fc89593a050a6da"
LEGACY_FORMAT = ('{"id":{{json .Id}},"name":{{json .Name}},"image":{{json .Image}},'
                 '"running":{{json .State.Running}},"status":{{json .State.Status}},'
                 '"health":{{if .State.Health}}{{json .State.Health.Status}}{{else}}null{{end}},'
                 '"restarts":{{json .RestartCount}}}')


@unittest.skipUnless(sys.platform == "win32" and os.environ.get("IDO_PREFLIGHT_LOCAL_DOCKER_TEST") == "1",
                     "explicit local Docker Desktop validation only")
class ActualDockerInspectTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.env = os.environ.copy()
        for key in ("DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH"):
            cls.env.pop(key, None)
        raw = cls.run_docker("context", "inspect", "desktop-linux")
        if raw.returncode:
            raise AssertionError("LOCAL_DOCKER_CONTEXT_REQUIRED")
        endpoints = json.loads(raw.stdout)
        if len(endpoints) != 1 or endpoints[0]["Endpoints"]["docker"]["Host"] not in (
                "npipe:////./pipe/dockerDesktopLinuxEngine", "npipe:////./pipe/docker_engine"):
            raise AssertionError("NONLOCAL_DOCKER_REFUSED")

    @classmethod
    def run_docker(cls, *args):
        return subprocess.run([DOCKER, "--context", "desktop-linux", *args], env=cls.env,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=25)

    def container(self, health):
        session = uuid.uuid4().hex
        name = "ido-preflight-format-test-" + session
        args = ["create", "--pull=never", "--name", name, "--label", "io.ido.local-preflight-probe=" + session,
                "--network=none", "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges", "--user=1000:1000"]
        args += (["--health-cmd=node -e 'process.exit(0)'", "--health-interval=1s", "--health-timeout=2s", "--health-retries=1"]
                 if health else ["--no-healthcheck"])
        args += ["--entrypoint=node", API_IMAGE, "-e", "setInterval(()=>{},30000)"]
        result = self.run_docker(*args)
        self.assertEqual(result.returncode, 0, "LOCAL_PROBE_CREATE_FAILED")
        def cleanup():
            label = self.run_docker("container", "inspect", "--format", '{{index .Config.Labels "io.ido.local-preflight-probe"}}', name)
            self.assertEqual(label.returncode, 0, "LOCAL_PROBE_OWNERSHIP_UNREADABLE")
            self.assertEqual(label.stdout.decode().strip(), session, "LOCAL_PROBE_OWNERSHIP_REFUSED")
            removed = self.run_docker("container", "rm", "--force", name)
            self.assertEqual(removed.returncode, 0, "LOCAL_PROBE_CLEANUP_FAILED")
        self.addCleanup(cleanup)
        return name

    def test_actual_absent_health_reproduces_old_failure_and_new_null(self):
        name = self.container(False)
        old = self.run_docker("container", "inspect", "--format", LEGACY_FORMAT, name)
        self.assertEqual(old.returncode, 1)
        self.assertIn(b'map has no entry for key "Health"', old.stderr)
        new = self.run_docker("container", "inspect", "--format", M.CONTAINER_FORMAT, name)
        self.assertEqual(new.returncode, 0, "NEW_INSPECT_MUST_HANDLE_ABSENT_HEALTH")
        value = json.loads(new.stdout)
        self.assertIsNone(value["health"])
        self.assertEqual(value["name"], "/" + name)
        self.assertFalse(value["running"])

    def test_actual_present_health_preserves_healthy_state(self):
        name = self.container(True)
        started = self.run_docker("container", "start", name)
        self.assertEqual(started.returncode, 0, "LOCAL_HEALTH_PROBE_START_FAILED")
        for _ in range(20):
            result = self.run_docker("container", "inspect", "--format", M.CONTAINER_FORMAT, name)
            self.assertEqual(result.returncode, 0)
            value = json.loads(result.stdout)
            if value["health"] == "healthy":
                break
            time.sleep(0.25)
        self.assertEqual(value["health"], "healthy", "LOCAL_HEALTH_PROBE_NOT_HEALTHY")
        self.assertTrue(value["running"])
        old = self.run_docker("container", "inspect", "--format", LEGACY_FORMAT, name)
        self.assertEqual(old.returncode, 0)
        self.assertEqual(json.loads(old.stdout)["health"], "healthy")


if __name__ == "__main__":
    unittest.main()
