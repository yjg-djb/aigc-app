"""Real completion records/lease/backup logic; explicit Docker/clock fixtures."""
import copy
import json
import types
import unittest

import test_purchase_completion as F

W=F.F.F.load(F.F.F.ROOT/'ops/designer-orders/purchase-completion-window.py')


class WindowTests(F.CompletionTests):
    # Do not inherit the parent suite: use its setup helpers but only new tests.
    def setUp(self):
        super().setUp()
        self.patch(W,'P',F.M.P)
        algorithm=F.M.S.R.algorithm
        def clock(name):
            value=algorithm(name)
            if name=='proof-window':value.clock=lambda:self.now.copy()
            return value
        original_module=F.M.S.R.module
        def module(name,*args,**kwargs):
            if name=='completion_target_gate':
                from pathlib import Path
                return types.SimpleNamespace(DIRECTORY=Path(F.M.S.D.AFTER)/'admission',verify=lambda:self.target_open)
            return original_module(name,*args,**kwargs)
        self.patch(F.M.S.R,'algorithm',clock);self.patch(F.M.S.R,'module',module)
        self.patch(W,'I',types.SimpleNamespace(R=F.M.S.R,BASELINE=self.session.baseline,
            CONFIGURATION=self.config,IDENTITIES={k:self.scope[k] for k in ('databaseIdentity','identityDatabaseIdentity')},
            D=types.SimpleNamespace(SOURCE=self.scope['deliverySha256'],AFTER=F.M.S.D.AFTER),
            IMAGE=self.plan['image'],MANIFEST='e'*64,RECEIPT_SHA=F.M.S.D.sha(self.raw)))
        state=F.M.P.R.W.container_state
        self.exit_code=0
        self.patch(F.M.P.R.W,'container_state',lambda *a:{**state(*a),
            'ExitCode':self.exit_code,'OOMKilled':False,'Error':''})
        self.context=types.SimpleNamespace(C=self.common,session=None,progress=self.progress,
            journal=self.journal,lease=lambda:self.sources_ok and self.journal.assert_lease(),
            runtime=self.runtime,files=self.target_files,delivery=lambda:self.env_ok,
            previous_workers=lambda:self.writers_ok,verify_sources=lambda:self.sources_ok)
        self.now.update(uptime=1901,wall=2801)

    def grant(self):
        value=W.CompletionWindow(self.context,self.session.directory,'d'*64)
        self.session.completion_window=value;self.session.stop.completion_window=value
        return value

    def test_new_window_keeps_originals_and_completes_without_install(self):
        old={n:(self.root/('purchase-'+n+'.json')).read_bytes() for n in W.NAMES}
        progress=self.path.read_bytes();window=self.grant()
        self.assertEqual(self.completion().finish()['status'],'purchase-ready-closed')
        self.assertEqual(old,{n:(self.root/('purchase-'+n+'.json')).read_bytes() for n in W.NAMES})
        self.assertEqual(progress,self.path.read_bytes());self.assertEqual(self.mutations.count('start'),1)
        with self.assertRaises(ValueError):self.session.prepare(None,None,None,None)
        with self.assertRaises(ValueError):self.session.run(None,None,None,None)
        with self.assertRaises(ValueError):self.session.stop.prepare()
        with self.assertRaises(ValueError):self.session.stop.stop()
        self.assertEqual(window.record['windowSeconds'],1800)

    def test_existing_window_is_reused_never_refreshed(self):
        window=self.grant();original=window.path.read_bytes()
        self.now.update(uptime=1951,wall=2851)
        self.assertEqual(self.grant().path.read_bytes(),original)
        self.now.update(uptime=3701,wall=4601)
        with self.assertRaisesRegex(ValueError,'WINDOW_EXPIRED'):self.grant()
        with self.assertRaises(ValueError):self.completion()
        self.assertEqual(window.path.read_bytes(),original);self.assertEqual(self.mutations,[])

    def test_clock_reboot_or_rewind_refused(self):
        window=self.grant();now=self.now.copy()
        for bad in ({'bootId':'00000000-0000-0000-0000-000000000000'}, {'uptime':1}, {'wall':1}):
            self.now.update(bad)
            with self.assertRaises(ValueError):window.check(window.stop,'start')
            self.now=now.copy()
        self.assertEqual(self.mutations,[])

    def test_changed_record_or_grant_refuses_start(self):
        window=self.grant()
        for path in [self.root/'purchase-worker-binding.json',self.root/'purchase-plan.json',
                     self.root/'purchase-stop-intent.json',window.path]:
            raw=path.read_bytes();self.write(path,{'changed':True})
            with self.subTest(path=path.name),self.assertRaises((ValueError,KeyError)):window.check(window.stop,'start')
            path.unlink();self.common.write_new(path,raw,0o400)
        self.assertEqual(self.mutations,[])

    def test_not_installed_missing_retirement_or_failed_worker_refused(self):
        for name in ('database-retirement','worker-dispatch','backup-complete'):
            path=self.root/('purchase-'+name+'.json');raw=path.read_bytes();path.unlink()
            with self.subTest(name=name),self.assertRaises(FileNotFoundError):self.grant()
            self.common.write_new(path,raw,0o400)
        self.exit_code=1
        with self.assertRaises(ValueError):self.grant()
        self.assertFalse((self.root/'purchase-completion-window.json').exists())
        self.assertEqual(self.mutations,[])

    def test_intent_only_cannot_create_completion_window(self):
        raw=self.path.read_bytes();value=copy.deepcopy(self.progress.value)
        # A valid journal prefix is still not a committed purchase installation.
        value['purchaseMigration']['events'].pop();value['revision']-=1
        self.progress.value=value;self.path.write_bytes(self.common.canonical(value))
        with self.assertRaises(ValueError):self.grant()
        self.assertFalse((self.root/'purchase-completion-window.json').exists())

    def test_active_original_window_and_open_target_refused(self):
        self.now.update(uptime=101,wall=1001)
        with self.assertRaises(ValueError):self.grant()
        self.now.update(uptime=1901,wall=2801);self.target_open=True
        with self.assertRaises(ValueError):self.grant()
        self.assertFalse((self.root/'purchase-completion-window.json').exists())

    def test_expiry_during_completion_prevents_start(self):
        self.grant();value=self.completion()
        self.now.update(uptime=3701,wall=4601)
        with self.assertRaises(ValueError):value.finish()
        self.assertEqual(self.mutations,[])

    def test_health_failure_after_forward_start_stops_only_successor(self):
        self.grant();self.healthy=False
        with self.assertRaisesRegex(RuntimeError,'CANDIDATE_STOPPED'):self.completion().finish()
        self.assertEqual((self.mutations.count('start'),self.mutations.count('stop')),(1,1))

    def test_completion_guard_brackets_archive_reads_without_recursive_inventory(self):
        self.grant();value=self.completion();calls=[]
        value.environment=lambda *a:calls.append('environment') or True
        value.other_writers=lambda *a:calls.append('writers') or True
        value.guard('start',value.plan,value.switch.record)
        self.assertEqual(calls,['environment','writers','environment','writers'])
        decrypt=self.backup_module.decrypt
        def changed(*args):
            result=decrypt(*args);value.other_writers=lambda *a:False;return result
        self.backup_module.decrypt=changed
        with self.assertRaises(ValueError):value.guard('start',value.plan,value.switch.record)
        self.assertEqual(self.mutations,[])


# Avoid running inherited old-window cases with the explicitly expired fixture.
for name in list(F.CompletionTests.__dict__):
    if name.startswith('test_') and name not in WindowTests.__dict__:
        setattr(WindowTests,name,None)


if __name__=='__main__':unittest.main()
