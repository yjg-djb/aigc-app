"""Real Linux durable-attempt boundaries; SQL itself is covered by the combined PG drill."""
import copy
import json
import os
from pathlib import Path
import tempfile
import types
import unittest
import uuid
from unittest.mock import patch

import maintenance_backup as B
import maintenance_migration as X


class MigrationBoundaries(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.root=Path(self.tmp.name);self.parent=os.open(self.root,os.O_RDONLY|os.O_DIRECTORY)
        self.op=str(uuid.uuid4());self.ids={'app-db':'a'*64,'identity-db':'b'*64};self.calls=[];self.guards=0
        self.observation=dict(runtimeStateSha256='c'*64,databases={r:dict(containerId=i,systemIdentifier='123',databaseOid='16384',database=r) for r,i in self.ids.items()})
        self.owner=types.SimpleNamespace(phase=types.SimpleNamespace(value={'phase':'db-ready'},operation=self.op,directory=self.parent),
            journal=types.SimpleNamespace(recheck=lambda:None),plan={'compose':{'services':{'app-db':{'environment':{'POSTGRES_USER':'postgres'}}}}},
            observe_database_quiescence=lambda:copy.deepcopy(self.observation),external_guard=lambda _:None,guard=lambda:None,
            check=lambda:dict(runtimeStateSha256='c'*64,databaseIds=copy.deepcopy(self.ids)),report=lambda:dict(databaseIds=copy.deepcopy(self.ids)))
        self.journal={'coverage':{'id':'fixture'},'checkpoint':{'sha256':'fixture'}}
        self.folder=self.root/'backup';self.folder.mkdir(mode=0o700);directory=B.Directory(self.folder)
        self.receipt=dict(format=B.FORMAT,status='dual-backup-restored',operationId=self.op,runtimeStateSha256='c'*64,snapshotCoverageBound=True,journal=self.journal,databases={})
        try:
            for name,role in B.ROLES:
                cipher=('cipher-'+name).encode();binding=('binding-'+name).encode()
                directory.write(name+'.dump.aesgcm',cipher);directory.write(name+'.binding.json',binding)
                self.receipt['databases'][name]=dict(containerId=self.ids[role],systemIdentifier='123',databaseOid='16384',
                    restoreVerified=True,dumpFile=name+'.dump.aesgcm',sealedSha256=B.sha(cipher),bindingSha256=B.sha(binding))
            directory.write('receipt.json',B.canonical(self.receipt))
        finally:directory.close()
        self.record=self.root/('launch0149-migration-'+self.op)

    def tearDown(self):os.close(self.parent);self.tmp.cleanup()

    def authorize(self,*_):self.guards+=1;return True

    def execute(self,mode,identity,installation,plan):
        self.calls.append(mode)
        if mode=='plan':return dict(status='migration-plan-ready',plan=dict(operationId=self.op,identity=identity,installation=installation,
            planSha256='d'*64,toLedgerSha256='e'*64))
        if mode=='apply':
            self.assertTrue((self.record/'plan.json').exists());self.assertTrue((self.record/'dispatch.json').exists())
            return dict(status='migration-result',result=dict(status='migration0149-applied',operationId=self.op,planSha256='d'*64,identity=identity))
        return dict(status='migration-readback-verified',identity=identity,ledgerRows=137,ledgerSha256='e'*64,readOnly=True)

    def run_migration(self,**changes):
        args=dict(read_journal=lambda:copy.deepcopy(self.journal),authenticate_preconditions=self.authorize,execute=self.execute,installation='install-missing')
        args.update(changes);return X.migrate(self.owner,self.folder,**args)

    def test_dispatch_is_durable_and_success_is_not_replayed(self):
        self.assertEqual(self.run_migration()['status'],'migration-applied-and-readback-verified')
        self.assertEqual(self.calls,['plan','apply','check'])
        with self.assertRaisesRegex(ValueError,'MIGRATION_ALREADY_ATTEMPTED_NO_REPLAY'):self.run_migration()
        self.assertEqual(self.calls,['plan','apply','check'])

    def test_missing_live_authority_never_claims_operation(self):
        for value in (True,{},None):
            with self.assertRaisesRegex(ValueError,'MIGRATION_LIVE_ADAPTERS_REQUIRED'):self.run_migration(authenticate_preconditions=value)
        self.assertFalse(self.record.exists());self.assertFalse(self.calls)

    def test_modified_ciphertext_refuses_before_plan(self):
        path=self.folder/'app.dump.aesgcm';path.chmod(0o600);path.write_bytes(b'changed');path.chmod(0o400)
        with self.assertRaisesRegex(ValueError,'MIGRATION_BACKUP_BYTES_CHANGED'):self.run_migration()
        self.assertFalse(self.record.exists());self.assertFalse(self.calls)

    def test_revoked_guard_after_plan_blocks_apply_and_retry(self):
        def authority(*_):self.guards+=1;return self.guards<3
        with self.assertRaises(X.MigrationFailure) as caught:self.run_migration(authenticate_preconditions=authority)
        self.assertEqual(caught.exception.outcome,'not-dispatched');self.assertEqual(self.calls,['plan'])
        self.assertFalse((self.record/'dispatch.json').exists());self.assertTrue(caught.exception.failureRecordConfirmed)
        with self.assertRaisesRegex(ValueError,'MIGRATION_ALREADY_ATTEMPTED_NO_REPLAY'):self.run_migration()
        self.assertEqual(self.calls,['plan'])

    def test_lost_apply_response_stays_unknown_and_is_not_retried(self):
        def execute(*args):
            value=self.execute(*args)
            if args[0]=='apply':raise TimeoutError('response lost')
            return value
        with self.assertRaises(X.MigrationFailure) as caught:self.run_migration(execute=execute)
        self.assertEqual(caught.exception.outcome,'unknown');self.assertTrue(caught.exception.failureRecordConfirmed)
        self.assertEqual(self.calls,['plan','apply']);self.assertFalse((self.record/'verified.json').exists())
        with self.assertRaisesRegex(ValueError,'MIGRATION_ALREADY_ATTEMPTED_NO_REPLAY'):self.run_migration()
        self.assertEqual(self.calls,['plan','apply'])

    def test_failure_record_write_problem_is_reported(self):
        original=B.Directory.write
        def write(directory,name,raw):
            if name=='failure.json':raise OSError('fsync failed')
            return original(directory,name,raw)
        def execute(*args):
            value=self.execute(*args)
            if args[0]=='apply':raise TimeoutError('response lost')
            return value
        with patch.object(B.Directory,'write',write):
            with self.assertRaises(X.MigrationFailure) as caught:self.run_migration(execute=execute)
        self.assertEqual(caught.exception.outcome,'unknown');self.assertFalse(caught.exception.failureRecordConfirmed)
        self.assertTrue((self.record/'dispatch.json').exists());self.assertFalse((self.record/'verified.json').exists())

    def test_plan_cleanup_failure_never_dispatches_apply(self):
        def execute(*args):return {**self.execute(*args),'cleanupFailed':True}
        with self.assertRaises(X.MigrationFailure) as caught:self.run_migration(execute=execute)
        self.assertEqual(caught.exception.outcome,'not-dispatched');self.assertEqual(self.calls,['plan'])
        self.assertFalse((self.record/'dispatch.json').exists())


if __name__=='__main__':unittest.main()
