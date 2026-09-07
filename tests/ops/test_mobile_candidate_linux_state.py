"""Actual Linux journal/process checks plus isolated Docker-recovery fault contracts."""
import copy
import importlib.util
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]


def module(path, name):
    spec = importlib.util.spec_from_file_location(name, ROOT / path)
    value = importlib.util.module_from_spec(spec); spec.loader.exec_module(value)
    return value


REC = module("ops/mobile-candidate/linux-recovery.py", "recovery_under_test")
S = REC.STATE
DT = module("tests/ops/test_mobile_candidate_linux_supervisor.py", "supervisor_test_fixtures")
ID, PIN = "a" * 32, "b" * 64
DIRECTORY = Path("/var/lib/ido-mobile-candidate-v1")


class MemoryJournal(S.Journal):
    """Contract fixture only; actual filesystem/lock durability is tested separately."""
    def __init__(self):
        self.id, self.pin, self._state = ID, PIN, None
        self.prepare()
    def recheck(self): pass
    @property
    def snapshot(self): return copy.deepcopy(self._state)
    def _save(self, value): self._state = S.validate(value, self.id, self.pin)
    def close(self): pass


class StateSchemaContracts(unittest.TestCase):
    def test_prepared_snapshot_cannot_be_mutated_by_caller(self):
        journal = MemoryJournal(); value = journal.snapshot; value["status"] = "ready"
        self.assertEqual(journal.snapshot["status"], "prepared")

    def test_intent_acknowledgement_and_volume_retention(self):
        journal = MemoryJournal(); journal.begin("volume", "app-db")
        with self.assertRaises(S.StateError): journal.status("stopped")
        journal.acknowledge("volume", "app-db", S.name(ID, "app-db")); journal.status("stopped")
        self.assertEqual(journal.snapshot["revision"], 4)
        with self.assertRaisesRegex(S.StateError, "VOLUME_REMOVAL_FORBIDDEN"): journal.forget("volume", "app-db", S.name(ID, "app-db"))

    def test_new_intent_cannot_overwrite_pending_or_existing(self):
        journal = MemoryJournal(); journal.begin("network", "edge")
        with self.assertRaises(S.StateError): journal.begin("container", "edge")
        with self.assertRaises(S.StateError): journal.acknowledge("network", "backend", "c" * 64)
        journal.acknowledge("network", "edge", "c" * 64)
        with self.assertRaises(S.StateError): journal.begin("network", "edge")
        with self.assertRaises(S.StateError): journal.forget("network", "edge", "d" * 64)

    def test_pending_absence_requires_the_exact_operation(self):
        journal = MemoryJournal(); journal.begin("container", "edge")
        with self.assertRaises(S.StateError): journal.absent_pending("container", "api")
        journal.absent_pending("container", "edge"); journal.status("stopped")

    def test_unknown_fields_secrets_wrong_bindings_and_boolean_revision_rejected(self):
        value = MemoryJournal().snapshot
        for bad in ({**value, "secret": "PRIVATE_SENTINEL"}, {**value, "revision": True}, {**value, "revision": 0},
                    {**value, "authoritySha256": "c" * 64}, {**value, "executionId": "c" * 32},
                    {**value, "runtimeTemplateSha256": "c" * 64}, {**value, "status": "ready"}):
            with self.assertRaises(S.StateError) as raised: S.validate(bad, ID, PIN)
            self.assertNotIn("PRIVATE_SENTINEL", str(raised.exception))

    def test_unknown_role_invalid_id_duplicate_ids_and_wrong_volume_rejected(self):
        for resources in ({"container": {"foreign": "c" * 64}}, {"container": {"edge": "bad"}},
                          {"container": {"edge": "c" * 64, "api": "c" * 64}}, {"volume": {"app-db": "wrong"}}):
            value = MemoryJournal().snapshot; value["status"] = "starting"; value["resources"].update(resources)
            with self.assertRaises(S.StateError): S.validate(value, ID, PIN)

    def test_default_cli_is_preview_without_file_access(self):
        with mock.patch.object(S.os, "open", side_effect=AssertionError("file access")), mock.patch("builtins.print"):
            self.assertEqual(S.main([]), 0)
            self.assertEqual(REC.main([]), 0)


@unittest.skipUnless(sys.platform == "linux" and os.environ.get("IDO_STATE_TMPFS_TEST") == "1", "private Linux /var/lib namespace required")
class LinuxJournalContracts(unittest.TestCase):
    def setUp(self):
        self.assertFalse(DIRECTORY.exists()); DIRECTORY.mkdir(mode=0o700)
        self.journals = []
    def tearDown(self):
        for journal in self.journals: journal.close()
        # Only the exact fixture directory under this test's private tmpfs.
        if DIRECTORY.is_symlink(): DIRECTORY.unlink()
        elif DIRECTORY.exists(): shutil.rmtree(DIRECTORY)
        renamed = DIRECTORY.with_name(DIRECTORY.name + "-old")
        if renamed.exists(): shutil.rmtree(renamed)
    def open(self):
        journal = S.Journal(ID, PIN); self.journals.append(journal); return journal
    def write(self, raw, mode=0o600):
        path = DIRECTORY / "state.json"; path.write_bytes(raw); path.chmod(mode); return path

    def test_actual_checkpoint_reopen_exact_bytes_and_mode(self):
        journal = self.open(); journal.prepare(); journal.begin("network", "edge"); journal.acknowledge("network", "edge", "c" * 64)
        expected = journal.snapshot; journal.close(); reopened = self.open()
        self.assertEqual(reopened.snapshot, expected)
        self.assertEqual((DIRECTORY / "state.json").read_bytes(), S.RUNTIME.canonical(expected) + b"\n")
        self.assertEqual(stat.S_IMODE((DIRECTORY / "state.json").stat().st_mode), 0o600)
        self.assertEqual(stat.S_IMODE((DIRECTORY / "owner.lock").stat().st_mode), 0o600)

    def test_second_owner_refused_until_first_descriptor_closed(self):
        first = self.open(); first.prepare()
        with self.assertRaisesRegex(S.StateError, "OWNER_BUSY"): self.open()
        first.close(); self.assertEqual(self.open().snapshot["status"], "prepared")

    def test_killed_process_releases_lock_and_retains_unacknowledged_intent(self):
        source = str(ROOT / "ops/mobile-candidate/linux-state.py")
        code = "import importlib.util,time; s=importlib.util.spec_from_file_location('state'," + repr(source) + ");m=importlib.util.module_from_spec(s);s.loader.exec_module(m);j=m.Journal('a'*32,'b'*64);j.prepare();j.begin('network','edge');print('LOCKED',flush=True);time.sleep(30)"
        child = subprocess.Popen([sys.executable, "-I", "-B", "-c", code], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        try:
            import selectors
            with selectors.DefaultSelector() as selector:
                selector.register(child.stdout, selectors.EVENT_READ)
                self.assertTrue(selector.select(3)); self.assertEqual(child.stdout.readline(), b"LOCKED\n")
            with self.assertRaisesRegex(S.StateError, "OWNER_BUSY"): self.open()
            child.kill(); child.wait(timeout=3)
            self.assertEqual(self.open().snapshot["pending"], {"kind": "network", "role": "edge"})
        finally:
            if child.poll() is None: child.kill(); child.wait(timeout=3)
            child.stdout.close(); child.stderr.close()

    def test_directory_and_lock_replacement_are_detected(self):
        journal = self.open(); journal.prepare()
        (DIRECTORY / "owner.lock").rename(DIRECTORY / "old.lock")
        (DIRECTORY / "owner.lock").touch(mode=0o600)
        with self.assertRaisesRegex(S.StateError, "LOCK_CHANGED"): journal.snapshot
        journal.close()
        journal = self.open()
        DIRECTORY.rename(DIRECTORY.with_name(DIRECTORY.name + "-old")); DIRECTORY.mkdir(mode=0o700)
        with self.assertRaisesRegex(S.StateError, "DIRECTORY_CHANGED"): journal.recheck()

    def test_state_replacement_refused_without_overwrite(self):
        journal = self.open(); journal.prepare()
        replacement = DIRECTORY / "replacement"; replacement.write_bytes((DIRECTORY / "state.json").read_bytes()); replacement.chmod(0o600)
        replacement.replace(DIRECTORY / "state.json")
        original = (DIRECTORY / "state.json").read_bytes()
        with self.assertRaisesRegex(S.StateError, "FILE_REPLACED"): journal.status("starting")
        self.assertEqual((DIRECTORY / "state.json").read_bytes(), original)

    def test_links_fifo_unsafe_modes_and_oversize_refused(self):
        raw = S.RUNTIME.canonical(MemoryJournal().snapshot)
        path = self.write(raw, 0o644)
        with self.assertRaises(S.StateError): self.open()
        path.unlink(); path.symlink_to("/etc/passwd")
        with self.assertRaises(S.StateError): self.open()
        path.unlink(); os.mkfifo(path, 0o600)
        with self.assertRaises(S.StateError): self.open()
        path.unlink(); self.write(b"x" * (S.LIMIT + 1))
        with self.assertRaises(S.StateError): self.open()
        path.unlink(); path = self.write(raw); os.link(path, DIRECTORY / "hardlink")
        with self.assertRaises(S.StateError): self.open()

    def test_directory_and_file_foreign_owner_refused(self):
        raw = S.RUNTIME.canonical(MemoryJournal().snapshot); path = self.write(raw)
        os.chown(path, 65534, -1)
        with self.assertRaises(S.StateError): self.open()
        os.chown(path, 0, -1); DIRECTORY.chmod(0o755)
        with self.assertRaises(S.StateError): self.open()
        DIRECTORY.chmod(0o700); os.chown(DIRECTORY, 65534, -1)
        with self.assertRaises(S.StateError): self.open()
        os.chown(DIRECTORY, 0, -1)

    def test_truncated_duplicate_and_wrong_binding_state_refused(self):
        for raw in (b'{"format":', b'{"format":"x","format":"y"}', b"{}", S.RUNTIME.canonical({**MemoryJournal().snapshot, "authoritySha256": "c" * 64})):
            self.write(raw)
            with self.assertRaises(S.StateError): self.open()

    def test_short_writes_and_file_then_directory_fsync(self):
        journal = self.open(); original_write, original_sync = os.write, os.fsync; syncs = []
        def sync(handle): syncs.append(stat.S_ISDIR(os.fstat(handle).st_mode)); return original_sync(handle)
        with mock.patch.object(S.os, "write", side_effect=lambda handle, raw: original_write(handle, raw[:7])), mock.patch.object(S.os, "fsync", side_effect=sync):
            journal.prepare()
        self.assertEqual(syncs, [False, True]); self.assertEqual(journal.snapshot["revision"], 1)

    def test_sync_failure_keeps_checkpoint_valid_and_handle_poisoned(self):
        for directory_failure in (False, True):
            journal = self.open()
            if journal.snapshot is None: journal.prepare()
            before = journal.snapshot; original_sync = os.fsync
            def sync(handle):
                if stat.S_ISDIR(os.fstat(handle).st_mode) == directory_failure: raise OSError("synthetic disk failure")
                return original_sync(handle)
            with mock.patch.object(S.os, "fsync", side_effect=sync), self.assertRaisesRegex(S.StateError, "WRITE_FAILED"):
                journal.status("starting")
            with self.assertRaisesRegex(S.StateError, "HANDLE_UNAVAILABLE"): journal.snapshot
            journal.recheck()  # Lock identity still authorizes stopping known resources.
            journal.close(); reopened = self.open()
            self.assertIn(reopened.snapshot["revision"], (before["revision"], before["revision"] + 1)); reopened.close()
            self.assertFalse(list(DIRECTORY.glob(".state-*.tmp")))

    def test_exclusive_temp_collision_does_not_remove_existing_file(self):
        journal = self.open(); journal.prepare(); path = DIRECTORY / (".state-" + "f" * 32 + ".tmp")
        path.write_bytes(b"preexisting"); path.chmod(0o600)
        with mock.patch.object(S.secrets, "token_hex", return_value="f" * 32), self.assertRaises(S.StateError): journal.status("starting")
        self.assertEqual(path.read_bytes(), b"preexisting")


class RecoveryEngine(DT.FaultEngine):
    def __call__(self, args, timeout=30):
        if args[1] == "ls":
            self.calls.append(args); kind = args[0]; key = "Names" if kind == "container" else "Name"
            return b"\n".join(json.dumps({key: row["Name"].lstrip("/"), **({"ID": row["Id"]} if kind != "volume" else {})}).encode()
                              for row in getattr(self, kind + "s").values())
        return super().__call__(args, timeout)


class RecoveryContracts(unittest.TestCase):
    def setUp(self):
        self.data = json.loads((ROOT / "tests/fixtures/mobile-candidate-docker-inspect.json").read_text())
        self.engine = RecoveryEngine(self.data); self.journal = MemoryJournal()
        for kind, rows in (("network", self.data["networks"]), ("volume", self.data["volumes"]), ("container", self.data["containers"])):
            for role, row in rows.items():
                self.journal.begin(kind, role); self.journal.acknowledge(kind, role, row["Name"] if kind == "volume" else row["Id"])
        self.journal.status("ready")
    def recover(self): return REC.Recovery(self.journal, command=self.engine).run()

    def test_fresh_owner_stops_ingress_first_and_retains_two_volumes(self):
        result = self.recover(); self.assertTrue(result["stopConfirmed"])
        self.assertEqual([row["role"] for row in result["events"] if row["event"] == "container-stopped"], list(REC.STOP_ORDER))
        self.assertFalse(self.engine.containers); self.assertFalse(self.engine.networks); self.assertEqual(len(self.engine.volumes), 2)
        self.assertEqual(self.journal.snapshot["status"], "stopped")
        self.assertFalse(any(args[:2] == ["volume", "rm"] for args in self.engine.calls))

    def test_pending_create_after_engine_success_is_reconciled(self):
        edge = self.data["containers"]["edge"]["Id"]
        self.journal.forget("container", "edge", edge); self.journal.begin("container", "edge")
        result = self.recover(); self.assertTrue(result["stopConfirmed"])
        self.assertIn({"event": "pending-create-identity-confirmed", "kind": "container", "role": "edge"}, result["events"])

    def test_pending_create_before_engine_call_is_confirmed_absent(self):
        edge = self.data["containers"]["edge"]["Id"]
        self.engine(["container", "rm", edge]); self.journal.forget("container", "edge", edge); self.journal.begin("container", "edge")
        self.assertTrue(self.recover()["stopConfirmed"])

    def test_lost_remove_acknowledgement_is_reconciled(self):
        self.engine(["container", "rm", self.data["containers"]["edge"]["Id"]])
        self.assertTrue(self.recover()["stopConfirmed"])

    def test_renamed_recorded_container_is_not_forgotten_or_stopped(self):
        edge = self.data["containers"]["edge"]["Id"]; self.engine.containers[edge]["Name"] = "/foreign-renamed"
        result = self.recover(); self.assertFalse(result["stopConfirmed"])
        self.assertEqual(self.journal.snapshot["resources"]["container"]["edge"], edge)
        self.assertFalse(any(args[1] in ("stop", "rm") and args[-1] == edge for args in self.engine.calls))

    def test_foreign_owner_not_adopted(self):
        edge = self.data["containers"]["edge"]["Id"]
        self.engine.containers[edge]["Config"]["Labels"]["io.ido.mobile-candidate-deployment"] = "f" * 32
        self.assertFalse(self.recover()["stopConfirmed"])
        self.assertFalse(any(args[1] in ("stop", "rm") and args[-1] == edge for args in self.engine.calls))

    def test_same_name_with_new_container_id_is_not_adopted(self):
        edge = self.data["containers"]["edge"]["Id"]; replacement = "f" * 64
        item = self.engine.containers.pop(edge); item["Id"] = replacement; self.engine.containers[replacement] = item
        self.assertFalse(self.recover()["stopConfirmed"])
        self.assertEqual(self.journal.snapshot["resources"]["container"]["edge"], edge)
        self.assertFalse(any(args[1] in ("stop", "rm") and args[-1] in (edge, replacement) for args in self.engine.calls))

    def test_pending_foreign_container_never_acknowledged_or_stopped(self):
        edge = self.data["containers"]["edge"]["Id"]
        self.journal.forget("container", "edge", edge); self.journal.begin("container", "edge")
        self.engine.containers[edge]["Config"]["Labels"]["io.ido.mobile-candidate-deployment"] = "f" * 32
        self.assertFalse(self.recover()["stopConfirmed"])
        self.assertEqual(self.journal.snapshot["pending"], {"kind": "container", "role": "edge"})
        self.assertFalse(any(args[1] in ("stop", "rm") and args[-1] == edge for args in self.engine.calls))

    def test_pending_created_volume_is_retained_without_adopting_other_volume(self):
        self.journal = MemoryJournal(); self.journal.begin("volume", "app-db")
        self.engine.containers.clear(); self.engine.networks.clear()
        self.assertTrue(self.recover()["stopConfirmed"])
        self.assertEqual(self.journal.snapshot["resources"]["volume"], {"app-db": self.data["volumes"]["app-db"]["Name"]})
        self.assertEqual(len(self.engine.volumes), 2)
        self.assertFalse(any(args[1] in ("create", "rm") for args in self.engine.calls))

    def test_missing_persistent_volume_never_recreated(self):
        del self.engine.volumes[self.data["volumes"]["app-db"]["Name"]]
        result = self.recover(); self.assertFalse(result["stopConfirmed"]); self.assertIn("volume-app-db", result["errors"])
        self.assertFalse(self.engine.containers); self.assertFalse(any(args[1] == "create" for args in self.engine.calls))

    def test_stop_error_keeps_journal_and_continues_remaining_roles(self):
        self.engine.fail_role = "api"; result = self.recover(); self.assertFalse(result["stopConfirmed"])
        self.assertEqual(set(self.journal.snapshot["resources"]["container"]), {"api"})
        self.engine.fail_role = None; self.assertTrue(self.recover()["stopConfirmed"])

    def test_journal_lock_failure_prevents_docker_mutations(self):
        with mock.patch.object(self.journal, "recheck", side_effect=S.StateError("STATE_LOCK_CHANGED")):
            result = self.recover()
        self.assertFalse(result["stopConfirmed"]); self.assertFalse(self.engine.calls)


class SupervisionJournalContracts(unittest.TestCase):
    def setUp(self):
        fixture = DT.LifecycleFaultContracts(); fixture.setUp()
        self.fixture, self.session = fixture, fixture.session
        self.journal = MemoryJournal(); self.session.journal = self.journal

    def test_create_intent_is_visible_before_engine_and_id_after(self):
        candidate = S.name(ID, "edge")
        def command(args, timeout):
            self.assertEqual(self.journal.snapshot["pending"], {"kind": "container", "role": "edge"})
            return ("c" * 64 + "\n").encode()
        self.session._command = command
        self.session._call(["container", "create", "--name", candidate])
        self.assertEqual(self.journal.snapshot["resources"]["container"], {"edge": "c" * 64})

    def test_intent_write_failure_prevents_engine_call(self):
        with mock.patch.object(self.journal, "begin", side_effect=S.StateError("STATE_WRITE_FAILED")), mock.patch.object(self.session, "_command") as command:
            with self.assertRaises(S.StateError): self.session._call(["network", "create", S.name(ID, "edge")])
            command.assert_not_called()

    def test_acknowledgement_failure_retains_in_memory_id_for_stop(self):
        with mock.patch.object(self.journal, "acknowledge", side_effect=S.StateError("STATE_WRITE_FAILED")), mock.patch.object(self.session, "_command", return_value=("c" * 64 + "\n").encode()):
            with self.assertRaises(S.StateError): self.session._call(["network", "create", S.name(ID, "edge")])
        self.assertEqual(self.session._pending_networks, {"c" * 64: S.name(ID, "edge")})
        self.assertTrue(self.session.report["creationOutcomeUnknown"])


if __name__ == "__main__": unittest.main()
