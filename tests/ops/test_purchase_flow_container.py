"""Real dump/restore -> purchase entry -> independent readback on disposable DBs.

Windows journal ownership/lease, host-key sealing, stop/config and takeover are
explicit fixtures, not evidence for current systemd or actual host volumes.
"""
import copy
import importlib.util
import json
import os
from pathlib import Path
import types
import unittest
from unittest.mock import patch

import test_purchase_container_migration as M
import test_designer_backup_engine as BACKUP

ROOT=Path(__file__).parents[2]
spec=importlib.util.spec_from_file_location('purchase_flow',ROOT/'ops/designer-orders/purchase-flow.py')
F=importlib.util.module_from_spec(spec)
spec.loader.exec_module(F)


class PurchaseFlowContainerTests(M.ContainerFixture,unittest.TestCase):
    def test_actual_backup_restore_install_readback_and_resume(self):
        def sql(database,statement):
            return M.docker(['exec','-i',self.db,'psql','-X','-qAt','-v','ON_ERROR_STOP=1',
                '-U','synthetic','-d',database],statement.encode())
        sql('app_test','CREATE DATABASE identity_test;')
        sql('identity_test',"CREATE TABLE fixture(id integer primary key,value text); INSERT INTO fixture VALUES(1,'synthetic');")
        identity=json.loads(sql('identity_test',"SELECT json_build_array('ido-designer-maintenance-database-v1',c.system_identifier::text,d.oid::text,d.datname) FROM pg_control_system() c CROSS JOIN pg_database d WHERE d.datname=current_database();"))
        identity_sha=BACKUP.E.sha(json.dumps(identity,separators=(',',':')).encode())
        private=self.folder/'private';private.mkdir()
        baseline=dict(revision=1,phase='opened',historical={'preserved':True})
        progress=types.SimpleNamespace(value=copy.deepcopy(baseline),path=private/'progress.json')
        progress.path.write_bytes(F.B.canonical(baseline))
        def persist(phase,**fields):
            value={**progress.value,**fields,'phase':phase,'revision':progress.value['revision']+1}
            with progress.path.open('wb') as stream:
                stream.write(F.B.canonical(value));stream.flush();os.fsync(stream.fileno())
            progress.value=value
        progress.set=persist
        def docker(args,raw=None,**kwargs):
            args=list(args)
            owned=args[:2]==['container','create'] and 'io.ido.purchase-migration.role=schema-worker' in args
            if owned:
                index=args.index('--entrypoint')
                args[index:index]=['--mount','type=bind,source='+M.SERVER.as_posix()+',target=/app/server,readonly']
            result=M.docker(args,raw)
            if owned:self.workers.append(result.decode().strip())
            return result
        common=types.SimpleNamespace(ID=self.plan['executionId'],PRIVATE=private,canonical=F.B.canonical,
            read=lambda path,*a,**kw:path.read_bytes(),write_new=BACKUP.write_new,directory=lambda path:None,
            fsync_directory=lambda path:None,inspect=M.inspect,docker=docker)
        scope=dict(executionId=common.ID,databaseIdentity=self.plan['databaseIdentity'],identityDatabaseIdentity=identity_sha,
            deliverySha256='b'*64,image=M.NODE,stopIntentSha256='d'*64)
        counts={'ensure':0,'reopen':0}
        resources=types.SimpleNamespace(C=common,lease=types.SimpleNamespace(progress=progress),
            scope_sha=F.B.digest({'format':'ido-designer-backup-scope-v1',**scope}),
            source=lambda role:dict(containerId=self.db,image=M.PG,user='synthetic',database='app_test' if role=='app-db' else 'identity_test'),
            ensure=lambda:counts.update(ensure=counts['ensure']+1),reopen=lambda:counts.update(reopen=counts['reopen']+1))
        master=os.urandom(32)
        aes=BACKUP.AESGCM(master)
        def encrypt(raw):
            nonce=os.urandom(12);return nonce+aes.encrypt(nonce,raw,b'purchase-test-host-key')
        host_key=types.SimpleNamespace(encrypt=encrypt,decrypt=lambda raw:aes.decrypt(raw[:12],raw[12:],b'purchase-test-host-key'))
        class PortableJournal(F.J.PurchaseJournal):
            def assert_lease(self):
                if self.poisoned or json.loads(self.C.read(self.progress.path))!=self.progress.value:raise ValueError('TEST_LEASE_REFUSED')
                self.validate(self.progress.value);return True
        class PortableEngine(F.E.BackupEngine):
            def location(self,run):return self.base/run
        class MountedWorker(F.W.PurchaseWorker):
            def __init__(self,*args,**kwargs):
                super().__init__(*args,**kwargs)
                self.spec['mounts']['/app/server']=dict(source=M.SERVER.as_posix(),type='bind',rw=False)
        secrets=[]
        def credentials():
            password=bytearray((M.PASSWORD+'\n').encode());secrets.append(password)
            return types.SimpleNamespace(execution_id=common.ID,frame=lambda _:password,close=lambda:None)
        options=dict(baseline_sha256=F.B.digest(baseline),baseline_revision=1,baseline_phase='opened',
            configuration_sha256='1'*64,stopped=lambda scope:True,environment=lambda *args:True,previous_worker=lambda scope:True)
        sources={short:(role,'synthetic',database,M.PG) for short,role,database in
            [('app','app-db','app_test'),('identity','identity-db','identity_test')]}
        with patch.object(F.J,'PurchaseJournal',PortableJournal),patch.object(F.E,'BackupEngine',PortableEngine), \
             patch.object(F.W,'PurchaseWorker',MountedWorker),patch.object(F.W,'Pipe',M.W.Pipe), \
             patch.object(F.W,'attach_container',M.W.attach_container),patch.object(BACKUP.B,'SOURCES',sources):
            flow=F.PurchaseFlow(common,progress,scope,**options)
            plan=flow.prepare(resources,BACKUP.B,host_key)
            receipt=flow.backup.read(flow.backup.complete)['receipt']
            self.assertEqual(set(receipt['databases']),{'app-db','identity-db'})
            for row in receipt['databases'].values():
                self.assertEqual(row['sourceFingerprint'],row['restoredFingerprint'])
                self.assertEqual(row['sourceFingerprint'],row['afterFingerprint'])
            before=flow.backup.complete.read_bytes()
            result=flow.install(str(ROOT/'ops/designer-orders'),lambda:True,credentials)
            self.assertEqual(result,dict(status='purchase-complete',admissionOpened=False,releaseReady=False,businessFlowsTested=False))
            self.assertEqual(progress.value['historical'],baseline['historical'])
            self.assertEqual(progress.value['purchaseMigration']['events'][-1]['entry']['stage'],'purchase-complete')
            resumed=F.PurchaseFlow(common,progress,scope,**options)
            self.assertEqual(resumed.prepare(resources,BACKUP.B,host_key),plan)
            self.assertEqual(resumed.install(str(ROOT/'ops/designer-orders'),lambda:True,credentials),result)
            self.assertEqual(counts,{'ensure':1,'reopen':1})
            self.assertEqual(flow.backup.complete.read_bytes(),before)
            self.assertEqual(len(progress.value['purchaseMigration']['events']),2)
            self.assertTrue(all(secret==bytearray(65) for secret in secrets))
            archive=private/'designer-backups'/receipt['run']/'app.dump.aesgcm'
            raw=archive.read_bytes();archive.write_bytes(bytes([raw[0]^1])+raw[1:])
            with self.assertRaises(ValueError):resumed.prepare(resources,BACKUP.B,host_key)


if __name__=='__main__':unittest.main()
