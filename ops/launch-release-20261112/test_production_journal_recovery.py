import copy,json,os,shutil,sys,tempfile,time,unittest,uuid
from pathlib import Path
from unittest.mock import patch
from cryptography.exceptions import InvalidSignature,InvalidTag
import production_journal_recovery as J
import production_backup_custody as Q
import test_backup_custody as T
B,R=J.B,J.R


def material():
    key=os.urandom(32)
    c=dict(format='ido-deletion-coverage-v1',id=str(uuid.uuid4()),scope=J.SCOPE,establishedAt='2026-11-16T00:00:00.000Z')
    checkpoint=dict(coverageId=c['id'],scope=c['scope'],intents=0,completed=0,
        sha256=B.sha(json.dumps([c['format'],c['id'],c['scope'],c['establishedAt'],[]],separators=(',',':')).encode()))
    nonce=os.urandom(12);encrypted=R.AESGCM(key).encrypt(nonce,json.dumps(c).encode(),
        (J.JOURNAL_FORMAT+':'+J.SCOPE+':baseline:coverage').encode())
    return key,nonce+encrypted[-16:]+encrypted[:-16],dict(coverage=c,checkpoint=checkpoint)


def backup_fixture(operation,key,journal):
    raw,files=T.fixture(operation,key);value=json.loads(raw);value['journal']=journal
    for role,row in value['databases'].items():
        aad=files[role+'.binding.json'];old=files[role+'.dump.aesgcm']
        plain=R.AESGCM(key).decrypt(old[:12],old[12:],aad)
        binding=json.loads(aad);binding['journal']=journal;aad=B.canonical(binding)
        nonce=os.urandom(12);sealed=nonce+R.AESGCM(key).encrypt(nonce,plain,aad)
        row.update(sealedBytes=len(sealed),sealedSha256=B.sha(sealed),bindingSha256=B.sha(aad))
        files[role+'.binding.json']=aad;files[role+'.dump.aesgcm']=sealed
    return B.canonical(value),files


def envelopes(public,operation,journal,key,record):
    backup_key=os.urandom(32);receipt,files=backup_fixture(operation,backup_key,journal)
    ctx=dict(deploymentId=J.ID,operationId=operation,purpose='backup-key',checkpointSha256=B.sha(B.canonical(journal)),challenge=os.urandom(32).hex())
    backup=R.seal(public,B.canonical(dict(format='ido-launch0149-backup-key-material-v1',backupReceiptSha256=B.sha(receipt),key=R.b64(backup_key))),ctx)
    ctx=dict(ctx,purpose='journal-key',challenge=os.urandom(32).hex())
    raw=B.canonical(dict(format='ido-launch0149-first-journal-material-v1',key=R.b64(key),baseline=R.b64(record),journal=journal,
        backupReceiptSha256=B.sha(receipt),backupEnvelopeSha256=B.sha(backup)))
    return R.seal(public,raw,ctx),backup,receipt,files


class BaselineTests(unittest.TestCase):
    def setUp(self):self.key,self.record,self.expected=material()
    def test_baseline_rebuilds_exact_checkpoint(self):self.assertEqual(J.baseline(self.key,self.record,self.expected),self.expected)
    def test_wrong_key(self):
        with self.assertRaises(InvalidTag):J.baseline(os.urandom(32),self.record,self.expected)
    def test_corrupt_record(self):
        with self.assertRaises(InvalidTag):J.baseline(self.key,self.record[:-1]+bytes([self.record[-1]^1]),self.expected)
    def test_nonempty_checkpoint(self):
        self.expected['checkpoint']['intents']=1
        with self.assertRaisesRegex(ValueError,'FIRST_BASELINE_ONLY'):J.baseline(self.key,self.record,self.expected)
    def test_forged_checkpoint(self):
        self.expected['checkpoint']['sha256']='f'*64
        with self.assertRaisesRegex(ValueError,'CHECKPOINT_MISMATCH'):J.baseline(self.key,self.record,self.expected)
    def test_changed_coverage(self):
        self.expected['coverage']['establishedAt']='2026-11-15T00:00:00.000Z'
        with self.assertRaisesRegex(ValueError,'COVERAGE_BINDING'):J.baseline(self.key,self.record,self.expected)
    def test_wrong_scope(self):
        self.expected['coverage']['scope']='a'*64
        with self.assertRaisesRegex(ValueError,'COVERAGE'):J.baseline(self.key,self.record,self.expected)


def disk_fixture(root):
    key,record,expected=material();parent=root/'key';parent.mkdir(mode=0o700)
    journal=root/'journal';journal.mkdir(mode=0o700);os.chown(journal,1000,1000)
    path=parent/'key';path.write_bytes(R.b64(key).encode());path.chmod(0o400);os.chown(path,1000,1000)
    files=J.JournalFiles(path,journal)
    target=journal/'baseline.coverage';target.write_bytes(record);target.chmod(0o400);os.chown(target,1000,1000)
    return files,expected,key,record


class RootTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):cls.private,cls.public=T.recipient()
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(prefix='ido-journal-',dir='/run');self.root=Path(self.temp.name)
        self.files,self.expected,self.key,self.record=disk_fixture(self.root)
        output=self.root/'output';output.mkdir(mode=0o700);self.operation=str(uuid.uuid4());self.allowed=True
        self.work=J.JournalRecovery(self.operation,self.files,self.expected,output,self.public,guard=lambda:self.allowed)
        self.bkey=os.urandom(32);self.receipt,self.dumps=backup_fixture(self.operation,self.bkey,self.expected)
        self.backup_envelope=envelopes(self.public,self.operation,self.expected,self.key,self.record)[1]
    def tearDown(self):self.work.close();self.temp.cleanup()
    def test_export_contains_only_recipient_ciphertext(self):
        raw=self.work.export(self.receipt,self.backup_envelope)
        self.assertNotIn(R.b64(self.key).encode(),raw)
        payload=json.loads(R.unseal(self.private,raw,json.loads(raw)['context']))
        self.assertEqual(J.baseline(R.un64(payload['key']),R.un64(payload['baseline']),payload['journal']),self.expected)
    def test_signed_receipt_is_required(self):
        self.work.export(self.receipt,self.backup_envelope)
        with self.assertRaisesRegex(ValueError,'PROOF_REQUIRED'):self.work.verified(self.receipt)
    def test_signature_persists_and_checks_current_disk(self):
        raw=self.work.export(self.receipt,self.backup_envelope);self.work.accept(T.signed(self.private,self.public,raw))
        self.assertTrue(self.work.verified(self.receipt))
        self.files.path.joinpath('unexpected').write_bytes(b'x')
        with self.assertRaisesRegex(ValueError,'FIRST_BASELINE_FILES'):self.work.verified(self.receipt)
    def test_wrong_signature(self):
        raw=self.work.export(self.receipt,self.backup_envelope);other,_=T.recipient()
        with self.assertRaises(InvalidSignature):self.work.accept(T.signed(other,self.public,raw))
        with self.assertRaisesRegex(ValueError,'GUARD'):self.work.check()
    def test_mismatched_backup_checkpoint(self):
        value=json.loads(self.receipt);value['journal']['checkpoint']['sha256']='a'*64
        with self.assertRaisesRegex(ValueError,'BACKUP_CHECKPOINT'):self.work.export(B.canonical(value),self.backup_envelope)
    def test_repeat_export_refused(self):
        self.work.export(self.receipt,self.backup_envelope)
        with self.assertRaisesRegex(ValueError,'ALREADY_EXPORTED'):self.work.export(self.receipt,self.backup_envelope)
    def test_replaced_key(self):
        self.files.key_path.unlink();self.files.key_path.write_bytes(R.b64(self.key).encode());self.files.key_path.chmod(0o400);os.chown(self.files.key_path,1000,1000)
        with self.assertRaisesRegex(ValueError,'REPLACED'):self.work.check()
    def test_changed_baseline(self):
        path=self.files.path/'baseline.coverage';path.chmod(0o600);path.write_bytes(self.record[:-1]+b'x');path.chmod(0o400)
        with self.assertRaisesRegex(ValueError,'REPLACED'):self.work.check()
    def test_symlink_baseline(self):
        path=self.files.path/'baseline.coverage';path.unlink();path.symlink_to(self.files.key_path)
        with self.assertRaises(OSError):self.work.check()
    def test_wrong_mode(self):
        self.files.key_path.chmod(0o600)
        with self.assertRaisesRegex(ValueError,'FILE'):self.work.check()
    def test_guard_revoked(self):
        self.allowed=False
        with self.assertRaisesRegex(ValueError,'GUARD'):self.work.export(self.receipt,self.backup_envelope)
    def test_close_is_terminal(self):
        self.work.close()
        with self.assertRaisesRegex(ValueError,'GUARD'):self.work.check()
    def test_changed_proof_refused(self):
        raw=self.work.export(self.receipt,self.backup_envelope);self.work.accept(T.signed(self.private,self.public,raw))
        path=self.work.output.path/'journal-receipt.json';path.chmod(0o600);path.write_bytes(b'changed');path.chmod(0o400)
        with self.assertRaisesRegex(ValueError,'PROOF_CHANGED'):self.work.verified(self.receipt)
    def backup_work(self):
        path=self.root/'backup';path.mkdir(mode=0o700)
        result=Q.BackupKeyCustody(self.operation,path,self.public,guard=lambda:True,journal_recovery=self.work)
        self.addCleanup(result.close)
        return result
    def prepare_backup(self):
        work=self.backup_work();ids={r+'-db':B.sha(r.encode()) for r in ('app','identity')}
        def call(mode,raw):return R.un64(work.handle(dict(mode=mode,data=R.b64(raw)),ids))
        # Host encryption was actually exercised in stage23; this isolates the
        # added two-proof gate and deliberately uses a test-only wrapper here.
        with patch.object(Q,'host_crypt',side_effect=lambda mode,raw,name:b'wrapped' if mode=='seal' else self.bkey):call('seal',self.bkey)
        with patch.object(Q,'host_crypt',return_value=self.bkey):backup=call('export',self.receipt)
        return work,call,backup
    def test_backup_only_proof_never_grants_full_recovery(self):
        work,call,backup=self.prepare_backup();call('verify',T.signed(self.private,self.public,backup))
        with self.assertRaisesRegex(ValueError,'PROOF_REQUIRED'):call('recovery-check',self.receipt)
    def test_joint_proof_binds_both_envelopes(self):
        work,call,backup=self.prepare_backup();journal=call('recovery-export',self.receipt)
        proof=B.canonical(dict(backup=R.b64(T.signed(self.private,self.public,backup)),journal=R.b64(T.signed(self.private,self.public,journal))))
        self.assertEqual(call('recovery-verify',proof),b'VERIFIED');self.assertEqual(call('recovery-check',self.receipt),b'VERIFIED')
    def test_changed_receipt_never_grants_full_recovery(self):
        work,call,backup=self.prepare_backup();journal=call('recovery-export',self.receipt)
        proof=B.canonical(dict(backup=R.b64(T.signed(self.private,self.public,backup)),journal=R.b64(T.signed(self.private,self.public,journal))))
        call('recovery-verify',proof)
        with self.assertRaisesRegex(ValueError,'FULL_RECOVERY_REQUIRED'):call('recovery-check',b'{}')
    def test_journal_read_checks_current_baseline(self):
        work=self.backup_work();ids={r+'-db':B.sha(r.encode()) for r in ('app','identity')}
        self.assertEqual(json.loads(R.un64(work.handle(dict(mode='journal-read',data=R.b64(b'READ')),ids))),self.expected)


class WindowsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp=tempfile.TemporaryDirectory(prefix='ido-journal-windows-');cls.path=Path(cls.temp.name)/'recipient'
        R.initialize(cls.path);cls.public=json.loads((cls.path/'recipient-public.json').read_bytes())
    @classmethod
    def tearDownClass(cls):cls.temp.cleanup()
    def setUp(self):
        self.operation=str(uuid.uuid4());self.key,self.record,self.expected=material()
        self.journal,self.backup,self.receipt,self.files=envelopes(self.public,self.operation,self.expected,self.key,self.record)
    def test_actual_dpapi_and_both_signed_receipts(self):
        proof=json.loads(J.accept_full(self.path,self.journal,self.backup,self.receipt,self.files))
        for name,envelope in [('backup',self.backup),('journal',self.journal)]:
            self.assertTrue(R.verify_receipt(self.public,R.un64(proof[name]),json.loads(envelope)['context'],envelope))
    def test_mismatched_backup_receipt(self):
        value=json.loads(self.receipt);value['run']=uuid.uuid4().hex
        with self.assertRaisesRegex(ValueError,'MATERIAL_BINDING'):J.accept_full(self.path,self.journal,self.backup,B.canonical(value),self.files)
    def test_mismatched_backup_envelope(self):
        other=envelopes(self.public,self.operation,self.expected,self.key,self.record)[1]
        with self.assertRaisesRegex(ValueError,'MATERIAL_BINDING'):J.accept_full(self.path,self.journal,other,self.receipt,self.files)
    def test_wrong_journal_key_refused_before_any_receipt(self):
        binding=json.loads(self.journal)['context'];raw=R.unseal(R.load_private(self.path),self.journal,binding);value=json.loads(raw);value['key']=R.b64(os.urandom(32))
        bad=R.seal(self.public,B.canonical(value),binding)
        with self.assertRaises(InvalidTag):J.accept_full(self.path,bad,self.backup,self.receipt,self.files)
        self.assertFalse((self.path/(json.loads(self.backup)['context']['challenge']+'.receipt.json')).exists())
    def test_missing_identity_dump(self):
        del self.files['identity.dump.aesgcm']
        with self.assertRaisesRegex(ValueError,'RECOVERY_FILES'):J.accept_full(self.path,self.journal,self.backup,self.receipt,self.files)
    def test_damaged_dump(self):
        self.files['app.dump.aesgcm']=b'damaged'
        with self.assertRaisesRegex(ValueError,'RECOVERY_FILE_BINDING'):J.accept_full(self.path,self.journal,self.backup,self.receipt,self.files)
    def test_replayed_receipts(self):
        J.accept_full(self.path,self.journal,self.backup,self.receipt,self.files)
        with self.assertRaisesRegex(ValueError,'CHALLENGE_ALREADY_USED'):J.accept_full(self.path,self.journal,self.backup,self.receipt,self.files)


class TransportTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(prefix='ido-journal-transport-',dir='/run');self.root=Path(self.temp.name)
        files,expected,key,record=disk_fixture(self.root);files.close();(files.path/'baseline.coverage').unlink()
        self.files=J.JournalFiles(files.key_path,files.path);self.expected,self.record=expected,record
        self.image='sha256:'+'a'*64;self.identifier='b'*64;self.calls=[];self.mode='success';self.guard_count=0
    def tearDown(self):self.files.close();self.temp.cleanup()
    def command(self,args,**kw):
        self.calls.append(args)
        if args[0]=='create':return self.identifier.encode()
        if args[0]=='start':
            if self.mode=='lost-start':raise ValueError('TEST_LOST_ACK')
            path=self.files.path/'baseline.coverage';path.write_bytes(self.record);path.chmod(0o400);os.chown(path,1000,1000)
            return B.canonical(dict(deploymentId=J.ID,initialized=True,status='deletion-journal-coverage-initialized',**self.expected))
        if args[0]=='inspect':return json.dumps([dict(Id=self.identifier,Image=self.image,State=dict(Running=False,ExitCode=2 if self.mode=='failed-exit' else 0))]).encode()
        return self.identifier.encode()
    def run_init(self,guard=lambda:True):return J.initialize(self.files,self.image,b'// reviewed test source',str(uuid.uuid4()),self.command,guard)
    def test_fixed_sandbox_and_exact_id_cleanup(self):
        self.assertEqual(self.run_init(),self.expected)
        create=self.calls[0]
        for flag in ('--network=none','--read-only','--user=1000:1000','--cap-drop=ALL','--log-driver=none'):self.assertIn(flag,create)
        self.assertFalse(any('database' in value or 'docker.sock' in value for value in create))
        self.assertEqual(self.calls[-2:],[['stop','--time=10',self.identifier],['rm',self.identifier]])
    def test_lost_start_reply_stops_exact_created_container(self):
        self.mode='lost-start'
        with self.assertRaisesRegex(ValueError,'TEST_LOST_ACK'):self.run_init()
        self.assertEqual(self.calls[-2:],[['stop','--time=10',self.identifier],['rm',self.identifier]])
    def test_nonzero_helper_exit_refuses_success_json(self):
        self.mode='failed-exit'
        with self.assertRaisesRegex(ValueError,'INITIALIZE_EXIT'):self.run_init()
        self.assertEqual(self.calls[-1],['rm',self.identifier])
    def test_guard_rejected_before_any_create(self):
        with self.assertRaisesRegex(ValueError,'GUARD'):self.run_init(lambda:False)
        self.assertEqual(self.calls,[])
    def test_guard_revoked_after_create_still_cleans(self):
        def guard():self.guard_count+=1;return self.guard_count==1
        with self.assertRaisesRegex(ValueError,'GUARD'):self.run_init(guard)
        self.assertEqual([v[0] for v in self.calls],['create','stop','rm'])
    def test_existing_baseline_does_not_run_again(self):
        self.run_init();count=len(self.calls)
        with self.assertRaisesRegex(ValueError,'FIRST_BASELINE_FILES'):self.run_init()
        self.assertEqual(len(self.calls),count)


class FactoryTests(unittest.TestCase):
    def setUp(self):
        import types
        import production_release_context as A
        self.ctx=object.__new__(A.ReleaseContext);self.ctx.verify=lambda:True
        self.ctx.journal=types.SimpleNamespace(snapshot=lambda:dict(revision=10),plan=dict(executionId=J.ID,authoritySha256='c'*64,operationId=str(uuid.uuid4())))
        self.ctx.prefix=types.SimpleNamespace(gate=types.SimpleNamespace(closed=lambda:True),quiescence=lambda **_:True,
            resources=types.SimpleNamespace(inspect=lambda *_a,**_k:(_ for _ in ()).throw(AssertionError('DB-only image scope used'))))
        self.image='sha256:'+'a'*64
        env=dict(ACCOUNT_DELETION_RECOVERY_REQUIRED='true',ACCOUNT_DELETION_JOURNAL_DIRECTORY='/var/lib/ido-account-deletion/journal',
            ACCOUNT_DELETION_JOURNAL_KEY_PATH='/run/ido-account-deletion/key',ACCOUNT_DELETION_JOURNAL_SCOPE=J.SCOPE)
        self.spec=dict(image=self.image,environment=env,volumes=[dict(type='bind',source=str(path),target=target,read_only=readonly,bind=dict(create_host_path=False))
            for path,target,readonly in ((J.JOURNAL,env['ACCOUNT_DELETION_JOURNAL_DIRECTORY'],False),(J.KEY,env['ACCOUNT_DELETION_JOURNAL_KEY_PATH'],True))])
        self.ctx.newer=types.SimpleNamespace(recheck=lambda:None,files={J.HELPER:b'// sealed'},modules={'linux-docker':types.SimpleNamespace(RUNTIME=types.SimpleNamespace(render_template=lambda *_:dict(compose=dict(services=dict(api=self.spec)))) )})
        _,pub=T.recipient();self.public=R.canonical(pub);self.provision=Path(__file__).with_name('host-journal-provision.py').read_bytes();self.calls=[]
    def command(self,args,**kwargs):self.calls.append(args);return b'[]'
    def call(self,**overrides):
        args=dict(context=self.ctx,public_raw=self.public,authenticate_recipient=lambda b:b==self.public,command=self.command,provision_source=self.provision)
        args.update(overrides);return J.prepare(**args)
    def test_wrong_provision_source_precedes_mutation(self):
        with self.assertRaisesRegex(ValueError,'PROVISION_SOURCE'):self.call(provision_source=b'bad')
        self.assertEqual(self.calls,[])
    def test_handoff_required(self):
        self.ctx.journal.snapshot=lambda:dict(revision=14)
        with self.assertRaisesRegex(ValueError,'HANDOFF_REQUIRED'):self.call()
        self.assertEqual(self.calls,[])
    def test_unauthenticated_recipient_refuses(self):
        with self.assertRaisesRegex(ValueError,'RECIPIENT_AUTHENTICATION'):self.call(authenticate_recipient=lambda _:False)
        self.assertEqual(self.calls,[])
    def test_runtime_mount_must_match_exact_key(self):
        self.spec['volumes'][1]['source']='/unexpected'
        with self.assertRaisesRegex(ValueError,'RUNTIME_MOUNT'):self.call()
        self.assertEqual(self.calls,[])
    def test_api_image_checks_use_sealed_executor_not_database_scope(self):
        with self.assertRaisesRegex(ValueError,'API_IMAGE'):self.call()
        self.assertEqual(self.calls,[['image','inspect',self.image]])


def linux_exchange(root,exchange,command,image,source):
    """Actual API helper writes/authenticates baseline; Windows validates it."""
    root.mkdir(mode=0o755);keyparent=root/'key';keyparent.mkdir(mode=0o700)
    journal=root/'journal';journal.mkdir(mode=0o700);os.chown(journal,1000,1000)
    path=keyparent/'key';path.write_bytes(R.b64(os.urandom(32)).encode());path.chmod(0o400);os.chown(path,1000,1000)
    operation=str(uuid.uuid4());files=J.JournalFiles(path,journal);work=None
    try:
        expected=J.initialize(files,image,source,operation,command,lambda:True)
        output=root/'output';output.mkdir(mode=0o700);public=json.loads((exchange/'public.json').read_bytes())
        work=J.JournalRecovery(operation,files,expected,output,public,guard=lambda:True)
        key,record=files.material(expected)
        # Use exact matching synthetic dump fixtures, but actual API journal bytes.
        _,backup,receipt,dumps=envelopes(public,operation,expected,key,record);key=None
        envelope=work.export(receipt,backup)
        (exchange/'request.json').write_bytes(B.canonical(dict(journal=R.b64(envelope),backup=R.b64(backup),receipt=R.b64(receipt),files={n:R.b64(b) for n,b in dumps.items()})))
        deadline=time.monotonic()+90
        while not (exchange/'proof.json').exists():
            assert time.monotonic()<deadline,'WINDOWS_TIMEOUT';time.sleep(.1)
        proof=json.loads((exchange/'proof.json').read_bytes())
        R.verify_receipt(public,R.un64(proof['backup']),json.loads(backup)['context'],backup)
        work.accept(R.un64(proof['journal']));assert work.verified(receipt)
        return dict(status='passed',actualApiJournalInitialized=True,actualApiCheckpointMatched=True,
            windowsJournalAndDumpReadback=True,rootAcceptedBothSignatures=True,journalRecoveryVerified=True,
            syntheticDatabaseDumps=True,realDatabaseRestore=False,fullProductionContext=False,deploymentReady=False)
    finally:
        if work is not None:work.close()
        else:files.close()
        assert root.parent==Path('/opt') and root.name.startswith('ido-journal-test-') and root.stat().st_uid==0
        shutil.rmtree(root)
