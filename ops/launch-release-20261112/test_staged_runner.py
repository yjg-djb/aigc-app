"""Control-flow tests. Real notifier datagrams are separately exercised on Linux."""
import copy
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import threading
import time
import types
import unittest
from unittest.mock import patch

HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('runner_subject',HERE/'staged-runner.py')
R=importlib.util.module_from_spec(spec);spec.loader.exec_module(R)
O=R.load_owner()
SECRET='PRIVATE_EXCEPTION_MUST_NOT_ESCAPE_STAGED'


def plan():
    return dict(format='ido-launch0149-staged-plan-v1',executionId=R.ID,
        operationId='2fce23b3-f571-4bbd-812e-c5928a0f6b67',authoritySha256='a'*64,
        sourceCommit=R.SOURCE,runtimeDirectory=R.ROOT,runtimeTemplateSha256='b'*64,
        parentManifestSha256='c'*64,baselineManifestSha256='d'*64,baselineTemplateSha256='e'*64,
        credentialPaths=copy.deepcopy(R.CREDENTIALS),startupTimeoutSeconds=180,
        maintenanceWindowSeconds=14400,externalControlImplemented=False,promotionImplemented=False)


def state():
    return dict(status='stopped',runtimeTemplateSha256='b'*64,pending=None,
        resources=dict(container={},network={},volume={role:'ido-mobile-candidate-v1-'+R.ID+'-'+role
            for role in ('app-db','identity-db')}))


class StopAfterStart(threading.Event):
    def wait(self, timeout=None):
        self.set()
        return True


class RunnerTests(unittest.TestCase):
    def fixture(self, *, fail=None, pre_stop=False, notify_stop_fail=False, runtime=False, runtime_fail=False):
        events=[]
        j=types.SimpleNamespace(snapshot=state(),close=lambda:events.append('lock-close'))
        inputs=types.SimpleNamespace(root=R.ROOT,pins={'manifest':'c'*64,'template':'b'*64},
            recheck=lambda:events.append('tree-rechecked'))
        current={'stage':'initial'}
        def guard(action, snapshot):
            events.append('guard-'+action+'-'+current['stage'])
            if action=='run' and current['stage']==fail:raise RuntimeError(SECRET)
            return True
        class Notify:
            def send(self,event):
                events.append(event)
                if event=='STOPPING=1' and notify_stop_fail:raise RuntimeError(SECRET)
        class Owner:
            serve=O.DbOnlyOwner.serve
            def __init__(self,*args,**kwargs):
                self.args=kwargs;self.phase=types.SimpleNamespace(value=None)
                self.attachments={};self.journal=j;self._cancelled=lambda:False;self.activation=None
            def start(self):
                current['stage']='before-create';self.args['operation_guard']('run')
                self.phase.value={'phase':'db-starting'}
                events.extend(['create-app-db','create-identity-db'])
                j.snapshot['status']='starting';j.snapshot['resources']['container']={'app-db':'1'*64,'identity-db':'2'*64}
                current['stage']='after-create';self.args['operation_guard']('run')
                events.append('runtime-credential-read')
                self.phase.value={'phase':'db-ready'}
                current['stage']='health';self.args['lifecycle_callback']({})
                if runtime:
                    current['stage']='runtime'
                    def runtime_guard():
                        events.append('runtime-grant-check')
                        if runtime_fail:raise ValueError('RUNTIME_GRANT_REVOKED')
                    self.activation=types.SimpleNamespace(runtime=types.SimpleNamespace(guard=runtime_guard))
                    self.args['lifecycle_callback']({})
            def check(self):self.args['lifecycle_callback']({})
            def stop(self):
                self.args['operation_guard']('stop');events.append('stop-owned')
                self.phase.value={'phase':'stopped'};j.snapshot=state()
                return dict(status='staged-stopped',databaseStopConfirmed=True,attachmentsClosed=True)
            def close(self):
                if self.phase.value is not None and self.phase.value['phase']!='stopped':self.stop()
        stop=StopAfterStart()
        if pre_stop:stop.set()
        value=R.run_owned(O,inputs,plan(),stop,external_guard=guard,
            notifier_factory=Notify,journal_factory=lambda *a:j,owner_factory=Owner)
        self.assertNotIn(SECRET,json.dumps(value))
        self.assertFalse(value['systemdIntegrationVerified'])
        self.assertFalse(value['deploymentReady'])
        self.assertNotIn('READY=1',events)
        return value,events

    def test_success_heartbeat_only_after_health_and_runtime_read(self):
        value,events=self.fixture()
        self.assertEqual(value['status'],'staged-runner-stopped')
        self.assertLess(events.index('runtime-credential-read'),events.index('WATCHDOG=1'))
        self.assertLess(events.index('guard-run-health'),events.index('WATCHDOG=1'))

    def test_runtime_heartbeat_uses_grant_not_expired_maintenance_guard(self):
        value,events=self.fixture(fail='runtime',runtime=True)
        self.assertEqual(value['status'],'staged-runner-stopped')
        self.assertEqual(events.count('WATCHDOG=1'),2)
        self.assertNotIn('guard-run-runtime',events)
        self.assertIn('runtime-grant-check',events)

    def test_revoked_runtime_grant_stops_without_next_heartbeat(self):
        value,events=self.fixture(runtime=True,runtime_fail=True)
        self.assertEqual(value['status'],'staged-runner-failed');self.assertTrue(value['stopConfirmed'])
        self.assertEqual(events.count('WATCHDOG=1'),1)
        self.assertIn('guard-stop-runtime',events)

    def test_external_failure_before_creation_stops_without_credentials(self):
        value,events=self.fixture(fail='before-create')
        self.assertEqual(value['status'],'staged-runner-failed')
        self.assertTrue(value['databaseStopConfirmed'])
        self.assertNotIn('create-app-db',events)
        self.assertNotIn('runtime-credential-read',events)

    def test_external_failure_after_two_creates_stops_without_private_input(self):
        value,events=self.fixture(fail='after-create')
        self.assertTrue(value['stopConfirmed'])
        self.assertTrue(value['ownerOperationFailed'])
        self.assertIn('create-identity-db',events)
        self.assertIn('guard-stop-after-create',events)
        self.assertNotIn('runtime-credential-read',events)
        self.assertNotIn('WATCHDOG=1',events)

    def test_external_failure_health_callback_does_not_feed_watchdog(self):
        value,events=self.fixture(fail='health')
        self.assertTrue(value['databaseStopConfirmed'])
        self.assertEqual(value['status'],'staged-runner-failed')
        self.assertNotIn('WATCHDOG=1',events)

    def test_stop_before_start_preserves_confirmed_stopped_fact(self):
        value,events=self.fixture(pre_stop=True)
        self.assertEqual(value['status'],'staged-runner-stopped')
        self.assertTrue(value['databaseStopConfirmed'])
        self.assertNotIn('create-app-db',events)

    def test_runner_notification_failure_does_not_rewrite_owner_or_stop_facts(self):
        value,events=self.fixture(notify_stop_fail=True)
        self.assertTrue(value['runnerFailed'])
        self.assertFalse(value['ownerOperationFailed'])
        self.assertTrue(value['databaseStopConfirmed'])
        self.assertTrue(value['attachmentsClosed'])

    def test_standalone_any_args_refuses_without_loading_owner_or_credentials(self):
        for args in ([],['--run-db-only','a'*64,'b'*64],['--recover-staged','--force']):
            run=subprocess.run([sys.executable,'-I','-B',str(HERE/'staged-runner.py'),*args],capture_output=True)
            self.assertEqual(run.returncode,1)
            value=json.loads(run.stdout)
            self.assertFalse(value['deploymentReady'])
            self.assertEqual(value['errors'],['STAGED_EXTERNAL_CONTROL_GATE_NOT_IMPLEMENTED'])
            self.assertEqual(run.stderr,b'')


class OwnerCallbacks(unittest.TestCase):
    def bare(self):
        owner=O.DbOnlyOwner.__new__(O.DbOnlyOwner)
        owner.activation=None
        owner.attachments={};owner.phase=types.SimpleNamespace(value={'phase':'db-ready'})
        owner.journal=types.SimpleNamespace(snapshot={'resources':{'container':{},'network':{}}})
        owner.start=lambda:None
        owner.stop=lambda:dict(status='staged-stopped')
        return owner

    def test_health_error_with_signal_remains_failed_after_cleanup(self):
        owner=self.bare();event=threading.Event()
        def fail():event.set();raise RuntimeError(SECRET)
        owner.check=fail
        event.wait=lambda timeout:False
        result=owner.serve(event)
        self.assertEqual(result['status'],'staged-owner-failed')
        self.assertTrue(result['stopConfirmed'])
        self.assertTrue(result['operationFailed'])

    def test_explicit_cancel_can_finish_cleanly(self):
        owner=self.bare();event=threading.Event()
        def cancel():event.set();raise ValueError('STAGED_CANCELLED')
        owner.start=cancel
        result=owner.serve(event)
        self.assertEqual(result['status'],'staged-owner-stopped')
        self.assertTrue(result['cancelledDuringOperation'])

    def test_command_remaining_budget_and_expiry_before_docker(self):
        owner=self.bare();calls=[]
        owner.guard=lambda:None;owner.operation_guard=lambda action:True
        owner.phase.value={'phase':'db-starting','promotion':None};owner.startup_deadline=11
        owner.D=types.SimpleNamespace(bounded_command=lambda args,timeout:calls.append(timeout) or b'[]')
        with patch.object(O.time,'monotonic',return_value=10):owner.command(['container','inspect'],timeout=30)
        self.assertEqual(calls,[1])
        with patch.object(O.time,'monotonic',return_value=12),self.assertRaisesRegex(ValueError,'STAGED_STARTUP_DEADLINE'):
            owner.command(['container','inspect'])
        self.assertEqual(calls,[1])

    def test_initial_complete_check_deadline_blocks_callback(self):
        owner=self.bare();calls=[]
        owner._cancelled=lambda:False
        owner.guard=lambda:None;owner.resources=lambda:({},{});owner.startup_deadline=1
        owner.phase.value={'phase':'db-ready','expiresAt':time.time()+60,'containers':{}}
        owner.plan={};owner.client=types.SimpleNamespace();owner.D=types.SimpleNamespace()
        owner.report=lambda:{};owner.lifecycle_callback=lambda report:calls.append('callback')
        with patch.object(O,'ROLES',()),patch.object(O.time,'monotonic',return_value=2),self.assertRaisesRegex(ValueError,'STAGED_STARTUP_DEADLINE'):
            owner.check()
        self.assertEqual(calls,[])

    def test_completed_check_callback_exception_enters_serve_cleanup(self):
        owner=self.bare();events=[];stop=threading.Event()
        owner.guard=lambda:events.append('guard');owner.resources=lambda:({},{});owner.startup_deadline=None
        owner.phase.value={'phase':'db-ready','expiresAt':time.time()+60,'containers':{}}
        owner.report=lambda:{}
        def callback(report):events.append('callback');stop.set();raise RuntimeError(SECRET)
        owner.lifecycle_callback=callback
        owner.start=lambda:owner.check()
        owner.stop=lambda:events.append('stop') or dict(status='staged-stopped')
        with patch.object(O,'ROLES',()):value=owner.serve(stop)
        self.assertEqual(events[-2:],['callback','stop'])
        self.assertEqual(value['status'],'staged-owner-failed')
        self.assertTrue(value['databaseStopConfirmed'])


class RecoveryTests(unittest.TestCase):
    def fixture(self, snapshot=None, phase=None, guard_failure=False, gate=None):
        events=[]
        journal=types.SimpleNamespace(snapshot=copy.deepcopy(snapshot if snapshot is not None else state()),
            close=lambda:events.append('lock-close'))
        inputs=types.SimpleNamespace(root=R.ROOT,pins={'manifest':'c'*64,'template':'b'*64},recheck=lambda:None)
        inputs.modules={'linux-admission':types.SimpleNamespace(verify=gate)}
        def guard(action,value):
            events.append(action)
            if guard_failure:raise RuntimeError(SECRET)
            self.assertEqual(action,'stop');return True
        class Owner:
            def __init__(self,*args,**kwargs):self.attachments={}
            def stop(self):events.append('owned-stop');return dict(databaseStopConfirmed=True,attachmentsClosed=True)
            def close(self):events.append('owner-close')
        with patch.object(O.P,'PhaseStore',return_value=types.SimpleNamespace(value=phase)):
            value=R.recover_owned(O,inputs,plan(),external_guard=guard,journal_factory=lambda *a:journal,owner_factory=Owner)
        self.assertNotIn(SECRET,json.dumps(value))
        self.assertFalse(value['startDispatched'])
        self.assertFalse(value['credentialsRead'])
        return value,events

    def test_recovery_waits_for_the_existing_guardian_to_close_admission(self):
        states=iter((True,False))
        with patch.object(R.time,'sleep'):
            value,events=self.fixture(phase={'phase':'services-ready'},gate=lambda:next(states))
        self.assertEqual(value['status'],'staged-recovery-stopped')
        self.assertEqual(events.count('owned-stop'),1)

    def test_open_admission_at_deadline_never_dispatches_cleanup(self):
        with patch.object(R.time,'monotonic',side_effect=[100,130]):
            value,events=self.fixture(phase={'phase':'services-ready'},gate=lambda:True)
        self.assertEqual(value['status'],'staged-recovery-failed')
        self.assertNotIn('owned-stop',events)

    def test_half_start_without_phase_requires_fully_stopped_state(self):
        value,events=self.fixture()
        self.assertEqual(value['status'],'staged-recovery-stopped')
        self.assertNotIn('owned-stop',events)
        changed=state();changed['status']='starting';changed['resources']['container']={'app-db':'1'*64}
        value,events=self.fixture(changed)
        self.assertEqual(value['status'],'staged-recovery-failed')
        self.assertNotIn('owned-stop',events)

    def test_abandoned_claim_cannot_dispatch_or_clear_start(self):
        value,events=self.fixture(phase={'phase':'claimed'})
        self.assertTrue(value['phaseClaimAbandoned'])
        self.assertNotIn('owned-stop',events)

    def test_exec_stop_post_and_on_failure_both_remain_stop_only(self):
        for _ in range(2):
            value,events=self.fixture(phase={'phase':'stopped'})
            self.assertEqual(value['status'],'staged-recovery-stopped')
            self.assertEqual(events.count('owned-stop'),1)
            self.assertNotIn('run',events)

    def test_missing_stop_identity_guard_refuses_cleanup_without_raw_error(self):
        value,events=self.fixture(phase={'phase':'db-ready'},guard_failure=True)
        self.assertEqual(value['status'],'staged-recovery-failed')
        self.assertNotIn('owned-stop',events)
        self.assertTrue(value['runnerFailed'])
        self.assertIsNone(value['ownerOperationFailed'])


if __name__=='__main__':unittest.main(verbosity=2)
