"""Real Linux lease/unit writes; fixed 90-file derivation; simulated Docker/systemd.

Most cases simulate owner-state transition. Two cases use the actual non-root
transition child and protected state file in a disposable container tmpfs.
"""
import copy
import json
import os
from pathlib import Path
import pwd
import subprocess
import sys
import types
import unittest
from unittest.mock import patch

import test_purchase_stop as F
import test_purchase_runtime_derive as D

M=F.load(F.ROOT/'ops/designer-orders/purchase-switch.py')


class SwitchTests(unittest.TestCase):
    command=F.StopTests.command
    new=F.StopTests.new
    tearDown=F.StopTests.tearDown

    @classmethod
    def setUpClass(cls):
        F.StopTests.setUpClass.__func__(cls)
        D.DerivationTests.setUpClass()

    def setUp(self):
        F.StopTests.setUp(self)
        self.common.canonical=M.H.B.canonical
        self.common.fsync_directory=lambda p:None  # Receipts still fsync their real files.
        receipt_fixture=D.DerivationTests(); receipt_fixture.setUp()
        self.receipt=receipt_fixture.receipt
        self.raw=M.D.canonical(self.receipt)
        self.target_files=M.D.derive(self.current_files.__getitem__,D.DerivationTests.web.__getitem__,self.raw,M.D.sha(self.raw))
        self.scope['image']=self.receipt['image']
        self.stop=self.new()
        self.config=self.runtime.configuration()
        self.stop.prepare(); self.stop.stop()
        self.plan={k:self.scope[k] for k in M.H.BASE if k!='backupSha256'}
        self.plan.update(backupSha256='a'*64,restoreReceiptSha256='a'*64,configurationSha256=self.config)
        opts={k:v for k,v in self.options.items() if k!='plan_sha256'}
        self.journal=F.F.J.PurchaseJournal(self.common,self.progress,**opts,plan_sha256=M.H.plan_sha(self.plan))
        intent=dict(planSha256=self.journal.plan_sha,stage='purchase-intent')
        self.journal.compare_and_set(None,intent)
        self.journal.compare_and_set(intent,dict(**{**intent,'stage':'purchase-complete'}))
        self.common.write_new(self.root/'purchase-database-retirement.json',self.common.canonical(
            dict(format='ido-purchase-database-retirement-v1',planSha256=self.journal.plan_sha,
                 bindingsSha256='b'*64,workerBindingSha256='c'*64)),0o400)
        base_read=self.common.read
        def read(path,mode=None):
            if path.is_relative_to(Path(M.D.AFTER)):
                return self.target_files[path.relative_to(Path(M.D.AFTER)).as_posix()]
            return base_read(path) if mode is None else base_read(path,mode=mode)
        self.common.read=read
        algorithm=M.R.algorithm
        def configured(name):
            module=algorithm(name)
            if name in ('unit-switch','runtime-binding'):
                module.ROOT=self.units_root
            if name=='runtime-binding': module.BASELINE=copy.deepcopy(self.runtime.B.BASELINE)
            return module
        self.patch(M.R,'algorithm',configured)
        self.allow=self.release_ok=self.healthy=self.target_schema=True
        self.cleanup_allowed=True
        self.target_open=False
        self.mutations=[]
        self.start_fault=self.stop_fault=False
        self.unit_drift=False
        self.transition_count=0
        self.parent=dict(Id=M.D.PARENT_IMAGE,Os='linux',Architecture='amd64',
                         Config=dict(User='1000:1000',Labels={}),RootFS=dict(Layers=['base']))
        self.image=copy.deepcopy(self.parent)
        self.image.update(Id=self.plan['image'],RootFS=dict(Layers=['base','purchase']))
        self.image['Config']['Labels']={'io.ido.purchase.source-manifest':M.D.SOURCE,
                                       'io.ido.purchase.image-manifest':M.D.IMAGE_MANIFEST}
        self.common.inspect=self.inspect
        self.common.command=self.systemctl
        self.switch=self.make()

    def patch(self,obj,key,value):
        p=patch.object(obj,key,value);p.start();self.addCleanup(p.stop)

    def make(self):
        value=M.PurchaseSwitch(self.runtime,self.journal,self.plan,receipt_raw=self.raw,receipt_sha256=M.D.sha(self.raw),
            web_read=D.DerivationTests.web.__getitem__,manifest_sha256=M.D.sha(self.target_files['ai-deployment-manifest.json']),
            guard=lambda action,plan,binding:(self.cleanup_allowed if action=='stop' else self.allow) and plan==self.plan,
            released=lambda:self.release_ok,ready=lambda:self.healthy,
            purchase_readback=lambda:dict(state='target' if self.target_schema else 'source',
                                         databaseIdentity=self.plan['databaseIdentity'],admissionOpened=False))
        value.clock.clock=lambda:self.now.copy()
        value.reader.read=lambda:copy.deepcopy(value.reader.states['before' if self.current['runtimeTemplateSha256']==M.R.TEMPLATE else 'after'].validate(self.current,M.R.ID,M.R.AUTHORITY))
        value.gate.verify=lambda:self.target_open
        def transition(guard):
            self.assertTrue(guard())
            if self.current['runtimeTemplateSha256']==M.R.TEMPLATE:
                self.current['runtimeTemplateSha256']=value.record['afterTemplateSha256']
                self.current['revision']+=1;self.transition_count+=1
            self.assertTrue(guard())
            return True
        value.real_transition=value.transition
        value.transition=types.SimpleNamespace(transition_candidate=transition)
        return value

    def inspect(self,kind,identifier):
        if kind=='image':return copy.deepcopy(self.parent if identifier==M.D.PARENT_IMAGE else self.image)
        self.assertEqual(kind,'container')
        role=next(k for k,v in self.current['resources']['container'].items() if v==identifier)
        return dict(Id=identifier,State=dict(Running=True,OOMKilled=False),
            Image=self.switch.template['compose']['services'][role]['image'],
            Config=dict(Labels={'io.ido.mobile-candidate-deployment':M.R.ID,'io.ido.mobile-candidate-role':role}))

    def systemctl(self,args,**kwargs):
        self.assertEqual(args[0],'/usr/bin/systemctl')
        action=args[1]
        if action in ('start','stop','daemon-reload'):
            self.mutations.append(action)
            if action=='start':
                self.assertTrue(self.switch.receipt('start'))
                self.assertEqual(args[2:],[self.switch.U.MAIN])
                self.running=True;self.current['status']='ready'
                self.current['resources']['container']={role:str(i)*64 for i,role in enumerate(self.switch.template['compose']['services'],1)}
                self.current['resources']['network']={role:str(i)*64 for i,role in enumerate(self.switch.template['networks'],1)}
                if self.start_fault: raise OSError('LOST_START_REPLY')
            if action=='stop':
                self.assertTrue(self.switch.receipt('stop'))
                self.running=False;self.current['status']='stopped'
                self.current['resources'].update(container={},network={})
                if self.stop_fault:raise OSError('LOST_STOP_REPLY')
            return b''
        unit=args[2]
        if '--property=ActiveState' in args:return b'active' if self.running else b'inactive'
        if any('LoadState' in arg for arg in args):
            return ('LoadState=loaded\nActiveState=inactive\nSubState=dead\nJob='+self.job+
                    '\nMainPID='+self.pid+'\nControlPID=0\nRestart='+self.restart+'\n').encode()
        folder=self.units_root/(unit+'.d')
        result='FragmentPath='+str(self.units_root/unit)+'\nDropInPaths='+str(folder/self.runtime.U.THEME)+' '+str(folder/self.runtime.U.DROPIN)+'\nNeedDaemonReload=no\n'
        if 'ExecStart' in args[3]:
            raw=(folder/self.runtime.U.DROPIN).read_bytes()
            root=M.D.AFTER if M.D.AFTER.encode() in raw else M.D.BEFORE
            runner='/usr/bin/python3 -I -B '+root+'/runtime/linux-runner.py'
            suffix=' '+M.R.ID+' '+('0'*64 if self.unit_drift else M.R.AUTHORITY)
            def command(flag):return '{ path=/usr/bin/python3 ; argv[]='+runner+' '+flag+suffix+' ; ignore_errors=no ; }'
            result+='ExecStart='+command('--run' if unit==self.runtime.U.MAIN else '--recover')+'\nExecStopPost='+(
                command('--recover') if unit==self.runtime.U.MAIN else '')+'\n'
        return result.encode()

    def test_select_start_resume_without_reinstall_or_redispatch(self):
        self.switch.select();rev=self.current['revision']
        self.switch=self.make();self.switch.select()
        self.assertEqual(self.current['revision'],rev)
        self.assertEqual(self.transition_count,1)
        result=self.switch.start()
        self.assertEqual(result['status'],'purchase-ready-closed')
        self.assertFalse(result['releaseReady'] or result['admissionOpened'])
        self.switch=self.make();self.assertEqual(self.switch.start(),result)
        self.assertEqual(self.mutations.count('start'),1)
        self.assertEqual(len(self.progress.value['purchaseMigration']['events']),2)

    def test_partial_units_resume_forward(self):
        replace=self.switch.units.replace
        def interrupted(*args):replace(*args);raise OSError('FIRST_UNIT_REPLY_LOST')
        self.switch.units.replace=interrupted
        with self.assertRaises(OSError):self.switch.select()
        self.assertEqual(self.current['runtimeTemplateSha256'],M.R.TEMPLATE)
        self.switch=self.make();self.switch.select()
        self.assertEqual(self.transition_count,1)
        self.assertNotIn('start',self.mutations)

    def test_lost_state_reply_does_not_increment_twice(self):
        transition=self.switch.transition.transition_candidate
        def lost(guard):transition(guard);raise OSError('STATE_REPLY_LOST')
        self.switch.transition.transition_candidate=lost
        with self.assertRaises(OSError):self.switch.select()
        revision=self.current['revision']
        self.switch=self.make();self.switch.select()
        self.assertEqual(self.current['revision'],revision)

    def test_foreign_second_unit_blocks_first_write(self):
        path=self.units_root/(self.switch.U.RECOVERY+'.d')/self.switch.U.DROPIN
        path.write_bytes(b'foreign')
        with self.assertRaises(ValueError):self.switch.select()
        self.assertEqual(self.mutations,[])

    def test_delivery_image_original_window_and_gates_refuse_before_selection(self):
        for field in ('allow','release_ok'):
            setattr(self,field,False)
            with self.subTest(field=field),self.assertRaises(ValueError):self.switch.select()
            setattr(self,field,True)
        for field in ('opened','target_open'):
            setattr(self,field,True)
            with self.subTest(field=field),self.assertRaises(ValueError):self.switch.select()
            setattr(self,field,False)
        self.image['Config']['User']='0:0'
        with self.assertRaises(ValueError):self.switch.select()
        self.image['Config']['User']='1000:1000'
        self.target_files['management-web/index.html']+=b'broken'
        with self.assertRaises(ValueError):self.switch.select()
        self.target_files['management-web/index.html']=self.switch.files['management-web/index.html']
        self.now.update(uptime=2000,wall=2900)
        with self.assertRaises(ValueError):self.switch.select()
        self.assertFalse(self.switch.intent.exists())
        self.assertEqual(self.mutations,[])

    def test_lost_start_reply_stops_candidate_and_forbids_second_start(self):
        self.switch.select();self.start_fault=True
        with self.assertRaisesRegex(RuntimeError,'CANDIDATE_STOPPED'):self.switch.start()
        self.switch=self.make()
        with self.assertRaises(ValueError):self.switch.start()
        self.switch.recover()
        self.assertEqual([a for a in self.mutations if a!='daemon-reload'],['start','stop'])

    def test_bad_purchase_readback_stops_even_with_healthy_services(self):
        self.switch.select();self.target_schema=False
        with self.assertRaisesRegex(RuntimeError,'CANDIDATE_STOPPED'):self.switch.start()
        self.assertFalse(self.running)
        self.assertFalse(self.opened or self.target_open)

    def test_crash_after_claim_never_guesses_start_not_dispatched(self):
        self.switch.select();self.switch.claim('start')
        self.switch=self.make()
        with self.assertRaises(ValueError):self.switch.start()
        self.switch.recover()
        self.assertNotIn('start',self.mutations)
        self.assertEqual(self.mutations.count('stop'),1)

    def test_lost_stop_reply_observes_without_second_stop(self):
        self.switch.select();self.start_fault=self.stop_fault=True
        with self.assertRaisesRegex(RuntimeError,'RECOVERY_REQUIRED'):self.switch.start()
        self.switch=self.make();self.switch.recover()
        self.assertEqual(self.mutations.count('stop'),1)

    def test_expired_start_only_allows_separately_authorized_owned_stop(self):
        self.switch.select();self.switch.start();self.now.update(uptime=2000,wall=2900)
        with self.assertRaises(ValueError):self.switch.start()
        self.cleanup_allowed=False
        with self.assertRaises(ValueError):self.switch.recover()
        self.assertFalse(self.switch.receipt('stop'))
        self.cleanup_allowed=True;self.switch.recover()
        self.assertFalse(self.running)

    def test_lease_or_effective_unit_drift_blocks_dispatch(self):
        self.switch.select();self.unit_drift=True
        with self.assertRaises(ValueError):self.switch.start()
        self.unit_drift=False
        self.progress.path.write_bytes(self.common.canonical({**self.progress.value,'revision':99}))
        with self.assertRaises(ValueError):self.switch.start()
        self.assertNotIn('start',self.mutations)

    def test_foreign_claim_or_retirement_receipt_refused(self):
        self.switch.select()
        self.common.write_new(self.switch.dispatch_path('start'),b'foreign',0o400)
        with self.assertRaises(ValueError):self.switch.start()
        path=self.switch.retirement_path;path.chmod(0o600);path.write_bytes(b'{}');path.chmod(0o400)
        with self.assertRaises(ValueError):self.switch.recover()
        self.assertNotIn('start',self.mutations)

    def test_original_stop_record_or_purchase_plan_cannot_be_rebound(self):
        before=self.switch.stop_path.read_bytes()
        path=self.switch.stop_path
        changed=json.loads(before);changed['started']['uptime']+=1
        path.chmod(0o600);path.write_bytes(self.common.canonical(changed));path.chmod(0o400)
        with self.assertRaises(ValueError):self.switch.select()
        path.chmod(0o600);path.write_bytes(before);path.chmod(0o400)
        self.switch.plan['backupSha256']='d'*64
        with self.assertRaises(ValueError):self.switch.select()
        self.assertEqual(self.mutations,[])

    def test_guard_cannot_extend_or_outlive_original_window(self):
        def expire(*args):
            self.now.update(uptime=2000,wall=2900)
            return True
        self.switch.guard=expire
        with self.assertRaises(ValueError):self.switch.select()
        self.assertFalse(self.switch.intent.exists())
        self.assertEqual(self.mutations,[])

    def test_writable_volume_reappears_after_start_claim_blocks_start(self):
        self.switch.select()
        original=self.switch.claim
        def claimed(action):
            original(action)
            if action=='start':self.release_ok=False
        self.switch.claim=claimed
        with self.assertRaisesRegex(RuntimeError,'CANDIDATE_STOPPED'):self.switch.start()
        self.assertNotIn('start',self.mutations)
        self.assertEqual(self.mutations.count('stop'),1)

    def test_readback_false_must_be_boolean(self):
        self.switch.select()
        self.switch.purchase_readback=lambda:dict(state='target',databaseIdentity=self.plan['databaseIdentity'],admissionOpened=0)
        with self.assertRaisesRegex(RuntimeError,'CANDIDATE_STOPPED'):self.switch.start()
        self.assertFalse(self.running)

    def real_owner(self):
        folder=Path('/var/lib/ido-mobile-candidate-v1')
        self.assertEqual(folder.stat().st_uid,1000)
        path=folder/'state.json';path.write_bytes(self.common.canonical(self.current)+b'\n')
        path.chmod(0o600);os.chown(path,1000,1000)
        def cleanup():
            for name in ('state.json','owner.lock'):
                (folder/name).unlink(missing_ok=True)
        self.addCleanup(cleanup)
        value=self.switch;value.transition=value.real_transition
        reader=type(value.reader).read
        value.reader.read=lambda:reader(value.reader)
        account=pwd.struct_passwd(('ecs-user','x',1000,1000,'','/home/ecs-user','/bin/sh'))
        self.patch(value.transition.base.pwd,'getpwnam',lambda _:account)
        command=value.transition.base.worker_command
        self.patch(value.transition.base,'worker_command',lambda sources:[sys.executable,*command(sources)[1:]])
        return path

    def test_real_nonroot_transition_replay_keeps_owner_and_revision(self):
        path=self.real_owner();self.switch.select()
        state=json.loads(path.read_bytes());inode=path.stat().st_ino
        self.assertEqual(state['runtimeTemplateSha256'],self.switch.record['afterTemplateSha256'])
        self.assertEqual(path.stat().st_uid,1000)
        self.switch.select()
        self.assertEqual(json.loads(path.read_bytes()),state)
        self.assertEqual(path.stat().st_ino,inode)
        self.assertNotIn('start',self.mutations)

    def test_real_nonroot_transition_lost_reply_resumes_same_state(self):
        path=self.real_owner();worker=self.switch.transition.worker
        method=worker.transition_candidate
        def lost(guard):method(guard);raise OSError('AFTER_REAL_CHILD')
        worker.transition_candidate=lost
        with self.assertRaises(OSError):self.switch.select()
        state=path.read_bytes();worker.transition_candidate=method
        self.switch.select();self.assertEqual(path.read_bytes(),state)

    def test_real_owner_lock_conflict_refuses_state_write(self):
        path=self.real_owner();before=path.read_bytes()
        script="import fcntl,sys; f=open('/var/lib/ido-mobile-candidate-v1/owner.lock','a+'); fcntl.flock(f,fcntl.LOCK_EX); print('locked',flush=True); sys.stdin.read()"
        child=subprocess.Popen([sys.executable,'-I','-B','-c',script],stdin=subprocess.PIPE,stdout=subprocess.PIPE,
                               stderr=subprocess.PIPE,user=1000,group=1000,extra_groups=[])
        try:
            self.assertEqual(child.stdout.readline(),b'locked\n')
            with self.assertRaises(ValueError):self.switch.select()
            self.assertEqual(path.read_bytes(),before)
            self.assertNotIn('start',self.mutations)
        finally:
            child.stdin.close();child.wait(timeout=10)
            child.stdout.close();child.stderr.close()


if __name__=='__main__':unittest.main()
