"""Real lease and child persistence; synthetic inventory, no systemd dispatch."""
import hashlib
import unittest
import cooperative_unit_control as C
import maintenance_journal as M
import test_maintenance_journal as J

class CooperativeScopeTests(unittest.TestCase):
    setUp=J.JournalTests.setUp
    tearDown=J.JournalTests.tearDown
    create=J.JournalTests.create
    complete_first=J.JournalTests.complete_first

    def fixture(self, *, child=True):
        self.source=self.private/'authenticated-source';self.source.write_bytes(b'sealed source'*90000)
        digest=hashlib.sha256(self.source.read_bytes()).digest();self.reads=[]
        def verify():
            raw=self.source.read_bytes();self.reads.append(len(raw));return hashlib.sha256(raw).digest()==digest
        self.lease.verify_sources=verify
        selection=dict(format='ido-cooperating-unit-inventory-v1',domains=[dict(role='backup',timer='fixture.timer',service='fixture.service',sourceEvidenceSha256='a'*64,lockProtocol='original-root-lease-before-and-throughout')])
        raw=M.canonical(dict(format='ido-maintenance-trigger-inventory-v1',domains=selection['domains']))
        self.plan['triggerInventorySha256']=M.sha(raw)
        journal=self.create();self.complete_first(journal)
        token=journal.attempt('suppress-writers');journal.authorize_dispatch(token)
        args=(journal,token,raw,selection,lambda a,b:a==raw and b==selection,lambda *_:True)
        if not child:return args
        ledger=C.UnitLedger.create(*args);self.handles.append(ledger);return ledger

    def test_growing_ledger_check_has_two_fresh_source_scans(self):
        ledger=self.fixture()
        for name in ('fixture.timer','fixture.service'):
            token=ledger.attempt(name,{'fixture':'before'});ledger.authorize_dispatch(token)
            ledger.complete(token,{'outcome':'confirmed'})
        self.assertEqual(len(ledger.known),5)
        before=len(self.reads);ledger.snapshot();self.assertEqual(len(self.reads)-before,2)
        before=len(self.reads);ledger.snapshot();self.assertEqual(len(self.reads)-before,2)
        self.assertEqual(ledger.journal.snapshot()['revision'],3)

    def test_source_changed_during_child_read_refused_at_exit(self):
        ledger=self.fixture();original=ledger._read
        def changed(name,mode):
            raw=original(name,mode);self.source.write_bytes(b'changed');return raw
        ledger._read=changed
        with self.assertRaisesRegex(ValueError,'SOURCE_AUTHENTICATION'):ledger.snapshot()
        self.assertTrue(self.lease.poisoned)

    def test_parent_progress_change_is_detected_within_child_check(self):
        ledger=self.fixture();original=ledger._read
        def changed(name,mode):
            raw=original(name,mode);(self.private/'progress.json').write_bytes(b'changed');return raw
        ledger._read=changed
        with self.assertRaisesRegex(ValueError,'PROGRESS_CHANGED'):ledger.snapshot()

    def test_child_record_tamper_still_refused(self):
        ledger=self.fixture();path=self.private/M.DIRECTORY/C.DIRECTORY/'scope.json'
        path.write_bytes(b'changed')
        with self.assertRaisesRegex(ValueError,'RECORD_CHANGED'):ledger.snapshot()

    def test_child_creation_forbidden_inside_read_scope(self):
        args=self.fixture(child=False)
        with self.assertRaisesRegex(ValueError,'DISPATCH_IN_READONLY_SCOPE'):
            with self.lease.readonly_sources():C.UnitLedger.create(*args)
        self.assertFalse((self.private/M.DIRECTORY/C.DIRECTORY).exists())

    def test_child_attempt_forbidden_inside_read_scope(self):
        ledger=self.fixture();before=set(ledger.known)
        with self.assertRaisesRegex(ValueError,'DISPATCH_IN_READONLY_SCOPE'):
            with self.lease.readonly_sources():ledger.attempt('fixture.timer',{})
        self.assertEqual(set(ledger.known),before)

    def test_child_authorization_forbidden_inside_read_scope(self):
        ledger=self.fixture();token=ledger.attempt('fixture.timer',{})
        with self.assertRaisesRegex(ValueError,'DISPATCH_IN_READONLY_SCOPE'):
            with self.lease.readonly_sources():ledger.authorize_dispatch(token)
        self.assertFalse(token.authorized)

    def test_child_completion_forbidden_inside_read_scope(self):
        ledger=self.fixture();token=ledger.attempt('fixture.timer',{});ledger.authorize_dispatch(token)
        with self.assertRaisesRegex(ValueError,'DISPATCH_IN_READONLY_SCOPE'):
            with self.lease.readonly_sources():ledger.complete(token,{'outcome':'confirmed'})
        self.assertFalse(token.completed);self.assertNotIn('000.observation.json',ledger.known)

if __name__=='__main__':unittest.main()
