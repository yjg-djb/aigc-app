"""Real Unix request framing; explicit local authority/unit fixtures only."""
import contextlib,json,os,socket,tempfile,threading,time,types,unittest,uuid
from pathlib import Path
from unittest.mock import Mock,patch
import production_runtime_guardian as P
import runtime_guardian as G
import maintenance_owner_channel as K

class PollAuthorityTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(prefix='ido-poll-auth-',dir='/run')
        self.path=Path(self.tmp.name)/'maintenance.sock'
        self.listener=socket.socket(socket.AF_UNIX,socket.SOCK_SEQPACKET)
        self.listener.bind(str(self.path));self.listener.listen(4);self.listener.settimeout(.1)
        self.control_listener,self.control_peer=socket.socketpair(socket.AF_UNIX,socket.SOCK_SEQPACKET)
        self.clients=[];self.valid=True;self.events=[];self.operation=str(uuid.uuid4())
        self.state={'revision':1}
        self.server=object.__new__(K.RootControl)
        self.server.listener=self.listener;self.server.enabled=True;self.server.failed=False;self.server.requests=0
        self.server.process=None;self.server.completed=None;self.server.continuation=True;self.server.ready={}
        self.server.s=dict(uid=os.geteuid(),gid=os.getegid(),main='fixture.service',rootProcess=K.process(os.getpid()),operationId=self.operation)
        self.server.journal=types.SimpleNamespace(plan={'expiresAt':time.time()+300},_check=Mock(),_run_allowed=Mock(),lease=types.SimpleNamespace(readonly_sources=contextlib.nullcontext))
        self.server.authenticate=self.authenticate;self.server.read_state=lambda:self.state
        self.g=object.__new__(P.ProductionGuardian)
        self.g._owner=lambda:types.SimpleNamespace(server=self.server)
        self.control=types.SimpleNamespace(listener=self.control_listener,guard=Mock(side_effect=self.authenticate),guard_state=Mock())
        self.g.control=self.control
        self.g.exchange=types.SimpleNamespace(exported=False,poll=Mock(side_effect=lambda:self.events.append('recovery') or 'pending'))
        self.manager=patch.object(K,'manager',return_value=dict(MainPID=str(os.getpid()),NRestarts='0',InvocationID='a'*32))
        self.manager.start()
    def tearDown(self):
        self.manager.stop()
        for c in self.clients:c.close()
        self.listener.close();self.control_listener.close();self.control_peer.close();self.tmp.cleanup()
    def authenticate(self):
        self.events.append('authenticate')
        if not self.valid:raise ValueError('FIXTURE_SOURCE_CHANGED')
        return True
    def request(self,*,malformed=False,disconnect=False):
        c=socket.socket(socket.AF_UNIX,socket.SOCK_SEQPACKET);self.clients.append(c);c.settimeout(1);c.connect(str(self.path))
        value=dict(format=K.FORMAT,operationId=self.operation,action='run',stateSha256=K.sha(K.canonical(self.state)))
        if malformed:value['operationId']='wrong-operation'
        c.send(K.canonical(value))
        if disconnect:c.close()
        return c
    def assert_refused_connection(self,c):
        # Linux may reset a socket closed with an unread request frame.
        try:self.assertEqual(c.recv(16384),b'')
        except ConnectionResetError:pass

    def prepare_exported(self, *, exported=True):
        self.g.exchange.exported = exported
        self.server.ready = {'databaseIds': {'app-db': 'a'*64, 'identity-db': 'b'*64}}
        self.server.verify_ready = lambda state: self.server.ready
        self.server.custody = Mock()
        self.server.custody.handle.return_value = K.base64.b64encode(b'PENDING').decode()
        self.server.s['endpoint'] = str(self.path)
        self.path.chmod(0o660)
        return K.Client(self.server.s, lambda: None)

    def test_idle_and_run_after_export_do_not_advance_receipt(self):
        self.prepare_exported()
        G.check_maintenance_authority(self.g, self.control)
        client = self.request()
        G.check_maintenance_authority(self.g, self.control)
        self.assertTrue(json.loads(client.recv(16384))['allowed'])
        self.g.exchange.poll.assert_not_called()

    def test_slow_receipt_step_uses_recovery_reply_turn(self):
        self.check_slow_step(exported=True)

    def test_slow_export_step_uses_recovery_reply_turn(self):
        self.check_slow_step(exported=False)

    def check_slow_step(self, *, exported):
        client = self.prepare_exported(exported=exported)
        def advance():
            time.sleep(21)
            return 'pending'
        self.g.exchange.poll.side_effect = advance
        observations, errors = [], []
        def owner_requests():
            try:
                for action in ('run', 'run', 'recovery-status', 'run'):
                    start = time.monotonic()
                    if action == 'run':
                        self.assertTrue(client.request('run', self.state))
                    else:
                        self.assertEqual(client.custody(action, b'receipt', self.state,
                                         expires_at=self.server.journal.plan['expiresAt']), b'PENDING')
                    observations.append(time.monotonic()-start)
            except Exception as error:
                errors.append(error)
        thread = threading.Thread(target=owner_requests)
        thread.start()
        try:
            deadline = time.monotonic()+55
            while thread.is_alive() and time.monotonic()<deadline:
                G.check_maintenance_authority(self.g, self.control)
        finally:
            thread.join(5)
        self.assertFalse(thread.is_alive())
        self.assertEqual(errors, [])
        self.assertEqual(len(observations), 4)
        self.assertLess(max(observations[0], observations[1], observations[3]), 20)
        self.assertGreaterEqual(observations[2], 21)
        self.g.exchange.poll.assert_called_once()

    def test_changed_scope_during_receipt_step_refuses_response(self):
        self.prepare_exported()
        def revoke():
            self.valid = False
            return 'pending'
        self.g.exchange.poll.side_effect = revoke
        with socket.socket(socket.AF_UNIX,socket.SOCK_SEQPACKET) as client:
            client.connect(str(self.path))
            client.send(K.canonical(dict(format=K.FORMAT, operationId=self.operation,
                action='backup-custody', stateSha256=K.sha(K.canonical(self.state)),
                payload={'mode':'recovery-status','data':'cg=='})))
            with self.assertRaisesRegex(ValueError, 'MAINTENANCE_FAILED'):
                G.check_maintenance_authority(self.g, self.control)
            self.assert_refused_connection(client)
        self.assertTrue(self.server.failed)
        self.assertEqual(self.server.requests, 0)

    def test_success_keeps_real_request_pre_and_post_authentication(self):
        c=self.request()
        self.assertIs(G.check_maintenance_authority(self.g,self.control),True)
        self.assertTrue(json.loads(c.recv(16384))['allowed'])
        self.assertEqual(self.server.requests,1)
        self.assertEqual(self.events,['authenticate','authenticate'])
        self.control.guard.assert_not_called()
    def test_each_new_request_reauthenticates_without_cached_proof(self):
        for _ in range(2):
            c=self.request();G.check_maintenance_authority(self.g,self.control)
            self.assertTrue(json.loads(c.recv(16384))['allowed'])
        self.assertEqual(self.events.count('authenticate'),4);self.assertEqual(self.server.requests,2)
    def test_idle_authenticates_without_advancing_export(self):
        G.check_maintenance_authority(self.g,self.control)
        self.control.guard.assert_called_once();self.assertEqual(self.events,['authenticate'])
        self.g.exchange.poll.assert_not_called()
    def test_success_does_not_authorize_next_idle_iteration_after_revocation(self):
        c=self.request();G.check_maintenance_authority(self.g,self.control);c.recv(16384)
        self.valid=False
        with self.assertRaisesRegex(ValueError,'FIXTURE_SOURCE_CHANGED'):G.check_maintenance_authority(self.g,self.control)
        self.g.exchange.poll.assert_not_called()
    def test_source_change_before_request_refuses_and_stops_recovery(self):
        c=self.request();self.valid=False
        with self.assertRaisesRegex(ValueError,'MAINTENANCE_FAILED'):G.check_maintenance_authority(self.g,self.control)
        self.assert_refused_connection(c);self.assertEqual(self.server.requests,0)
        self.g.exchange.poll.assert_not_called()
    def test_source_change_inside_request_rejected_by_original_post_guard(self):
        def changed():self.valid=False;return self.state
        self.server.read_state=changed;c=self.request()
        with self.assertRaisesRegex(ValueError,'MAINTENANCE_FAILED'):G.check_maintenance_authority(self.g,self.control)
        self.assertEqual(c.recv(16384),b'');self.assertEqual(self.server.requests,0)
        self.assertEqual(self.events,['authenticate','authenticate']);self.g.exchange.poll.assert_not_called()
    def test_authenticated_invalid_request_is_terminal(self):
        c=self.request(malformed=True)
        with self.assertRaisesRegex(ValueError,'MAINTENANCE_FAILED'):G.check_maintenance_authority(self.g,self.control)
        self.assertEqual(c.recv(16384),b'');self.g.exchange.poll.assert_not_called()
    def test_unauthenticated_request_does_not_suppress_idle_authentication(self):
        self.server.s['uid']=os.geteuid()+1;c=self.request()
        G.check_maintenance_authority(self.g,self.control)
        self.assert_refused_connection(c);self.assertFalse(self.server.failed)
        self.control.guard.assert_called_once();self.assertEqual(self.server.requests,0)
    def test_failed_send_does_not_authorize_loop_even_if_counter_advanced(self):
        self.request(disconnect=True)
        with self.assertRaisesRegex(ValueError,'MAINTENANCE_FAILED'):G.check_maintenance_authority(self.g,self.control)
        self.assertTrue(self.server.failed);self.assertEqual(self.server.requests,1)
        self.g.exchange.poll.assert_not_called()
    def test_counter_corruption_refuses_instead_of_claiming_authentication(self):
        for bad in (True,-1):
            self.server.requests=bad
            with self.assertRaisesRegex(ValueError,'MAINTENANCE_REQUEST_COUNTER'):G.check_maintenance_authority(self.g,self.control)
        self.g.exchange.poll.assert_not_called()
    def test_counter_jump_refuses(self):
        self.request()
        self.server.serve_one=lambda **kwargs:setattr(self.server,'requests',2)
        with self.assertRaisesRegex(ValueError,'MAINTENANCE_REQUEST_COUNTER'):G.check_maintenance_authority(self.g,self.control)
        self.g.exchange.poll.assert_not_called()
    def test_completed_owner_does_not_repeat_recovery_but_idle_authority_remains(self):
        self.server.completed={};G.check_maintenance_authority(self.g,self.control)
        self.control.guard.assert_called_once();self.g.exchange.poll.assert_not_called()
    def delayed(self,callback):
        errors=[]
        def send():
            try:time.sleep(.3);callback()
            except BaseException as e:errors.append(e)
        thread=threading.Thread(target=send);thread.start();return thread,errors
    def test_delayed_request_wakes_same_poll_without_an_idle_authentication(self):
        clients=[];thread,errors=self.delayed(lambda:clients.append(self.request()))
        try:G.check_maintenance_authority(self.g,self.control)
        finally:thread.join(timeout=2)
        self.assertFalse(thread.is_alive());self.assertEqual(errors,[])
        self.assertEqual(self.server.requests,1)
        self.assertTrue(json.loads(clients[0].recv(16384))['allowed'])
        self.assertEqual(self.events,['authenticate','authenticate'])
        self.control.guard.assert_not_called()
    def test_source_revoked_while_waiting_still_refuses_delayed_request(self):
        clients=[]
        def revoked():self.valid=False;clients.append(self.request())
        thread,errors=self.delayed(revoked)
        try:
            with self.assertRaisesRegex(ValueError,'MAINTENANCE_FAILED'):
                G.check_maintenance_authority(self.g,self.control)
        finally:thread.join(timeout=2)
        self.assertFalse(thread.is_alive());self.assertEqual(errors,[])
        self.assert_refused_connection(clients[0]);self.assertEqual(self.server.requests,0)
        self.g.exchange.poll.assert_not_called()
    def test_runtime_control_wakes_wait_and_keeps_source_authentication(self):
        seen=[];original=P.select.select
        def selected(*args):
            value=original(*args);seen.append(value[0]);return value
        thread,errors=self.delayed(lambda:self.control_peer.send(b'fixture-wakeup'))
        try:
            with patch.object(P.select,'select',side_effect=selected):
                G.check_maintenance_authority(self.g,self.control)
        finally:thread.join(timeout=2)
        self.assertFalse(thread.is_alive());self.assertEqual(errors,[])
        self.assertEqual(seen,[[self.control_listener]])
        self.control.guard.assert_called_once();self.assertEqual(self.server.requests,0)
        self.assertEqual(self.events,['authenticate'])
    def test_idle_wait_is_bounded_and_still_fully_authenticates(self):
        with patch.object(P.select,'select',wraps=P.select.select) as wait:
            G.check_maintenance_authority(self.g,self.control)
        wait.assert_called_once_with([self.listener,self.control_listener],[],[],.5)
        self.control.guard.assert_called_once()
        self.assertEqual(self.events,['authenticate'])
    def test_legacy_poll_success_does_not_replace_explicit_authentication(self):
        legacy=types.SimpleNamespace(poll_maintenance=Mock(return_value=True))
        self.assertFalse(G.check_maintenance_authority(legacy,self.control))
        self.control.guard.assert_called_once();legacy.poll_maintenance.assert_not_called()
    def test_bad_sealed_callback_or_truthy_result_refuses(self):
        for callback in (True,lambda:False,lambda:1):
            with self.assertRaisesRegex(ValueError,'GUARDIAN_MAINTENANCE_AUTHENTICATION'):
                G.check_maintenance_authority(types.SimpleNamespace(poll_maintenance_and_authenticate=callback),self.control)
    def test_root_control_poison_stops_before_poll_or_recovery(self):
        c=object.__new__(P.C.RootRuntimeControl);c.pid=os.getpid();c.poisoned=True;c.lease=types.SimpleNamespace(assert_held=Mock())
        adapter=types.SimpleNamespace(poll_maintenance_and_authenticate=Mock(return_value=True))
        with self.assertRaisesRegex(ValueError,'ROOT_CONTROL_REVOKED'):G.check_maintenance_authority(adapter,c)
        adapter.poll_maintenance_and_authenticate.assert_not_called()
    def test_changed_root_control_process_stops_before_poll(self):
        c=object.__new__(P.C.RootRuntimeControl);c.pid=os.getpid()+1;c.poisoned=False;c.lease=types.SimpleNamespace(assert_held=Mock())
        adapter=types.SimpleNamespace(poll_maintenance_and_authenticate=Mock(return_value=True))
        with self.assertRaisesRegex(ValueError,'ROOT_CONTROL_REVOKED'):G.check_maintenance_authority(adapter,c)
        adapter.poll_maintenance_and_authenticate.assert_not_called()
    def test_lost_lease_stops_before_poll(self):
        c=object.__new__(P.C.RootRuntimeControl);c.pid=os.getpid();c.poisoned=False
        c.lease=types.SimpleNamespace(assert_held=Mock(side_effect=ValueError('FIXTURE_LEASE_LOST')))
        adapter=types.SimpleNamespace(poll_maintenance_and_authenticate=Mock(return_value=True))
        with self.assertRaisesRegex(ValueError,'FIXTURE_LEASE_LOST'):G.check_maintenance_authority(adapter,c)
        adapter.poll_maintenance_and_authenticate.assert_not_called()

if __name__=='__main__':unittest.main(verbosity=2)
