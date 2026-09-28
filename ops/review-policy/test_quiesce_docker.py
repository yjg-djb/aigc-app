"""Real local PostgreSQL SIGINT and lost acknowledgment; host controls are fixtures."""
import copy
import queue
import subprocess
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

import test_cleanup_docker as D
import test_quiesce as Q


class Fixture(D.Fixture):
    def __init__(self, root):
        self.lose_signal_ack = False
        super().__init__(root)

    def bind_quiesce(self):
        self.own["cleanup"] = Q.F.M
        self.inspector = Q.F.F.I.Inspector(self.runtime, self.request, Q.F.F.F.DB.digest(self.request), self.own,
            lambda value: value == self.request["tools_sha256"], "fixed-sql")
        self.inspector.owner = lambda intent: self.make_owner(self.inspector, intent)
        with patch.object(Q.F.F.I, "ROOT", self.units_root): evidence = self.inspector.observe_helpers()["report"]
        self.plan_quiesce = {"format": "ido-review-policy-helper-quiesce-v1", "operation": "review-policy-quiesce-fixture",
            "tools_sha256": self.request["tools_sha256"], "window_seconds": 600, "exit_timeout_seconds": 30,
            "signal": "SIGINT", "inspection": copy.deepcopy(self.request), "evidence": evidence}
        self.plan_cleanup = self.plan_quiesce
        self.quiesce = Q.Q.quiesce_class(Q.F.M.Cleanup)(self.runtime, self.plan_quiesce, Q.F.F.F.DB.digest(self.plan_quiesce),
            self.own, lambda value: value == self.request["tools_sha256"], "fixed-sql")
        self.quiesce.inspector.owner = lambda intent: self.make_owner(self.quiesce.inspector, intent)

    def docker(self, args, data=None, **kw):
        if self.live and args[:1] == ["exec"]:
            if len(args) != 4 or args[2:] != ["/bin/cat", "/proc/1/comm"] or args[1] not in self.helper_ids.values():
                raise AssertionError("QUIESCE_EXEC_NOT_FIXED_PID_READ")
            return D.docker(args, data, **kw)
        if self.live and args[:3] == ["container", "kill", "--signal=SIGINT"]:
            if len(args) != 4 or args[3] not in self.helper_ids.values(): raise AssertionError("UNBOUND_SIGNAL")
            self.actions.append(copy.deepcopy(args)); raw = D.docker(args, data, **kw)
            if self.lose_signal_ack: raise TimeoutError("SYNTHETIC_SIGNAL_ACK_LOST")
            return raw
        return super().docker(args, data, **kw)

    def execute_quiesce(self):
        with patch.object(Q.F.F.I, "ROOT", self.units_root): return self.quiesce.apply()


class DockerQuiesce(unittest.TestCase):
    @classmethod
    def setUpClass(cls): D.DockerCleanup.setUpClass()

    def setUp(self):
        parent = (D.ROOT / ".tmp").resolve()
        temporary = tempfile.TemporaryDirectory(prefix="review-quiesce-linux-", dir=parent)
        root = Path(temporary.name).resolve()
        if root.parent != parent: raise AssertionError("FIXTURE_PATH_OUTSIDE_WORKSPACE")
        self.addCleanup(temporary.cleanup)
        self.f = Fixture(root); self.addCleanup(self.f.dispose); self.f.configure()

    def test_actual_sigint_preserves_volume_and_committed_rows_then_separate_cleanup(self):
        f = self.f; app = f.create_helper("app-db"); identity = f.create_helper("identity-db")
        f.start("app-db", app)
        f.sql(app, "CREATE TABLE quiesce_probe(id int primary key); INSERT INTO quiesce_probe VALUES(1);")
        process = subprocess.Popen(["docker", "exec", "-i", app, "psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "synthetic"],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        try:
            process.stdin.write("BEGIN; INSERT INTO quiesce_probe VALUES(2); SELECT 'pending-ready';\n"); process.stdin.flush()
            lines = queue.Queue(); threading.Thread(target=lambda: lines.put(process.stdout.readline()), daemon=True).start()
            self.assertEqual(lines.get(timeout=10).strip(), "pending-ready")
            f.bind_quiesce()
            original = {p: p.read_bytes() for p in f.folder.iterdir()}
            volumes = {v: D.inspect("volume", v) for v in f.volume_names.values()}
            result = f.execute_quiesce(); process.communicate(timeout=10)
        finally:
            if process.poll() is None: process.communicate("ROLLBACK;\n", timeout=10)
            process.stdin.close(); process.stdout.close(); process.stderr.close()
        self.assertEqual(f.actions, [["container", "kill", "--signal=SIGINT", app]])
        self.assertEqual(result["containersSignaled"], 1); self.assertEqual(result["containersRemoved"], 0)
        self.assertEqual(D.inspect("container", app)["State"]["ExitCode"], 0)
        self.assertEqual(D.inspect("container", identity)["State"]["Status"], "created")
        self.assertEqual(volumes, {v: D.inspect("volume", v) for v in f.volume_names.values()})
        self.assertEqual(original, {p: p.read_bytes() for p in f.folder.iterdir()})
        self.assertFalse(result["databaseVerified"]); self.assertFalse(result["resumeAuthorized"])
        # A fresh, separately bound cleanup plan follows; quiesce does not call it.
        f.bind_plan(); f.execute()
        self.assertEqual(f.actions[1:], [["container", "rm", app], ["container", "rm", identity]])
        reader = f.create_helper("app-db", original=False); f.start("app-db", reader, original=False)
        self.assertEqual(f.sql(reader, "BEGIN READ ONLY; SELECT json_agg(id ORDER BY id) FROM quiesce_probe; ROLLBACK;"), "[1]")
        self.assertFalse((f.folder / "databases-released.json").exists())

    def test_actual_signal_ack_loss_is_not_replayed_and_second_helper_keeps_running(self):
        f = self.f; app = f.create_helper("app-db"); identity = f.create_helper("identity-db")
        f.start("app-db", app); f.start("identity-db", identity); f.bind_quiesce()
        f.lose_signal_ack = True
        with self.assertRaises(TimeoutError): f.execute_quiesce()
        self.assertTrue((f.quiesce.folder / "app-db-signal-claim.json").exists())
        self.assertFalse((f.quiesce.folder / "complete.json").exists())
        self.assertTrue(D.inspect("container", identity)["State"]["Running"])
        with self.assertRaisesRegex(ValueError, "ALREADY_CLAIMED"): f.execute_quiesce()
        self.assertEqual(f.actions, [["container", "kill", "--signal=SIGINT", app]])
        for volume in f.volume_names.values(): self.assertEqual(D.inspect("volume", volume)["Labels"], f.labels)
