"""Stopped failed-attempt repair: real claims/units/state, simulated service/API.

The real non-root transition case uses a disposable tmpfs. Window tests use
synthetic records; they prove immutable binding, expiry and one-shot issuance.
"""
import copy
import json
import os
from pathlib import Path
import tempfile
import types
import unittest

import test_purchase_switch as F
import test_purchase_completion as CTest
R = F.F.load(F.F.ROOT / 'ops/designer-orders/purchase-edge-repair.py')
CW = F.F.load(F.F.ROOT / 'ops/designer-orders/purchase-completion-window.py')


class RepairSwitchTests(F.SwitchTests):
    def setUp(self):
        super().setUp()
        self.switch.select(); self.switch.start(); self.switch.recover()
        old = self.switch
        self.configure(old)

    def configure(self, old):
        self.original_claims = {p: p.read_bytes() for p in (
            old.intent, old.dispatch_path('start'), old.dispatch_path('stop'), old.stop_path, self.path)}
        self.mutations.clear()
        self.patch(R, 'OLD', Path(F.M.D.AFTER))
        self.patch(R, 'TARGET', Path('/srv/ido-mobile-candidate-v1/edge-repair-fixture'))
        self.patch(R, 'OLD_TEMPLATE', old.record['afterTemplateSha256'])
        derive = F.D.load('purchase-runtime-derive'); derive.AFTER = str(R.TARGET)
        files = derive.derive(self.current_files.__getitem__, F.D.DerivationTests.web.__getitem__,
                              self.raw, derive.sha(self.raw))
        self.patch(R, 'MANIFEST_SHA', R.sha(files['ai-deployment-manifest.json']))
        folder = self.root / 'repair'; folder.mkdir(mode=0o700)
        self.repair_allowed = True
        def window(stop, action):
            self.assertEqual(stop, old.stop)
            if action != 'stop' and not self.repair_allowed: raise ValueError('WINDOW_EXPIRED')
            for p, b in self.original_claims.items():
                if p.read_bytes() != b: raise ValueError('ORIGINAL_CHANGED')
            return True
        repair = R.Repair.__new__(R.Repair)
        repair.E = types.SimpleNamespace(I=types.SimpleNamespace(MANIFEST=old.record['afterManifestSha256']))
        repair.folder, repair.files, repair.C = folder, files, self.common
        repair.old_files, repair.old = self.target_files, types.SimpleNamespace(switch=old)
        repair.observed = copy.deepcopy(self.current)
        repair.verify = lambda: self.sources_valid
        self.sources_valid = True
        repair.window = types.SimpleNamespace(check=window)
        repair.inputs = types.SimpleNamespace(delivery=lambda: old.delivery() and repair.verify_files(), credentials=lambda:None)
        self.repair = repair
        base_read = self.common.read
        def read(p, *args, **kwargs):
            if p.is_relative_to(R.TARGET):return files[p.relative_to(R.TARGET).as_posix()]
            return base_read(p, *args, **kwargs)
        self.common.read = read
        self.common.write_new(folder/'switch.json', self.common.canonical(repair.switch_record()), 0o400)
        self.switch = R.make_switch_class(F.M, repair)(self.runtime,self.journal,self.plan,
            receipt_raw=self.raw,receipt_sha256=F.M.D.sha(self.raw),web_read=F.D.DerivationTests.web.__getitem__,
            manifest_sha256=old.record['afterManifestSha256'],
            guard=lambda action,plan,record:self.allow and window(old.stop,action),
            released=lambda:self.release_ok,credentials=lambda:None,completion_window=repair.window)
        s = self.switch
        s.gate.verify = lambda:self.target_open
        s.reader.read = lambda:copy.deepcopy(s.reader.states[
            'before' if self.current['runtimeTemplateSha256']==R.OLD_TEMPLATE else 'after'].validate(
                self.current,F.M.R.ID,F.M.R.AUTHORITY))
        s.ready = lambda:self.healthy
        s.purchase_readback = lambda:dict(state='target' if self.target_schema else 'source',
            databaseIdentity=self.plan['databaseIdentity'],admissionOpened=False)
        s.real_transition=s.transition
        def transition(guard):
            guard();self.current['runtimeTemplateSha256']=s.record['afterTemplateSha256']
            self.current['revision']+=1;guard();return True
        s.transition=types.SimpleNamespace(transition_candidate=transition)

    def systemctl(self,args,**kwargs):
        if '--property=ActiveState,SubState,MainPID,ControlPID,Job,Restart' in args:
            return ('ActiveState='+('active' if self.running else 'inactive')+
                '\nSubState='+('running' if self.running else 'dead')+'\nMainPID='+self.pid+
                '\nControlPID=0\nJob='+self.job+'\nRestart='+self.restart+'\n').encode()
        result = F.SwitchTests.systemctl(self,args,**kwargs)
        if len(args)>3 and 'ExecStart' in args[3] and hasattr(self,'repair'):
            raw=(self.units_root/(args[2]+'.d')/self.runtime.U.DROPIN).read_bytes()
            if str(R.TARGET).encode() in raw:
                result=result.replace(F.M.D.BEFORE.encode(),str(R.TARGET).encode())
        return result

    def assert_originals(self):
        for p,b in self.original_claims.items():self.assertEqual(p.read_bytes(),b)

    def test_new_claims_preserve_old_and_start_once(self):
        revision=self.current['revision'];self.switch.select()
        self.assertEqual(self.current['revision'],revision+1)
        self.assertEqual(self.switch.start()['status'],'purchase-ready-closed')
        self.switch.start();self.assertEqual(self.mutations.count('start'),1)
        self.assert_originals()

    def test_failure_stops_only_new_attempt_and_cannot_restart(self):
        self.switch.select();self.start_fault=True
        with self.assertRaisesRegex(RuntimeError,'CANDIDATE_STOPPED'):self.switch.start()
        with self.assertRaises(ValueError):self.switch.start()
        self.assertEqual([a for a in self.mutations if a!='daemon-reload'],['start','stop'])
        self.assert_originals()

    def test_expiry_state_change_or_live_process_prevents_selection(self):
        self.repair_allowed=False
        with self.assertRaises(ValueError):self.switch.select()
        self.repair_allowed=True;self.current['revision']+=1
        with self.assertRaises(ValueError):self.switch.select()
        self.current['revision']-=1;self.pid='123'
        with self.assertRaises(ValueError):self.switch.select()
        self.assertEqual(self.mutations,[]);self.assert_originals()

    def test_tampered_new_asset_or_original_claim_prevents_start(self):
        self.repair.files['management-web/index.html']+=b'tampered'
        # Fixed manifest-to-bytes binding is enforced by payload validation.
        with self.assertRaises(ValueError):self.repair.validate_payload()
        self.repair.files['management-web/index.html']=self.repair.old_files['management-web/index.html']
        p=self.repair.old.switch.dispatch_path('stop');p.chmod(0o600);p.write_bytes(b'{}');p.chmod(0o400)
        with self.assertRaises(ValueError):self.switch.select()
        self.assertEqual(self.mutations,[])

    def test_real_nonroot_corrected_template_transition(self):
        path=self.real_owner();self.switch.select()
        state=json.loads(path.read_bytes())
        self.assertEqual(state['runtimeTemplateSha256'],self.switch.record['afterTemplateSha256'])
        self.assertEqual(state['revision'],self.repair.observed['revision']+1)
        self.assertEqual(path.stat().st_uid,1000)
        self.assertNotIn('start',self.mutations);self.assert_originals()


for n in F.SwitchTests.__dict__:
    if n.startswith('test_') and n not in RepairSwitchTests.__dict__:setattr(RepairSwitchTests,n,None)


class RepairCompositionTests(CTest.CompletionTests):
    systemctl = RepairSwitchTests.systemctl
    assert_originals = RepairSwitchTests.assert_originals

    def setUp(self):
        super().setUp()
        old=self.completion();old.finish();old.switch.recover()
        self.patch(CTest.M.S,'PurchaseSwitch',type(old.switch))
        RepairSwitchTests.configure(self,old.switch)
        self.session.completion_window=self.repair.window
        state=CTest.M.P.R.W.container_state
        self.patch(CTest.M.P.R.W,'container_state',lambda *a:{**state(*a),'ExitCode':0,'OOMKilled':False,'Error':''})
        cls=R.make_switch_class(CTest.M.S,self.repair)
        def factory(*args,**kwargs):
            s=cls(*args,**kwargs)
            s.gate.verify=lambda:self.target_open
            s.reader.read=lambda:copy.deepcopy(s.reader.states[
                'before' if self.current['runtimeTemplateSha256']==R.OLD_TEMPLATE else 'after'].validate(
                    self.current,F.M.R.ID,F.M.R.AUTHORITY))
            s.ready=lambda:self.healthy
            s.purchase_readback=lambda:dict(state='target',databaseIdentity=self.plan['databaseIdentity'],admissionOpened=False)
            def transition(guard):
                guard();self.current['runtimeTemplateSha256']=s.record['afterTemplateSha256'];self.current['revision']+=1
                guard();return True
            s.transition=types.SimpleNamespace(transition_candidate=transition)
            self.switch=s
            return s
        self.patch(CTest.M.S,'PurchaseSwitch',factory)

    def test_full_completion_retains_backup_and_uses_only_repair_claims(self):
        checks=self.backup_checks
        c=self.completion()
        inputs=self.repair.inputs;inputs.session=self.session;inputs.C=self.common
        inputs.lease=lambda:self.journal.assert_lease()
        boundary=CTest.M.PH.PhaseBoundary(self.session,inputs,c.switch)
        self.assertTrue(boundary.environment('select',c.plan,c.switch.record))
        self.assertEqual(c.finish()['status'],'purchase-ready-closed')
        self.assertTrue(boundary.environment('start',c.plan,c.switch.record))
        self.assertGreater(self.backup_checks,checks)
        self.assertEqual(self.mutations.count('start'),1)
        self.assert_originals()

    def test_backup_tamper_refuses_new_start(self):
        path=self.backup_folder/'app.dump.aesgcm';path.chmod(0o600);path.write_bytes(b'corrupt');path.chmod(0o400)
        with self.assertRaises(ValueError):self.completion()
        self.assertNotIn('start',self.mutations);self.assert_originals()

    def test_foreign_writer_or_failed_installer_blocks_repair(self):
        self.writers_ok=False
        with self.assertRaises(ValueError):self.completion()
        self.writers_ok=True;self.worker_stopped=False
        with self.assertRaises(ValueError):self.completion()
        self.assertNotIn('start',self.mutations);self.assert_originals()


for n in CTest.CompletionTests.__dict__:
    if n.startswith('test_') and n not in RepairCompositionTests.__dict__:setattr(RepairCompositionTests,n,None)


class RepairWindowTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        root=Path(self.tmp.name)
        canonical=lambda v:json.dumps(v,sort_keys=True,separators=(',',':')).encode()
        def write(p,b,m):
            with p.open('xb') as f:os.fchmod(f.fileno(),m);f.write(b)
        C=types.SimpleNamespace(PRIVATE=root,canonical=canonical,read=lambda p,mode=None:p.read_bytes(),
            write_new=write,fsync_directory=lambda p:None)
        self.now=4000;self.lease=True
        clock=types.SimpleNamespace(clock=lambda:dict(bootId='boot',uptime=self.now),elapsed=self.elapsed)
        I=types.SimpleNamespace(MANIFEST='m',IMAGE='image',RECEIPT_SHA='receipt',
            R=types.SimpleNamespace(algorithm=lambda name:clock))
        self.repair=types.SimpleNamespace(C=C,inputs=types.SimpleNamespace(lease=lambda:self.lease),
            folder=root/'repair',E=types.SimpleNamespace(I=I,load=lambda name:CW),
            original=types.SimpleNamespace(CONTROLLER_SHA='controller'),exists=R.Repair.exists,
            preflight=lambda:True)
        records={n:dict(name=n) for n in CW.NAMES}
        records['plan']['planSha256']='plan'
        for n,v in records.items():write(root/('purchase-'+n+'.json'),canonical(v),0o400)
        for n in ('switch','service-start-dispatch','service-stop-dispatch'):
            write(root/('purchase-'+n+'.json'),canonical(dict(name=n)),0o400)
        progress=canonical(dict(revision=289));write(root/'progress.json',progress,0o600)
        binding=dict(controllerSha256='controller',sessionSha256=R.sha(canonical(records['session'])),
            planSha256='plan',records={n:R.sha(canonical(v)) for n,v in records.items()},
            progressSha256=R.sha(progress),image='image',manifestSha256='m',receiptSha256='receipt',
            purpose='complete-installed-purchase-only')
        write(root/'purchase-completion-window.json',canonical(dict(format='ido-purchase-completion-window-v1',
            binding=binding,started=dict(bootId='boot',uptime=0),windowSeconds=1800)),0o400)
        self.originals={p:p.read_bytes() for p in root.iterdir()}

    @staticmethod
    def elapsed(a,b):
        if a['bootId']!=b['bootId'] or b['uptime']<a['uptime']:raise ValueError('CLOCK_CHANGED')
        return b['uptime']-a['uptime']

    def test_independent_one_shot_grant_preserves_expired_records(self):
        w=R.RepairWindow(self.repair);w.issue()
        self.assertTrue(w.check(w.stop,'start'));self.assertEqual(w.record['windowSeconds'],1800)
        with self.assertRaises(ValueError):w.issue()
        for p,b in self.originals.items():self.assertEqual(p.read_bytes(),b)

    def test_expired_repair_allows_stop_only_without_renewal(self):
        w=R.RepairWindow(self.repair);w.issue();raw=w.path.read_bytes();self.now+=1800
        with self.assertRaisesRegex(ValueError,'WINDOW_EXPIRED'):w.check(w.stop,'start')
        self.assertTrue(w.check(w.stop,'stop'));self.assertEqual(w.path.read_bytes(),raw)
        with self.assertRaises(ValueError):R.RepairWindow(self.repair).issue()

    def test_active_prior_grant_refused(self):
        self.now=100
        with self.assertRaises(ValueError):R.RepairWindow(self.repair)
        self.assertFalse(self.repair.folder.exists())

    def test_changed_prior_claim_progress_or_lease_refused(self):
        w=R.RepairWindow(self.repair);w.issue()
        for p in self.originals:
            raw=p.read_bytes();p.write_bytes(b'changed')
            with self.subTest(p=p.name),self.assertRaises(ValueError):w.check(w.stop,'start')
            p.write_bytes(raw)
        self.lease=False
        with self.assertRaises(ValueError):w.check(w.stop,'start')


if __name__=='__main__':unittest.main()
