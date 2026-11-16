"""Real original backup/restore orchestration and crypto, explicit Docker fixtures."""
import base64,importlib.util,json,os,tempfile,types,unittest,uuid
from pathlib import Path
from unittest.mock import patch
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives import serialization
import periodic_job_actions as A
import periodic_job_entry as E
import recovery_recipient as R

class BackupTests(unittest.TestCase):
    def retention_fixture(self,root):
        operation=str(uuid.uuid4());folder=root/('backup-'+uuid.uuid4().hex);folder.mkdir(mode=0o700)
        job=types.SimpleNamespace(folder=folder,cfg={'operationId':operation},guard=lambda:True,package=types.SimpleNamespace(load=lambda *_:E))
        def result(hour):
            backup={'created':'2026-11-16T%02d:00:00Z'%hour}
            return dict(status='periodic-backup-complete',backup=backup,backupReceiptSha256=E.sha(E.canonical(backup)))
        old=[]
        for hour in range(10):
            path=root/('backup-'+uuid.uuid4().hex);path.mkdir(mode=0o700);old.append(path);value=result(hour)
            (path/'intent.json').write_bytes(E.canonical(dict(action='backup',operationId=operation)))
            (path/'complete.json').write_bytes(E.canonical(value));(path/'backup-binding.json').write_bytes(E.canonical(value))
        return job,result(12),old
    def test_backup_retention_preserves_seven_successes_and_unrelated_files(self):
        with tempfile.TemporaryDirectory(dir='/run',prefix='ido-retain-test-') as d:
            root=Path(d);job,current,old=self.retention_fixture(root)
            unrelated=root/'unrelated';unrelated.write_bytes(b'leave unchanged')
            failed=root/('backup-'+uuid.uuid4().hex);failed.mkdir(mode=0o700)
            removed=A.retain_backups(job,current)
            self.assertEqual(len(removed),4);self.assertTrue(job.folder.exists());self.assertTrue(failed.exists());self.assertEqual(unrelated.read_bytes(),b'leave unchanged')
            self.assertEqual(sum(p.exists() for p in old),6)
    def test_backup_retention_rejects_symlink_before_deleting_members(self):
        with tempfile.TemporaryDirectory(dir='/run',prefix='ido-retain-test-') as d:
            root=Path(d);job,current,old=self.retention_fixture(root);outside=root/'unrelated';outside.write_bytes(b'protected')
            # First deletion candidate is hour 3 (rows sorted newest first).
            (old[3]/'link').symlink_to(outside)
            with self.assertRaisesRegex(ValueError,'BACKUP_RETENTION_(TYPE|OWNER)'):A.retain_backups(job,current)
            self.assertEqual(outside.read_bytes(),b'protected');self.assertTrue(all(p.exists() for p in old))
    def exercise(self,revoke_after_create=False,journal_drift=False):
        with tempfile.TemporaryDirectory(dir='/run',prefix='ido-job-backup-') as folder:
            root=Path(folder);jobroot=root/'run';jobroot.mkdir(mode=0o700)
            journalroot=root/'journal';journalroot.mkdir(mode=0o700);os.chown(journalroot,1000,1000)
            p=journalroot/'baseline.coverage';p.write_bytes(b'encrypted fixture history');os.chown(p,1000,1000);p.chmod(0o400)
            key=root/'journal-key';key.write_bytes(base64.b64encode(b'x'*32));os.chown(key,1000,1000);key.chmod(0o400)
            private=rsa.generate_private_key(public_exponent=65537,key_size=3072);der=private.public_key().public_bytes(serialization.Encoding.DER,serialization.PublicFormat.SubjectPublicKeyInfo)
            public=dict(format='ido-recovery-recipient-v1',deploymentId=E.ID,recipientId=E.sha(der),algorithm='RSA-OAEP-SHA256+AES-256-GCM',publicKeyDer=base64.b64encode(der).decode())
            sources=Path(__file__).parent/'control-source-inputs';spec=importlib.util.spec_from_file_location('backup_daily_fixture',sources/'maintenance-daily-engine.py');daily=importlib.util.module_from_spec(spec);spec.loader.exec_module(daily)
            containers={};commands=[];rawkey=None;revoked=False;restore_count=0
            real_factory=daily.backup_module
            class Snapshot:
                def __init__(self,*_):pass
                def __enter__(self):return self
                def __exit__(self,*_):pass
                def query(self,sql):
                    if 'pg_database_size' in sql:return '1024'
                    if 'pg_roles' in sql:return '{"roles":["fixture_role"]}'
                    if 'pg_export_snapshot' in sql:return '0001-0002-1'
                    raise AssertionError('Unexpected fixture query')
            def fake_command(argv,data=None,**kw):
                nonlocal rawkey,revoked,restore_count
                commands.append((argv,data,kw))
                if argv[:2]==['/usr/bin/systemd-creds','encrypt']:rawkey=data;return b'HOST-SEALED-FIXTURE'
                if argv[:2]==['/usr/bin/systemd-creds','decrypt']:return rawkey
                if 'pg_dump' in argv:return b'PGDMP fixture'*(30000) # above 128 KiB, not a truncated metadata command
                if argv[3]=='create':
                    name=argv[argv.index('--name')+1];run=argv[argv.index('--label')+1].split('=')[1];image=argv[-4]
                    containers[name]=dict(Id='c'*64,Name='/'+name,Image=image,Config={'Labels':{'io.ido.management-backup-rehearsal':run}},
                        HostConfig=dict(NetworkMode='none',PortBindings={},Binds=[],Privileged=False,RestartPolicy={'Name':'no'},LogConfig={'Type':'none'},Memory=768*1024*1024,PidsLimit=128,SecurityOpt=['no-new-privileges'],Tmpfs={n:'' for n in ('/var/lib/postgresql/data','/var/run/postgresql','/tmp')}),Mounts=[])
                    if revoke_after_create:revoked=True
                    return b'c'*64+b'\n'
                if argv[3]=='inspect':return E.canonical([containers[argv[4]]])
                if argv[3:5]==['rm','-f']:del containers[argv[5]];return b''
                if argv[3:5]==['container','ls']:return b''
                if 'pg_restore' in argv:restore_count+=1;self.assertTrue(data.startswith(b'PGDMP fixture'));return b''
                if argv[3] in ('start','exec'):return b''
                raise AssertionError('Unexpected fixture command')
            def factory():
                engine=real_factory();engine.command=fake_command;engine.Snapshot=Snapshot
                engine.fingerprint=lambda _:dict(tables=1,rows=2,sha256='a'*64)
                engine.subprocess=types.SimpleNamespace(DEVNULL=-3,run=lambda *_a,**_k:types.SimpleNamespace(returncode=0))
                return engine
            daily.backup_module=factory
            files={'backup-engine.py':(sources/'maintenance-backup-engine.py').read_bytes(),'recipient-public.json':E.canonical(public)}
            def load(_name,filename):return {'periodic_job_entry.py':E,'recovery_recipient.py':R,'daily-engine.py':daily}[filename]
            cfg=dict(sourceCommit='f'*40,executionId=E.ID,operationId=str(uuid.uuid4()),runtimePins={'template':'b'*64},
                databases={n:dict(user='fixture',database='fixture',image='sha256:'+'a'*64) for n in ('app-db','identity-db')},containerIds={'app-db':'a'*64,'identity-db':'b'*64},journalDirectory=str(journalroot),journalKeyPath=str(key))
            def guard():
                if revoked:raise ValueError('FIXTURE_GRANT_REVOKED')
                return True
            job=types.SimpleNamespace(package=types.SimpleNamespace(files=files,load=load),cfg=cfg,folder=jobroot,grant=b'fixture-grant',guard=guard)
            checkpoint={'coverage':{'id':'fixture'},'checkpoint':{'count':0}}
            observed=[checkpoint,checkpoint,dict(checkpoint,checkpoint={'count':1}) if journal_drift else checkpoint]
            with patch.object(A,'host_key_ready',return_value=True),patch.object(A,'journal',side_effect=observed),patch.object(A,'inspect_sources',return_value=True):
                if revoke_after_create:
                    with self.assertRaisesRegex(ValueError,'FIXTURE_GRANT_REVOKED'):A.backup(job)
                    self.assertFalse(containers);self.assertEqual(restore_count,0);self.assertFalse((jobroot/'backup-binding.json').exists());return
                if journal_drift:
                    with self.assertRaisesRegex(ValueError,'JOURNAL_SNAPSHOT_CHANGED'):A.backup(job)
                    self.assertFalse((jobroot/'backup-binding.json').exists());return
                result=A.backup(job)
            self.assertEqual(restore_count,2);self.assertFalse(containers)
            self.assertFalse(result['independentCustodyVerified']);self.assertFalse(result['crossDatabaseAtomic'])
            self.assertEqual(result['backup']['liveDatabaseWrites'],0)
            envelope=(jobroot/'backup-key.envelope.json').read_bytes();self.assertEqual(R.unseal(private,envelope,json.loads(envelope)['context']),rawkey)
            envelope=(jobroot/'journal-key.envelope.json').read_bytes();material=json.loads(R.unseal(private,envelope,json.loads(envelope)['context']))
            self.assertEqual(base64.b64decode(material['key']),key.read_bytes());self.assertEqual((jobroot/'journal/baseline.coverage').read_bytes(),p.read_bytes())
            role_creates=[x for x in commands if x[1]==b'CREATE ROLE "fixture_role" NOLOGIN;\n'];self.assertEqual(len(role_creates),2)
    def test_two_database_restore_and_real_recipient_envelopes(self):self.exercise()
    def test_grant_revoked_after_create_still_removes_exact_helper(self):self.exercise(revoke_after_create=True)
    def test_journal_drift_cannot_certify_backup(self):self.exercise(journal_drift=True)
    def test_host_key_metadata_refuses_symlink_or_public_mode(self):
        with tempfile.TemporaryDirectory(dir='/run',prefix='ido-host-key-test-') as d:
            p=Path(d)/'key';p.touch(mode=0o600);self.assertTrue(A.host_key_ready(p));p.chmod(0o644)
            with self.assertRaisesRegex(ValueError,'HOST_KEY_REQUIRED'):A.host_key_ready(p)
            q=Path(d)/'link';q.symlink_to(p)
            with self.assertRaisesRegex(ValueError,'HOST_KEY_REQUIRED'):A.host_key_ready(q)

if __name__=='__main__':unittest.main(verbosity=2)
