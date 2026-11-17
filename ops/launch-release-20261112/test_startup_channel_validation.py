"""Real source trees and Unix requests; explicit construction/host fixtures.

Tests the production from_context wiring before guardian.configure(), not a
claim of whole-host startup. The whole-entry rehearsal remains required.
"""
import json,types,unittest
from contextlib import nullcontext
from unittest.mock import Mock,patch
import production_owner_start as S
import production_release_context as X
import test_guardian_poll_authority as Q
import test_readonly_validation as R
import test_cooperative_readonly_scope as CF

class StartupChannelTests(unittest.TestCase):
    def setUp(self):
        self.files=R.ContextTests();self.files.setUp();self.addCleanup(self.files.tearDown)
        self.case=Q.PollAuthorityTests();self.case.setUp();self.addCleanup(self.case.tearDown)
        self.c=self.files.c;self.server=self.case.server
        self.c.journal=self.server.journal;self.server.journal.lease=self.c.lease
        self.server.journal._check=Mock(side_effect=self.c.verify)
        self.server.journal._run_allowed=Mock(side_effect=lambda action:self.c.verify())
        self.server.authenticate=lambda:all(self.c.verify() for _ in range(7))
        self.c.newer.pins={'manifest':'a'*64,'template':'b'*64}
        self.c.newer.root=self.files.runtime.target
        self.c.prefix=types.SimpleNamespace(result={'status':'old-runtime-stopped-and-template-handed-off'},
            journal=self.c.journal,newer=self.c.newer,quiescence=Mock(),
            controls=types.SimpleNamespace(host=object(),proof=types.SimpleNamespace(readonly_sources=nullcontext)),resources=object(),gate=types.SimpleNamespace(closed=Mock()))
        self.selection=dict(main=X.K.MAIN,recovery=X.K.RECOVERY,uid=1000,gid=1000)
        self.owner=types.SimpleNamespace(server=self.server)
    def bind(self):
        with patch.object(S,'MaintenanceOwnerStart',return_value=self.owner) as constructor:
            self.assertIs(S.from_context(self.c,self.selection,{}, {},lambda:True),self.owner)
        self.assertIs(constructor.call_args.args[0],self.c.journal)
        self.c.prefix.quiescence.assert_called_once_with(successor=True)
    def request(self):
        peer=self.case.request();self.server.serve_one();return peer
    def test_unwrapped_startup_repeats_twenty_context_scans_per_request(self):
        peer=self.request();self.assertTrue(json.loads(peer.recv(16384))['allowed'])
        self.assertEqual(self.files.scans(),(20,20))
    def test_factory_binds_two_fresh_scans_from_first_readonly_run_request(self):
        self.bind()
        for index in (1,2):
            peer=self.request();self.assertTrue(json.loads(peer.recv(16384))['allowed'])
            self.assertEqual(self.files.scans(),(2*index,2*index))
            self.assertEqual(self.server.requests,index)
        self.assertEqual(self.server.journal._check.call_count,4)
        self.assertEqual(self.server.journal._run_allowed.call_count,8)
    def test_readonly_run_body_shares_only_this_requests_context_scope(self):
        self.bind();old=self.server.read_state
        def read():
            self.assertIsNotNone(getattr(self.c,'_readonly_validation',None));self.c.verify();return old()
        self.server.read_state=read
        peer=self.request();self.assertTrue(json.loads(peer.recv(16384))['allowed'])
        self.assertEqual(self.files.scans(),(2,2))
    def test_source_changed_during_first_guard_refuses_readonly_request_ack(self):
        self.bind();self.server.authenticate=lambda:(self.files.tamper() or True)
        body=Mock(return_value=self.case.state);self.server.read_state=body
        peer=self.request();self.case.assert_refused_connection(peer)
        body.assert_called_once();self.assertTrue(self.server.failed);self.assertEqual(self.server.requests,0)
    def test_changed_source_in_body_refuses_ack(self):
        self.bind();old=self.server.read_state
        self.server.read_state=lambda:(self.files.tamper() or old())
        peer=self.request();self.case.assert_refused_connection(peer)
        self.assertTrue(self.server.failed);self.assertEqual(self.server.requests,0)
    def test_next_request_reauthenticates_after_prior_success(self):
        self.bind();peer=self.request();self.assertTrue(json.loads(peer.recv(16384))['allowed'])
        self.files.tamper();peer=self.request();self.case.assert_refused_connection(peer)
        self.assertTrue(self.server.failed);self.assertEqual(self.server.requests,1)
    def test_maintenance_expiry_still_refuses(self):
        self.bind();self.server.journal._run_allowed.side_effect=ValueError('MAINTENANCE_WINDOW_EXPIRED')
        peer=self.request();self.case.assert_refused_connection(peer)
        self.assertEqual(self.server.last_error,'MAINTENANCE_WINDOW_EXPIRED');self.assertTrue(self.server.failed)
    def test_authenticated_bad_frame_remains_terminal(self):
        self.bind();peer=self.case.request(malformed=True);self.server.serve_one()
        self.case.assert_refused_connection(peer);self.assertTrue(self.server.failed)
    def test_lost_reply_is_not_startup_success(self):
        self.bind();self.case.request(disconnect=True);self.server.serve_one()
        self.assertTrue(self.server.failed);self.assertEqual(self.server.last_failure['type'],'BrokenPipeError')
    def test_live_guard_cannot_write_actual_journal(self):
        fixture=CF.CooperativeScopeTests();fixture.setUp();self.addCleanup(fixture.tearDown)
        journal=fixture.fixture(child=False)[0]
        self.c.lease=fixture.lease;self.server.journal.lease=fixture.lease
        self.bind()
        self.server.authenticate=lambda:journal._write_new('unexpected.json',b'{}',0o400)
        peer=self.request();self.case.assert_refused_connection(peer)
        self.assertTrue(self.server.failed);self.assertTrue(fixture.lease.poisoned)
        self.assertFalse((fixture.private/'launch0149-maintenance/unexpected.json').exists())
    def test_failure_clears_context_scope(self):
        self.bind();self.server.authenticate=Mock(side_effect=RuntimeError('test-only'))
        peer=self.request();self.case.assert_refused_connection(peer)
        self.assertIsNone(getattr(self.c,'_readonly_validation',None));self.assertTrue(self.server.failed)

if __name__=='__main__':unittest.main(verbosity=2)
