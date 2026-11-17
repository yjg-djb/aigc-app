"""Focused routing/writer boundaries; systemd and peer identity are explicit fakes."""
import ast
import json
import os
from pathlib import Path
import tempfile
import time
import types
import unittest
import uuid
from unittest.mock import Mock,patch
import root_runtime_control as C

class EvidenceTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(prefix='ido-owner-evidence-');self.path=Path(self.temp.name)
        execution=uuid.uuid4().hex;operation=str(uuid.uuid4());pins={'manifest':'a'*64,'template':'b'*64}
        containers={r:C.B.sha(r.encode()) for r in C.P.SERVICES}
        self.state=dict(format='ido-linux-supervisor-state-v1',executionId=execution,authoritySha256='c'*64,
            runtimeTemplateSha256=pins['template'],revision=9,status='ready',pending=None,
            resources=dict(container=containers,network={r:C.B.sha(r.encode()) for r in C.P.ALL_NETWORKS},
                volume={r:'ido-mobile-candidate-v1-'+execution+'-'+r for r in C.P.ROLES}))
        self.phase=dict(format=C.P.FORMAT,operationId=operation,planSha256='d'*64,runtimeTemplateSha256=pins['template'],
            phase='services-ready',revision=14,expiresAt=int(time.time())+180,stateRevision=9,stateSha256=C.P.digest(self.state),
            startClaim=dict(stateRevision=1,stateSha256='e'*64),
            promotion=dict(stateRevision=3,stateSha256='f'*64,evidenceSha256='0'*64,databaseIds={r:containers[r] for r in C.P.ROLES}),
            containers={r:dict(id=v,configSha256='1'*64,startDispatched=True) for r,v in containers.items()})
        C.P.correlate(self.phase,self.state)
        self.state_path=self.path/'state.json'
        self.write(self.state_path,C.B.canonical(self.state)+b'\n',0o600)
        self.write(self.path/('launch0149-phase-'+operation+'.json'),C.B.canonical(self.phase),0o600)
        activation=self.path/('launch0149-activation-'+operation);activation.mkdir(mode=0o700);os.chown(activation,1000,1000)
        verified=dict(format='ido-launch0149-policy-admission-v1',status='policy-and-admission-verified',operationId=operation,
            databaseIds=self.phase['promotion']['databaseIds'],admissionOpened=True,routes=dict(status='all-required-routes-verified'))
        self.write(activation/'verified.json',C.B.canonical(verified),0o400)
        self.control=C.RootRuntimeControl.__new__(C.RootRuntimeControl);c=self.control
        c.owner=os.open(self.path,os.O_RDONLY|os.O_DIRECTORY);c.guard=Mock();c.recheck_paths=Mock()
        c.selection=dict(executionId=execution,operationId=operation,authoritySha256='c'*64,runtimePins=pins)
        c.gate=types.SimpleNamespace(verify=lambda:True)
    def write(self,path,raw,mode):
        path.write_bytes(raw);path.chmod(mode);os.chown(path,1000,1000)
    def tearDown(self):os.close(self.control.owner);self.temp.cleanup()
    def evidence(self):
        result,fd=self.control.evidence();os.close(fd);return result
    def test_original_journal_newline_binds_canonical_state_digest(self):
        result=self.evidence()
        self.assertEqual(result['stateSha256'],C.P.digest(self.state))
        self.assertNotEqual(result['stateSha256'],C.B.sha(self.state_path.read_bytes()))
    def test_missing_original_writer_newline_is_refused(self):
        self.state_path.write_bytes(C.B.canonical(self.state))
        with self.assertRaisesRegex(ValueError,'OWNER_EVIDENCE'):self.evidence()
    def test_additional_whitespace_is_refused(self):
        for raw in (C.B.canonical(self.state)+b'\n\n',b' '+C.B.canonical(self.state)+b'\n'):
            self.state_path.write_bytes(raw)
            with self.assertRaisesRegex(ValueError,'OWNER_EVIDENCE'):self.evidence()
    def test_changed_state_still_requires_phase_binding(self):
        changed=dict(self.state,revision=10);self.state_path.write_bytes(C.B.canonical(changed)+b'\n')
        with self.assertRaises(ValueError):self.evidence()

class OpenTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(prefix='ido-release-boundary-')
        self.path=Path(self.temp.name);self.file=self.path/'open.json'
        self.control=C.RootRuntimeControl.__new__(C.RootRuntimeControl);c=self.control
        c.selection={'operationId':'test-operation'};c.peer=Mock(return_value=({'pid':123},{}))
        c.guard=Mock();c.log=types.SimpleNamespace(write=Mock());c.used=set();c.prepared=None;c.granted=False
        c.release_configuration=None;c.restore_workers=None;c.release_config=None;c.workers=None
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

class StopEntryTests(unittest.TestCase):
    def setUp(self):
        import owner_release_fixture as E,runtime_guardian as G
        self.E=E;self.G=G
        self.temp=tempfile.TemporaryDirectory(prefix='stop-selection-',dir=Path.cwd());root=Path(self.temp.name)
        base=root/'release-success';base.mkdir();runtime=root/'runtime';runtime.mkdir();gate=runtime/'admission';gate.mkdir()
        self.open=gate/'open.json';self.open.write_bytes(b'open fixture');self.open.chmod(0o444)
        release=dict(ownerUnit='selected-owner.service',guardianUnit='selected-root.service',user='selected-user',endpoint=str(root/'endpoint'))
        pins=dict(manifest='a'*64,template='b'*64);operation=str(uuid.uuid4())
        self.config=dict(ownerUnit=release['ownerUnit'],guardianUnit=release['guardianUnit'],ownerUser=release['user'],
            selection=dict(endpointDirectory=release['endpoint'],runtimePins=pins,operationId=operation,admissionDirectory=str(gate)))
        self.file=base/'release-guardian.json';self.save()
        self.package=types.SimpleNamespace(root=root,digest='d'*64,recheck=Mock(),payload=dict(arguments=dict(
            base={'$path':str(base)},fixture={'release':release},newer={'$runtime':dict(root=str(runtime),pins=pins)},plan={'operationId':operation})))
        self.old_identity=(G.A.MAIN,G.A.SERVICE_USER)
    def save(self):self.file.write_bytes(C.B.canonical(self.config));self.file.chmod(0o400)
    def tearDown(self):self.G.A.MAIN,self.G.A.SERVICE_USER=self.old_identity;self.temp.cleanup()
    def test_stop_entry_with_open_gate_delegates_without_runtime_reconstruction(self):
        # Guardian effects are explicit fakes here; actual stop is covered by
        # real systemd guardian tests and the complete six-service rehearsal.
        def independent_stop(config,package):
            self.assertTrue(self.open.exists());self.assertIs(package,self.package)
            self.open.unlink();return {'status':'fixture-independent-stop-called'}
        with patch.object(self.E,'Package',return_value=self.package),patch.object(self.E,'decode',side_effect=AssertionError('EARLY_RUNTIME_RECONSTRUCTION')) as decode,\
            patch.object(self.G,'stop',side_effect=independent_stop) as stop,patch.object(self.E.sys,'argv',['fixture','stop','unused','d'*64]):
            self.E.main();decode.assert_not_called();stop.assert_called_once()
        self.assertFalse(self.open.exists())
    def test_changed_owner_is_refused_before_stop(self):
        self.config['ownerUnit']='foreign.service';self.save()
        with patch.object(self.G,'stop') as stop:
            with self.assertRaises(AssertionError):self.E.stop_selected(self.package)
            stop.assert_not_called()
        self.assertTrue(self.open.exists())
    def test_changed_admission_path_is_refused_before_stop(self):
        self.config['selection']['admissionDirectory']='/foreign/admission';self.save()
        with patch.object(self.G,'stop') as stop:
            with self.assertRaises(AssertionError):self.E.stop_selected(self.package)
            stop.assert_not_called()
        self.assertTrue(self.open.exists())
    def test_failed_capsule_recheck_does_not_reach_stop(self):
        self.package.recheck.side_effect=ValueError('CAPSULE_CHANGED')
        with patch.object(self.G,'stop') as stop:
            with self.assertRaisesRegex(ValueError,'CAPSULE_CHANGED'):self.E.stop_selected(self.package)
            stop.assert_not_called()
        self.assertTrue(self.open.exists())

class FailureStopTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(prefix='failure-stop-',dir=Path.cwd());self.base=Path(self.temp.name)
        self.directory=self.base/'deployment/guardian';self.directory.mkdir(parents=True)
        self.names=dict(main='selected-main.service',recovery='selected-recovery.service')
        self.operation=str(uuid.uuid4());self.fixture=dict(releaseConfigSha256='d'*64,release=dict(ownerUnit=self.names['main']))
        self.arm=dict(format='ido-launch0149-guardian-arm-v1',capsuleSha256='d'*64,operationId=self.operation,ownerUnit=self.names['main'])
        tree=ast.parse(Path('owner_start_fixture.py').read_bytes())
        method=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='stop_failed_owner')
        self.command=Mock();self.env=dict(H=types.SimpleNamespace(command=self.command),time=time,
            C=types.SimpleNamespace(observe=Mock(),drained=Mock(return_value=True)))
        exec(compile(ast.Module(body=[method],type_ignores=[]),'actual-owner-failure-stop','exec'),self.env)
    def tearDown(self):self.temp.cleanup()
    def write_arm(self):
        path=self.directory/'arm.json';path.write_bytes(C.B.canonical(self.arm));path.chmod(0o400)
    def stop(self,answer):
        self.env['stop_failed_owner'](self.base,self.fixture,self.names,types.SimpleNamespace(plan={'operationId':self.operation}),None,answer)
    def test_armed_guardian_owns_stop_and_original_error_is_retained(self):
        self.write_arm();answer={'errorCode':'RUNTIME_HANDOFF_SYSTEMD_READ','status':'failed'}
        self.stop(answer);self.command.assert_not_called()
        self.assertEqual(answer,dict(errorCode='RUNTIME_HANDOFF_SYSTEMD_READ',status='failed',independentGuardianStopPending=True))
    def test_pre_arm_failure_keeps_original_owner_stop(self):
        answer={};self.stop(answer);self.command.assert_called_once()
        self.assertTrue(answer['failedAttemptOwnerDrained']);self.assertNotIn('independentGuardianStopPending',answer)
    def test_foreign_arm_refuses_and_does_not_fall_back_to_early_stop(self):
        self.arm['operationId']=str(uuid.uuid4());self.write_arm()
        with self.assertRaises(AssertionError):self.stop({})
        self.command.assert_not_called()
    def test_non_release_failure_keeps_original_stop(self):
        self.fixture={};answer={};self.stop(answer);self.command.assert_called_once()
        self.assertTrue(answer['failedAttemptOwnerDrained'])

if __name__=='__main__':unittest.main(verbosity=2)
