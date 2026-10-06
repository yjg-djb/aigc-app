"""Real current-runtime/stop/flow/journal composition; simulated host and DB engine.

No real systemd, image build, database installation or live writer inventory.
The fixed 90-file runtime fixture is the same as test_purchase_stop.
"""
import copy
import json
from pathlib import Path
import types
import unittest
from unittest.mock import patch

import test_purchase_stop as FIX

P = FIX.load(FIX.ROOT/'ops/designer-orders/purchase-session.py')


class SessionTests(unittest.TestCase):
    setUpClass = classmethod(FIX.StopTests.setUpClass.__func__)
    tearDown = FIX.StopTests.tearDown
    command = FIX.StopTests.command

    def setUp(self):
        # The fixture's own new() belongs to StopTests, not SessionTests.new().
        with patch.object(self,'new',lambda:FIX.StopTests.new(self)):
            FIX.StopTests.setUp(self)
        self.common.canonical = P.F.B.canonical
        self.ensure_count = self.reopen_count = self.dumps = self.closes = self.installs = 0
        self.environment_ok = self.sources_ok = self.prior_ok = self.restore_ok = True
        self.fail_dump = self.lose_install_reply = False
        self.config = self.runtime.configuration()
        self.credentials = lambda:None
        self.attachment = lambda identifier:None
        self.host_key = types.SimpleNamespace(encrypt=lambda raw:raw,decrypt=lambda raw:raw)
        self.patch(P.S.R,'CurrentRuntime',lambda common:self.runtime)
        constructor=P.S.PurchaseStop
        def stop(*args,**kwargs):
            value=constructor(*args,**kwargs)
            value.clock.clock=lambda:self.now.copy()
            self.stop=value
            return value
        self.patch(P.S,'PurchaseStop',stop)
        owner=self
        class Resources:
            def __init__(self,common,lease,stopped,guard,template,launcher,launcher_sha,scope_sha,attachment,credentials):
                self.C,self.lease,self.scope_sha=common,lease,scope_sha
                self.guard,self.stopped=guard,stopped
                owner.assertIs(lease.progress,owner.progress)
                owner.assertEqual(template['compose']['services']['api']['image'],
                    'sha256:105463b29ffd9ac87a4f7da77946a353d71eda2b6fb50dbbfcfe9755f351cd43')
                owner.assertEqual(P.S.R.sha(common.read(Path(launcher))),launcher_sha)
            def check(self):
                owner.assertTrue(self.lease.assert_lease());owner.assertTrue(self.stopped());owner.assertTrue(self.guard())
            def ensure(self):self.check();owner.ensure_count+=1
            def reopen(self):self.check();owner.reopen_count+=1
            def source(self,role):
                self.check()
                return dict(containerId='1'*64,image='sha256:'+'2'*64,user='synthetic',database=role)
            def close(self):owner.closes+=1
        self.patch(P,'PurchaseDatabaseTakeover',Resources)
        class Engine:
            def __init__(self,common,backup,scope,sha,guard,source,host_key):self.scope,self.sha=scope,sha
            def create_and_restore(self,scope,sha):
                owner.dumps+=1
                if owner.fail_dump:raise OSError('SYNTHETIC_BACKUP_INTERRUPTED')
                return dict(format='ido-designer-restored-backup-v1',scopeSha256=sha,run='3'*32,
                    databases={role:dict(databaseIdentity=scope[key],archiveSha256='4'*64,archiveBytes=128,
                        sourceFingerprint='5'*64,restoredFingerprint='5'*64,afterFingerprint='5'*64)
                        for role,key in [('app-db','databaseIdentity'),('identity-db','identityDatabaseIdentity')]})
            def verify_restore(self,receipt):return owner.restore_ok
        self.patch(P.F.E,'BackupEngine',Engine)
        def install(flow,directory,verify_sources,credentials,*,recover=False):
            flow.boundary()
            owner.assertEqual(directory,'/verified/purchase')
            owner.assertTrue(verify_sources())
            frozen=flow.frozen();journal=flow.journal(frozen)
            intent=dict(planSha256=frozen['planSha256'],stage='purchase-intent')
            path=flow.C.PRIVATE/'purchase-worker-dispatch.json'
            if journal.read() is None:
                owner.assertFalse(recover)
                owner.installs+=1
                flow.C.write_new(path,b'{"fixture":true}',0o400)
                journal.compare_and_set(None,intent)
                flow.boundary()  # This is where the old initial-plan lease fails.
                if owner.lose_install_reply:raise OSError('SYNTHETIC_INSTALL_REPLY_LOST')
            if journal.read()==intent:
                journal.compare_and_set(intent,dict(**{**intent,'stage':'purchase-complete'}))
            flow.boundary()
            return dict(status='purchase-complete',admissionOpened=False,releaseReady=False,businessFlowsTested=False)
        self.patch(P.F.PurchaseFlow,'install',install)

    def patch(self,thing,name,value):
        replacement=patch.object(thing,name,value);replacement.start();self.addCleanup(replacement.stop)

    def new(self,**overrides):
        options={k:v for k,v in self.options.items() if k!='plan_sha256'}
        options.update(configuration_sha256=self.config,source_directory='/verified/purchase',
            verify_sources=lambda:self.sources_ok,authorize=lambda scope:self.allowed,
            environment=lambda *args:self.environment_ok,other_writers=lambda scope:self.writers_clear,
            previous_worker=lambda scope:self.prior_ok)
        options.update(overrides)
        return P.PurchaseSession(self.common,self.progress,self.scope,**options)

    def run_session(self,session=None,**options):
        return (session or self.new()).run(object(),self.host_key,self.attachment,self.credentials,**options)

    def test_fresh_and_completed_resume_keep_one_stop_backup_and_install(self):
        session=self.new();result=self.run_session(session)
        self.assertEqual(result['status'],'purchase-complete')
        self.assertFalse(result['releaseReady']);self.assertFalse(self.opened)
        before={p.name:p.read_bytes() for p in self.root.glob('*.json')}
        resumed=self.new()
        self.assertTrue(resumed.assert_lease())
        self.assertEqual(self.run_session(resumed),result)
        self.assertEqual((self.stops,self.ensure_count,self.reopen_count,self.dumps,self.installs),(1,1,1,1,1))
        self.assertEqual(before,{p.name:p.read_bytes() for p in self.root.glob('*.json')})
        self.assertEqual(self.progress.value['historical'],self.initial['historical'])
        self.assertEqual(self.progress.value['designerMigration'],self.initial['designerMigration'])
        self.assertGreaterEqual(self.closes,2)

    def test_intent_resume_rebinds_original_plan_before_stop_guard(self):
        self.lose_install_reply=True
        with self.assertRaises(OSError):self.run_session()
        self.assertEqual(len(self.progress.value['purchaseMigration']['events']),1)
        self.lose_install_reply=False
        resumed=self.new();self.assertTrue(resumed.stop.guard())
        self.run_session(resumed,recover=True)
        self.assertEqual((self.stops,self.dumps,self.installs),(1,1,1))
        self.assertEqual(len(self.progress.value['purchaseMigration']['events']),2)

    def test_preflight_rejects_missing_environment_sources_and_consent_before_stop(self):
        for key in ('environment_ok','sources_ok','allowed'):
            setattr(self,key,False)
            with self.assertRaises(ValueError):self.run_session()
            setattr(self,key,True)
        self.assertTrue(self.opened);self.assertEqual(self.stops,0)
        self.assertFalse((self.root/'purchase-session.json').exists())

    def test_wrong_config_or_bad_providers_do_not_close_gate(self):
        with self.assertRaises(ValueError):self.run_session(self.new(configuration_sha256='0'*64))
        with self.assertRaises(ValueError):self.new().prepare(object(),self.host_key,None,self.credentials)
        self.assertTrue(self.opened);self.assertEqual(self.stops,0)

    def test_recovery_cannot_create_fresh_install(self):
        with self.assertRaises(ValueError):self.run_session(recover=True)
        self.assertEqual(self.stops,0);self.assertTrue(self.opened)

    def test_resume_cannot_change_source_directory_window_or_baseline(self):
        self.run_session()
        for options in (dict(source_directory='/different'),dict(window_seconds=1200),dict(baseline_sha256='0'*64)):
            with self.assertRaises(ValueError):self.new(**options)
        self.assertEqual(self.stops,1)

    def test_expired_original_window_refuses_resume(self):
        self.run_session()
        self.now.update(uptime=1901,wall=2801)
        with self.assertRaises(ValueError):self.new()
        self.assertEqual((self.stops,self.dumps,self.installs),(1,1,1))

    def test_interrupted_backup_does_not_dump_again(self):
        self.fail_dump=True
        with self.assertRaises(OSError):self.run_session()
        self.fail_dump=False
        with self.assertRaises(ValueError):self.run_session()
        self.assertEqual((self.stops,self.dumps,self.installs),(1,1,0))
        self.assertFalse(self.opened);self.assertGreaterEqual(self.closes,1)

    def test_stop_result_lost_reuses_original_dispatch(self):
        self.timeout_after_stop=True
        with self.assertRaises(TimeoutError):self.run_session()
        self.timeout_after_stop=False
        self.run_session()
        self.assertEqual((self.stops,self.dumps,self.installs),(1,1,1))

    def test_missing_session_or_frozen_plan_cannot_adopt_progress(self):
        self.run_session()
        path=self.root/'purchase-session.json';raw=path.read_bytes();path.unlink()
        with self.assertRaises(ValueError):self.new()
        self.common.write_new(path,raw,0o400)
        (self.root/'purchase-plan.json').unlink()
        with self.assertRaises(ValueError):self.new()

    def test_prior_worker_or_external_writer_blocks_backup(self):
        self.prior_ok=False
        with self.assertRaises(ValueError):self.run_session()
        self.assertEqual(self.dumps,0)
        self.prior_ok=True;self.writers_clear=False
        with self.assertRaises(ValueError):self.run_session()
        self.assertEqual((self.stops,self.dumps),(1,0))


if __name__=='__main__':unittest.main()
