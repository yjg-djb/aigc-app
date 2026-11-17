"""Prepare test-only stage measurement for the next bounded investigation."""
from pathlib import Path
P=Path(__file__).resolve().parent;O=Path('C:/Users/pp/Documents/Codex/ido-account-deletion/ops/launch-release-20261112')
D=P/'diagnostic-sources';D.mkdir()
raw=(O/'formal_timing_fixture.py').read_text(encoding='utf8')
raw=raw.replace('import threading,time','import threading,time\nfrom contextlib import contextmanager')
raw+='''
    @contextmanager
    def channel_spans(self,server,channel):
        """Measure existing calls; no arguments, results, keys or error text."""
        targets=[(channel,'manager','channel.manager'),(channel,'process','channel.process'),
            (channel,'receive','channel.receive'),(server,'read_state','channel.read_state'),
            (server,'verify_ready','channel.verify_ready')]
        if server.verify_completed is not None:
            targets.append((server,'verify_completed','channel.verify_completed'))
        if server.custody is not None:
            targets.append((server.custody,'handle','channel.custody'))
        selected=[(obj,name,label,getattr(obj,name)) for obj,name,label in targets]
        assert all(callable(original) for obj,name,label,original in selected)
        installed=[]
        try:
            for obj,name,label,original in selected:
                setattr(obj,name,self.wrap(label,original));installed.append((obj,name,original))
            yield
        finally:
            for obj,name,original in reversed(installed):setattr(obj,name,original)
'''
(D/'formal_timing_fixture.py').write_text(raw,encoding='utf8',newline='\n')
raw=(O/'formal_activation_fixture.py').read_text(encoding='utf8')
old='    guardian=None\n    try:';new='    guardian=None\n    channel_spans=timings.channel_spans(server,P.K)\n    channel_spans.__enter__()\n    try:'
assert raw.count(old)==1;raw=raw.replace(old,new)
old='    finally:\n        T.H.configuration=old_configuration'
new='    finally:\n        channel_spans.__exit__(None,None,None)\n        T.H.configuration=old_configuration'
assert raw.count(old)==1;raw=raw.replace(old,new)
(D/'formal_activation_fixture.py').write_text(raw,encoding='utf8',newline='\n')
raw=(O/'test_formal_timing_fixture.py').read_text(encoding='utf8')
raw=raw.replace('import json,unittest','import json,unittest,types')
addition='''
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

'''
assert raw.count("if __name__=='__main__':unittest.main()")==1
raw=raw.replace("if __name__=='__main__':unittest.main()",addition+"if __name__=='__main__':unittest.main()")
(D/'test_formal_timing_fixture.py').write_text(raw,encoding='utf8',newline='\n')
for f in D.glob('*.py'):compile(f.read_bytes(),str(f),'exec')
runner=(P/'run_checks.py').read_text(encoding='utf8')
start=runner.index('names=');end=runner.index('\n',start)
runner=runner[:start]+"names=['test_formal_timing_fixture']"+runner[end:]
runner=runner.replace("P/'sources'","P/'diagnostic-sources'").replace("'unit.stdout'","'diagnostic.stdout'").replace("'unit.stderr'","'diagnostic.stderr'")
(P/'run_diagnostic_checks.py').write_text(runner,encoding='utf8',newline='\n')
print('Prepared test-only channel spans; production bundle unchanged.')
