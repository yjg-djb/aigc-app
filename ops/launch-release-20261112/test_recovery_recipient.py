import copy,json,os,tempfile,unittest,uuid
from pathlib import Path
import recovery_recipient as R
from cryptography.exceptions import InvalidTag,InvalidSignature
from cryptography.hazmat.primitives.asymmetric import rsa

class EnvelopeTests(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  cls.key=rsa.generate_private_key(public_exponent=65537,key_size=3072)
  raw=cls.key.public_key().public_bytes(R.serialization.Encoding.DER,R.serialization.PublicFormat.SubjectPublicKeyInfo)
  cls.public=dict(format='ido-recovery-recipient-v1',deploymentId=R.DEPLOYMENT,recipientId=R.sha(raw),algorithm='RSA-OAEP-SHA256+AES-256-GCM',publicKeyDer=R.b64(raw))
 def setUp(self):
  self.ctx=dict(deploymentId=R.DEPLOYMENT,operationId=str(uuid.uuid4()),purpose='recovery-test',checkpointSha256='a'*64,challenge=os.urandom(32).hex());self.payload=os.urandom(64)
  self.raw=R.seal(self.public,self.payload,self.ctx)
 def test_roundtrip(self):self.assertEqual(R.unseal(self.key,self.raw,self.ctx),self.payload)
 def test_nonce_unique(self):self.assertNotEqual(json.loads(self.raw)['nonce'],json.loads(R.seal(self.public,self.payload,self.ctx))['nonce'])
 def test_context_bound(self):
  for k,v in [('deploymentId','b'*32),('operationId',str(uuid.uuid4())),('purpose','backup-key'),('checkpointSha256','b'*64),('challenge','b'*64)]:
   with self.subTest(field=k),self.assertRaises(ValueError):R.unseal(self.key,self.raw,dict(self.ctx,**{k:v}))
 def test_ciphertext_tamper(self):
  v=json.loads(self.raw);b=bytearray(R.un64(v['ciphertext']));b[0]^=1;v['ciphertext']=R.b64(b)
  with self.assertRaises(InvalidTag):R.unseal(self.key,R.canonical(v),self.ctx)
 def test_wrapped_key_tamper(self):
  v=json.loads(self.raw);b=bytearray(R.un64(v['wrappedKey']));b[0]^=1;v['wrappedKey']=R.b64(b)
  with self.assertRaises(ValueError):R.unseal(self.key,R.canonical(v),self.ctx)
 def test_public_pin(self):
  with self.assertRaises(ValueError):R.seal(dict(self.public,recipientId='0'*64),self.payload,self.ctx)
 def test_wrong_private_key(self):
  other=rsa.generate_private_key(public_exponent=65537,key_size=3072)
  with self.assertRaises(ValueError):R.unseal(other,self.raw,self.ctx)
 def test_noncanonical_rejected(self):
  with self.assertRaises(ValueError):R.unseal(self.key,self.raw+b' ',self.ctx)
 def test_pathlike_challenge(self):
  with self.assertRaises(ValueError):R.seal(self.public,self.payload,dict(self.ctx,challenge='../bad'))
 def test_payload_bounds(self):
  for p in (b'',b'x'*(1024*1024+1)):
   with self.assertRaises(ValueError):R.seal(self.public,p,self.ctx)

@unittest.skipUnless(os.name=='nt','actual Windows DPAPI required')
class WindowsTests(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  # Private test material stays in a temporary directory; no plaintext keys.
  cls.temp=tempfile.TemporaryDirectory(prefix='ido-recipient-tests-');cls.directory=Path(cls.temp.name)/'encrypted';cls.init=R.initialize(cls.directory)
  cls.public=json.loads((cls.directory/'recipient-public.json').read_bytes())
 @classmethod
 def tearDownClass(cls):cls.temp.cleanup()
 def fixture(self):
  ctx=dict(deploymentId=R.DEPLOYMENT,operationId=str(uuid.uuid4()),purpose='recovery-test',checkpointSha256='a'*64,challenge=os.urandom(32).hex());p=os.urandom(64)
  return ctx,p,R.seal(self.public,p,ctx)
 def test_dpapi_actual_reload(self):self.assertEqual(R.load_private(self.directory).key_size,3072)
 def test_no_plaintext_private_file(self):
  raw=R.read(self.directory/'recipient-key.dpapi',16384)
  with self.assertRaises(ValueError):R.serialization.load_der_private_key(raw,password=None)
 def test_ciphertext_persistence_and_signed_receipt(self):
  c,p,raw=self.fixture();receipt=R.accept(self.directory,raw,c,verify_payload=lambda got:got==p)
  self.assertTrue(R.verify_receipt(self.public,receipt,c,raw));self.assertEqual((self.directory/(c['challenge']+'.envelope.json')).read_bytes(),raw)
  self.assertNotIn(p,raw);self.assertNotIn(p,receipt)
  with self.assertRaisesRegex(ValueError,'CHALLENGE_ALREADY_USED'):R.accept(self.directory,raw,c,verify_payload=lambda got:got==p)
 def test_validator_failure_no_receipt(self):
  c,p,raw=self.fixture()
  with self.assertRaisesRegex(ValueError,'PAYLOAD_VALIDATION'):R.accept(self.directory,raw,c,verify_payload=lambda got:False)
  self.assertFalse((self.directory/(c['challenge']+'.receipt.json')).exists())
 def test_receipt_context_and_signature(self):
  c,p,raw=self.fixture();receipt=R.accept(self.directory,raw,c,verify_payload=lambda got:got==p)
  with self.assertRaisesRegex(ValueError,'RECEIPT_BINDING'):R.verify_receipt(self.public,receipt,dict(c,challenge='c'*64),raw)
  v=json.loads(receipt);b=bytearray(R.un64(v['signature']));b[-1]^=1;v['signature']=R.b64(b)
  with self.assertRaises(InvalidSignature):R.verify_receipt(self.public,R.canonical(v),c,raw)
 def test_existing_directory_refused(self):
  with self.assertRaises(FileExistsError):R.initialize(self.directory)

if __name__=='__main__':unittest.main(verbosity=2)
