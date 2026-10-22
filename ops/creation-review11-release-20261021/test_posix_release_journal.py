"""Real Linux file/flock/fsync and process tests. No host service/database access."""

from dataclasses import asdict, replace
import json
import multiprocessing
import os
from pathlib import Path
import stat
import tempfile
import unittest
from unittest.mock import patch

import posix_release_journal as journal


def binding():
    return journal.Binding("deployment-test-001", "execution-test-001", "lease-test-001",
                           "window-test-001", "stop-claim-test-001", "a" * 64)


def child_open(root, values, pipe):
    try:
        with journal.ReleaseJournal(root, journal.Binding(**values)) as item:
            pipe.send({"code": "OPENED", "state": item.read_state()})
    except journal.JournalError as error:
        pipe.send({"code": error.args[0]})
    finally:
        pipe.close()


def child_crash_claim(root, values, partial):
    with journal.ReleaseJournal(root, journal.Binding(**values)) as item:
        item.persist_intent()
        if partial:
            original_write = os.write
            def crash_write(fd, raw):
                original_write(fd, raw[:len(raw) // 2])
                os._exit(74)
            journal.os.write = crash_write
        else:
            journal.os.fsync = lambda _fd: os._exit(73)
        item.consume_stop_claim()
    os._exit(75)


class PosixJournalTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="review11-journal-test-", dir="/var/lib")
        self.base = Path(self.temporary.name)
        self.root = self.base / "deployment"
        self.root.mkdir(mode=0o700)
        self.handles = []

    def tearDown(self):
        for item in self.handles:
            item.close()
        self.temporary.cleanup()

    def open(self, **kwargs):
        item = journal.ReleaseJournal(str(self.root), binding(), **kwargs)
        self.handles.append(item)
        return item

    def assert_code(self, expected, fn):
        with self.assertRaises(journal.JournalError) as caught:
            fn()
        self.assertEqual(caught.exception.args, (expected,))

    def child(self):
        context = multiprocessing.get_context("spawn")
        parent, child = context.Pipe(duplex=False)
        process = context.Process(target=child_open, args=(str(self.root), asdict(binding()), child))
        process.start()
        child.close()
        self.assertTrue(parent.poll(10), "child did not finish")
        response = parent.recv()
        process.join(10)
        self.assertEqual(process.exitcode, 0)
        parent.close()
        return response

    def test_complete_durable_sequence_and_no_replay_after_reopen(self):
        item = self.open()
        item.persist_intent()
        claim = item.consume_stop_claim()
        self.assertTrue(claim["freshDispatchClaim"])
        for event in journal.EVENTS:
            item.append_event(event, "b" * 64)
        state = item.read_state()
        self.assertEqual(state["events"], list(journal.EVENTS))
        self.assertFalse(state["claimDispatchAuthorized"])
        self.assertFalse(state["uncertain"])
        for path in self.root.iterdir():
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600 if path.name == "owner.lock" else 0o400)
        item.close()
        reopened = self.open()
        self.assert_code("CLAIM_ALREADY_EXISTS", reopened.consume_stop_claim)
        self.assert_code("CLAIM_REQUIRED", lambda: reopened.append_event("recovery-required", "c" * 64))
        self.assertEqual(reopened.read_state(), state)

    def test_same_process_and_cross_process_exclusion(self):
        item = self.open()
        self.assert_code("OWNER_BUSY", self.open)
        self.assertEqual(self.child()["code"], "OWNER_BUSY")
        item.close()
        self.assertEqual(self.child()["code"], "OPENED")

    def test_forked_handle_cannot_act_or_unlock_parent(self):
        item = self.open()
        read_fd, write_fd = os.pipe()
        pid = os.fork()
        if pid == 0:
            os.close(read_fd)
            try:
                item.persist_intent()
                result = "UNEXPECTED_SUCCESS"
            except journal.JournalError as error:
                result = error.args[0]
            item.close()
            os.write(write_fd, result.encode())
            os.close(write_fd)
            os._exit(0)
        os.close(write_fd)
        self.assertEqual(os.read(read_fd, 100), b"FORKED_HANDLE")
        os.close(read_fd)
        os.waitpid(pid, 0)
        self.assert_code("OWNER_BUSY", self.open)
        item.persist_intent()

    def test_claim_crash_after_write_and_before_fsync_is_not_replayable(self):
        context = multiprocessing.get_context("spawn")
        process = context.Process(target=child_crash_claim, args=(str(self.root), asdict(binding()), False))
        process.start()
        process.join(10)
        self.assertEqual(process.exitcode, 73)
        self.assertTrue((self.root / "stop-claim.json").is_file())
        item = self.open()
        self.assertTrue(item.read_state()["claimPresent"])
        self.assertFalse(item.read_state()["claimDispatchAuthorized"])
        self.assert_code("CLAIM_ALREADY_EXISTS", item.consume_stop_claim)

    def test_partial_claim_after_process_crash_is_uncertain_and_retained(self):
        context = multiprocessing.get_context("spawn")
        process = context.Process(target=child_crash_claim, args=(str(self.root), asdict(binding()), True))
        process.start()
        process.join(10)
        self.assertEqual(process.exitcode, 74)
        raw = (self.root / "stop-claim.json").read_bytes()
        item = self.open()
        self.assertTrue(item.read_state()["uncertain"])
        self.assertTrue(item.read_state()["claimPresent"])
        self.assert_code("CLAIM_ALREADY_EXISTS", item.consume_stop_claim)
        self.assertEqual((self.root / "stop-claim.json").read_bytes(), raw)

    def test_fsync_failure_or_interrupt_preserves_claim_and_poisoned_handle(self):
        for failure in (OSError("PRIVATE_SENTINEL"), KeyboardInterrupt("PRIVATE_SENTINEL"), SystemExit("PRIVATE_SENTINEL")):
            with self.subTest(failure=type(failure).__name__):
                self.root = self.base / ("case-" + type(failure).__name__)
                self.root.mkdir(mode=0o700)
                item = self.open()
                item.persist_intent()
                with patch.object(journal.os, "fsync", side_effect=failure):
                    self.assert_code("CLAIM_OUTCOME_UNKNOWN", item.consume_stop_claim)
                self.assert_code("HANDLE_UNAVAILABLE", item.read_state)
                self.assertTrue((self.root / "stop-claim.json").exists())
                item.close()
                second = self.open()
                self.assert_code("CLAIM_ALREADY_EXISTS", second.consume_stop_claim)

    def test_root_and_parent_replacement_are_detected_before_next_write(self):
        item = self.open()
        old = self.root.with_name("old-deployment")
        self.root.rename(old)
        self.root.mkdir(mode=0o700)
        self.assert_code("ROOT_CHANGED", item.persist_intent)
        self.assertFalse((old / "intent.json").exists())
        self.assertFalse((self.root / "intent.json").exists())
        item.close()
        nested = self.base / "nested"
        nested.mkdir(mode=0o700)
        self.root = nested / "deployment"
        self.root.mkdir(mode=0o700)
        item = self.open()
        nested.rename(self.base / "old-nested")
        nested.mkdir(mode=0o700)
        self.assert_code("ROOT_CHANGED", item.persist_intent)

    def test_unsafe_permissions_and_symlink_ancestors_are_rejected(self):
        self.root.chmod(0o770)
        self.assert_code("ROOT_UNSAFE", self.open)
        self.root.chmod(0o700)
        item = self.open()
        self.base.chmod(0o777)
        self.assert_code("ROOT_UNSAFE", item.read_state)
        self.base.chmod(0o700)
        item.close()
        target = self.root
        self.root = self.base / "alias"
        self.root.symlink_to(target, target_is_directory=True)
        self.assert_code("OPEN_FAILED", self.open)

    def test_lock_replacement_and_link_attacks_are_rejected(self):
        item = self.open()
        (self.root / "owner.lock").rename(self.base / "old-lock")
        (self.root / "owner.lock").touch(mode=0o600)
        self.assert_code("LOCK_CHANGED", item.read_state)
        item.close()
        (self.root / "owner.lock").unlink()
        (self.root / "owner.lock").symlink_to(self.base / "old-lock")
        self.assert_code("OPEN_FAILED", self.open)

    def test_hardlinked_or_writable_records_are_rejected(self):
        item = self.open()
        item.persist_intent()
        item.close()
        intent = self.root / "intent.json"
        os.link(intent, self.base / "intent-link")
        self.assert_code("FILE_UNSAFE", self.open)
        (self.base / "intent-link").unlink()
        intent.chmod(0o600)
        self.assert_code("FILE_UNSAFE", self.open)

    def test_binding_changes_or_copying_records_to_other_root_are_rejected(self):
        item = self.open()
        item.persist_intent()
        item.close()
        for change in ({"plan_sha256": "b" * 64}, {"execution_id": "other-execution-001"},
                       {"window_id": "other-window-001"}, {"stop_claim_id": "other-stop-001"}):
            with self.subTest(change=change):
                self.assert_code("BINDING_CHANGED", lambda: journal.ReleaseJournal(str(self.root), replace(binding(), **change)))
        other = self.base / "other-root"
        other.mkdir(mode=0o700)
        copy = other / "intent.json"
        copy.write_bytes((self.root / "intent.json").read_bytes())
        copy.chmod(0o400)
        self.assert_code("BINDING_CHANGED", lambda: journal.ReleaseJournal(str(other), binding()))

    def test_strict_names_events_and_sequence(self):
        item = self.open()
        self.assert_code("INTENT_REQUIRED", item.consume_stop_claim)
        item.persist_intent()
        self.assert_code("INTENT_ALREADY_EXISTS", item.persist_intent)
        item.consume_stop_claim()
        self.assert_code("EVENT_INVALID", lambda: item.append_event("../../escape", "a" * 64))
        self.assert_code("EVIDENCE_INVALID", lambda: item.append_event("entry-closed", "PRIVATE_SENTINEL"))
        self.assert_code("EVENT_SEQUENCE_INVALID", lambda: item.append_event("stage-complete", "a" * 64))
        item.append_event("recovery-required", "b" * 64)
        self.assert_code("EVENT_SEQUENCE_INVALID", lambda: item.append_event("entry-closed", "b" * 64))
        item.close()
        (self.root / "unexpected.json").write_text("{}")
        self.assert_code("UNEXPECTED_FILE", self.open)

    def test_record_mutation_during_lease_is_detected(self):
        item = self.open()
        item.persist_intent()
        path = self.root / "intent.json"
        raw = path.read_bytes()
        path.write_bytes(raw + b" ")
        self.assert_code("FILE_CHANGED", item.read_state)
        self.assertTrue(path.exists())

    def test_record_and_directory_fsync_are_both_required(self):
        item = self.open()
        calls = []
        original = os.fsync
        def traced(fd):
            calls.append("directory" if stat.S_ISDIR(os.fstat(fd).st_mode) else "file")
            original(fd)
        with patch.object(journal.os, "fsync", side_effect=traced):
            item.persist_intent()
            item.consume_stop_claim()
            item.append_event("entry-closed", "d" * 64)
        self.assertEqual(calls, ["file", "directory"] * 3)


if __name__ == "__main__":
    unittest.main()
