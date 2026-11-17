"""Linux control boundaries with durable real files, synthetic adapters."""
import copy
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import time
import types
import unittest
from unittest.mock import patch
import uuid
import release_activation as A


class ActivationTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.path=Path(self.tmp.name);self.path.chmod(0o700)
        self.fd=os.open(self.path,os.O_RDONLY|os.O_DIRECTORY);self.events=[];self.open=False;self.fail=None
        op=str(uuid.uuid4());self.actor=str(uuid.uuid4());self.ids={'app-db':'a'*64,'identity-db':'b'*64}
        self.owner=types.SimpleNamespace(activation=None,phase=types.SimpleNamespace(operation=op,directory=self.fd,
            value=dict(phase='services-ready',expiresAt=int(time.time())+600,promotion={'evidenceSha256':'e'*64})),
            inputs=types.SimpleNamespace(recheck=lambda:None),journal=types.SimpleNamespace(recheck=lambda:None),
            gate=types.SimpleNamespace(verify=lambda:self.open),_cancelled=lambda:False,
            plan={'compose':{'services':{'api':{'environment':{'ACCOUNT_DELETION_JOURNAL_SCOPE':'c'*64}}}}})
        self.owner.report=lambda:dict(databaseIds=self.ids,runtimeStateSha256='d'*64)
        def check():
            if self.owner.activation and self.owner.activation.expected_open:self.owner.activation.check()
            return self.owner.report()
        self.owner.check=check
        def stop():
            if self.owner.activation:self.owner.activation.close()
            self.events.append('stop');self.owner.phase.value['phase']='stopped'
            return dict(databaseStopConfirmed=True)
        self.owner.stop=stop
        self.policy=dict(daily={'total':30},reset={'hour':0,'timezone':'Asia/Shanghai'})
        self.plan=dict(actor={'id':self.actor},operationId=op,schema=A.SCHEMA,nextPolicy=self.policy,planSha256='f'*64)
        self.receipt=dict(planSha256='f'*64,actorId=self.actor,operationId=op,policy=self.policy,publishedVersion=2)
        self.journal=dict(coverage=dict(format='ido-deletion-coverage-v1',id=str(uuid.uuid4()),scope='c'*64,establishedAt='2026-11-15T00:00:00.000Z'),
            checkpoint=dict(coverageId='',scope='c'*64,intents=0,completed=0,sha256='e'*64))
        self.journal['checkpoint']['coverageId']=self.journal['coverage']['id']
        def execute(mode,plan):
            self.events.append(mode)
            if self.fail==mode:raise ValueError('TEST_'+mode.upper())
            if mode=='plan':return dict(status='policy-plan',plan=copy.deepcopy(self.plan))
            if mode=='apply':return dict(status='policy-applied',replayed=False,receipt=self.receipt)
            return dict(status='policy-verified',verification=dict(currentPolicyVerified=True,databaseWrites=0,
                planSha256='f'*64,actorId=self.actor,operationId=op,schema=A.SCHEMA,
                current=dict(policy=self.policy,version=2),receiptSha256=A.B.sha(A.B.canonical(self.receipt))))
        def opening():
            self.events.append('open');self.open=True
            if self.fail=='open':raise ValueError('TEST_OPEN_ACK_LOST')
        def closing():
            self.events.append('close')
            if self.fail=='close':raise ValueError('TEST_CLOSE_FAILED')
            self.open=False
        def workers():
            self.events.append('workers')
            if self.fail=='workers':raise ValueError('TEST_WORKERS')
            return dict(evidenceSha256='a'*64)
        def routes():
            self.events.append('routes')
            if self.fail in ('routes','close'):raise ValueError('TEST_ROUTES')
            return dict(status='all-required-routes-verified')
        self.kw=dict(actor=self.actor,execute=execute,authenticate=lambda _:self.fail!='auth',read_journal=lambda:copy.deepcopy(self.journal),
            restore_workers=workers,open_gate=opening,close_gate=closing,verify_routes=routes)

    def tearDown(self):os.close(self.fd);self.tmp.cleanup()
    def run_activation(self):return A.activate(self.owner,**self.kw)
    def files(self):return list(self.path.glob('launch0149-activation-*'))
    def test_success_order_readbacks_and_no_replay(self):
        result=self.run_activation();self.assertTrue(result['admissionOpened']);self.assertFalse(result['deploymentReady'])
        self.assertEqual(self.events.count('apply'),1);self.assertLess(self.events.index('apply'),self.events.index('workers'))
        self.assertLess(self.events.index('workers'),self.events.index('open'));self.assertGreaterEqual(self.events.count('verify'),4)
        self.owner.stop();self.assertLess(self.events.index('close'),self.events.index('stop'))
        # Even a new live object cannot repeat the durable operation.
        self.owner.activation=None;self.owner.phase.value['phase']='services-ready';before=list(self.events)
        with self.assertRaisesRegex(ValueError,'ALREADY_ATTEMPTED'):self.run_activation()
        self.assertEqual(self.events,before)
    def test_missing_authority_has_no_record_or_side_effect(self):
        self.fail='auth'
        with self.assertRaisesRegex(ValueError,'AUTHORITY_REFUSED'):self.run_activation()
        self.assertEqual(self.files(),[]);self.assertEqual(self.events,[])
    def test_expired_window_has_no_claim(self):
        self.owner.phase.value['expiresAt']=1
        with self.assertRaisesRegex(ValueError,'WINDOW_OR_CANCELLED'):self.run_activation()
        self.assertEqual(self.files(),[])
    def test_wrong_policy_is_not_dispatched(self):
        self.plan['nextPolicy']={**self.policy,'daily':{'total':31}}
        with self.assertRaises(A.ActivationFailure):self.run_activation()
        self.assertNotIn('apply',self.events);self.assertNotIn('open',self.events)
    def test_unknown_publication_retains_dispatch_and_stops(self):
        self.fail='apply'
        with self.assertRaises(A.ActivationFailure) as found:self.run_activation()
        self.assertTrue(found.exception.stopConfirmed);self.assertFalse(self.open)
        self.assertTrue((self.files()[0]/'policy-dispatch.json').exists());self.assertNotIn('open',self.events)
    def test_failed_readback_cannot_open(self):
        self.fail='verify'
        with self.assertRaises(A.ActivationFailure):self.run_activation()
        self.assertNotIn('workers',self.events);self.assertNotIn('open',self.events)
    def test_workers_failure_cannot_open(self):
        self.fail='workers'
        with self.assertRaises(A.ActivationFailure):self.run_activation()
        self.assertNotIn('open',self.events)
    def test_lost_open_ack_closes_then_stops(self):
        self.fail='open'
        with self.assertRaises(A.ActivationFailure) as found:self.run_activation()
        self.assertTrue(found.exception.admissionClosed and found.exception.stopConfirmed)
        self.assertLess(self.events.index('close'),self.events.index('stop'));self.assertNotIn('routes',self.events)
    def test_post_open_route_failure_has_no_success_record(self):
        self.fail='routes'
        with self.assertRaises(A.ActivationFailure):self.run_activation()
        self.assertTrue((self.files()[0]/'failure.json').exists());self.assertFalse((self.files()[0]/'verified.json').exists())
        self.assertLess(self.events.index('close'),self.events.index('stop'))
    def test_close_failure_is_unknown_not_success(self):
        self.fail='close'
        with self.assertRaises(A.ActivationFailure) as found:self.run_activation()
        self.assertFalse(found.exception.admissionClosed or found.exception.stopConfirmed)
        self.assertTrue(self.open);self.assertNotIn('stop',self.events)
    def test_failure_record_write_loss_remains_explicit(self):
        self.fail='routes';original=A.B.Directory.write
        def write(record,name,raw):
            if name=='failure.json':raise OSError('synthetic write failure')
            return original(record,name,raw)
        with patch.object(A.B.Directory,'write',write),self.assertRaises(A.ActivationFailure) as found:self.run_activation()
        self.assertFalse(found.exception.failureRecordConfirmed)
        self.assertTrue(found.exception.stopConfirmed and found.exception.admissionClosed)


class AdmissionTreeTests(unittest.TestCase):
    def setUp(self):
        spec=importlib.util.spec_from_file_location('tree_owner',Path(__file__).with_name('staged-owner.py'))
        self.O=importlib.util.module_from_spec(spec);spec.loader.exec_module(self.O)
        spec=importlib.util.spec_from_file_location('original_gate','/baseline/runtime/linux-admission.py')
        self.gate=importlib.util.module_from_spec(spec);spec.loader.exec_module(self.gate)
        self.tmp=tempfile.TemporaryDirectory(dir='/test-root');self.root=Path(self.tmp.name);self.root.chmod(0o755)
        (self.root/'admission').mkdir(mode=0o755);self.file=self.root/'admission/open.json'
        (self.root/'public.json').write_bytes(b'{}');(self.root/'public.json').chmod(0o444)
        self.inputs=self.O.RuntimeInputs.__new__(self.O.RuntimeInputs);self.inputs.root=self.root
        self.inputs.files={'public.json':b'{}'}
        self.inputs.admission_record=self.gate.RECORD
        self.inputs.modules={'linux-admission':types.SimpleNamespace(RECORD=self.gate.RECORD,verify=lambda:self.gate.verify(self.root/'admission'))}
    def tearDown(self):self.tmp.cleanup()
    def opened(self):self.file.write_bytes(self.gate.RECORD);self.file.chmod(0o444)
    def test_closed_and_exact_open_record_pass(self):
        self.inputs.recheck();self.opened();self.inputs.recheck()
    def test_changed_bytes_refused(self):
        self.opened();self.file.chmod(0o644);self.file.write_bytes(self.gate.RECORD.replace(b'true',b'null'));self.file.chmod(0o444)
        with self.assertRaises(ValueError):self.inputs.recheck()
    def test_writable_record_refused(self):
        self.opened();self.file.chmod(0o644)
        with self.assertRaises(ValueError):self.inputs.recheck()
    def test_nonroot_record_refused(self):
        self.opened();os.chown(self.file,1000,1000)
        with self.assertRaises(ValueError):self.inputs.recheck()
    def test_extra_member_refused(self):
        self.opened();(self.root/'admission/extra').write_bytes(b'')
        with self.assertRaises(ValueError):self.inputs.recheck()
    def test_link_refused(self):
        self.file.symlink_to(self.root/'public.json')
        with self.assertRaises(ValueError):self.inputs.recheck()
    def test_preload_accepts_only_pinned_open_record(self):
        self.opened();del self.inputs.modules
        self.inputs.recheck()
        self.file.write_bytes(b'changed')
        with self.assertRaisesRegex(ValueError,'ADMISSION_RECORD_INVALID'):self.inputs.recheck()


if __name__=='__main__':unittest.main()
