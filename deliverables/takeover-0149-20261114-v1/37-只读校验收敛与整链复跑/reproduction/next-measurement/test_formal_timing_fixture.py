import json,unittest,types
from unittest.mock import patch
from formal_timing_fixture import Timings

class TimingTests(unittest.TestCase):
    def test_nested_time_is_not_double_counted_as_self_time(self):
        t=Timings();sentinel=object()
        inner=t.wrap('inner',lambda secret: sentinel)
        outer=t.wrap('outer',lambda secret:inner(secret))
        with patch('formal_timing_fixture.time.monotonic',side_effect=[0,1,3,5]):
            self.assertIs(outer('DO_NOT_RECORD'),sentinel)
        self.assertEqual(t.snapshot()['outer']['selfSeconds'],3)
        self.assertEqual(t.snapshot()['inner']['selfSeconds'],2)
        self.assertNotIn('DO_NOT_RECORD',json.dumps(t.snapshot()))
    def test_same_exception_propagates_and_stack_is_restored(self):
        t=Timings();error=ValueError('DO_NOT_RECORD')
        def bad():raise error
        with self.assertRaises(ValueError) as caught:t.wrap('failure',bad)()
        self.assertIs(caught.exception,error);self.assertEqual(t.local.stack,[])
        self.assertEqual(t.snapshot()['failure']['failed'],1)
        self.assertNotIn('DO_NOT_RECORD',json.dumps(t.snapshot()))


    def test_real_socket_request_keeps_reply_and_restores_callbacks(self):
        import test_guardian_poll_authority as Q
        q=Q.PollAuthorityTests();q.setUp();self.addCleanup(q.tearDown)
        channel=Q.K;server=q.server;t=Timings()
        server.verify_ready=lambda state: {'databaseReady':True}
        server.verify_completed=None;server.custody=None
        before=(channel.manager,channel.process,channel.receive,server.read_state,server.verify_ready)
        with t.channel_spans(server,channel):
            peer=q.request();self.assertTrue(server.serve_one())
            self.assertTrue(json.loads(peer.recv(16384))['allowed'])
        self.assertEqual(before,(channel.manager,channel.process,channel.receive,server.read_state,server.verify_ready))
        rows=t.snapshot();self.assertEqual(rows['channel.read_state']['calls'],1)
        self.assertEqual(rows['channel.receive']['calls'],1)
        self.assertEqual(rows['channel.manager']['calls'],1)
        self.assertEqual(server.requests,1);self.assertFalse(server.failed)
    def test_custody_exception_keeps_identity_and_hides_secret(self):
        t=Timings();error=ValueError('DO_NOT_RECORD');calls=[]
        def handle(payload,ids):calls.append((payload,ids));raise error
        custody=types.SimpleNamespace(handle=handle)
        server=types.SimpleNamespace(read_state=lambda:None,verify_ready=lambda s:True,
            verify_completed=lambda s:True,custody=custody)
        channel=types.SimpleNamespace(manager=lambda n:None,process=lambda p:None,receive=lambda s:None)
        original=channel.receive
        with self.assertRaises(ValueError) as caught:
            with t.channel_spans(server,channel):custody.handle('DO_NOT_RECORD',['private-id'])
        self.assertIs(caught.exception,error);self.assertIs(custody.handle,handle)
        self.assertIs(channel.receive,original);self.assertEqual(calls,[('DO_NOT_RECORD',['private-id'])])
        self.assertEqual(t.snapshot()['channel.custody']['failed'],1)
        self.assertNotIn('DO_NOT_RECORD',json.dumps(t.snapshot()));self.assertNotIn('private-id',json.dumps(t.snapshot()))
    def test_invalid_callback_refuses_before_changing_any_hook(self):
        t=Timings();server=types.SimpleNamespace(read_state=None,verify_ready=lambda s:True,
            verify_completed=None,custody=None)
        channel=types.SimpleNamespace(manager=lambda n:None,process=lambda p:None,receive=lambda s:None)
        original=channel.manager
        with self.assertRaises(AssertionError):
            with t.channel_spans(server,channel):self.fail('unreachable')
        self.assertIs(channel.manager,original);self.assertEqual(t.snapshot(),{})

if __name__=='__main__':unittest.main()
