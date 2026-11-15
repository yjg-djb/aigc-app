"""Focused routing/writer boundaries; systemd and peer identity are explicit fakes."""
import ast
import json
import os
from pathlib import Path
import tempfile
import types
import unittest
from unittest.mock import Mock
import root_runtime_control as C

class OpenTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(prefix='ido-release-boundary-')
        self.path=Path(self.temp.name);self.file=self.path/'open.json'
        self.control=C.RootRuntimeControl.__new__(C.RootRuntimeControl);c=self.control
        c.selection={'operationId':'test-operation'};c.peer=Mock(return_value=({'pid':123},{}))
        c.guard=Mock();c.log=types.SimpleNamespace(write=Mock());c.used=set();c.prepared=None;c.granted=False
        c.recheck_paths=Mock();c.admission=os.open(self.path,os.O_RDONLY|os.O_DIRECTORY)
        c.authorize_open=Mock(return_value=True)
        c.gate=types.SimpleNamespace(RECORD=b'bound-root-record',verify=lambda:self.file.exists())
        self.request=dict(format=C.FORMAT,operationId='test-operation',action='open',payload=None)
    def tearDown(self):os.close(self.control.admission);self.temp.cleanup()
    def call(self):return self.control.dispatch(None,self.request)
    def test_open_writes_exact_root_readonly_record(self):
        self.assertEqual(self.call(),{'status':'admission-opened'})
        self.assertEqual(self.file.read_bytes(),b'bound-root-record')
        self.assertEqual(self.file.stat().st_uid,0);self.assertEqual(self.file.stat().st_mode&0o777,0o444)
        self.assertEqual(self.control.log.write.call_args_list[0].args[0],'open-attempt.json')
        self.assertEqual(self.control.log.write.call_args_list[-1].args[0],'open-confirmed.json')
    def test_missing_authorizer_never_opens(self):
        self.control.authorize_open=None
        with self.assertRaisesRegex(ValueError,'OPEN_PHASE'):self.call()
        self.assertFalse(self.file.exists());self.assertIn('open',self.control.used)
    def test_denied_authorization_never_opens_and_consumes_attempt(self):
        self.control.authorize_open.return_value=False
        with self.assertRaisesRegex(ValueError,'OPEN_UNAUTHORIZED'):self.call()
        self.assertFalse(self.file.exists())
        with self.assertRaisesRegex(ValueError,'NO_REPLAY'):self.call()
    def test_existing_record_not_overwritten(self):
        self.file.write_bytes(b'foreign')
        with self.assertRaisesRegex(ValueError,'ALREADY_OPEN'):self.call()
        self.assertEqual(self.file.read_bytes(),b'foreign')
    def test_replay_does_not_authorize_twice(self):
        self.call()
        with self.assertRaisesRegex(ValueError,'NO_REPLAY'):self.call()
        self.control.authorize_open.assert_called_once()
    def test_open_after_prepare_is_refused(self):
        self.control.prepared={}
        with self.assertRaisesRegex(ValueError,'OPEN_PHASE'):self.call()
        self.assertFalse(self.file.exists())
    def test_lost_lease_blocks_before_attempt(self):
        self.control.guard.side_effect=ValueError('LEASE_EXPIRED')
        with self.assertRaisesRegex(ValueError,'LEASE_EXPIRED'):self.call()
        self.control.log.write.assert_not_called();self.assertFalse(self.file.exists())
    def test_foreign_peer_cannot_claim_attempt(self):
        self.control.peer.side_effect=ValueError('FOREIGN_PEER')
        with self.assertRaisesRegex(ValueError,'FOREIGN_PEER'):self.call()
        self.control.log.write.assert_not_called();self.assertFalse(self.file.exists())

class RoutingTests(unittest.TestCase):
    def setUp(self):
        tree=ast.parse(Path('staged_service_entry.py').read_bytes())
        method=next(n for n in ast.walk(tree) if isinstance(n,ast.FunctionDef) and n.name=='guarded')
        self.client=types.SimpleNamespace(guard=Mock(return_value=True))
        self.stop=types.SimpleNamespace(is_set=Mock(return_value=False))
        def require(value,code):
            if value is not True:raise ValueError(code)
        self.env=dict(client=self.client,stop=self.stop,continuation=None,require=require)
        exec(compile(ast.Module(body=[method],type_ignores=[]),'actual-staged-entry-guard','exec'),self.env)
        self.guard=self.env['guarded']
    def test_maintenance_without_runtime_uses_original_channel(self):
        self.env['continuation']=types.SimpleNamespace(runtime_guard=lambda _:False)
        self.assertTrue(self.guard('run',{'state':1}));self.client.guard.assert_called_once_with('run',{'state':1})
    def test_verified_runtime_uses_runtime_authority(self):
        self.env['continuation']=types.SimpleNamespace(runtime_guard=lambda _:True)
        self.assertTrue(self.guard('run',{}));self.client.guard.assert_not_called()
    def test_revoked_runtime_is_terminal(self):
        self.env['continuation']=types.SimpleNamespace(runtime_guard=Mock(side_effect=ValueError('GRANT_REVOKED')))
        with self.assertRaisesRegex(ValueError,'GRANT_REVOKED'):self.guard('run',{})
        self.client.guard.assert_not_called()
    def test_truthy_nonboolean_cannot_bypass(self):
        self.env['continuation']=types.SimpleNamespace(runtime_guard=lambda _:'yes')
        with self.assertRaisesRegex(ValueError,'RUNTIME_GUARD_RESULT'):self.guard('run',{})
        self.client.guard.assert_not_called()
    def test_stop_remains_on_original_independent_guard(self):
        runtime=Mock(side_effect=ValueError('GRANT_REVOKED'));self.env['continuation']=types.SimpleNamespace(runtime_guard=runtime)
        self.assertTrue(self.guard('stop',{}));runtime.assert_not_called();self.client.guard.assert_called_once_with('stop',{})
    def test_cancel_before_runtime_authorization(self):
        self.stop.is_set.return_value=True;runtime=Mock(return_value=True)
        self.env['continuation']=types.SimpleNamespace(runtime_guard=runtime)
        with self.assertRaisesRegex(ValueError,'STAGED_CANCELLED'):self.guard('run',{})
        runtime.assert_not_called();self.client.guard.assert_not_called()

if __name__=='__main__':unittest.main(verbosity=2)
