"""Real Linux grant metadata and synthetic manager boundaries; not host acceptance."""
import copy
import os
from pathlib import Path
import tempfile
import time
import types
import unittest
from unittest.mock import patch
import release_activation as A
from test_release_activation import ActivationTests


def manager(process):
    return dict(Id=A.MAIN,MainPID=str(process['pid']),InvocationID=process['invocationId'],Type='exec',
        NotifyAccess='main',WatchdogUSec='5min',RuntimeMaxUSec='infinity',ActiveState='active',SubState='running',Restart='no',
        NeedDaemonReload='no',KillMode='mixed',User='ecs-user',FragmentPath='/fixture/main.service',
        DropInPaths='/fixture/staged.conf',unitFilesSha256='1'*64)


class HandoffTests(unittest.TestCase):
    def setUp(self):
        self.base=ActivationTests('runTest');self.base.setUp();self.owner=self.base.owner
        self.env=patch.dict(os.environ,INVOCATION_ID='a'*32);self.env.start()
        self.process=A.process_identity();self.process['uid']=1000
        self.identity=patch.object(A,'process_identity',lambda:copy.deepcopy(self.process));self.identity.start()
        self.manager=manager(self.process)
        self.owner.inputs.pins={'manifest':'1'*64,'template':'2'*64}
        self.owner.journal.id='3'*32;self.owner.journal.snapshot={'status':'ready','resourceIds':copy.deepcopy(self.base.ids)}
        self.base.run_activation();self.session=self.owner.activation
        self.tmp=tempfile.TemporaryDirectory(dir='/test-root');self.root=Path(self.tmp.name);self.root.chmod(0o755)
        self.path=self.root/'grant.json';self.dispatches=0;self.mutate=None
    def tearDown(self):
        self.identity.stop();self.env.stop();self.tmp.cleanup();self.base.tearDown()
    def request(self,value):
        self.dispatches+=1
        if self.mutate:value=self.mutate(copy.deepcopy(value))
        fd=os.open(self.path,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o444)
        with os.fdopen(fd,'wb') as f:f.write(A.B.canonical(value));f.flush();os.fsync(f.fileno())
    def run_handoff(self,request=None):
        return A.handoff_runtime(self.owner,grant_path=self.path,request_grant=request or self.request,
            observe_manager=lambda:copy.deepcopy(self.manager))
    def failed(self,request=None,code=None):
        with self.assertRaises(A.ActivationFailure) as found:self.run_handoff(request)
        self.assertTrue(found.exception.admissionClosed and found.exception.stopConfirmed)
        self.assertFalse(self.base.open);self.assertEqual(self.dispatches,1)
        if code:self.assertEqual(str(found.exception),code)
    def test_accept_same_owner_and_separate_policy_guard(self):
        ids=copy.deepcopy(self.base.ids);result=self.run_handoff()
        self.assertEqual(result['databaseIds'],ids);self.assertFalse(result['coldStartAuthorized'] or result['deploymentReady'])
        self.base.fail='verify'  # Later policy edits no longer freeze the deployment publication.
        self.owner.phase.value['expiresAt']+=0
        with patch.object(A.time,'time',lambda:self.owner.phase.value['expiresAt']+1):self.owner.check()
        self.assertEqual(self.dispatches,1);self.assertTrue(self.base.open)
    def test_boolean_success_does_not_authorize(self):
        def request(_):self.dispatches+=1;return True
        self.failed(request,code='RUNTIME_HANDOFF_FAILED')
    def test_wrong_binding_stops(self):
        self.mutate=lambda v:{**v,'operationId':'wrong'};self.failed(code='RUNTIME_HANDOFF_GRANT_BINDING')
    def test_writable_grant_refused(self):
        def request(v):self.request(v);self.path.chmod(0o644)
        self.failed(request,code='RUNTIME_HANDOFF_GRANT_METADATA')
    def test_nonroot_grant_refused(self):
        def request(v):self.request(v);os.chown(self.path,1000,1000)
        self.failed(request,code='RUNTIME_HANDOFF_GRANT_METADATA')
    def test_grant_symlink_refused(self):
        def request(v):self.request(v);self.path.rename(self.root/'actual');self.path.symlink_to(self.root/'actual')
        self.failed(request)
    def test_ancestor_symlink_refused(self):
        self.request({'unused':True});link=self.root/'link';link.symlink_to(self.root,target_is_directory=True)
        with self.assertRaises(OSError):A.root_grant(link/'grant.json')
    def test_writable_ancestor_refused(self):
        def request(v):self.request(v);self.root.chmod(0o777)
        self.failed(request,code='RUNTIME_HANDOFF_GRANT_DIRECTORY')
    def test_hardlink_refused(self):
        def request(v):self.request(v);os.link(self.path,self.root/'link')
        self.failed(request,code='RUNTIME_HANDOFF_GRANT_METADATA')
    def test_lost_grant_ack_stops_without_replay(self):
        def request(v):self.request(v);raise ValueError('ROOT_REPLY_LOST')
        self.failed(request,code='ROOT_REPLY_LOST')
        self.assertTrue(self.path.exists());self.assertIsNone(self.session.runtime)
        self.owner.phase.value['phase']='services-ready';self.session.expected_open=True;self.base.open=True
        with self.assertRaises(A.ActivationFailure) as found:self.run_handoff()
        self.assertEqual(str(found.exception),'RUNTIME_HANDOFF_ALREADY_ATTEMPTED');self.assertEqual(self.dispatches,1)
    def test_unit_change_during_request_stops(self):
        def request(v):self.request(v);self.manager['unitFilesSha256']='9'*64
        self.failed(request,code='RUNTIME_HANDOFF_MANAGER_CHANGED')
    def test_window_still_required_before_acceptance(self):
        def request(v):self.request(v);self.owner.phase.value['expiresAt']=1
        self.failed(request,code='ACTIVATION_WINDOW_OR_CANCELLED')
    def test_durable_acceptance_failure_stops(self):
        original=A.B.Directory.write
        def write(record,name,raw):
            if name=='handoff-accepted.json':raise OSError('synthetic persistence failure')
            return original(record,name,raw)
        with patch.object(A.B.Directory,'write',write):self.failed()
        self.assertIsNone(self.session.runtime)
    def test_runtime_grant_revocation_detected(self):
        self.run_handoff();self.path.unlink()
        with self.assertRaises(FileNotFoundError):self.owner.check()
    def test_pid_reuse_detected(self):
        self.run_handoff();self.process['startTicks']+=1
        with self.assertRaisesRegex(ValueError,'PROCESS_CHANGED'):self.owner.check()
    def test_new_manager_invocation_detected(self):
        self.run_handoff();self.manager['InvocationID']='b'*32
        with self.assertRaisesRegex(ValueError,'MANAGER_BINDING'):self.owner.check()
    def test_resource_identity_change_detected(self):
        self.run_handoff();self.owner.journal.snapshot['resourceIds']['app-db']='4'*64
        with self.assertRaisesRegex(ValueError,'OWNER_CHANGED'):self.owner.check()
    def test_journal_can_advance_but_not_regress(self):
        self.run_handoff();checkpoint=self.base.journal['checkpoint'];checkpoint.update(intents=1,sha256='7'*64)
        self.owner.check();checkpoint.update(intents=0,sha256='e'*64)
        with self.assertRaisesRegex(ValueError,'JOURNAL_REGRESSION'):self.owner.check()
    def test_journal_same_count_fork_refused(self):
        self.run_handoff();self.base.journal['checkpoint']['sha256']='8'*64
        with self.assertRaisesRegex(ValueError,'JOURNAL_FORK'):self.owner.check()
    def test_manager_configuration_bound_after_handoff(self):
        self.run_handoff();self.manager['unitFilesSha256']='9'*64
        with self.assertRaisesRegex(ValueError,'MANAGER_CHANGED'):self.owner.check()
    def test_systemd_runtime_limit_must_be_removed_before_grant(self):
        self.manager['RuntimeMaxUSec']='30min'
        with self.assertRaises(A.ActivationFailure) as found:self.run_handoff()
        self.assertEqual(str(found.exception),'RUNTIME_HANDOFF_MANAGER_BINDING')
        self.assertTrue(found.exception.admissionClosed and found.exception.stopConfirmed)
        self.assertEqual(self.dispatches,0)
    def test_stop_does_not_need_live_grant(self):
        self.run_handoff();self.path.unlink();self.owner.stop()
        self.assertFalse(self.base.open);self.assertEqual(self.owner.phase.value['phase'],'stopped')


if __name__=='__main__':
    unittest.main(defaultTest='HandoffTests')
