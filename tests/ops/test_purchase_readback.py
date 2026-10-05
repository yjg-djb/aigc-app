"""Readback boundary/cleanup unit fixtures. Real SQL is exercised by the container suite."""
import copy
import importlib.util
import json
from pathlib import Path
import types
import unittest
from unittest.mock import patch

ROOT = Path(__file__).parents[2]
spec = importlib.util.spec_from_file_location('purchase_readback', ROOT / 'ops/designer-orders/purchase-readback.py')
R = importlib.util.module_from_spec(spec)
spec.loader.exec_module(R)


class ReadbackTests(unittest.TestCase):
    def setUp(self):
        self.plan = dict(executionId='a'*32, databaseIdentity='b'*64, deliverySha256='c'*64,
                         image='sha256:'+'d'*64, backupSha256='e'*64,
                         configurationSha256='f'*64, restoreReceiptSha256='e'*64)
        self.sha = R.W.HOST.plan_sha(self.plan)
        self.calls, self.frames = [], []
        self.running = self.lost_create = self.timeout = self.restart = False
        self.source = dict(containerId='2'*64, image='sha256:'+'3'*64, user='synthetic', database='app_test')
        self.value = dict(format='ido-purchase-readback-v1', planSha256=self.sha, state='target',
                          databaseIdentity=self.plan['databaseIdentity'], admissionOpened=False)
        self.original = dict(containerId='1'*64, databaseContainerId=self.source['containerId'], planSha256=self.sha,
            image=self.plan['image'], name='install', labels={'io.ido.purchase-migration.role':'schema-worker'},
            mounts={'/app/ops/designer-orders':dict(source='/verified/ops',type='bind',rw=False)},
            command=['entry', json.dumps(self.plan), json.dumps(dict(user='synthetic',database='app_test'))])
        self.common = types.SimpleNamespace(canonical=R.W.HOST.B.canonical, docker=self.docker, inspect=self.inspect)
        self.worker = types.SimpleNamespace(C=self.common, plan=copy.deepcopy(self.plan),
            journal=types.SimpleNamespace(plan_sha=self.sha), check=lambda:None,
            binding=copy.deepcopy(self.original), spec={k:v for k,v in self.original.items() if k!='containerId'})
        self.closed = False
        self.password = bytearray(('4'*64+'\n').encode())
        self.secret = types.SimpleNamespace(execution_id=self.plan['executionId'], frame=lambda _:self.password,
                                           close=lambda:setattr(self,'closed',True))
        self.reader = R.PurchaseReadback(self.worker, lambda _:copy.deepcopy(self.source), lambda:self.secret)
        self.state_patch = patch.object(R.W,'container_state',self.state)
        self.state_patch.start();self.addCleanup(self.state_patch.stop)
        self.stop_patch = patch.object(R.W,'stop_verified_container', lambda c,b:self.calls.append(('stop',b['containerId'])))
        self.stop_patch.start();self.addCleanup(self.stop_patch.stop)

    def state(self, common, binding):
        if binding['containerId'] == '1'*64:
            return dict(Running=self.running,Status='running' if self.running else 'exited',Paused=False,Restarting=False)
        return dict(Running=False,Status='exited' if self.frames else 'created',ExitCode=0,OOMKilled=False,Error='')

    def inspect(self, kind, name):
        if name.startswith('ido-purchase-readback-'):
            return dict(Id='5'*64)
        return dict(Id=self.source['containerId'],Image=self.source['image'],RestartCount=int(self.restart and bool(self.frames)),
                    State=dict(Running=True,StartedAt='start'))

    def docker(self,args,raw=None,**kwargs):
        self.calls.append(args)
        if args[:2] == ['container','create']:
            self.assertNotIn('4'*64, ' '.join(args))
            if self.lost_create:raise RuntimeError('create reply lost')
            return ('5'*64).encode()
        if args[0]=='start':
            self.frames.append(bytes(raw))
            if self.timeout:raise TimeoutError()
            return json.dumps(self.value).encode()
        return b''

    def test_fresh_read_only_result_cleans_child_and_private_input(self):
        self.assertEqual(self.reader(),dict(state='target',databaseIdentity=self.plan['databaseIdentity'],admissionOpened=False))
        self.assertEqual(len(self.frames),1)
        self.assertTrue(self.frames[0].startswith(('ido-purchase-private-input-v1 '+self.sha+'\n').encode()))
        self.assertTrue(self.closed)
        self.assertEqual(self.password,bytearray(65))
        self.assertIn(('stop','5'*64),self.calls)
        self.assertIn(['container','rm','5'*64],self.calls)
        self.assertEqual(self.worker.binding,self.original)

    def test_running_installer_refused_before_any_container_or_credentials(self):
        self.running=True
        with self.assertRaises(ValueError):self.reader()
        self.assertEqual(self.calls,[])
        self.assertFalse(self.closed)

    def test_source_or_plan_drift_refused_before_dispatch(self):
        for key in ('database','containerId'):
            original=self.source[key];self.source[key]='changed'
            with self.assertRaises(ValueError):self.reader()
            self.source[key]=original
        self.worker.plan['configurationSha256']='0'*64
        with self.assertRaises(ValueError):self.reader()
        self.assertEqual(self.calls,[])

    def test_wrong_or_coerced_receipt_refused_and_removed(self):
        for key,value in [('admissionOpened',0),('databaseIdentity','0'*64),('planSha256','0'*64),('state','unknown')]:
            original=self.value[key];self.value[key]=value
            self.frames.clear()
            self.password=bytearray(('4'*64+'\n').encode())
            with self.assertRaises(ValueError):self.reader()
            self.value[key]=original
            self.assertEqual(self.calls[-2],['container','rm','5'*64])

    def test_timeout_stops_daemon_child_before_removal(self):
        self.timeout=True
        with self.assertRaises(TimeoutError):self.reader()
        self.assertLess(self.calls.index(('stop','5'*64)),self.calls.index(['container','rm','5'*64]))
        self.assertTrue(self.closed)
        self.assertEqual(self.password,bytearray(65))

    def test_lost_create_reply_resolves_only_owned_random_name(self):
        self.lost_create=True
        with self.assertRaises(RuntimeError):self.reader()
        self.assertIn(('stop','5'*64),self.calls)
        self.assertFalse(self.closed)
        self.assertEqual(self.frames,[])

    def test_database_restart_during_probe_refused(self):
        self.restart=True
        with self.assertRaises(ValueError):self.reader()
        self.assertIn(['container','rm','5'*64],self.calls)


if __name__=='__main__':unittest.main()
