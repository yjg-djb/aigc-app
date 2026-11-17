"""Windows-owned recovery recipient. Private keys never enter release artifacts."""
import base64,ctypes,hashlib,json,os,re,stat,subprocess,sys,uuid
from ctypes import wintypes
from pathlib import Path
from cryptography.hazmat.primitives import hashes,serialization
from cryptography.hazmat.primitives.asymmetric import padding,rsa
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

DEPLOYMENT='34bcd68236c945dcaa6c181b1d505867'
ENTROPY=b'ido-launch0149-recovery-recipient-v1:'+DEPLOYMENT.encode()
def require(ok,code):
 if ok is not True:raise ValueError('RECIPIENT_'+code)
def sha(raw):return hashlib.sha256(raw).hexdigest()
def canonical(v):return json.dumps(v,sort_keys=True,separators=(',',':'),allow_nan=False).encode()+b'\n'
def b64(raw):return base64.b64encode(raw).decode()
def un64(raw):return base64.b64decode(raw,validate=True)
def dpapi(raw,*,decrypt=False):
 require(sys.platform=='win32' and type(raw) is bytes and 0<len(raw)<=1024*1024,'DPAPI_INPUT')
 class Blob(ctypes.Structure):_fields_=[('length',wintypes.DWORD),('data',ctypes.POINTER(ctypes.c_ubyte))]
 incoming=ctypes.create_string_buffer(raw);entropy=ctypes.create_string_buffer(ENTROPY)
 inp=Blob(len(raw),ctypes.cast(incoming,ctypes.POINTER(ctypes.c_ubyte)));extra=Blob(len(ENTROPY),ctypes.cast(entropy,ctypes.POINTER(ctypes.c_ubyte)));out=Blob()
 crypt=ctypes.WinDLL('crypt32',use_last_error=True);kernel=ctypes.WinDLL('kernel32',use_last_error=True)
 fn=crypt.CryptUnprotectData if decrypt else crypt.CryptProtectData
 fn.argtypes=[ctypes.POINTER(Blob),ctypes.c_void_p,ctypes.POINTER(Blob),ctypes.c_void_p,ctypes.c_void_p,wintypes.DWORD,ctypes.POINTER(Blob)];fn.restype=wintypes.BOOL
 kernel.LocalFree.argtypes=[ctypes.c_void_p];kernel.LocalFree.restype=ctypes.c_void_p
 try:
  require(bool(fn(ctypes.byref(inp),None,ctypes.byref(extra),None,None,1,ctypes.byref(out))),'DPAPI_FAILED')
  return ctypes.string_at(out.data,out.length)
 finally:
  ctypes.memset(incoming,0,len(raw))
  if out.data:ctypes.memset(out.data,0,out.length);kernel.LocalFree(out.data)
def acl(path,*,initialize=False):
 require(sys.platform=='win32' and path.is_absolute() and not path.is_symlink(),'DIRECTORY')
 for parent in (path,*path.parents):require(not parent.is_symlink() and not (getattr(parent.lstat(),'st_file_attributes',0)&0x400),'REPARSE_POINT')
 if initialize:require(not any(path.iterdir()),'NEW_DIRECTORY_ONLY')
 quoted=str(path).replace("'","''")
 script="$ErrorActionPreference='Stop'\n$taskPath='"+quoted+"'\n$taskSid=[Security.Principal.WindowsIdentity]::GetCurrent().User\n"
 if initialize:script+="$taskAcl=New-Object Security.AccessControl.DirectorySecurity\n$taskAcl.SetOwner($taskSid)\n$taskAcl.SetAccessRuleProtection($true,$false)\nforeach($taskIdentity in @($taskSid.Value,'S-1-5-18','S-1-5-32-544')){$taskRule=New-Object Security.AccessControl.FileSystemAccessRule((New-Object Security.Principal.SecurityIdentifier($taskIdentity)),'FullControl','ContainerInherit,ObjectInherit','None','Allow');$taskAcl.AddAccessRule($taskRule)}\n[IO.Directory]::SetAccessControl($taskPath,$taskAcl)\n"
 script+="$taskAcl=[IO.Directory]::GetAccessControl($taskPath)\n$taskAllowed=@($taskSid.Value,'S-1-5-18','S-1-5-32-544')\n$taskBad=@($taskAcl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])|Where-Object{$_.AccessControlType -eq 'Allow' -and $_.IdentityReference.Value -notin $taskAllowed})\nif($taskAcl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $taskSid.Value -or $taskBad.Count -ne 0){throw 'RECIPIENT_ACL'}\nWrite-Output 'PRIVATE'"
 result=subprocess.run(['C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe','-NoProfile','-NonInteractive','-EncodedCommand',base64.b64encode(script.encode('utf-16-le')).decode()],stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=20)
 require(result.returncode==0 and result.stdout.strip()==b'PRIVATE','ACL')
def read(path,limit):
 require(not path.is_symlink() and not (getattr(path.lstat(),'st_file_attributes',0)&0x400),'FILE_REPARSE')
 with path.open('rb') as f:
  a=os.fstat(f.fileno());require(stat.S_ISREG(a.st_mode) and a.st_nlink==1 and 0<a.st_size<=limit,'FILE_METADATA');raw=f.read(limit+1);b=os.fstat(f.fileno())
  require((a.st_ino,a.st_size,a.st_mtime_ns,a.st_ctime_ns)==(b.st_ino,b.st_size,b.st_mtime_ns,b.st_ctime_ns) and len(raw)==a.st_size,'FILE_CHANGED');return raw
def write(path,raw):
 with path.open('xb') as f:f.write(raw);f.flush();os.fsync(f.fileno())
def initialize(directory):
 require(sys.platform=='win32','WINDOWS_ONLY');directory=Path(directory).absolute()
 for parent in directory.parents:require(not parent.is_symlink() and not (getattr(parent.lstat(),'st_file_attributes',0)&0x400),'REPARSE_POINT')
 directory.mkdir();acl(directory,initialize=True)
 key=rsa.generate_private_key(public_exponent=65537,key_size=3072)
 public=key.public_key().public_bytes(serialization.Encoding.DER,serialization.PublicFormat.SubjectPublicKeyInfo)
 private=key.private_bytes(serialization.Encoding.DER,serialization.PrivateFormat.PKCS8,serialization.NoEncryption())
 sealed=dpapi(private);write(directory/'recipient-key.dpapi',sealed)
 exported=dict(format='ido-recovery-recipient-v1',deploymentId=DEPLOYMENT,recipientId=sha(public),algorithm='RSA-OAEP-SHA256+AES-256-GCM',publicKeyDer=b64(public))
 write(directory/'recipient-public.json',canonical(exported));restored=load_private(directory)
 require(restored.public_key().public_bytes(serialization.Encoding.DER,serialization.PublicFormat.SubjectPublicKeyInfo)==public,'READBACK')
 return dict(status='windows-recipient-created-and-readback',directory=str(directory),recipientId=sha(public),privateKeyPrinted=False,privateKeyPlaintextFileWritten=False,productionRecoveryVerified=False)
def load_private(directory):
 directory=Path(directory);acl(directory);raw=dpapi(read(directory/'recipient-key.dpapi',16384),decrypt=True)
 key=serialization.load_der_private_key(raw,password=None);public=json.loads(read(directory/'recipient-public.json',16384));public_key(public)
 require(isinstance(key,rsa.RSAPrivateKey) and key.key_size==3072 and sha(key.public_key().public_bytes(serialization.Encoding.DER,serialization.PublicFormat.SubjectPublicKeyInfo))==public['recipientId'],'PRIVATE_PUBLIC_BINDING');return key
def public_key(value):
 require(type(value) is dict and set(value)=={'format','deploymentId','recipientId','algorithm','publicKeyDer'} and value['format']=='ido-recovery-recipient-v1' and value['deploymentId']==DEPLOYMENT and value['algorithm']=='RSA-OAEP-SHA256+AES-256-GCM','PUBLIC_SCHEMA')
 raw=un64(value['publicKeyDer']);require(sha(raw)==value['recipientId'],'PUBLIC_PIN');key=serialization.load_der_public_key(raw)
 require(isinstance(key,rsa.RSAPublicKey) and key.key_size==3072 and key.public_numbers().e==65537,'PUBLIC_KEY');return key
def context(value):
 require(type(value) is dict and set(value)=={'deploymentId','operationId','purpose','checkpointSha256','challenge'} and value['deploymentId']==DEPLOYMENT and str(uuid.UUID(value['operationId']))==value['operationId'] and value['purpose'] in ('journal-key','backup-key','recovery-test') and all(re.fullmatch('[a-f0-9]{64}',value[n]) is not None for n in ('checkpointSha256','challenge')),'CONTEXT')
 return canonical(value)
def seal(public,payload,binding):
 require(type(payload) is bytes and 0<len(payload)<=1024*1024,'PAYLOAD_SIZE');aad=context(binding);key=public_key(public);session=AESGCM.generate_key(bit_length=256);nonce=os.urandom(12)
 wrapped=key.encrypt(session,padding.OAEP(mgf=padding.MGF1(hashes.SHA256()),algorithm=hashes.SHA256(),label=aad))
 return canonical(dict(format='ido-recovery-envelope-v1',recipientId=public['recipientId'],context=binding,wrappedKey=b64(wrapped),nonce=b64(nonce),ciphertext=b64(AESGCM(session).encrypt(nonce,payload,aad))))
def unseal(private,raw,expected):
 require(type(raw) is bytes and len(raw)<=2*1024*1024,'ENVELOPE_SIZE');value=json.loads(raw);aad=context(expected)
 require(canonical(value)==raw and set(value)=={'format','recipientId','context','wrappedKey','nonce','ciphertext'} and value['format']=='ido-recovery-envelope-v1' and value['context']==expected,'ENVELOPE_CONTEXT')
 public=private.public_key().public_bytes(serialization.Encoding.DER,serialization.PublicFormat.SubjectPublicKeyInfo);require(value['recipientId']==sha(public),'RECIPIENT_ID')
 nonce=un64(value['nonce']);require(len(nonce)==12,'NONCE')
 session=private.decrypt(un64(value['wrappedKey']),padding.OAEP(mgf=padding.MGF1(hashes.SHA256()),algorithm=hashes.SHA256(),label=aad))
 return AESGCM(session).decrypt(nonce,un64(value['ciphertext']),aad)
def accept(directory,raw,expected,*,verify_payload):
 """Persist ciphertext and sign only a fresh challenge after application checks.

 The controller must independently verify this signature and its exact challenge.
 It must supply the real journal/dump restoration validator, never a JSON flag.
 """
 require(callable(verify_payload),'VALIDATOR_REQUIRED');directory=Path(directory);key=load_private(directory)
 payload=unseal(key,raw,expected);require(verify_payload(payload) is True,'PAYLOAD_VALIDATION')
 token=expected['challenge'];envelope_path=directory/(token+'.envelope.json');receipt_path=directory/(token+'.receipt.json')
 require(not envelope_path.exists() and not receipt_path.exists(),'CHALLENGE_ALREADY_USED');write(envelope_path,raw)
 reread=read(envelope_path,2*1024*1024);recovered=unseal(load_private(directory),reread,expected);require(recovered==payload and verify_payload(recovered) is True,'STORED_READBACK')
 value=dict(format='ido-recovery-receipt-v1',recipientId=json.loads(raw)['recipientId'],context=expected,envelopeSha256=sha(raw),payloadValidationPassed=True,storedCiphertextReadback=True)
 signed=canonical(dict(value=value,signature=b64(key.sign(canonical(value),padding.PSS(mgf=padding.MGF1(hashes.SHA256()),salt_length=32),hashes.SHA256()))))
 write(receipt_path,signed);return signed
def verify_receipt(public,raw,expected,envelope):
 require(type(raw) is bytes and len(raw)<=16384,'RECEIPT_SIZE');context(expected)
 value=json.loads(raw);require(canonical(value)==raw and set(value)=={'value','signature'},'RECEIPT_SCHEMA');body=value['value']
 require(body==dict(format='ido-recovery-receipt-v1',recipientId=public['recipientId'],context=expected,envelopeSha256=sha(envelope),payloadValidationPassed=True,storedCiphertextReadback=True),'RECEIPT_BINDING')
 public_key(public).verify(un64(value['signature']),canonical(body),padding.PSS(mgf=padding.MGF1(hashes.SHA256()),salt_length=32),hashes.SHA256());return True

def main():
 import argparse
 parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('action',choices=['initialize']);parser.add_argument('--directory',type=Path,required=True)
 args=parser.parse_args();print(json.dumps(initialize(args.directory),sort_keys=True))
if __name__=='__main__':
 try:main()
 except Exception as error:
  code=str(error);code=code if re.fullmatch('[A-Z0-9_]{1,120}',code) else type(error).__name__
  print(json.dumps(dict(status='recovery-recipient-refused',code=code,privateKeyPrinted=False,productionRecoveryVerified=False)));sys.exit(1)
