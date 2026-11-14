import copy
import importlib.util
import os
from pathlib import Path
import tempfile
import types
import unittest

spec=importlib.util.spec_from_file_location('maintenance_backup_under_test',Path(__file__).with_name('maintenance_backup.py'))
M=importlib.util.module_from_spec(spec);spec.loader.exec_module(M)
SCOPE='a'*64
BASE=dict(coverage=dict(format='ido-deletion-coverage-v1',id='67e2609a-83f2-4760-a15e-44a5e161732b',scope=SCOPE,establishedAt='2026-11-14T00:00:00.000Z'),
    checkpoint=dict(coverageId='67e2609a-83f2-4760-a15e-44a5e161732b',scope=SCOPE,intents=0,completed=0,sha256='c'*64))


class BackupBoundaryTests(unittest.TestCase):
    def fixture(self):
        services={role:dict(image='sha256:'+'e'*64,environment=dict(POSTGRES_USER='test',POSTGRES_DB=role)) for _,role in M.ROLES}
        observation=dict(runtimeStateSha256='f'*64,databases={role:dict(containerId=str(i)*64) for i,(_,role) in enumerate(M.ROLES,1)})
        owner=types.SimpleNamespace(phase=types.SimpleNamespace(value={'phase':'db-ready'},operation='operation'),
            journal=types.SimpleNamespace(id='test',pin='pin'),plan=dict(compose=dict(services=services)),
            D=types.SimpleNamespace(RUNTIME=types.SimpleNamespace(render_template=lambda *_:dict(compose=dict(services={
                'api':dict(environment=dict(ACCOUNT_DELETION_JOURNAL_SCOPE=SCOPE))})))),
            observe_database_quiescence=lambda:copy.deepcopy(observation),external_guard=lambda _:None,
            check=lambda:dict(databaseIds={r:v['containerId'] for r,v in observation['databases'].items()},runtimeStateSha256='f'*64))
        engine=types.SimpleNamespace(SOURCE_ROLES=(),SOURCES={name:(role,'test',role,'sha256:'+'e'*64) for name,role in M.ROLES},
            command=lambda *_a,**_k:self.fail('Engine must not run before guards pass'))
        return owner,engine

    def test_coverage_checkpoint_scope_and_types(self):
        self.assertEqual(M.coverage(BASE,SCOPE),BASE)
        for section,field,value in [('coverage','scope','b'*64),('coverage','establishedAt','2026-99-14T00:00:00.000Z'),
            ('checkpoint','completed',True),('checkpoint','intents',-1),('checkpoint','coverageId','wrong'),('checkpoint','completed',1)]:
            with self.subTest(field=field,value=value):
                candidate=copy.deepcopy(BASE);candidate[section][field]=value
                with self.assertRaises(ValueError):M.coverage(candidate,SCOPE)

    def test_no_operator_json_can_replace_live_reader(self):
        owner,engine=self.fixture()
        with self.assertRaisesRegex(ValueError,'MAINTENANCE_BACKUP_ADAPTERS_REQUIRED'):
            M.backup_databases(owner,engine,'unused',read_journal=BASE,seal_key=lambda _:b'',unseal_key=lambda _:b'')

    def test_engine_must_bind_actual_database_and_image(self):
        owner,engine=self.fixture();engine.SOURCES['app']=('app-db','test','other','sha256:'+'e'*64)
        with self.assertRaisesRegex(ValueError,'MAINTENANCE_BACKUP_SOURCE_BINDING'):
            M.backup_databases(owner,engine,'unused',read_journal=lambda:copy.deepcopy(BASE),seal_key=lambda _:b'',unseal_key=lambda _:b'')

    @unittest.skipUnless(os.name=='posix','Linux descriptor and metadata semantics')
    def test_journal_changes_refuse_before_any_artifact_or_key(self):
        owner,engine=self.fixture();calls=[]
        def journal():
            value=copy.deepcopy(BASE)
            if calls:value['checkpoint']['sha256']='d'*64
            calls.append(1);return value
        with tempfile.TemporaryDirectory() as root:
            path=Path(root)/'backup';path.mkdir(mode=0o700)
            with self.assertRaisesRegex(ValueError,'MAINTENANCE_BACKUP_JOURNAL_CHANGED'):
                M.backup_databases(owner,engine,path,read_journal=journal,seal_key=lambda _:self.fail('Key created'),unseal_key=lambda _:b'')
            self.assertEqual(list(path.iterdir()),[])

    @unittest.skipUnless(os.name=='posix','Linux descriptor and metadata semantics')
    def test_database_replacement_refuses_before_key(self):
        owner,engine=self.fixture();owner.check=lambda:dict(databaseIds={'app-db':'b'*64,'identity-db':'2'*64},runtimeStateSha256='f'*64)
        with tempfile.TemporaryDirectory() as root:
            path=Path(root)/'backup';path.mkdir(mode=0o700)
            with self.assertRaisesRegex(ValueError,'MAINTENANCE_BACKUP_OWNER_CHANGED'):
                M.backup_databases(owner,engine,path,read_journal=lambda:copy.deepcopy(BASE),seal_key=lambda _:self.fail('Key created'),unseal_key=lambda _:b'')
            self.assertEqual(list(path.iterdir()),[])

    @unittest.skipUnless(os.name=='posix','Linux descriptor and metadata semantics')
    def test_private_output_refuses_reuse_symlink_and_hardlink(self):
        with tempfile.TemporaryDirectory() as root:
            path=Path(root)/'backup';path.mkdir(mode=0o700);out=M.Directory(path)
            try:
                out.write('data',b'private');self.assertEqual(out.read('data',64),b'private')
                with self.assertRaises(FileExistsError):out.write('data',b'replacement')
                (path/'symlink').symlink_to(path/'data')
                with self.assertRaises(OSError):out.read('symlink',64)
                os.link(path/'data',path/'link')
                with self.assertRaisesRegex(ValueError,'MAINTENANCE_BACKUP_FILE'):out.read('data',64)
            finally:out.close()
            with self.assertRaisesRegex(ValueError,'MAINTENANCE_BACKUP_FRESH_DIRECTORY_REQUIRED'):M.Directory(path)


if __name__=='__main__':unittest.main()
