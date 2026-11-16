"""Synthetic PGDMP bytes test key custody, not PostgreSQL restore or host launch."""
import copy,json,os,sys,tempfile,unittest,uuid
from pathlib import Path
from unittest.mock import patch
from cryptography.exceptions import InvalidSignature,InvalidTag
from cryptography.hazmat.primitives.asymmetric import rsa,padding
from cryptography.hazmat.primitives import hashes,serialization
import production_backup_custody as Q
B,R=Q.B,Q.R

def recipient():
    key=rsa.generate_private_key(public_exponent=65537,key_size=3072)
    raw=key.public_key().public_bytes(serialization.Encoding.DER,serialization.PublicFormat.SubjectPublicKeyInfo)
    return key,dict(format='ido-recovery-recipient-v1',deploymentId=R.DEPLOYMENT,recipientId=B.sha(raw),
        algorithm='RSA-OAEP-SHA256+AES-256-GCM',publicKeyDer=R.b64(raw))

def fixture(operation,key):
    scope=B.sha(('ido-account-deletion-recovery-v1:'+R.DEPLOYMENT).encode());coverage=str(uuid.uuid4())
    journal=dict(coverage=dict(format='ido-deletion-coverage-v1',id=coverage,scope=scope,establishedAt='2026-11-16T00:00:00.000Z'),
        checkpoint=dict(coverageId=coverage,scope=scope,intents=0,completed=0,sha256=B.sha(b'empty-journal-fixture')))
    receipt=dict(format=B.FORMAT,status='dual-backup-restored',operationId=operation,run=uuid.uuid4().hex,
        journal=journal,backupBinding=dict(scope=scope),databases={},encryptedFilesReadBack=True,
        keyReadBackVerified=True,snapshotCoverageBound=True)
    files={}
    for role in ('app','identity'):
        plain=b'PGDMP'+b'SYNTHETIC_CUSTODY_TEST_NOT_REAL_PG_RESTORE_'+role.encode()*32
        row=dict(containerId=B.sha(role.encode()),systemIdentifier='123',databaseOid='456',plainDumpSha256=B.sha(plain))
        aad=B.canonical(dict(format=B.FORMAT,operationId=operation,run=receipt['run'],role=role+'-db',journal=journal,**row))
        nonce=os.urandom(12);sealed=nonce+R.AESGCM(key).encrypt(nonce,plain,aad)
        row.update(dumpFile=role+'.dump.aesgcm',restoreVerified=True,sealedBytes=len(sealed),
            sealedSha256=B.sha(sealed),bindingSha256=B.sha(aad))
        receipt['databases'][role]=row
        files[role+'.binding.json']=aad;files[role+'.dump.aesgcm']=sealed
    return B.canonical(receipt),files

def signed(private,public,envelope):
    value=json.loads(envelope)
    body=dict(format='ido-recovery-receipt-v1',recipientId=public['recipientId'],context=value['context'],
        envelopeSha256=B.sha(envelope),payloadValidationPassed=True,storedCiphertextReadback=True)
    return R.canonical(dict(value=body,signature=R.b64(private.sign(R.canonical(body),
        padding.PSS(mgf=padding.MGF1(hashes.SHA256()),salt_length=32),hashes.SHA256()))))

@unittest.skipUnless(sys.platform=='linux','actual root systemd-creds required')
class RootTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):cls.private,cls.public=recipient()
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(prefix='ido-backup-custody-',dir='/run')
        self.directory=Path(self.temp.name);self.operation=str(uuid.uuid4());self.allowed=True
        self.work=Q.BackupKeyCustody(self.operation,self.directory,self.public,guard=lambda:self.allowed)
        self.key=os.urandom(32);self.receipt,self.files=fixture(self.operation,self.key)
        self.ids={r+'-db':B.sha(r.encode()) for r in ('app','identity')}
    def tearDown(self):self.work.close();self.temp.cleanup()
    def call(self,mode,data):return R.un64(self.work.handle(dict(mode=mode,data=R.b64(data)),self.ids))
    def sealed(self):return self.call('seal',self.key)
    def export(self):self.sealed();return self.call('export',self.receipt)
    def test_real_host_roundtrip_and_no_plaintext_file(self):
        value=self.sealed();self.assertTrue(self.call('unseal',value)==self.key)
        self.assertNotIn(self.key,value)
        self.assertEqual(self.directory.joinpath('key.credential').read_bytes(),value)
        self.assertEqual(set(p.name for p in self.directory.iterdir()),{'intent.json','key.credential'})
    def test_unrelated_ciphertext_never_reaches_decrypt(self):
        self.sealed()
        with patch.object(Q,'host_crypt',side_effect=AssertionError('decrypt called')):
            with self.assertRaisesRegex(ValueError,'UNRELATED_CIPHERTEXT'):self.call('unseal',b'foreign')
    def test_duplicate_seal_is_terminal(self):
        value=self.sealed()
        with self.assertRaisesRegex(ValueError,'ALREADY_ATTEMPTED'):self.sealed()
        with self.assertRaisesRegex(ValueError,'GUARD'):self.call('unseal',value)
    def test_revoked_guard_before_key_write(self):
        self.allowed=False
        with self.assertRaisesRegex(ValueError,'GUARD'):self.sealed()
        self.assertEqual(list(self.directory.iterdir()),[])
    def test_persisted_key_tamper_refused(self):
        value=self.sealed();p=self.directory/'key.credential';p.chmod(0o600);p.write_bytes(b'changed');p.chmod(0o400)
        with self.assertRaisesRegex(ValueError,'SEALED_KEY_CHANGED'):self.call('unseal',value)
    def test_existing_partial_directory_never_reused(self):
        self.sealed()
        with self.assertRaisesRegex(ValueError,'FRESH_DIRECTORY_REQUIRED'):
            Q.BackupKeyCustody(self.operation,self.directory,self.public,guard=lambda:True)
    def test_export_material_exact_backup_and_journal_binding(self):
        raw=self.export();context=json.loads(raw)['context'];payload=json.loads(R.unseal(self.private,raw,context))
        self.assertTrue(payload['key']==R.b64(self.key));self.assertEqual(payload['backupReceiptSha256'],B.sha(self.receipt))
        self.assertEqual(context['checkpointSha256'],B.sha(B.canonical(json.loads(self.receipt)['journal'])))
        self.assertNotIn(R.b64(self.key).encode(),raw)
    def test_other_operation_receipt_refused(self):
        self.sealed();receipt=json.loads(self.receipt);receipt['operationId']=str(uuid.uuid4())
        with self.assertRaisesRegex(ValueError,'BACKUP_RECEIPT'):self.call('export',B.canonical(receipt))
    def test_unsigned_or_missing_recovery_never_passes(self):
        self.export()
        with self.assertRaisesRegex(ValueError,'RECOVERY_REQUIRED'):self.call('check',self.receipt)
    def test_valid_signed_proof_is_bound_and_persisted(self):
        envelope=self.export();proof=signed(self.private,self.public,envelope)
        self.assertEqual(self.call('verify',proof),b'VERIFIED');self.assertEqual(self.call('check',self.receipt),b'VERIFIED')
        self.assertEqual((self.directory/'recovery-receipt.json').read_bytes(),proof)
    def test_wrong_recipient_signature_refused(self):
        envelope=self.export();other,_=recipient()
        with self.assertRaises(InvalidSignature):self.call('verify',signed(other,self.public,envelope))
        self.assertFalse((self.directory/'recovery-receipt.json').exists())
    def test_changed_receipt_after_signed_proof_refused(self):
        envelope=self.export();self.call('verify',signed(self.private,self.public,envelope))
        with self.assertRaisesRegex(ValueError,'RECOVERY_REQUIRED'):self.call('check',self.receipt+b' ')
    def test_wrong_host_credential_name_cannot_decrypt(self):
        sealed=self.sealed()
        with self.assertRaisesRegex(ValueError,'COMMAND_FAILED'):
            Q.host_crypt('unseal',sealed,'ido-launch0149-backup-'+uuid.uuid4().hex)
    def test_timeout_has_no_secret_exception_payload(self):
        with patch.object(Q.subprocess,'run',side_effect=Q.subprocess.TimeoutExpired(['fixed'],8,output=self.key)):
            with self.assertRaisesRegex(ValueError,'^BACKUP_CUSTODY_COMMAND_TIMEOUT$'):self.sealed()
        self.assertFalse((self.directory/'key.credential').exists())
    def test_boolean_or_unrecognized_rpc_cannot_grant(self):
        with self.assertRaisesRegex(ValueError,'REQUEST'):self.work.handle({'mode':'approved','data':True},self.ids)

    def test_closed_custody_never_reuses_closed_directory(self):
        self.work.close()
        with patch.object(Q,'host_crypt',side_effect=AssertionError('command called')):
            with self.assertRaisesRegex(ValueError,'GUARD'):self.sealed()
        self.assertEqual(list(self.directory.iterdir()),[])
    def test_database_identity_changed_refused(self):
        value=self.sealed();self.ids['app-db']='b'*64
        with self.assertRaisesRegex(ValueError,'DATABASE_CHANGED'):self.call('unseal',value)
    def test_foreign_database_receipt_refused(self):
        self.sealed();v=json.loads(self.receipt);v['databases']['app']['containerId']='b'*64
        with self.assertRaisesRegex(ValueError,'BACKUP_DATABASE_BINDING'):self.call('export',B.canonical(v))
    def test_group_or_other_readable_host_key_refused_before_command(self):
        p=self.directory/'fixture-host';p.write_bytes(b'not-a-key');p.chmod(0o644)
        with patch.object(Q,'HOST_KEY',p),patch.object(Q.subprocess,'run',side_effect=AssertionError('command called')):
            with self.assertRaisesRegex(ValueError,'HOST_KEY_METADATA'):Q.host_crypt('seal',self.key,self.work.name)

@unittest.skipUnless(sys.platform=='win32','actual Windows DPAPI required')
class WindowsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp=tempfile.TemporaryDirectory(prefix='ido-backup-recovery-')
        cls.directory=Path(cls.temp.name)/'custody';R.initialize(cls.directory)
        cls.public=json.loads((cls.directory/'recipient-public.json').read_bytes())
    @classmethod
    def tearDownClass(cls):cls.temp.cleanup()
    def setUp(self):
        self.key=os.urandom(32);self.operation=str(uuid.uuid4());self.receipt,self.files=fixture(self.operation,self.key)
        self.binding=dict(deploymentId=R.DEPLOYMENT,operationId=self.operation,purpose='backup-key',
            checkpointSha256=B.sha(B.canonical(json.loads(self.receipt)['journal'])),challenge=os.urandom(32).hex())
        self.envelope=self.seal(self.key)
    def seal(self,key):return R.seal(self.public,B.canonical(dict(format='ido-launch0149-backup-key-material-v1',
        backupReceiptSha256=B.sha(self.receipt),key=R.b64(key))),self.binding)
    def accept(self):return Q.accept_backup(self.directory,self.envelope,self.receipt,self.files)
    def absent(self):self.assertFalse((self.directory/(self.binding['challenge']+'.receipt.json')).exists())
    def test_actual_dpapi_reload_and_both_dump_decrypt(self):
        proof=self.accept();self.assertTrue(R.verify_receipt(self.public,proof,self.binding,self.envelope))
        self.assertNotIn(R.b64(self.key).encode(),proof)
    def test_missing_identity_dump_refuses_without_receipt(self):
        del self.files['identity.dump.aesgcm']
        with self.assertRaisesRegex(ValueError,'RECOVERY_FILES'):self.accept()
        self.absent()
    def test_tampered_identity_ciphertext_refuses(self):
        raw=bytearray(self.files['identity.dump.aesgcm']);raw[-1]^=1;self.files['identity.dump.aesgcm']=bytes(raw)
        with self.assertRaisesRegex(ValueError,'RECOVERY_FILE_BINDING'):self.accept()
        self.absent()
    def test_valid_envelope_with_wrong_backup_key_refuses(self):
        self.envelope=self.seal(os.urandom(32))
        with self.assertRaises(InvalidTag):self.accept()
        self.absent()
    def test_changed_receipt_refuses(self):
        value=json.loads(self.receipt);value['run']=uuid.uuid4().hex;self.receipt=B.canonical(value)
        with self.assertRaisesRegex(ValueError,'MATERIAL_BINDING'):self.accept()
        self.absent()
    def test_journal_checkpoint_mismatch_refuses(self):
        self.binding['checkpointSha256']='a'*64;self.envelope=self.seal(self.key)
        with self.assertRaisesRegex(ValueError,'CHECKPOINT'):self.accept()
        self.absent()
    def test_challenge_replay_refuses(self):
        self.accept()
        with self.assertRaisesRegex(ValueError,'CHALLENGE_ALREADY_USED'):self.accept()

if __name__=='__main__':unittest.main(verbosity=2)
