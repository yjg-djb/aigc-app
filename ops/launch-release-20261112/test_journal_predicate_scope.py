"""Actual source-file lease and journal; callbacks model nested read-only guards."""
import unittest
from unittest.mock import patch
import maintenance_journal as M
import test_cooperative_readonly_scope as CF

class JournalPredicateScopeTests(unittest.TestCase):
    setUp=CF.CooperativeScopeTests.setUp
    tearDown=CF.CooperativeScopeTests.tearDown
    create=CF.CooperativeScopeTests.create
    complete_first=CF.CooperativeScopeTests.complete_first
    fixture=CF.CooperativeScopeTests.fixture

    def test_run_predicate_keeps_fresh_entry_exit_without_nested_scans(self):
        journal=self.fixture(child=False)[0]
        def guard(*args):
            for _ in range(5):self.lease.assert_held()
            return True
        journal.run_guard=guard
        for _ in range(2):
            before=len(self.reads);journal._run_allowed('suppress-writers')
            self.assertEqual(len(self.reads)-before,2)

    def test_run_predicate_rejects_source_changed_in_callback(self):
        journal=self.fixture(child=False)[0]
        def guard(*args):self.source.write_bytes(b'changed');return True
        journal.run_guard=guard
        with self.assertRaisesRegex(ValueError,'SOURCE_AUTHENTICATION'):journal._run_allowed('suppress-writers')
        self.assertTrue(self.lease.poisoned)

    def test_run_predicate_cannot_dispatch_a_write(self):
        journal=self.fixture(child=False)[0];path=self.private/M.DIRECTORY/'unexpected.json'
        journal.run_guard=lambda *_:journal._write_new(path.name,b'{}',0o400)
        with self.assertRaisesRegex(ValueError,'DISPATCH_IN_READONLY_SCOPE'):journal._run_allowed('suppress-writers')
        self.assertFalse(path.exists())

    def test_completion_validation_shares_reads_but_persistence_remains_outside(self):
        journal,token,*_=self.fixture(child=False)
        def verify(*args):
            before=len(self.reads)
            for _ in range(5):self.lease.assert_held()
            self.assertEqual(len(self.reads),before)
            return True
        journal.complete(token,'confirmed','a'*64,verify)
        self.assertEqual(journal.snapshot()['revision'],4)
        self.assertIsNone(journal.token)

    def test_completion_callback_tamper_prevents_append(self):
        journal,token,*_=self.fixture(child=False);path=self.private/M.DIRECTORY/'events.json';before=path.read_bytes()
        def verify(*args):self.source.write_bytes(b'changed');return True
        with self.assertRaisesRegex(ValueError,'SOURCE_AUTHENTICATION'):journal.complete(token,'confirmed','a'*64,verify)
        self.assertEqual(path.read_bytes(),before);self.assertTrue(self.lease.poisoned)

    def test_run_predicate_rechecks_deadline_after_exit_authentication(self):
        journal=self.fixture(child=False)[0];original=self.lease.verify_sources;calls=[]
        with patch.object(M.time,'time',return_value=journal.plan['expiresAt']-1) as clock:
            def verify():
                calls.append(1)
                if len(calls)==2:clock.return_value=journal.plan['expiresAt']+1
                return original()
            self.lease.verify_sources=verify
            with self.assertRaisesRegex(ValueError,'MAINTENANCE_WINDOW_EXPIRED'):journal._run_allowed('suppress-writers')

    def test_post_write_authentication_does_not_repeat_source_scans(self):
        journal,token,*_=self.fixture(child=False);post=[]
        def authenticate(plan):
            before=len(self.reads)
            for _ in range(5):self.lease.assert_held()
            if journal.poisoned:post.append(len(self.reads)-before)
            return plan==self.plan
        journal.authenticate_plan=authenticate
        journal.complete(token,'confirmed','a'*64,lambda *_:True)
        self.assertEqual(post,[0]);self.assertEqual(journal.snapshot()['revision'],4)

    def test_post_write_authentication_cannot_mutate_files(self):
        journal,token,*_=self.fixture(child=False);path=self.private/M.DIRECTORY/'unexpected.json'
        def authenticate(plan):
            if journal.poisoned:journal._write_new(path.name,b'{}',0o400)
            return plan==self.plan
        journal.authenticate_plan=authenticate
        with self.assertRaises(M.PersistenceFailure):journal.complete(token,'confirmed','a'*64,lambda *_:True)
        self.assertFalse(path.exists());self.assertTrue(journal.poisoned);self.assertTrue(self.lease.poisoned)

    def test_changed_source_after_write_prevents_success_acknowledgement(self):
        journal,token,*_=self.fixture(child=False)
        def authenticate(plan):
            if journal.poisoned:self.source.write_bytes(b'changed')
            return plan==self.plan
        journal.authenticate_plan=authenticate
        with self.assertRaises(M.PersistenceFailure):journal.complete(token,'confirmed','a'*64,lambda *_:True)
        self.assertTrue(journal.poisoned);self.assertTrue(self.lease.poisoned)
        # Only classify fixture bytes; the write has happened, but no fresh
        # dispatch or success acknowledgement is permitted from this handle.
        import json
        self.assertEqual(json.loads((self.private/M.DIRECTORY/'events.json').read_bytes())['revision'],4)

    def test_completion_callback_cannot_write(self):
        journal,token,*_=self.fixture(child=False);path=self.private/M.DIRECTORY/'unexpected.json'
        def verify(*args):journal._write_new(path.name,b'{}',0o400);return True
        with self.assertRaisesRegex(ValueError,'DISPATCH_IN_READONLY_SCOPE'):journal.complete(token,'confirmed','a'*64,verify)
        self.assertFalse(path.exists())

if __name__=='__main__':unittest.main()
