"""Actual private source trees and Unix request frames; explicit local authority fixtures."""
from contextlib import nullcontext
import json,os,threading,types,unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock,patch
import production_release_context as X
import production_runtime_guardian as G
import test_guardian_poll_authority as Q


class ContextTests(unittest.TestCase):
    def setUp(self):
        self.temp=TemporaryDirectory(prefix='ido-readonly-check-',dir='/run')
        root=Path(self.temp.name)
        self.lease=types.SimpleNamespace(assert_held=Mock(return_value=True),readonly_sources=nullcontext)
        files={f'runtime/source-{n}.py':b'# source bytes\n'+b'x'*1024 for n in range(32)}
        self.install=X.FreshRuntime(root/'installed',files,self.lease.assert_held)
        self.runtime=X.FreshRuntime(root/'loaded',files,self.lease.assert_held)
        self.install.verify=Mock(wraps=self.install.verify)
        self.runtime.verify=Mock(wraps=self.runtime.verify)
        self.c=X.ReleaseContext();self.c.lease=self.lease;self.c.install=self.install
        self.c.newer=types.SimpleNamespace(recheck=self.runtime.verify)
        self.c.journal=object();self.c.entry_install=object()
    def tearDown(self):
        self.install.close();self.runtime.close();self.temp.cleanup()
    def scans(self):return self.install.verify.call_count,self.runtime.verify.call_count
    def tamper(self):
        f=self.runtime.target/'runtime/source-0.py';f.chmod(0o600);f.write_bytes(b'changed');f.chmod(0o444)
    def test_ordinary_calls_each_scan_fresh(self):
        self.c.verify();self.c.verify();self.assertEqual(self.scans(),(2,2))
    def test_readonly_call_brackets_nested_checks_with_fresh_scans(self):
        with self.c.readonly_validation():
            for _ in range(10):self.c.verify()
        self.assertEqual(self.scans(),(2,2));self.assertIsNone(self.c._readonly_validation)
        self.assertGreaterEqual(self.lease.assert_held.call_count,14)
    def test_nested_guard_shares_only_outer_call(self):
        with self.c.readonly_validation():
            self.c.verify()
            with self.c.readonly_validation():self.c.verify()
        self.assertEqual(self.scans(),(2,2))
        with self.c.readonly_validation():self.c.verify()
        self.assertEqual(self.scans(),(4,4))
    def test_changed_source_before_entry_never_runs_body(self):
        self.tamper();reached=[]
        with self.assertRaisesRegex(ValueError,'INSTALL_FILE_CHANGED'):
            with self.c.readonly_validation():reached.append(True)
        self.assertEqual(reached,[]);self.assertIsNone(getattr(self.c,'_readonly_validation',None))
    def test_changed_source_inside_guard_rejected_before_return(self):
        with self.assertRaisesRegex(ValueError,'INSTALL_FILE_CHANGED'):
            with self.c.readonly_validation():self.c.verify();self.tamper();self.c.verify()
        self.assertIsNone(self.c._readonly_validation)
        with self.assertRaisesRegex(ValueError,'INSTALL_FILE_CHANGED'):self.c.verify()
    def test_unexpected_member_inside_guard_rejected_at_exit(self):
        with self.assertRaisesRegex(ValueError,'INSTALL_TREE_CHANGED'):
            with self.c.readonly_validation():(self.runtime.target/'unexpected').write_bytes(b'x')
        self.assertIsNone(self.c._readonly_validation)
    def test_original_exception_propagates_and_next_call_is_fresh(self):
        with self.assertRaisesRegex(RuntimeError,'BODY_FAILED'):
            with self.c.readonly_validation():raise RuntimeError('BODY_FAILED')
        self.assertIsNone(self.c._readonly_validation);self.assertEqual(self.scans(),(2,2))
        self.c.verify();self.assertEqual(self.scans(),(3,3))
    def test_caught_nested_failure_still_revokes_outer_result(self):
        with self.assertRaisesRegex(ValueError,'READONLY_VALIDATION_FAILED'):
            with self.c.readonly_validation():
                try:
                    with self.c.readonly_validation():raise RuntimeError('NESTED_FAILED')
                except RuntimeError:pass
        self.assertIsNone(self.c._readonly_validation)
    def test_replaced_context_binding_refuses_and_clears_scope(self):
        prior=self.c.newer
        try:
            with self.assertRaisesRegex(ValueError,'READONLY_VALIDATION_BINDINGS'):
                with self.c.readonly_validation():self.c.newer=types.SimpleNamespace(recheck=Mock())
            self.assertIsNone(self.c._readonly_validation)
        finally:self.c.newer=prior
        self.c.verify()
    def test_lost_lease_is_detected_by_interior_verify(self):
        with self.assertRaisesRegex(ValueError,'TEST_LEASE_LOST'):
            with self.c.readonly_validation():
                self.lease.assert_held.side_effect=ValueError('TEST_LEASE_LOST');self.c.verify()
        self.assertIsNone(self.c._readonly_validation)
    def test_changed_pid_cannot_reuse_scope(self):
        with self.assertRaisesRegex(ValueError,'READONLY_VALIDATION_FAILED'):
            with self.c.readonly_validation():
                with patch.object(X.os,'getpid',return_value=os.getpid()+1):
                    with self.assertRaisesRegex(ValueError,'READONLY_VALIDATION_OWNER'):self.c.verify()
        self.assertIsNone(self.c._readonly_validation)
    def test_other_thread_cannot_borrow_live_validation(self):
        errors=[]
        def verify():
            try:self.c.verify()
            except BaseException as e:errors.append(str(e))
        with self.assertRaisesRegex(ValueError,'READONLY_VALIDATION_FAILED'):
            with self.c.readonly_validation():
                thread=threading.Thread(target=verify);thread.start();thread.join(timeout=2)
                self.assertFalse(thread.is_alive())
        self.assertEqual(errors,['RELEASE_CONTEXT_READONLY_VALIDATION_OWNER'])
        self.assertIsNone(self.c._readonly_validation)


class ChannelTests(unittest.TestCase):
    def setUp(self):
        self.files=ContextTests();self.files.setUp();self.addCleanup(self.files.tearDown)
        self.case=Q.PollAuthorityTests();self.case.setUp();self.addCleanup(self.case.tearDown)
        self.c=self.files.c;self.server=self.case.server
        self.server.journal._check=Mock(side_effect=self.c.verify)
        self.server.journal._run_allowed=Mock(side_effect=lambda action:self.c.verify())
        self.guardian=object.__new__(G.ProductionGuardian);g=self.guardian
        g.context=self.c;g.original_channel_guard=self.server.guard
        g._authenticate=lambda selection:self.readonly_body()
        self.server.authenticate=lambda:g.authenticate({})
        self.server.guard=g.channel_guard
    def readonly_body(self):
        for _ in range(7):self.c.verify()
        return True
    def request(self):
        peer=self.case.request();self.server.serve_one();return peer
    def test_actual_request_has_independent_pre_and_post_source_passes(self):
        peer=self.request();self.assertTrue(json.loads(peer.recv(16384))['allowed'])
        self.assertEqual(self.files.scans(),(4,4));self.assertEqual(self.server.requests,1)
        self.assertIsNone(self.c._readonly_validation)
        peer=self.request();self.assertTrue(json.loads(peer.recv(16384))['allowed'])
        self.assertEqual(self.files.scans(),(8,8));self.assertEqual(self.server.requests,2)
    def test_request_body_is_outside_readonly_scope(self):
        old=self.server.read_state
        def body():
            self.assertIsNone(self.c._readonly_validation);self.c.verify();return old()
        self.server.read_state=body
        peer=self.request();self.assertTrue(json.loads(peer.recv(16384))['allowed'])
        self.assertEqual(self.files.scans(),(5,5))
    def test_change_in_request_body_refuses_reply_and_recovery(self):
        old=self.server.read_state
        def changed():self.files.tamper();return old()
        self.server.read_state=changed;peer=self.request()
        self.case.assert_refused_connection(peer)
        self.assertTrue(self.server.failed);self.assertEqual(self.server.requests,0)
    def test_change_during_authentication_refuses_before_reply(self):
        self.guardian._authenticate=lambda selection:(self.files.tamper() or True)
        peer=self.request();self.case.assert_refused_connection(peer)
        self.assertTrue(self.server.failed);self.assertEqual(self.server.requests,0)
    def test_maintenance_expiry_still_rejects_with_original_code(self):
        self.server.journal._run_allowed.side_effect=ValueError('MAINTENANCE_WINDOW_EXPIRED')
        peer=self.request();self.case.assert_refused_connection(peer)
        self.assertEqual(self.server.last_error,'MAINTENANCE_WINDOW_EXPIRED')
        self.assertTrue(self.server.failed);self.assertEqual(self.server.requests,0)
    def test_next_request_never_uses_previous_success_after_tampering(self):
        peer=self.request();self.assertTrue(json.loads(peer.recv(16384))['allowed'])
        self.files.tamper();peer=self.request();self.case.assert_refused_connection(peer)
        self.assertTrue(self.server.failed);self.assertEqual(self.server.requests,1)


if __name__=='__main__':unittest.main(verbosity=2)
