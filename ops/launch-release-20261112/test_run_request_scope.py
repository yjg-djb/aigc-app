"""Real original lease/files and Unix packets; systemd identity is a fixture."""
import json,socket,time,types,unittest
from unittest.mock import Mock,patch
import maintenance_owner_channel as K
import production_owner_start as S
import test_cooperative_readonly_scope as CF
import test_guardian_poll_authority as Q

class RunScopeTests(unittest.TestCase):
    def setUp(self):
        self.f=CF.CooperativeScopeTests();self.f.setUp();self.addCleanup(self.f.tearDown)
        self.journal=self.f.fixture(child=False)[0];self.lease=self.f.lease
        self.q=Q.PollAuthorityTests();self.q.setUp();self.addCleanup(self.q.tearDown)
        self.server=self.q.server;self.server.journal=self.journal
        self.q.operation=self.journal.plan['operationId'];self.server.s['operationId']=self.q.operation
        def read_state():
            with self.lease.readonly_sources():self.lease.assert_held();return self.q.state
        self.server.read_state=read_state
    def request(self,action='run',payload=None):
        c=socket.socket(socket.AF_UNIX,socket.SOCK_SEQPACKET);c.settimeout(2);self.q.clients.append(c);c.connect(str(self.q.path))
        data=dict(format=K.FORMAT,operationId=self.q.operation,action=action,stateSha256=K.sha(K.canonical(self.q.state)))
        if payload is not None:data['payload']=payload
        c.send(K.canonical(data));self.server.serve_one();return c
    def test_each_run_has_two_fresh_bottom_level_scans_and_both_guards(self):
        for n in (1,2):
            before=len(self.f.reads);c=self.request()
            self.assertTrue(json.loads(c.recv(K.LIMIT))['allowed'])
            self.assertEqual(len(self.f.reads)-before,2)
            self.assertEqual(self.q.events.count('authenticate'),2*n)
            self.assertTrue(self.server.last_timing['acknowledged'])
            self.assertEqual(self.server.last_timing['action'],'run')
            self.assertEqual(list(self.server.last_timing['stagesMs']),['peer','frame','pre-auth','state-read','post-auth','scope-checked','sent'])
    def test_source_changed_in_read_body_refuses_before_ack(self):
        old=self.server.read_state
        self.server.read_state=lambda:(self.f.source.write_bytes(b'changed') and old())
        c=self.request();self.q.assert_refused_connection(c)
        self.assertTrue(self.server.failed);self.assertTrue(self.lease.poisoned);self.assertEqual(self.server.requests,0)
        self.assertFalse(self.server.last_timing['acknowledged'])
    def test_source_changed_between_requests_is_not_cached(self):
        c=self.request();c.recv(K.LIMIT);self.f.source.write_bytes(b'changed')
        c=self.request();self.q.assert_refused_connection(c)
        self.assertTrue(self.server.failed);self.assertEqual(self.server.requests,1)
    def test_read_body_cannot_dispatch_a_journal_write(self):
        self.server.read_state=lambda:self.journal._write_new('unexpected.json',b'{}',0o400)
        c=self.request();self.q.assert_refused_connection(c)
        self.assertFalse((self.f.private/'launch0149-maintenance/unexpected.json').exists())
        self.assertTrue(self.lease.poisoned);self.assertEqual(self.server.requests,0)
    def test_expiry_during_final_source_scan_refuses_before_reply(self):
        now=[time.time()];original=self.lease.verify_sources;count=[0]
        def verify():
            result=original();count[0]+=1
            if count[0]==2:now[0]=self.journal.plan['expiresAt']+1
            return result
        self.lease.verify_sources=verify
        with patch.object(K.time,'time',side_effect=lambda:now[0]):c=self.request()
        self.q.assert_refused_connection(c);self.assertTrue(self.server.failed)
        self.assertEqual(self.server.last_failure['code'],'OWNER_CHANNEL_WINDOW_EXPIRED')
        self.assertEqual(self.server.requests,0)
    def test_ready_write_remains_outside_readonly_scope(self):
        self.server.run_request_scope=Mock(side_effect=AssertionError('write action entered read-only request scope'))
        def ready(state):
            self.assertIsNone(self.lease._source_scope)
            return dict(databaseReady=True,databaseIds={})
        self.server.ready=None;self.server.verify_ready=ready
        c=self.request('ready');self.assertTrue(json.loads(c.recv(K.LIMIT))['allowed'])
        self.assertTrue((self.f.private/'launch0149-maintenance/database-ready.json').is_file())
    def test_custody_body_can_write_but_not_inside_source_scope(self):
        self.server.run_request_scope=Mock(side_effect=AssertionError('write action entered read-only request scope'))
        target=self.f.private/'explicit-custody-fixture'
        self.server.ready=dict(databaseIds={});self.server.verify_ready=lambda state:self.server.ready
        self.server.continuation=True;self.server.completed=None
        def handle(payload,ids):
            self.assertIsNone(self.lease._source_scope);self.lease.assert_dispatch_boundary()
            target.write_bytes(b'fixture');return 'Zml4dHVyZQ=='
        self.server.custody=types.SimpleNamespace(handle=handle)
        c=self.request('backup-custody',{'mode':'fixture'})
        self.assertEqual(json.loads(c.recv(K.CUSTODY_LIMIT))['data'],'Zml4dHVyZQ==')
        self.assertEqual(target.read_bytes(),b'fixture')
    def journal_reader(self, during_read):
        self.server.ready = dict(databaseIds={})
        self.server.verify_ready = lambda state: self.server.ready
        self.server.continuation = True
        self.server.completed = None
        self.server.journal_read_scope = self.lease.readonly_sources
        def handle(payload, ids):
            during_read()
            return 'UkVBRA=='
        self.server.custody = types.SimpleNamespace(handle=handle)

    def test_fixed_checkpoint_read_brackets_nested_checks(self):
        def read():
            self.assertIsNotNone(self.lease._source_scope)
            self.lease.assert_held()
        self.journal_reader(read)
        before = len(self.f.reads)
        c = self.request('backup-custody', {'mode':'journal-read','data':'UkVBRA=='})
        self.assertTrue(json.loads(c.recv(K.CUSTODY_LIMIT))['allowed'])
        self.assertEqual(len(self.f.reads)-before, 2)
        self.assertEqual(self.q.events.count('authenticate'), 2)

    def test_changed_source_during_checkpoint_read_refuses_reply(self):
        self.journal_reader(lambda: self.f.source.write_bytes(b'changed'))
        c = self.request('backup-custody', {'mode':'journal-read','data':'UkVBRA=='})
        self.q.assert_refused_connection(c)
        self.assertTrue(self.lease.poisoned)
        self.assertEqual(self.server.requests, 0)

    def test_recovery_status_scans_sources_at_entry_and_exit(self):
        self.journal_reader(lambda: self.assertIsNotNone(self.lease._source_scope))
        before = len(self.f.reads)
        c = self.request('backup-custody', {'mode':'recovery-status','data':'eA=='})
        self.assertTrue(json.loads(c.recv(K.CUSTODY_LIMIT))['allowed'])
        self.assertEqual(len(self.f.reads) - before, 2)
        self.assertEqual(self.q.events.count('authenticate'), 2)

    def test_only_exact_read_selects_checkpoint_scope(self):
        self.journal_reader(lambda: self.assertIsNone(self.lease._source_scope))
        for payload in ({'mode':'journal-read','data':'WA=='},
                        {'mode':'journal-read','data':'UkVBRA==','extra':True},
                        {'mode':'seal','data':'UkVBRA=='},
                        {'mode':'recovery-verify','data':'UkVBRA=='}):
            c = self.request('backup-custody', payload)
            self.assertTrue(json.loads(c.recv(K.CUSTODY_LIMIT))['allowed'])

    def custody_check_fixture(self, read, persist):
        self.server.custody_header_scope = self.lease.readonly_sources
        self.server.ready = dict(databaseIds={})
        self.server.verify_ready = read
        self.server.continuation = True
        self.server.completed = None
        self.server.custody = types.SimpleNamespace(handle=persist)

    def test_custody_preconditions_end_before_persistence(self):
        seen = []
        def ready(state):
            self.assertIsNotNone(self.lease._source_scope)
            seen.append('read')
            return self.server.ready
        def persist(payload, ids):
            self.lease.assert_dispatch_boundary()
            seen.append('write')
            return 'eA=='
        self.custody_check_fixture(ready, persist)
        c = self.request('backup-custody', {'mode':'seal','data':'eA=='})
        self.assertTrue(json.loads(c.recv(K.CUSTODY_LIMIT))['allowed'])
        self.assertEqual(seen, ['read','write'])
        self.assertEqual(self.q.events.count('authenticate'), 2)

    def test_change_during_database_readback_prevents_custody_write(self):
        def ready(state):
            self.f.source.write_bytes(b'changed during readback')
            return self.server.ready
        persist = Mock()
        self.custody_check_fixture(ready, persist)
        c = self.request('backup-custody', {'mode':'seal','data':'eA=='})
        self.q.assert_refused_connection(c)
        persist.assert_not_called()
        self.assertTrue(self.lease.poisoned)

    def test_change_after_durable_write_denies_ack_without_replay(self):
        def persist(payload, ids):
            self.lease.assert_dispatch_boundary()
            self.f.source.write_bytes(b'changed after write')
            return 'eA=='
        called = Mock(side_effect=persist)
        self.custody_check_fixture(lambda state:self.server.ready, called)
        c = self.request('backup-custody', {'mode':'seal','data':'eA=='})
        self.q.assert_refused_connection(c)
        called.assert_called_once()
        self.assertTrue(self.server.failed)
        self.assertFalse(self.server.last_timing['acknowledged'])

    def test_real_custody_directory_is_written_between_fresh_checks(self):
        import uuid
        import production_backup_custody as Q
        from test_backup_custody import recipient
        directory = self.f.private/'key-custody'
        directory.mkdir(mode=0o700)
        _, public = recipient()
        work = Q.BackupKeyCustody(str(uuid.uuid4()), directory, public,
            guard=lambda: self.lease.assert_held(), validation=self.lease.readonly_sources)
        self.addCleanup(work.close)
        key = b'k'*32
        ids = {role:Q.B.sha(role.encode()) for role in ('app-db','identity-db')}
        written = []
        write = work.output.write
        def checked_write(name, raw):
            self.lease.assert_dispatch_boundary()
            written.append(name)
            write(name, raw)
        previous = len(self.f.reads)
        with patch.object(work.output,'write',side_effect=checked_write), patch.object(
                Q,'host_crypt',side_effect=[b'fixture-ciphertext',key]):
            reply = work.handle({'mode':'seal','data':Q.R.b64(key)}, ids)
        self.assertEqual(Q.R.un64(reply), b'fixture-ciphertext')
        self.assertEqual(written, ['intent.json','key.credential'])
        self.assertEqual(len(self.f.reads)-previous, 4)

    def test_wrong_disk_state_refuses_and_poisoned_scope_does_not_authorize(self):
        self.server.read_state=lambda:{'revision':2}
        c=self.request();self.q.assert_refused_connection(c)
        self.assertEqual(self.server.last_failure['code'],'OWNER_CHANNEL_DISK_STATE');self.assertTrue(self.lease.poisoned)

class StartupFailureTests(unittest.TestCase):
    def test_observed_peer_with_failed_reply_cannot_confirm_startup_step(self):
        owner=object.__new__(S.MaintenanceOwnerStart);owner.s={};owner.used=False;owner._guard=lambda:True
        owner.journal=types.SimpleNamespace(snapshot=lambda:{'revision':10},attempt=Mock(return_value=object()),authorize_dispatch=Mock(),complete=Mock())
        owner.transition=types.SimpleNamespace(dispatch=Mock(),verify=Mock(return_value=True))
        server=types.SimpleNamespace(enabled=False,failed=False,process=None,ready=None)
        def failed_reply():server.process={'fixture':'observed-peer'};server.failed=True;return True
        server.serve_one=failed_reply;owner.server=server
        with self.assertRaisesRegex(ValueError,'START_UNCONFIRMED'):owner.start()
        owner.journal.complete.assert_not_called()

if __name__=='__main__':unittest.main(verbosity=2)
