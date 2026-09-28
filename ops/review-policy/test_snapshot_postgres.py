"""Fingerprint integration on one held MVCC transaction; no real backup claim."""
import importlib.util
import json
import queue
import subprocess
import threading
import unittest
from pathlib import Path
from uuid import uuid4

spec = importlib.util.spec_from_file_location("snapshot", Path(__file__).with_name("snapshot.py"))
M = importlib.util.module_from_spec(spec); spec.loader.exec_module(M)
CONTAINER = "ido-review-policy-test-20260927"


class HeldSnapshot:
    # Portable Windows test transport. Production uses the existing Linux
    # backup-rehearsal.Snapshot and its exported snapshot for encrypted pg_dump.
    def __init__(self, name):
        self.process = subprocess.Popen(["docker", "exec", "-i", CONTAINER, "psql", "-X", "-qAt", "-v",
            "ON_ERROR_STOP=1", "-U", "postgres", "-d", name], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL)
        self.lines = queue.Queue()
        def read():
            for line in iter(self.process.stdout.readline, b""): self.lines.put(line)
            self.lines.put(b"")
        self.reader = threading.Thread(target=read, daemon=True); self.reader.start()
    def __enter__(self):
        self.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL statement_timeout='5s'; SELECT 1;")
        return self
    def query(self, sql):
        self.process.stdin.write((sql + "\n").encode()); self.process.stdin.flush()
        line = self.lines.get(timeout=15)
        if not line or len(line) > 2 * 1024 * 1024: raise ValueError("TEST_SNAPSHOT_FAILED")
        return line.decode().strip()
    def __exit__(self, *_args):
        self.process.stdin.close()
        try: self.process.wait(timeout=8)
        except subprocess.TimeoutExpired:
            self.process.kill(); self.process.wait(timeout=8)
        self.reader.join(timeout=2); self.process.stdout.close()


class SnapshotPostgres(unittest.TestCase):
    def setUp(self):
        value = json.loads(subprocess.run(["docker", "inspect", CONTAINER], capture_output=True, check=True, timeout=10).stdout)[0]
        self.assertEqual(value["Config"]["Labels"].get("codex.task"), "review-database-adapter-20260928")
        self.assertEqual(value["HostConfig"]["NetworkMode"], "none")
        self.name = "review_snapshot_" + uuid4().hex
        self.sql("CREATE DATABASE " + self.name, "postgres")
        self.addCleanup(lambda: self.sql("DROP DATABASE " + self.name, "postgres"))
        self.sql("""CREATE SCHEMA ai_operations; CREATE SCHEMA designer_generation;
CREATE SCHEMA company_asset_lifecycle;
CREATE TABLE public.jobs(id int); INSERT INTO public.jobs VALUES(1);
CREATE TABLE ai_operations.calls(id int); INSERT INTO ai_operations.calls VALUES(2);
CREATE TABLE designer_generation.intents(id int); INSERT INTO designer_generation.intents VALUES(3);
CREATE TABLE company_asset_lifecycle.assets(id int); INSERT INTO company_asset_lifecycle.assets VALUES(4);""")
    def sql(self, sql, name=None):
        return subprocess.run(["docker", "exec", "-i", CONTAINER, "psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1",
            "-U", "postgres", "-d", name or self.name], input=sql.encode(), capture_output=True, check=True, timeout=15).stdout
    def fingerprint(self):
        with HeldSnapshot(self.name) as snapshot: return M.fingerprint(snapshot)

    def test_new_business_schemas_are_included_in_real_row_hashes(self):
        before = self.fingerprint()
        self.assertEqual(before["tables"], 4); self.assertEqual(before["rows"], 4)
        for table in ("designer_generation.intents", "company_asset_lifecycle.assets"):
            self.sql("UPDATE " + table + " SET id=id+10")
            after = self.fingerprint()
            self.assertNotEqual(after["sha256"], before["sha256"])
            before = after
        self.sql("CREATE SCHEMA future_business; CREATE TABLE future_business.new_table(id int)")
        self.assertEqual(self.fingerprint()["tables"], 5)

    def test_fingerprint_keeps_the_same_read_only_snapshot_during_concurrent_commit(self):
        with HeldSnapshot(self.name) as snapshot:
            self.assertEqual(snapshot.query("SHOW transaction_read_only;"), "on")
            before = M.fingerprint(snapshot)
            self.sql("INSERT INTO designer_generation.intents VALUES(99)")
            self.assertEqual(M.fingerprint(snapshot), before)
        self.assertEqual(self.fingerprint()["rows"], before["rows"] + 1)

    def test_copy_with_missing_intent_table_cannot_match_source(self):
        before = self.fingerprint()
        self.sql("DROP TABLE designer_generation.intents")
        after = self.fingerprint()
        self.assertEqual(after["tables"], 3)
        self.assertNotEqual(before["sha256"], after["sha256"])
