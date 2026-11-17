"""Real Linux lease/journal regressions for bounded read-only source scans."""
import hashlib
import os
import threading
import unittest
import test_deployment_lease as LF
import test_maintenance_journal as JF


class ReadonlyLeaseTests(unittest.TestCase):
    setUp = LF.LeaseTests.setUp
    tearDown = LF.LeaseTests.tearDown
    write = LF.LeaseTests.write
    acquire = LF.LeaseTests.acquire

    def checked_source(self):
        source = self.private / 'source'
        content = b'authenticated source bytes' * 50000
        source.write_bytes(content)
        digest = hashlib.sha256(content).digest()
        reads = []
        def verify():
            raw = source.read_bytes()
            reads.append(len(raw))
            return hashlib.sha256(raw).digest() == digest
        return self.acquire(verify_sources=verify), source, reads

    def test_nested_call_scans_twice_and_next_call_is_fresh(self):
        lease, source, reads = self.checked_source()
        before = len(reads)
        with lease.readonly_sources():
            for _ in range(20):
                with lease.readonly_sources():
                    self.assertTrue(lease.assert_held())
        self.assertEqual(len(reads) - before, 2)
        lease.assert_held()
        self.assertEqual(len(reads) - before, 3)
        with lease.readonly_sources():
            lease.assert_held()
        self.assertEqual(len(reads) - before, 5)
        self.assertEqual((self.private / 'progress.json').read_bytes(), self.raw)

    def test_source_change_before_return_refuses_and_latches(self):
        lease, source, _ = self.checked_source()
        with self.assertRaisesRegex(ValueError, 'SOURCE_AUTHENTICATION'):
            with lease.readonly_sources():
                source.write_bytes(b'changed')
                lease.assert_held()  # lock/progress checked; source scan at exit
        self.assertTrue(lease.poisoned)
        self.assertIsNone(lease._source_scope)

    def test_progress_change_is_immediate_inside_scope(self):
        lease = self.acquire()
        with self.assertRaisesRegex(ValueError, 'PROGRESS_CHANGED'):
            with lease.readonly_sources():
                self.write('progress.json', b'changed')
                lease.assert_held()
        self.assertTrue(lease.poisoned)

    def test_lock_change_is_immediate_inside_scope(self):
        lease = self.acquire()
        with self.assertRaisesRegex(ValueError, 'LOCK_METADATA'):
            with lease.readonly_sources():
                (self.private / 'lock').chmod(0o644)
                lease.assert_held()

    def test_caught_inner_exception_still_latches(self):
        lease = self.acquire()
        with self.assertRaisesRegex(ValueError, 'NOT_HELD'):
            with lease.readonly_sources():
                try:
                    with lease.readonly_sources():
                        raise RuntimeError('test interruption')
                except RuntimeError:
                    pass
        self.assertTrue(lease.poisoned)

    def test_callback_replacement_refused(self):
        lease = self.acquire()
        with self.assertRaisesRegex(ValueError, 'READONLY_SCOPE_CHANGED'):
            with lease.readonly_sources():
                lease.verify_sources = lambda: True
                lease.assert_held()

    def test_other_thread_cannot_share_scope(self):
        lease = self.acquire()
        errors = []
        def worker():
            try:
                with lease.readonly_sources():
                    pass
            except ValueError as error:
                errors.append(str(error))
        with self.assertRaisesRegex(ValueError, 'NOT_HELD'):
            with lease.readonly_sources():
                thread = threading.Thread(target=worker)
                thread.start(); thread.join(5)
                self.assertFalse(thread.is_alive())
        self.assertEqual(errors, ['DEPLOYMENT_LEASE_READONLY_SCOPE_CHANGED'])

    def test_fork_cannot_reuse_scope_or_unlock_parent(self):
        lease = self.acquire()
        with lease.readonly_sources():
            child = os.fork()
            if child == 0:
                try:
                    with lease.readonly_sources():
                        pass
                except ValueError as error:
                    lease.close()
                    os._exit(0 if str(error).endswith('READONLY_SCOPE_CHANGED') else 2)
                os._exit(3)
            _, status = os.waitpid(child, 0)
            self.assertEqual(os.waitstatus_to_exitcode(status), 0)
            self.assertTrue(lease.assert_held())
        self.assertTrue(lease.assert_held())


class ReadonlyJournalTests(unittest.TestCase):
    setUp = JF.JournalTests.setUp
    tearDown = JF.JournalTests.tearDown
    create = JF.JournalTests.create

    def test_create_in_readonly_scope_does_not_create_directory(self):
        with self.assertRaisesRegex(ValueError, 'DISPATCH_IN_READONLY_SCOPE'):
            with self.lease.readonly_sources():
                self.create()
        self.assertFalse((self.private / JF.M.DIRECTORY).exists())

    def test_attempt_in_readonly_scope_does_not_write(self):
        journal = self.create()
        raw = journal.raw
        with self.assertRaisesRegex(ValueError, 'DISPATCH_IN_READONLY_SCOPE'):
            with self.lease.readonly_sources():
                journal.attempt(JF.M.ACTIONS[0])
        self.assertEqual((self.private / JF.M.DIRECTORY / 'events.json').read_bytes(), raw)
        self.assertIsNone(journal.token)

    def test_dispatch_in_readonly_scope_never_consumes_token(self):
        journal = self.create(); token = journal.attempt(JF.M.ACTIONS[0])
        with self.assertRaisesRegex(ValueError, 'DISPATCH_IN_READONLY_SCOPE'):
            with self.lease.readonly_sources():
                journal.authorize_dispatch(token)
        self.assertFalse(token.dispatched)
        self.assertFalse(token.consumed)

    def test_completion_in_readonly_scope_does_not_write(self):
        journal = self.create(); token = journal.attempt(JF.M.ACTIONS[0])
        journal.authorize_dispatch(token); raw = journal.raw
        with self.assertRaisesRegex(ValueError, 'DISPATCH_IN_READONLY_SCOPE'):
            with self.lease.readonly_sources():
                journal.complete(token, 'confirmed', 'a'*64, lambda *_: True)
        self.assertEqual((self.private / JF.M.DIRECTORY / 'events.json').read_bytes(), raw)
        self.assertFalse(token.completed)


if __name__ == '__main__':
    unittest.main(verbosity=2)
