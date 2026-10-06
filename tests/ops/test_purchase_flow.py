"""Real Linux purchase journal/lock, with explicit stop/config/backup/volume fixtures."""
import copy
import importlib.util
from pathlib import Path
import types
import unittest
from unittest.mock import patch

ROOT = Path(__file__).parents[2]


def load(path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


F = load(ROOT/'ops/designer-orders/purchase-flow.py')
FIX = load(Path(__file__).with_name('test_purchase_maintenance_journal.py'))


class FlowTests(unittest.TestCase):
    tearDown = FIX.JournalTests.tearDown

    def setUp(self):
        FIX.JournalTests.setUp(self)
        self.common.ID = 'a'*32
        self.common.canonical = F.B.canonical
        def write_new(path,raw,mode):
            with path.open('xb') as stream:stream.write(raw)
            path.chmod(mode)
        self.common.write_new = write_new
        self.scope = dict(executionId=self.common.ID,databaseIdentity='b'*64,identityDatabaseIdentity='c'*64,
            deliverySha256='d'*64,image='sha256:'+'e'*64,stopIntentSha256='f'*64)
        self.allowed = self.config_valid = self.reaped = self.restore_valid = True
        self.fail_backup = False
        self.starts = self.reopens = self.dumps = 0
        self.resources = types.SimpleNamespace(C=self.common,lease=types.SimpleNamespace(progress=self.progress),
            scope_sha=F.B.digest({'format':'ido-designer-backup-scope-v1',**self.scope}),
            ensure=lambda:setattr(self,'starts',self.starts+1),reopen=lambda:setattr(self,'reopens',self.reopens+1),
            source=lambda role:dict(containerId='1'*64,image='sha256:'+'2'*64,user='test',database=role))
        owner=self
        class Engine:
            def __init__(self,common,backup,scope,sha,guard,source,host_key):
                self.scope,self.sha,self.guard=scope,sha,guard
            def create_and_restore(self,scope,sha):
                owner.dumps+=1
                if owner.fail_backup:raise OSError('TEST_BACKUP_FAILED')
                return dict(format='ido-designer-restored-backup-v1',scopeSha256=sha,run='3'*32,
                    databases={role:dict(databaseIdentity=scope[key],archiveSha256='4'*64,archiveBytes=128,
                        sourceFingerprint='5'*64,restoredFingerprint='5'*64,afterFingerprint='5'*64)
                        for role,key in [('app-db','databaseIdentity'),('identity-db','identityDatabaseIdentity')]})
            def verify_restore(self,receipt):return owner.restore_valid
        replacement=patch.object(F.E,'BackupEngine',Engine)
        replacement.start();self.addCleanup(replacement.stop)
        self.flow=self.new()

    def new(self,**overrides):
        options={key:value for key,value in self.options.items() if key!='plan_sha256'}
        options.update(configuration_sha256='6'*64,stopped=lambda scope:self.allowed and scope==self.scope,
            environment=lambda image,delivery,configuration:self.config_valid and (image,delivery,configuration)==
                (self.scope['image'],self.scope['deliverySha256'],'6'*64),
            previous_worker=lambda scope:self.reaped and scope==self.scope)
        options.update(overrides)
        return F.PurchaseFlow(self.common,self.progress,self.scope,**options)

    def prepare(self,flow=None):return (flow or self.flow).prepare(self.resources,object(),object())

    def test_backup_receipt_frozen_and_resume_never_restarts_or_redumps(self):
        plan=self.prepare()
        self.assertEqual((self.starts,self.dumps),(1,1))
        self.assertEqual(plan['backupSha256'],plan['restoreReceiptSha256'])
        before=self.flow.path.read_bytes()
        journal=self.flow.journal(self.flow.frozen())
        journal.compare_and_set(None,dict(planSha256=F.H.plan_sha(plan),stage='purchase-intent'))
        resumed=self.new()
        self.assertEqual(self.prepare(resumed),plan)
        self.assertEqual((self.starts,self.dumps,self.reopens),(1,1,1))
        self.assertEqual(resumed.path.read_bytes(),before)
        self.assertEqual(self.progress.value['designerMigration'],self.initial['designerMigration'])
        self.assertEqual(self.progress.value['historical'],self.initial['historical'])

    def test_stop_config_or_old_worker_failure_prevents_backup(self):
        for field in ('allowed','config_valid','reaped'):
            setattr(self,field,False)
            with self.assertRaises(ValueError):self.prepare()
            setattr(self,field,True)
        self.assertEqual((self.starts,self.dumps),(0,0))
        self.assertFalse(self.flow.path.exists())

    def test_backup_interruption_cannot_retry_dump_or_freeze(self):
        self.fail_backup=True
        with self.assertRaises(OSError):self.prepare()
        self.fail_backup=False
        with self.assertRaises(ValueError):self.prepare(self.new())
        self.assertEqual(self.dumps,1)
        self.assertFalse(self.flow.path.exists())

    def test_restore_failure_cannot_freeze_purchase_plan(self):
        self.restore_valid=False
        with self.assertRaises(ValueError):self.prepare()
        self.assertFalse(self.flow.path.exists())

    def test_missing_backup_on_resume_does_not_create_new_backup(self):
        self.prepare()
        self.flow.backup.complete.unlink()
        with self.assertRaises(FileNotFoundError):self.prepare(self.new())
        self.assertEqual((self.starts,self.dumps),(1,1))

    def test_different_stop_scope_or_configuration_refused(self):
        self.prepare()
        with self.assertRaises(ValueError):self.new(configuration_sha256='7'*64)
        self.scope['stopIntentSha256']='8'*64
        with self.assertRaises(ValueError):self.new()

    def test_wrong_resource_owner_refused_before_provisioning(self):
        self.resources.scope_sha='0'*64
        with self.assertRaises(ValueError):self.prepare()
        self.assertEqual((self.starts,self.dumps),(0,0))

    def test_missing_prepare_or_lost_window_prevents_install(self):
        with self.assertRaises(ValueError):self.flow.install('/verified',lambda:True,lambda:None)
        self.prepare()
        self.allowed=False
        with self.assertRaises(ValueError):self.flow.install('/verified',lambda:True,lambda:None)
        self.assertIsNone(self.flow.worker)

    def test_replaced_global_lock_prevents_backup(self):
        self.lock.rename(self.root/'old-lock')
        self.lock.write_bytes(b'');self.lock.chmod(0o600)
        with self.assertRaises(ValueError):self.prepare()
        self.assertEqual((self.starts,self.dumps),(0,0))

    def test_prior_designer_backup_remains_untouched_during_new_backup_and_resume(self):
        legacy = {name:b'{"historical-maintenance":"must-preserve"}' for name in
                  ('designer-backup-intent.json','designer-backup-complete.json')}
        for name, raw in legacy.items():
            self.common.write_new(self.root/name,raw,0o400)
        plan=self.prepare()
        self.assertEqual(self.prepare(self.new()),plan)
        self.assertEqual((self.dumps,self.starts,self.reopens),(1,1,1))
        self.assertTrue((self.root/'purchase-backup-complete.json').is_file())
        self.assertEqual(legacy,{name:(self.root/name).read_bytes() for name in legacy})


if __name__=='__main__':unittest.main()
