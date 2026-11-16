"""Transport format and real Windows DPAPI; no production recipient is used."""
import io,json,os,stat,sys,tempfile,unittest,uuid,zipfile
from pathlib import Path
import execution_bundle as E

def fixture_bundle(root,extra=None):
    files={('fixture-%02d.txt'%n):b'explicit test fixture' for n in range(50)};files.update(extra or {})
    for n,b in files.items():p=root/n;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(b)
    raw=E.canonical(dict(format='ido-launch0149-execution-bundle-v1',sourceCommit='a'*40,files={n:E.pin(b) for n,b in files.items()}))
    (root/'manifest.json').write_bytes(raw);return E.sha(raw)

class BundleTests(unittest.TestCase):
    def packet(self):
        op=str(uuid.uuid4());files={n:b'test ciphertext '+n.encode() for n in E.MATERIALS};record=dict(operationId=op,receipt=files.pop('receipt.json'),backupEnvelope=files.pop('backup-envelope.json'),journalEnvelope=files.pop('journal-envelope.json'),files=files)
        return op,E.recovery_packet(op,'a'*64,record)
    def test_deterministic_archive_roundtrip(self):
        files={'b/file':b'b','a':b'a'};self.assertEqual(E.archive(files),E.archive(dict(reversed(list(files.items())))));self.assertEqual(E.unpack(E.archive(files)),files)
    def test_traversal_rejected(self):
        for name in ('../x','a/../x','/x','a\\x','C:/x'):
            with self.subTest(name=name),self.assertRaisesRegex(ValueError,'MEMBER'):E.archive({name:b'x'})
    def test_duplicate_members_rejected(self):
        out=io.BytesIO()
        with zipfile.ZipFile(out,'w') as z:z.writestr('same',b'a');z.writestr('same',b'b')
        with self.assertRaisesRegex(ValueError,'MEMBERS'):E.unpack(out.getvalue())
    def test_symlink_member_rejected(self):
        out=io.BytesIO();row=zipfile.ZipInfo('x');row.external_attr=(stat.S_IFLNK|0o777)<<16
        with zipfile.ZipFile(out,'w') as z:z.writestr(row,b'/etc/passwd')
        with self.assertRaisesRegex(ValueError,'FORMAT'):E.unpack(out.getvalue())
    def test_exact_recovery_members_and_operation(self):
        op,raw=self.packet();self.assertEqual(set(E.parse_recovery(raw,op,'a'*64)),E.MATERIALS)
        for operation,capsule in ((str(uuid.uuid4()),'a'*64),(op,'b'*64)):
            with self.assertRaisesRegex(ValueError,'BINDING'):E.parse_recovery(raw,operation,capsule)
    def test_changed_ciphertext_rejected(self):
        op,raw=self.packet();files=E.unpack(raw);files['app.dump.aesgcm']+=b'corrupt'
        with self.assertRaisesRegex(ValueError,'BINDING'):E.parse_recovery(E.archive(files),op,'a'*64)
    def test_additional_secret_file_rejected(self):
        op,raw=self.packet();files=E.unpack(raw);files['private.key']=b'fixture'
        with self.assertRaisesRegex(ValueError,'MEMBERS'):E.parse_recovery(E.archive(files),op,'a'*64)
    def test_manifest_pin_and_unlisted_source_rejected(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);digest=fixture_bundle(root);self.assertEqual(len(E.verify_bundle(root,digest)[1]),50)
            (root/'unexpected.py').write_bytes(b'bad')
            with self.assertRaisesRegex(ValueError,'TREE'):E.verify_bundle(root,digest)
            (root/'unexpected.py').unlink();(root/'fixture-00.txt').write_bytes(b'changed')
            with self.assertRaisesRegex(ValueError,'SOURCE'):E.verify_bundle(root,digest)

@unittest.skipUnless(sys.platform=='win32','Windows DPAPI required')
class WindowsTests(unittest.TestCase):
    def setUp(self):
        import production_journal_recovery as J
        import test_production_journal_recovery as T
        import windows_recovery_accept as W
        self.J,self.T,self.W=J,T,W;self.tmp=tempfile.TemporaryDirectory(prefix='ido-execution-test-');self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name);self.recipient=self.root/'test-recipient';J.R.initialize(self.recipient)
        self.operation=str(uuid.uuid4());key,record,journal=T.material();public=(self.recipient/'recipient-public.json').read_bytes()
        a,b,c,files=T.envelopes(json.loads(public),self.operation,journal,key,record)
        self.envs=(a,b);self.request=dict(operationId=self.operation,journalEnvelope=a,backupEnvelope=b,receipt=c,files=files)
        self.packet=self.root/'packet.zip';self.packet.write_bytes(E.recovery_packet(self.operation,'a'*64,self.request))
        self.bundle=self.root/'bundle';self.bundle.mkdir();self.digest=fixture_bundle(self.bundle,{'release-prepare-inputs/recipient-public.json':public})
        self.output=self.root/'signed.json'
    def accept(self):return self.W.accept(E,self.bundle,self.digest,self.packet,self.operation,'a'*64,self.recipient,self.output)
    def test_real_dpapi_two_signatures_and_ciphertext_custody(self):
        result=self.accept();self.assertEqual(result['status'],'windows-full-recovery-verified')
        proofs=json.loads(self.output.read_bytes());public=json.loads((self.recipient/'recipient-public.json').read_bytes())
        for kind,raw in zip(('journal','backup'),self.envs):self.J.R.verify_receipt(public,self.J.R.un64(proofs[kind]),json.loads(raw)['context'],raw)
        folder=Path(result['encryptedCustodyDirectory']);self.J.R.acl(folder)
        self.assertEqual((folder/'recovery.zip').read_bytes(),self.packet.read_bytes())
        self.assertFalse(result['plaintextFilesWritten']);self.assertFalse(result['serverDeploymentVerified'])
        with self.assertRaisesRegex(ValueError,'PREVIOUS_ATTEMPT'):self.accept()
    def test_corrupt_dump_never_produces_signed_proof(self):
        self.request['files']['app.dump.aesgcm']+=b'x';self.packet.write_bytes(E.recovery_packet(self.operation,'a'*64,self.request))
        with self.assertRaises(Exception):self.accept()
        self.assertFalse(self.output.exists());self.assertFalse(any(self.recipient.glob('*.receipt.json')))
    def test_other_recipient_refused_before_private_key_access(self):
        from unittest.mock import patch
        (self.recipient/'recipient-public.json').write_bytes(b'{}')
        with patch.object(self.J.R,'load_private',side_effect=AssertionError('must not open key')),self.assertRaisesRegex(ValueError,'NOT_SELECTED'):self.accept()
        self.assertFalse(self.output.exists())

if __name__=='__main__':unittest.main(verbosity=2)
