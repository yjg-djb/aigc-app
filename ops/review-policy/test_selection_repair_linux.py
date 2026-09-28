"""Existing local Linux Python image; no network, host mounts, image pull or build."""
import base64
import json
import os
import subprocess
import unittest
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
IMAGE = "sha256:782412e85d0f0984994c290652577d4018aff08145c85b262bb63dc0c7522254"
LABEL = "ido.review-selection-test"


def docker(*args, raw=None, timeout=30):
    return subprocess.run(["docker", *args], input=raw, capture_output=True, check=True, timeout=timeout).stdout


class LinuxWriter(unittest.TestCase):
    def test_isolated_linux_atomic_writer_eight_scenarios(self):
        if os.environ.get("DOCKER_HOST"): raise RuntimeError("LOCAL_DOCKER_REQUIRED")
        endpoint = docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}").strip()
        self.assertTrue(endpoint.startswith((b"npipe://", b"unix://")))
        self.assertEqual(docker("info", "--format", "{{.OSType}}").strip(), b"linux")
        meta = json.loads(docker("image", "inspect", IMAGE))[0]
        self.assertEqual(meta["Id"], IMAGE); self.assertFalse(meta["Config"].get("Volumes"))
        names = ("linux_selection_probe", "test_selection_repair", "test_inspection", "test_lifecycle",
                 "cleanup", "selection_repair", "inspection", "lifecycle", "switch", "database",
                 "host_database", "drain", "snapshot", "poststop")
        paths = [*(f"ops/review-policy/{n}.py" for n in names),
                 "ops/mobile-candidate/session-review-unit-switch.py", "ops/designer-orders/maintenance-database.py"]
        payload = {p: base64.b64encode((ROOT / p).read_bytes()).decode() for p in paths}
        # Fixed source paths and bytes only. Nothing is bound from the host.
        program = ("import base64,json,pathlib,runpy,sys\n"
            "root=pathlib.Path('/tmp/probe');root.mkdir()\n"
            "files=json.loads(" + repr(json.dumps(payload)) + ")\n"
            "for name,raw in files.items():\n"
            " p=root/name;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(base64.b64decode(raw))\n"
            "sys.path.insert(0,str(root/'ops/review-policy'))\n"
            "runpy.run_path(str(root/'ops/review-policy/linux_selection_probe.py'),run_name='__main__')\n")
        scope = uuid.uuid4().hex
        name = "ido-selection-test-" + scope
        cid = docker("create", "--name", name, "--label", LABEL + "=" + scope, "--network", "none",
                     "--read-only", "--tmpfs", "/tmp:rw,nosuid,nodev,size=32m,mode=1777",
                     "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
                     "--memory", "128m", "--pids-limit", "64", "--user", "0:0",
                     "--entrypoint", "python", "-i", IMAGE, "-I", "-B", "-").decode().strip()
        self.assertEqual(len(cid), 64)
        try:
            actual = json.loads(docker("inspect", cid))[0]
            self.assertEqual(actual["Config"]["Labels"][LABEL], scope)
            self.assertEqual(actual["HostConfig"]["NetworkMode"], "none")
            self.assertFalse(actual["Mounts"])
            result = subprocess.run(["docker", "start", "-ai", cid], input=program.encode(),
                                    capture_output=True, timeout=90, check=False)
            self.assertEqual(result.returncode, 0, (result.stdout + result.stderr).decode(errors="replace"))
            output = (result.stdout + result.stderr).decode()
            self.assertIn("Ran 8 tests", output); self.assertIn("\nOK", output)
            print(output, end="")
        finally:
            # Only the exact container created above; never enumerate other resources.
            actual = json.loads(docker("inspect", cid))[0]
            self.assertEqual(actual["Id"], cid); self.assertEqual(actual["Config"]["Labels"][LABEL], scope)
            docker("container", "rm", "-f", cid)
        self.assertEqual(docker("container", "ls", "-aq", "--filter", "label=" + LABEL + "=" + scope).strip(), b"")
