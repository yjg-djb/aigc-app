"""Real local Linux Docker/volume rehearsal; systemd and host lease remain fixtures.

No image build/pull or production resources. Uses the existing pinned PostgreSQL
image and exclusively named/labelled temporary volumes. Windows bind mapping is
provided by an owned probe; production release paths and credentials are not used.
"""
import copy
import json
import os
import queue
import subprocess
import tempfile
import threading
import time
import unittest
import uuid
from pathlib import Path

import test_cleanup as F

IMAGE = "sha256:7a396fd264a2067788b6551122b50f162bf6136312c7fc9d74381cb92c648382"
TASK = "review-helper-linux-rehearsal"
ROOT = Path(__file__).resolve().parents[2]


def docker(args, data=None, *, timeout=35, limit=262144):
    result = subprocess.run(["docker", *args], input=data, capture_output=True, check=True, timeout=timeout)
    if len(result.stdout) > limit: raise ValueError("REHEARSAL_OUTPUT_LIMIT")
    return result.stdout


def inspect(kind, identifier):
    return json.loads(docker([kind, "inspect", identifier]))[0]


class Fixture(F.Fixture):
    def __init__(self, root):
        self.live = False
        super().__init__(root, helpers=False)
        self.scope = uuid.uuid4().hex
        self.labels = {"codex.task": TASK, "codex.scope": self.scope}
        self.volume_names = {role: "ido-review-linux-" + self.scope + "-" + role for role in ("app-db", "identity-db")}
        self.helper_ids = {}
        self.lose_remove_ack = False
        self.original_read = self.C.read
        self.launcher_file = root / "service-start.sh"
        # Synthetic, isolated initialization only; no actual password or secret.
        self.launcher_file.write_bytes(b"#!/bin/bash\nset -eu\nexport POSTGRES_HOST_AUTH_METHOD=trust\nexec /usr/local/bin/docker-entrypoint.sh postgres -c listen_addresses=''\n")

    def configure(self):
        for name in self.volume_names.values():
            args = ["volume", "create"]
            for key, value in self.labels.items(): args += ["--label", key + "=" + value]
            docker([*args, name])
            if inspect("volume", name)["Labels"] != self.labels: raise AssertionError("VOLUME_OWNERSHIP")
        # Discover only the bind translation for our newly created local probe.
        args = ["container", "create", "--name", "ido-review-map-" + self.scope, "--network", "none"]
        for key, value in self.labels.items(): args += ["--label", key + "=" + value]
        args += ["--mount", "type=bind,source=" + str(self.launcher_file) + ",target=/candidate-start.sh,readonly",
                 "--mount", "type=volume,source=" + self.volume_names["app-db"] + ",target=/var/lib/postgresql/data",
                 "--entrypoint", "/bin/true", IMAGE]
        probe = docker(args).decode().strip()
        value = inspect("container", probe)
        if value["Config"]["Labels"] != self.labels or value["HostConfig"]["NetworkMode"] != "none":
            raise AssertionError("PROBE_OWNERSHIP")
        self.linux_launcher = next(m["Source"] for m in value["Mounts"] if m["Destination"] == "/candidate-start.sh")
        docker(["container", "rm", probe])
        if not self.linux_launcher.startswith("/"):
            mapped = Path(self.linux_launcher)
            if mapped.resolve() != self.launcher_file.resolve() or not mapped.drive:
                raise AssertionError("PROBE_NOT_OUR_LOCAL_FILE")
            # Validate Desktop's Linux bind alias with an owned, read-only probe;
            # never translate an unverified business-container mount or loosen D.
            candidate = "/run/desktop/mnt/host/" + mapped.drive[0].lower() + "/" + "/".join(mapped.parts[1:])
            args[args.index("ido-review-map-" + self.scope)] += "-linux"
            args[args.index("type=bind,source=" + str(self.launcher_file) + ",target=/candidate-start.sh,readonly")] = (
                "type=bind,source=" + candidate + ",target=/candidate-start.sh,readonly")
            args[args.index("/bin/true")] = "/bin/cat"
            alias = docker([*args, "/candidate-start.sh"]).decode().strip()
            value = inspect("container", alias)
            actual = next(m["Source"] for m in value["Mounts"] if m["Destination"] == "/candidate-start.sh")
            if actual != candidate or docker(["container", "start", "-a", alias]) != self.launcher_file.read_bytes():
                raise AssertionError("LINUX_BIND_ALIAS_UNVERIFIED")
            docker(["container", "rm", alias])
            self.linux_launcher = candidate
        owner_module = F.F.load("maintenance_owner")
        self.runtime.sources = {owner_module.SOURCE: Path(F.F.D.__file__).read_bytes()}
        original_module = self.runtime.entry.module
        def load_owner(name, raw, path):
            if name != "review_private_database_owner": return original_module(name, raw, path)
            import types
            value = types.ModuleType(name); value.__file__ = str(path)
            exec(compile(raw, str(path), "exec"), value.__dict__)  # noqa: S102 - exact source pin and single derivation verified above.
            return value
        self.runtime.entry.module = load_owner
        owner_module.configure(self.runtime)
        self.live = True
        self.C.ID = self.scope
        self.C.read = self.read
        for side in ("before", "after"):
            template = self.runtime.runtimes[side]["template"]
            for role in self.volume_names:
                template["compose"]["services"][role]["image"] = IMAGE
                template["volumes"][role] = {"name": self.volume_names[role], "labels": self.labels}
            folder = Path(self.plan["runtime"][side]["directory"])
            raw = self.C.canonical(template)
            manifest = {"newTemplateSha256": F.F.F.L.sha(raw)}
            self.runtime.runtimes[side]["manifest"] = manifest
            self.base.files[folder / "runtime/linux-runtime-template.json"] = raw
            self.base.files[folder / "ai-deployment-manifest.json"] = self.C.canonical(manifest)
            self.base.files[folder / "release" / self.scope / "service-start.sh"] = self.launcher_file.read_bytes()
            self.plan["runtime"][side].update(template_sha256=F.F.F.L.sha(raw), manifest_sha256=F.F.F.L.sha(self.C.canonical(manifest)))
        intent = {"operation": F.F.F.DB.digest(self.plan), "started": 1, "plan": self.plan}
        self.write("intent", intent)
        self.request.update(prior_plan=copy.deepcopy(self.plan), prior_intent_sha256=F.F.F.L.sha(self.C.canonical(intent)))
        self.inspector = F.F.I.Inspector(self.runtime, self.request, F.F.F.DB.digest(self.request), self.own,
                                        lambda value: value == self.request["tools_sha256"], "fixed-sql")
        self.inspector.owner = lambda intent: self.make_owner(self.inspector, intent)
        self.owner = self.make_owner(self.inspector, intent)

    def make_owner(self, inspector, intent):
        owner = F.F.I.Inspector.owner(inspector, intent)
        # Substitute the fixture's daemon-visible bind source, without changing
        # the production containment verifier or deriving from a business helper.
        for spec in owner.specs.values(): spec["launcher"] = self.linux_launcher
        return owner

    def bind_plan(self):
        super().bind_plan()
        if self.live:
            self.cleanup.inspector.owner = lambda intent: self.make_owner(self.cleanup.inspector, intent)

    def read(self, path, **kw):
        if path.as_posix() == self.linux_launcher: return self.launcher_file.read_bytes()
        return self.original_read(path, **kw)

    def inspect(self, kind, identifier):
        return inspect(kind, identifier) if self.live else super().inspect(kind, identifier)

    def docker(self, args, data=None, **kw):
        if not self.live: return super().docker(args, data, **kw)
        if args[:2] == ["container", "rm"]:
            if len(args) != 3 or args[2] not in self.helper_ids.values(): raise AssertionError("UNBOUND_DELETE")
            self.actions.append(copy.deepcopy(args))
            raw = docker(args, data, **kw)
            if self.lose_remove_ack: raise TimeoutError("SYNTHETIC_REMOVE_ACK_LOST")
            return raw
        if args[:4] != ["container", "ls", "-aq", "--no-trunc"]:
            raise AssertionError("CLEANUP_MUST_NOT_EXEC_STOP_START_OR_WRITE_SQL")
        return docker(args, data, **kw)

    def create_helper(self, role, *, original=True):
        spec = self.owner.specs[role]
        args = ["container", "create", "--name", spec["name"], "--interactive", "--network", "none",
                "--restart", "no", "--log-driver", "none", "--memory", "512m", "--pids-limit", "128",
                "--security-opt", "no-new-privileges"]
        for key, value in spec["containerLabels"].items(): args += ["--label", key + "=" + value]
        # Fixture ownership labels are inherited from the pinned volume scope;
        # container labels must remain exactly those required by the real owner.
        for value in spec["environment"]: args += ["--env", value]
        args += ["--mount", "type=volume,source=" + spec["volume"] + ",target=/var/lib/postgresql/data",
                 "--mount", "type=bind,source=" + self.linux_launcher + ",target=/candidate-start.sh,readonly",
                 "--entrypoint", "/bin/bash", IMAGE, "/candidate-start.sh", role]
        cid = docker(args).decode().strip(); self.helper_ids[role] = cid
        if original:
            self.write(self.owner.path(role, "create").stem, {"format": "ido-designer-database-create-v1", "spec": spec})
            self.write(self.owner.path(role, "binding").stem, {**spec, "containerId": cid})
        return cid

    def start(self, role, cid, *, original=True):
        if original:
            self.write(self.owner.path(role, "start").stem, {"format": "ido-designer-database-start-v1",
                "binding": {**self.owner.specs[role], "containerId": cid}})
        docker(["container", "start", cid])
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            result = subprocess.run(["docker", "exec", cid, "pg_isready", "-U", "postgres", "-d", "synthetic"], capture_output=True, check=False, timeout=5)
            if result.returncode == 0 and docker(["exec", cid, "cat", "/proc/1/comm"]).strip() == b"postgres": return
            if not inspect("container", cid)["State"]["Running"]: raise AssertionError("DATABASE_EXITED")
            time.sleep(.1)
        raise TimeoutError("DATABASE_NOT_READY")

    def sql(self, cid, sql):
        return docker(["exec", "-i", cid, "psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "synthetic"], sql.encode()).decode().strip()

    def peer(self):
        name = "ido-review-peer-" + self.scope
        args = ["container", "create", "--name", name, "--network", "none"]
        for key, value in self.labels.items(): args += ["--label", key + "=" + value]
        return docker([*args, "--mount", "type=volume,source=" + self.volume_names["app-db"] +
                       ",target=/var/lib/postgresql/data", "--entrypoint", "/bin/true", IMAGE]).decode().strip()

    def dispose(self):
        # Only the two explicit test scopes; never name-prefix or global prune.
        ids = set(docker(["container", "ls", "-aq", "--no-trunc", "--filter", "label=codex.scope=" + self.scope]).decode().split())
        ids.update(docker(["container", "ls", "-aq", "--no-trunc", "--filter", "label=io.ido.designer-maintenance=" + self.scope]).decode().split())
        for cid in ids:
            value = inspect("container", cid); labels = value["Config"]["Labels"]
            owned = labels.get("codex.scope") == self.scope and labels.get("codex.task") == TASK
            helper = labels.get("io.ido.designer-maintenance") == self.scope and cid in self.helper_ids.values()
            if not (owned or helper) or value["Image"] != IMAGE or value["HostConfig"]["NetworkMode"] != "none":
                raise AssertionError("TEARDOWN_OWNERSHIP_REFUSED")
            docker(["container", "rm", "--force", cid])
        existing = docker(["volume", "ls", "-q", "--filter", "label=codex.scope=" + self.scope]).decode().split()
        for name in existing:
            if name not in self.volume_names.values() or inspect("volume", name)["Labels"] != self.labels:
                raise AssertionError("TEARDOWN_VOLUME_REFUSED")
            if docker(["container", "ls", "-aq", "--filter", "volume=" + name]).strip():
                raise AssertionError("TEARDOWN_VOLUME_OCCUPIED")
            docker(["volume", "rm", name])


class DockerCleanup(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if os.environ.get("DOCKER_HOST"): raise RuntimeError("LOCAL_DOCKER_CONTEXT_REQUIRED")
        endpoint = docker(["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"])
        if not endpoint.startswith((b"npipe://", b"unix://")): raise RuntimeError("LOCAL_DOCKER_CONTEXT_REQUIRED")
        if docker(["info", "--format", "{{.OSType}}"]).strip() != b"linux": raise RuntimeError("LINUX_ENGINE_REQUIRED")
        if inspect("image", IMAGE)["Id"] != IMAGE: raise RuntimeError("PINNED_EXISTING_IMAGE_REQUIRED")

    def setUp(self):
        parent = (ROOT / ".tmp").resolve()
        temporary = tempfile.TemporaryDirectory(prefix="review-cleanup-linux-", dir=parent)
        root = Path(temporary.name).resolve()
        if root.parent != parent: raise AssertionError("FIXTURE_PATH_OUTSIDE_WORKSPACE")
        self.addCleanup(temporary.cleanup)
        self.f = Fixture(root)
        self.addCleanup(self.f.dispose)
        self.f.configure()

    def test_actual_release_preserves_committed_rows_and_restart_resolves_pending_transaction(self):
        f = self.f; app = f.create_helper("app-db"); identity = f.create_helper("identity-db")
        f.start("app-db", app)
        f.sql(app, "CREATE TABLE review_cleanup_probe(id int primary key, value text); INSERT INTO review_cleanup_probe VALUES(1,'committed');")
        process = subprocess.Popen(["docker", "exec", "-i", app, "psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "synthetic"],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        try:
            process.stdin.write("BEGIN; INSERT INTO review_cleanup_probe VALUES(2,'pending'); SELECT 'pending-ready';\n"); process.stdin.flush()
            lines = queue.Queue(); threading.Thread(target=lambda: lines.put(process.stdout.readline()), daemon=True).start()
            self.assertEqual(lines.get(timeout=10).strip(), "pending-ready")
            self.assertEqual(f.sql(app, "SELECT count(*) FROM review_cleanup_probe"), "1")
            docker(["container", "stop", "--time", "30", app])
            process.communicate(timeout=10)
        finally:
            if process.poll() is None:
                process.communicate("ROLLBACK;\n", timeout=10)
            process.stdin.close(); process.stdout.close(); process.stderr.close()
        self.assertEqual(inspect("container", app)["State"]["ExitCode"], 0)
        volumes = {name: inspect("volume", name) for name in f.volume_names.values()}
        original = {path: path.read_bytes() for path in f.folder.iterdir()}
        f.bind_plan(); result = f.execute()
        self.assertEqual(result["containersRemoved"], 2); self.assertFalse(result["databaseVerified"])
        self.assertEqual(f.actions, [["container", "rm", app], ["container", "rm", identity]])
        self.assertEqual(volumes, {name: inspect("volume", name) for name in f.volume_names.values()})
        # A separately created fixture reader exercises the retained volume.
        # This is test setup, NOT a production recovery/credential path.
        self.assertEqual(original, {path: path.read_bytes() for path in f.folder.iterdir()})
        restored = f.create_helper("app-db", original=False)
        f.start("app-db", restored, original=False)
        self.assertEqual(f.sql(restored, "BEGIN READ ONLY; SELECT json_agg(id ORDER BY id) FROM review_cleanup_probe; ROLLBACK;"), "[1]")
        self.assertFalse((f.folder / "databases-released.json").exists())

    def test_real_foreign_volume_peer_blocks_cleanup_before_claim(self):
        f = self.f; app = f.create_helper("app-db"); f.create_helper("identity-db")
        f.bind_plan(); peer = f.peer()
        with self.assertRaises(ValueError): f.execute()
        self.assertFalse(f.cleanup.folder.exists()); self.assertEqual(f.actions, [])
        self.assertEqual(inspect("container", app)["Id"], app)
        self.assertEqual(inspect("container", peer)["Id"], peer)

    def test_actual_remove_with_lost_ack_does_not_retry_or_touch_second_helper(self):
        f = self.f; app = f.create_helper("app-db"); identity = f.create_helper("identity-db")
        f.bind_plan(); f.lose_remove_ack = True
        with self.assertRaises(TimeoutError): f.execute()
        self.assertFalse(docker(["container", "ls", "-aq", "--no-trunc", "--filter", "id=" + app]).strip())
        self.assertEqual(inspect("container", identity)["Id"], identity)
        self.assertTrue((f.cleanup.folder / "app-db-remove-claim.json").exists())
        self.assertFalse((f.cleanup.folder / "complete.json").exists())
        with self.assertRaisesRegex(ValueError, "ALREADY_CLAIMED"): f.execute()
        self.assertEqual(f.actions, [["container", "rm", app]])
        for name in f.volume_names.values(): self.assertEqual(inspect("volume", name)["Labels"], f.labels)
