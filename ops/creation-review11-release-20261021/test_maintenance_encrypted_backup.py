"""Focused failure tests. No Docker, server or private runtime is accessed."""
import copy
import importlib.util
import json
from pathlib import Path
import sys
import time
import types
import unittest

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("review11_backup_tests", HERE / "maintenance-encrypted-backup.py")
B = importlib.util.module_from_spec(spec); sys.modules[spec.name] = B; spec.loader.exec_module(B)


class TestStore:
    def __init__(self): self.files, self.valid = {}, True
    def verify(self): return self.valid
    def write(self, name, data):
        assert name not in self.files
        self.files[name] = bytes(data)
    def read(self, name, limit):
        data = self.files[name]
        assert len(data) <= limit
        return data


class TestSealer:
    """Real authenticated encryption, synthetic wrapping key. Not systemd-creds."""
    def __init__(self): self.key = b"w" * 32
    def seal(self, key): return b"n" * 12 + B.AESGCM(self.key).encrypt(b"n" * 12, key, b"local-test-only")
    def recover(self, envelope): return B.AESGCM(self.key).decrypt(envelope[:12], envelope[12:], b"local-test-only")


class Owned:
    def __init__(self, boundary):
        self.boundary, self.lifecycle = boundary, "running"
        self.bindings = (("app-db", "a" * 64), ("identity-db", "b" * 64))
        self.signature = "f" * 64
        self.valid = True
    def source(self, role):
        return dict(containerId=dict(self.bindings)[role], image="sha256:" + ("c" if role == "app-db" else "d") * 64,
                    user="postgres", database="fixture", volume="fixture-" + role)
    def recheck(self): return self.valid


class FakeIO:
    def __init__(self): self.containers, self.calls, self.hook = {}, [], None
    def command(self, args, data=None, **kwargs):
        self.calls.append((list(args), data))
        if self.hook: self.hook(args, data)
        if args[:3] == ["inspect", "--type", "image"]:
            return B.canonical([{"Id": args[3], "Config": {"Labels": {}}}])
        if args[:3] == ["inspect", "--type", "container"]:
            return B.canonical([self.containers[args[3]]])
        if args[:3] == ["container", "ls", "-aq"]:
            if "--filter" not in args: return ("\n".join(self.containers)).encode()
            query = args[-1]
            if query.startswith("name="):
                selected = [k for k, v in self.containers.items() if "name=^" + v["Name"] + "$" == query]
            else: selected = [k for k in self.containers if query == "id=" + k]
            return ("\n".join(selected)).encode()
        if args[0] == "create":
            value = lambda key: args[args.index(key) + 1]
            labels = dict(args[i + 1].split("=", 1) for i, a in enumerate(args) if a == "--label")
            role = labels[B.LABEL + ".role"]
            identifier = ("e" if role == "app-db" else "f") * 64
            image_index = next(i for i, a in enumerate(args) if a.startswith("sha256:"))
            self.containers[identifier] = {"Id": identifier, "Name": "/" + value("--name"), "Image": args[image_index],
                "Config": {"Labels": labels, "Entrypoint": ["/usr/local/bin/docker-entrypoint.sh"], "Cmd": args[image_index + 1:],
                    "Env": [args[i+1] for i,a in enumerate(args) if a == "-e"], "OpenStdin": False, "Tty": False},
                "RestartCount": 0, "State": {"Running": False, "Paused": False, "Restarting": False, "Dead": False, "OOMKilled": False},
                "Mounts": [{"Destination": p, "Type": "tmpfs"} for p in B.TMPFS],
                "HostConfig": {"NetworkMode": "none", "PortBindings": {}, "PublishAllPorts": False,
                    "Binds": [], "Privileged": False, "ReadonlyRootfs": True, "RestartPolicy": {"Name": "no"},
                    "LogConfig": {"Type": "none"}, "Memory": 768 * 1024 * 1024, "PidsLimit": 128,
                    "SecurityOpt": ["no-new-privileges"], "Tmpfs": dict(B.TMPFS), "IpcMode": "private", "AutoRemove": False}}
            return identifier.encode()
        if args[0] == "start": self.containers[args[1]]["State"]["Running"] = True; return args[1].encode()
        if args[0] == "rm": del self.containers[args[2]]; return args[2].encode()
        if "/bin/readlink" in args: return b"/var/lib/postgresql/data\n/var/run/postgresql\n/tmp\n"
        if "/proc/self/mountinfo" in args:
            return b"10 1 0:1 / /var/lib/postgresql/data rw,nosuid,nodev - tmpfs tmpfs rw,size=524288k\n11 1 0:2 / /var/run/postgresql rw,nosuid,nodev - tmpfs tmpfs rw,size=16384k\n12 1 0:3 / /tmp rw,nosuid,nodev - tmpfs tmpfs rw,size=32768k\n"
        if "/bin/sh" in args: return b"ready"
        if "pg_restore" in args:
            assert data.startswith(b"PGDMP"); return b""
        raise AssertionError("UNEXPECTED_FAKE_COMMAND")


FINGERPRINT = dict(format="ido-review11-all-user-schemas-fingerprint-v1", schemaSha256="1" * 64,
    tables=2, rows=3, rowSha256="2" * 64, sequences=1, sequenceSha256="3" * 64,
    largeObjects=1, largeObjectSha256="4" * 64, databaseSettingsSha256="5" * 64)


class Harness(B.MaintenanceBackup):
    def _snapshot(self, source, role=None, with_dump=False):
        self._guard()
        result = copy.deepcopy(FINGERPRINT)
        if hasattr(self, "snapshot_hook"): result = self.snapshot_hook(source, role, with_dump, result)
        return result, b"PGDMP" + b"PRIVATE_FIXTURE_ROWS_ONLY_IN_MEMORY" * 4 if with_dump else None


def build(cls=Harness):
    context = B.BackupContext("1" * 32, "2" * 64, "lease-fixture", "window-fixture", "3" * 64, time.monotonic_ns() + 600_000_000_000)
    boundary = types.SimpleNamespace(runtime=types.SimpleNamespace(execution_id=context.execution_id,
        scope_sha256=context.scope_sha256, template_sha256="4" * 64, launcher_sha256="5" * 64))
    owned, io, store = Owned(boundary), FakeIO(), TestStore()
    actions, records, valid = [], [], {"value": True}
    def claim(action, meta):
        assert action not in actions
        assert len(actions) == len(records)
        actions.append(action)
        return {"freshDispatchClaim": True, "claimSha256": B.sha(B.canonical(meta))}
    def record(action, meta):
        records.append(action)
        return {"recordSha256": B.sha(B.canonical(meta))}
    backup = cls(boundary=boundary, owned=owned, context=context, expected_identities={r:
        {"systemIdentifier": "123", "databaseOid": "16384"} for r in B.ROLES}, folder=None,
        guard=lambda _: valid["value"], claim=claim, record=record, io=io, sealer=TestSealer(), store=store)
    backup.test_actions, backup.test_records, backup.test_valid = actions, records, valid
    return backup


class BackupTests(unittest.TestCase):
    def test_prestop_crypto_known_answer_and_key_roundtrip_are_actual(self):
        proof = B.preflight_backup_dependencies(lambda: True, sealer=TestSealer())
        self.assertTrue(proof["aesGcmKnownAnswerPassed"])
        self.assertTrue(proof["keyRoundTripVerified"])
        self.assertFalse(proof["hostKeySealerUsed"])
        class Broken:
            def seal(self, key): raise KeyboardInterrupt("PRIVATE")
        with self.assertRaises(B.BackupRefused) as caught:
            B.preflight_backup_dependencies(lambda: True, sealer=Broken())
        self.assertNotIn("PRIVATE", str(caught.exception))

    def refused(self, backup):
        with self.assertRaises(B.BackupRefused) as caught: backup.run()
        self.assertNotIn("PRIVATE", str(caught.exception))
        self.assertFalse("backup-complete" in backup.test_records)
        return caught.exception

    def test_two_encrypted_archives_and_exact_once_restore_cleanup(self):
        backup = build(); proof = backup.run()
        self.assertEqual(len(backup.test_actions), 12)
        self.assertEqual(backup.test_actions, ["backup-session", "backup-app-db",
            "restore-app-db-create", "restore-app-db-start", "restore-app-db-apply", "restore-app-db-remove",
            "backup-identity-db", "restore-identity-db-create", "restore-identity-db-start", "restore-identity-db-apply", "restore-identity-db-remove", "backup-complete"])
        self.assertFalse(backup.io.containers)
        self.assertFalse(proof["sourceVolumesReturned"])
        self.assertFalse(proof["rolloutReady"])
        self.assertFalse(proof["hostKeySealerUsed"])
        for name, raw in backup.store.files.items(): self.assertNotIn(b"PRIVATE_FIXTURE", raw)
        with self.assertRaises(B.BackupRefused): backup.run()
        self.assertEqual(len(backup.test_actions), 12)

    def test_ambiguous_claim_or_create_never_dispatches_followup_or_retry(self):
        for failure in (RuntimeError("PRIVATE"), KeyboardInterrupt("PRIVATE"), SystemExit("PRIVATE")):
            for location in ("claim", "create", "start", "apply", "remove"):
                with self.subTest(location=location, failure=type(failure).__name__):
                    backup = build()
                    if location == "claim": backup.claim = lambda *_: (_ for _ in ()).throw(failure)
                    else:
                        def hook(args, data):
                            op = "apply" if "pg_restore" in args else args[0]
                            if op == ("rm" if location == "remove" else location): raise failure
                        backup.io.hook = hook
                    self.refused(backup)
                    count = len(backup.io.calls)
                    with self.assertRaises(B.BackupRefused): backup.run()
                    self.assertEqual(count, len(backup.io.calls))
                    self.assertFalse(any(a[0] == "start" and "a" * 64 in a for a, _ in backup.io.calls))

    def test_window_or_guard_loss_at_each_mutating_command_refuses(self):
        for op in ("create", "start", "pg_restore", "rm"):
            backup = build()
            def hook(args, data):
                if op in args: backup.test_valid["value"] = False
            backup.io.hook = hook
            self.refused(backup)

    def test_expired_window_before_run_does_nothing(self):
        backup = build(); backup.clock_ns = lambda: backup.context.deadline_ns
        self.refused(backup); self.assertFalse(backup.test_actions); self.assertFalse(backup.io.calls)

    def test_persisted_key_or_archive_corruption_prevents_restore(self):
        for target in ("key.credential", "app-db.dump.aesgcm", "app-db.scope.json"):
            backup = build(); read = backup.store.read
            backup.store.read = lambda name, limit: (read(name, limit)[:-1] + b"x") if name == target else read(name, limit)
            self.refused(backup)
            self.assertFalse(any(a[0] == "create" for a, _ in backup.io.calls))

    def test_restore_fingerprint_mismatch_cannot_complete(self):
        backup = build()
        def change(source, role, with_dump, fp):
            if role is None: fp["rowSha256"] = "0" * 64
            return fp
        backup.snapshot_hook = change
        self.refused(backup)

    def test_source_changed_after_cleanup_and_late_second_role_refused(self):
        for late in (False, True):
            backup = build(); observed = {"app": 0}
            def change(source, role, with_dump, fp):
                if role == "app-db":
                    observed["app"] += 1
                    if observed["app"] >= (3 if late else 2): fp["schemaSha256"] = "0" * 64
                return fp
            backup.snapshot_hook = change
            self.refused(backup)

    def test_remove_success_with_leftover_name_is_not_cleanup(self):
        backup = build(); command = backup.io.command
        def keep(args, data=None, **kw):
            if args[0] == "rm": return args[2].encode()
            return command(args, data, **kw)
        backup.io.command = keep
        self.refused(backup)

    def test_restore_container_network_mount_root_or_image_drift_refused(self):
        for field in ("NetworkMode", "Binds", "ReadonlyRootfs", "Image", "Tmpfs"):
            backup = build(); original = backup.io.command
            def alter(args, data=None, **kw):
                out = original(args, data, **kw)
                if args[0] == "create":
                    target = backup.io.containers[out.decode()]
                    if field == "Image": target[field] = "sha256:" + "0" * 64
                    else: target["HostConfig"][field] = {"NetworkMode": "host", "Binds": ["/private:/data"],
                        "ReadonlyRootfs": False, "Tmpfs": {}}[field]
                return out
            backup.io.command = alter
            self.refused(backup)
            self.assertFalse(any(a[0] == "start" for a, _ in backup.io.calls))

    def test_created_tmpfs_not_mounted_yet_is_allowed_but_running_missing_is_refused(self):
        for running_missing in (False, True):
            backup = build(); original = backup.io.command
            def unset(args, data=None, **kw):
                if running_missing and "/proc/self/mountinfo" in args: return b""
                out = original(args, data, **kw)
                if args[0] == "create": backup.io.containers[out.decode()]["Mounts"] = []
                if args[0] == "start" and not running_missing:
                    backup.io.containers[args[1]]["Mounts"] = [{"Destination": p, "Type": "tmpfs"} for p in B.TMPFS]
                return out
            backup.io.command = unset
            if running_missing: self.refused(backup)
            else: self.assertEqual(backup.run()["status"], "backup-and-restore-verified")

    def test_actual_mount_namespace_type_flags_size_and_duplicates_fail_closed(self):
        for original_bytes, replacement in ((b"tmpfs tmpfs", b"ext4 /dev/test"), (b"nosuid,nodev", b"nosuid"),
                                            (b"size=524288k", b"size=524289k"), (b"rw,nosuid", b"ro,nosuid")):
            backup = build(); original = backup.io.command
            def corrupt(args, data=None, **kw):
                value = original(args, data, **kw)
                return value.replace(original_bytes, replacement) if "/proc/self/mountinfo" in args else value
            backup.io.command = corrupt
            self.refused(backup)
            self.assertFalse(any("pg_restore" in a for a, _ in backup.io.calls))

    def test_metadata_pins_cannot_be_swapped_after_authentication(self):
        for kind in ("source", "identity", "producer", "launcher", "owned-signature"):
            backup = build()
            if kind == "source": backup.sources["app-db"]["containerId"] = "0" * 64
            if kind == "identity": backup.identities["app-db"]["databaseOid"] = "999"
            if kind == "producer": backup.owned.boundary = types.SimpleNamespace(runtime=backup.boundary.runtime)
            if kind == "launcher": backup.boundary.runtime.launcher_sha256 = "0" * 64
            if kind == "owned-signature": backup.owned.signature = "0" * 64
            self.refused(backup); self.assertFalse(backup.io.calls)

    def test_record_failure_cannot_produce_success_receipt(self):
        for action in ("restore-app-db-create", "restore-app-db-remove", "backup-complete"):
            backup = build(); old = backup.record
            def fail(name, data):
                if name == action: raise RuntimeError("PRIVATE_RECORD")
                return old(name, data)
            backup.record = fail
            self.refused(backup)

    def test_fingerprint_includes_all_user_schemas_sequences_and_large_objects(self):
        backup = build(); queries = []
        class Snap:
            source = backup.sources["app-db"]
            def query(self, sql):
                queries.append(sql)
                if sql == B.RELATIONS_SQL: return json.dumps([["public", "one", "r"], ["audit_history", "two", "r"], ["audit_history", "seq", "S"]])
                if sql == B.LARGE_OBJECT_SQL: return json.dumps({"objects": 1, "pages": 1, "sha256": "a" * 64})
                if sql == B.DATABASE_SETTINGS_SQL: return json.dumps(["UTF8", "C", "C"])
                if "last_value" in sql: return json.dumps(["5", True])
                return json.dumps({"rows": 1, "sha256": "b" * 64})
        backup._dump = lambda *a, **kw: b"CREATE SCHEMA audit_history;\nCREATE TABLE audit_history.two(x int);\n"
        proof = backup._fingerprint(Snap(), "00000001-00000002-1")
        self.assertEqual(proof["tables"], 2); self.assertEqual(proof["sequences"], 1); self.assertEqual(proof["largeObjects"], 1)
        self.assertTrue(any('"audit_history"."two"' in q for q in queries))
        self.assertEqual(B.schema_digest(b"CREATE TABLE a(x int);\n"), B.sha(b"CREATE TABLE a(x int);\n"))

    def test_pg_dump_random_wrapper_normalized_but_schema_change_detected(self):
        make = lambda token, col: ("--\n-- PostgreSQL database dump\n--\n\\restrict " + token +
            "\n\nCREATE TABLE public.test(" + col + " int);\n\n-- PostgreSQL database dump complete\n--\n\\unrestrict " + token + "\n").encode()
        self.assertEqual(B.schema_digest(make("abc", "x")), B.schema_digest(make("xyz", "x")))
        self.assertNotEqual(B.schema_digest(make("abc", "x")), B.schema_digest(make("abc", "y")))


if __name__ == "__main__":
    unittest.main()
