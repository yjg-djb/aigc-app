from contextlib import nullcontext
"""Root Linux install/lock regressions; isolated /run files, no server or secrets."""
import hashlib
import base64
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import unittest
import uuid
import types
from unittest.mock import patch

import production_release_context as A
import production_owner_start as S
import old_runtime_resources as V


class AssemblyTests(unittest.TestCase):
    def setUp(self):
        self.root=Path('/run/ido-assembly-test-'+uuid.uuid4().hex)
        self.root.mkdir(mode=0o700)
        self.identity=A.M.identity(self.root.lstat());self.handles=[]
        self.common=Path(os.environ['IDO_TEST_ORIGINAL_COMMON']).read_bytes()
        self.contract=A.ProgressContract(self.common)
        self.value=dict(format='ido-ai-deployment-progress-v1',executionId=A.L.EXECUTION,
            manifestSha256=A.L.MANIFEST,phase='opened',revision=289,retained='x'*80239)
        self.raw=A.M.canonical(self.value)+b'\n'
    def tearDown(self):
        for h in reversed(self.handles):h.close()
        assert A.M.identity(self.root.lstat())==self.identity and self.root.parent==Path('/run')
        shutil.rmtree(self.root)
    def install(self,files=None,guard=lambda:True):
        obj=A.FreshRuntime(self.root/'runtime',files or {'runtime/one.py':b'pass\n','empty':b''},guard)
        self.handles.append(obj);return obj
    def test_exact_files_modes_empty_admission_and_no_overwrite(self):
        tree=self.install();self.assertTrue(tree.verify(closed_admission=True))
        self.assertEqual(set(os.listdir(tree.target/'admission')),set())
        self.assertEqual((tree.target/'runtime/one.py').stat().st_mode&0o777,0o444)
        self.assertEqual(tree.target.stat().st_mode&0o777,0o755)
        with self.assertRaises(FileExistsError):self.install({'other':b'overwrite'})
        self.assertTrue(tree.verify(closed_admission=True))
    def test_existing_symlink_destination_not_followed(self):
        elsewhere=self.root/'elsewhere';elsewhere.mkdir();(elsewhere/'keep').write_bytes(b'kept')
        (self.root/'runtime').symlink_to(elsewhere,target_is_directory=True)
        with self.assertRaises(FileExistsError):self.install()
        self.assertEqual(list(elsewhere.iterdir()),[elsewhere/'keep'])
    def test_link_parent_is_rejected_before_creation(self):
        real=self.root/'real';real.mkdir();link=self.root/'link';link.symlink_to(real,target_is_directory=True)
        with self.assertRaises(OSError):A.FreshRuntime(link/'child',{'x':b'y'},lambda:True)
        self.assertFalse((real/'child').exists())
    def test_changed_file_and_unexpected_member_are_rejected(self):
        tree=self.install();p=tree.target/'runtime/one.py';p.chmod(0o600);p.write_bytes(b'evil');p.chmod(0o444)
        with self.assertRaisesRegex(ValueError,'INSTALL_FILE_CHANGED'):tree.verify()
        (tree.target/'extra').write_bytes(b'x')
        with self.assertRaisesRegex(ValueError,'INSTALL_TREE_CHANGED'):tree.verify()
    def test_hard_link_is_rejected(self):
        tree=self.install();os.link(tree.target/'empty',self.root/'alias')
        with self.assertRaisesRegex(ValueError,'INSTALL_FILE_CHANGED'):tree.verify()
    def test_replaced_directory_is_rejected(self):
        tree=self.install();tree.target.rename(self.root/'prior');tree.target.mkdir()
        with self.assertRaisesRegex(ValueError,'INSTALL_DIRECTORY_CHANGED'):tree.verify()
    def test_guard_failure_retains_closed_partial_tree_and_prevents_retry(self):
        calls=[]
        def guard():calls.append(1);return len(calls)==1
        with self.assertRaisesRegex(ValueError,'INSTALL_GUARD'):self.install(guard=guard)
        target=self.root/'runtime'
        self.assertTrue((target/'runtime/one.py').is_file());self.assertFalse((target/'admission/open.json').exists())
        with self.assertRaises(FileExistsError):self.install()
    def test_write_failure_is_retained_without_public_admission(self):
        with patch.object(A.os,'write',side_effect=OSError('test disk full')):
            with self.assertRaises(OSError):self.install()
        self.assertTrue((self.root/'runtime').exists())
        self.assertFalse((self.root/'runtime/admission/open.json').exists())
        with self.assertRaises(FileExistsError):self.install()
    def test_invalid_members_rejected_before_mkdir(self):
        for files in ({'../escape':b'x'},{'/absolute':b'x'},{'admission/open.json':b'x'},{'a':b'x','a/b':b'y'}):
            with self.subTest(files=list(files)):
                with self.assertRaises(ValueError):self.install(files)
                self.assertFalse((self.root/'runtime').exists())
    def test_current_record_exact_original_contract_and_no_fabricated_history(self):
        self.assertGreater(len(self.raw),65536);self.assertNotIn('history',self.value)
        self.assertTrue(self.contract(self.raw))
        with self.assertRaisesRegex(ValueError,'ORIGINAL_WRITER_SOURCE'):A.ProgressContract(self.common+b'\n')
    def test_malformed_progress_rejected(self):
        candidates=[self.raw[:-1],self.raw+b'\n',b'{"x":1,"x":2}',b'{"x":NaN}']
        for key,value in (('revision',True),('revision',0),('phase','migrating'),('executionId','0'*32),('manifestSha256','0'*64)):
            candidates.append(A.M.canonical(dict(self.value,**{key:value}))+b'\n')
        for raw in candidates:
            with self.subTest(raw=raw[:60]):
                with self.assertRaises(ValueError):self.contract(raw)
    def test_actual_original_lock_with_real_record_contract(self):
        private=self.root/'private';private.mkdir(mode=0o700)
        for name,raw in (('lock',b''),('progress.json',self.raw)):
            (private/name).write_bytes(raw);(private/name).chmod(0o600)
        lease=A.L._Lease(private,A.L.EXECUTION,A.L.MANIFEST,hashlib.sha256(self.raw).hexdigest(),lambda:True,self.contract)
        self.handles.append(lease);self.assertTrue(lease.assert_held())
        code="import fcntl,os,sys\nf=os.open(sys.argv[1],os.O_RDONLY)\ntry:fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB);print('free')\nexcept BlockingIOError:print('busy')"
        answer=subprocess.check_output([sys.executable,'-I','-B','-c',code,str(private/'lock')]).decode().strip()
        self.assertEqual(answer,'busy')
        (private/'progress.json').write_bytes(self.raw+b' ')
        with self.assertRaisesRegex(ValueError,'PROGRESS_CHANGED'):lease.assert_held()
    def test_host_factory_refuses_local_machine_before_calling_callbacks(self):
        with patch.object(A.socket,'gethostname',return_value='local-fixture'):
            with self.assertRaisesRegex(ValueError,'FIXED_HOST'):A.assemble(None,None,None,None,None,None,lambda:True)
    def test_owner_start_requires_real_controller_objects(self):
        with self.assertRaisesRegex(ValueError,'ADAPTER_TYPES'):
            S.MaintenanceOwnerStart(None,None,None,None,None,None,None,authenticate_package=lambda:True,guard=lambda:True)
    def owner_inputs(self):
        files={n:base64.b64decode(b) for n,b in json.loads(Path(os.environ['IDO_TEST_DERIVED_RUNTIME']).read_bytes()).items()}
        pins=dict(manifest=A.M.sha(files[A.D.MANIFEST]),template=A.M.sha(files[A.D.TEMPLATE]))
        newer=types.SimpleNamespace(root=Path(A.D.AFTER),files=files,pins=pins)
        staged=json.loads(files[A.D.PLAN]);plan=dict(executionId=A.K.ID,authoritySha256=A.K.AUTHORITY,
            operationId=staged['operationId'],toManifestSha256=pins['manifest'],toTemplateSha256=pins['template'])
        configs={name:dict(Id=name,DropInPaths=['/etc/systemd/system/'+name+'.d/90-ido-ai-experience.conf'],
            service=dict(User='ecs-user',Restart='no')) for name in (A.K.MAIN,A.K.RECOVERY)}
        here=Path(S.__file__).parent;sources={n:(here/n).read_bytes() for n in ('staged_service_entry.py','maintenance_owner_channel.py')}
        return newer,plan,configs,sources
    def test_full_prepared_runtime_derives_exact_owner_package_and_encrypted_references(self):
        args=self.owner_inputs();bundle=S.render_package(*args,S.K.process(os.getpid()))
        self.assertEqual(len(args[0].files),116)
        self.assertEqual(set(bundle['sources']),{'capsule.json','staged_service_entry.py','maintenance_owner_channel.py'})
        capsule=json.loads(bundle['sources']['capsule.json'])
        self.assertEqual(capsule['selection']['uid'],1000);self.assertEqual(capsule['selection']['runtimePins'],args[0].pins)
        main=bundle['unitFiles']['/etc/systemd/system/'+A.K.MAIN+'.d/zz-0149-owner.conf']
        for key,path in A.D.CREDENTIALS.items():self.assertIn(('LoadCredentialEncrypted='+key+':'+path+'\n').encode(),main)
        self.assertIn(b'LoadCredential=\n',main);self.assertNotIn(b'LoadCredential=runtime:',main)
        expected=next(x for x in main.decode().splitlines() if x.startswith('ExecStart=') and x!='ExecStart=')[10:].split()
        self.assertEqual(expected,bundle['unitSelection']['configurations'][A.K.MAIN]['service']['ExecStart'][0][1])
        self.assertIn(A.M.sha(bundle['sources']['capsule.json']),expected)
        self.assertNotIn(b'--run-db-only',main)
        self.assertNotIn(b'PRIVATE KEY',main)
    def test_entry_package_tree_has_no_extra_runtime_admission_directory(self):
        bundle=S.render_package(*self.owner_inputs(),S.K.process(os.getpid()))
        tree=A.FreshRuntime(self.root/'entry',bundle['sources'],lambda:True,admission=False);self.handles.append(tree)
        self.assertTrue(tree.verify());self.assertEqual(set(os.listdir(tree.target)),set(bundle['sources']))
    def test_owner_package_rejects_wrong_operation_and_extra_source(self):
        newer,plan,configs,sources=self.owner_inputs();plan['operationId']=str(uuid.uuid4())
        with self.assertRaisesRegex(ValueError,'ENTRY_PLAN'):S.render_package(newer,plan,configs,sources,{})
        sources['unreviewed.py']=b'pass'
        with self.assertRaisesRegex(ValueError,'ENTRY_SOURCES'):S.render_package(newer,plan,configs,sources,{})
    def test_resource_reader_adds_only_exact_database_image_inspection(self):
        value=object.__new__(V.OldRuntimeResources);calls=[]
        # These transport allowlist tests deliberately stub the lease/filesystem.
        value.journal=types.SimpleNamespace(lease=types.SimpleNamespace(readonly_sources=nullcontext))
        value.template={'compose':{'services':{'app-db':{'image':'sha256:'+'a'*64},'identity-db':{'image':'sha256:'+'b'*64}}},'volumes':{}}
        value.guard=lambda:None;value.command=lambda args:(calls.append(args) or b'[]')
        self.assertEqual(value.call(['image','inspect','sha256:'+'a'*64]),b'[]')
        for argv in (['image','inspect','unreviewed:tag'],['image','rm','sha256:'+'a'*64],['exec','db','psql']):
            with self.assertRaisesRegex(ValueError,'COMMAND_SCOPE'):value.call(argv)
        self.assertEqual(len(calls),1)
    def test_successor_image_selection_requires_exact_new_plan(self):
        value=object.__new__(V.OldRuntimeResources);calls=[]
        # These transport allowlist tests deliberately stub the lease/filesystem.
        value.journal=types.SimpleNamespace(lease=types.SimpleNamespace(readonly_sources=nullcontext))
        value.template={'compose':{'services':{'app-db':{'image':'old-a'},'identity-db':{'image':'old-b'}}},'volumes':{}}
        target={'compose':{'services':{'app-db':{'image':'new-a'},'identity-db':{'image':'new-b'},'api':{'image':'new-api'}}}}
        class Inputs:
            def __init__(self):
                self.pins={'manifest':'a'*64,'template':'b'*64}
                self.modules={'linux-docker':types.SimpleNamespace(RUNTIME=types.SimpleNamespace(render_template=lambda *_:target))}
            def recheck(self):pass
        value.inputs=Inputs();newer=Inputs()
        value.journal=types.SimpleNamespace(lease=types.SimpleNamespace(readonly_sources=nullcontext),plan={'toManifestSha256':'a'*64,'toTemplateSha256':'b'*64,'executionId':A.K.ID,'authoritySha256':A.K.AUTHORITY})
        value.guard=lambda:None;value.command=lambda args:(calls.append(args) or b'[]')
        with self.assertRaisesRegex(ValueError,'COMMAND_SCOPE'):value.call(['image','inspect','new-a'])
        self.assertEqual(value.call(['image','inspect','new-a'],successor=newer),b'[]')
        for argv in (['image','inspect','old-a'],['image','inspect','new-api'],['image','rm','new-a']):
            with self.assertRaises(ValueError):value.call(argv,successor=newer)
        newer.pins['manifest']='c'*64
        with self.assertRaisesRegex(ValueError,'IMAGE_SUCCESSOR'):value.call(['image','inspect','new-a'],successor=newer)
        self.assertEqual(len(calls),1)


    def custody_fixture(self,revision=14):
        import production_backup_custody as Q
        from cryptography.hazmat.primitives.asymmetric import rsa
        key=rsa.generate_private_key(public_exponent=65537,key_size=3072)
        der=key.public_key().public_bytes(Q.R.serialization.Encoding.DER,Q.R.serialization.PublicFormat.SubjectPublicKeyInfo)
        public=Q.R.canonical(dict(format='ido-recovery-recipient-v1',deploymentId=Q.R.DEPLOYMENT,
            recipientId=Q.B.sha(der),algorithm='RSA-OAEP-SHA256+AES-256-GCM',publicKeyDer=Q.R.b64(der)))
        context=object.__new__(A.ReleaseContext)
        context.verify=lambda:True
        from contextlib import contextmanager
        context.validation_calls=[]
        @contextmanager
        def validate():
            context.validation_calls.append('enter')
            try: yield
            finally: context.validation_calls.append('exit')
        context.readonly_validation=validate
        context.prefix=types.SimpleNamespace(gate=types.SimpleNamespace(closed=lambda:None))
        context.journal=types.SimpleNamespace(snapshot=lambda:dict(revision=revision),
            lease=types.SimpleNamespace(private=self.root),plan=dict(operationId=str(uuid.uuid4())))
        (self.root/'launch0149-maintenance').mkdir(mode=0o700)
        return context,public
    def test_custody_factory_binds_current_context_and_rechecks_recipient(self):
        context,public=self.custody_fixture();allowed=[True]
        value=S.prepare_backup_custody(context,public,lambda raw:allowed[0] and raw==public)
        self.handles.append(value);self.assertIs(context.backup_custody,value)
        self.assertEqual(value.operation,context.journal.plan['operationId']);value.check()
        allowed[0]=False
        with self.assertRaisesRegex(ValueError,'RECIPIENT_AUTHENTICATION'):value.check()
        self.assertEqual(context.validation_calls,['enter','exit','enter','exit'])
    def test_custody_factory_rejects_unverified_public_before_mutation(self):
        context,public=self.custody_fixture()
        with self.assertRaisesRegex(ValueError,'RECIPIENT_AUTHENTICATION'):
            S.prepare_backup_custody(context,public,lambda _:False)
        self.assertFalse((self.root/'launch0149-maintenance/backup-custody').exists())
    def test_custody_factory_requires_template_handoff_phase(self):
        context,public=self.custody_fixture(revision=0)
        with self.assertRaisesRegex(ValueError,'CUSTODY_PHASE'):S.prepare_backup_custody(context,public,lambda _:True)
        self.assertFalse((self.root/'launch0149-maintenance/backup-custody').exists())
    def test_custody_factory_cannot_reuse_partial_or_existing_context(self):
        context,public=self.custody_fixture();value=S.prepare_backup_custody(context,public,lambda _:True)
        self.handles.append(value)
        with self.assertRaisesRegex(ValueError,'CUSTODY_PREPARE'):S.prepare_backup_custody(context,public,lambda _:True)


if __name__=='__main__':unittest.main(verbosity=2)
