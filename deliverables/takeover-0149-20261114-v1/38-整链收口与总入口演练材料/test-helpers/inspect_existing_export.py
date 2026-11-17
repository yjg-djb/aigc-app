"""Read only the fixed 0149 export directory; never execute or remove its files."""
import hashlib,json,os,socket,stat,sys
from pathlib import Path
TARGET=Path('/var/lib/ido-0149-rehearsal-inputs-20261117-v1')
LIMIT=2*1024**3
NAMES={'authenticated-sources.zip','immutable-images.tar','receipt.json'}

def need(ok,code):
 if not ok:raise ValueError(code)

def identity(s):return (s.st_dev,s.st_ino,s.st_mode,s.st_uid,s.st_gid,s.st_nlink,s.st_size,s.st_mtime_ns,s.st_ctime_ns)

def verified_file(path,read_limit=None):
 before=path.lstat()
 need(stat.S_ISREG(before.st_mode) and before.st_nlink==1 and before.st_uid in (0,1000) and before.st_gid in (0,1000) and stat.S_IMODE(before.st_mode)==0o600,'FILE_METADATA')
 need(0<=before.st_size<=LIMIT and (read_limit is None or before.st_size<=read_limit),'FILE_SIZE')
 fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
 try:
  need(identity(os.fstat(fd))==identity(before),'FILE_CHANGED')
  digest=hashlib.sha256();chunks=[];total=0
  while True:
   b=os.read(fd,1024**2)
   if not b:break
   total+=len(b);need(total<=LIMIT,'FILE_GROWTH');digest.update(b)
   if read_limit is not None:chunks.append(b)
  need(total==before.st_size and identity(os.fstat(fd))==identity(before) and identity(path.lstat())==identity(before),'FILE_CHANGED')
 finally:os.close(fd)
 return {'bytes':total,'sha256':digest.hexdigest()},b''.join(chunks)

def inspect(target=TARGET):
 for p in target.parents:
  s=p.lstat();need(stat.S_ISDIR(s.st_mode) and s.st_uid==s.st_gid==0 and not s.st_mode&0o022,'PARENT_METADATA')
 if not target.exists():return {'status':'export-directory-absent'}
 before=target.lstat()
 need(stat.S_ISDIR(before.st_mode) and before.st_uid in (0,1000) and before.st_gid in (0,1000) and stat.S_IMODE(before.st_mode)==0o700,'DIRECTORY_METADATA')
 entries=sorted(p.name for p in target.iterdir());need(len(entries)<=10,'ENTRY_COUNT')
 metadata={}
 for n in entries:
  need(n in NAMES,'UNEXPECTED_FILE');s=(target/n).lstat()
  need(stat.S_ISREG(s.st_mode) and s.st_nlink==1 and s.st_uid in (0,1000) and stat.S_IMODE(s.st_mode)==0o600,'FILE_METADATA')
  metadata[n]={'bytes':s.st_size,'uid':s.st_uid,'gid':s.st_gid,'mode':format(stat.S_IMODE(s.st_mode),'04o')}
 out={'directory':str(target),'files':metadata,'directoryUid':before.st_uid}
 if 'receipt.json' not in entries:
  out.update(status='export-incomplete-no-receipt',filesVerified=False)
 else:
  pin,raw=verified_file(target/'receipt.json',131072);receipt=json.loads(raw)
  need(receipt.get('format')=='ido-0149-replica-input-export-v1' and receipt.get('status')=='exported' and receipt.get('directory')==str(TARGET),'RECEIPT_FORMAT')
  need(set(entries)==NAMES and set(receipt['files'])==NAMES-{'receipt.json'},'FILE_SET')
  for n,expected in receipt['files'].items():actual,_=verified_file(target/n);need(actual==expected,'ARCHIVE_DIGEST')
  need(verified_file(target/'receipt.json',131072)[0]==pin,'RECEIPT_CHANGED')
  out.update(status='existing-export-files-verified',filesVerified=True,receiptSha256=pin['sha256'],authenticatedSourceFilesReported=receipt['authenticatedSourceFiles'],imageCountReported=len(receipt['images']))
 need(identity(target.lstat())==identity(before) and sorted(p.name for p in target.iterdir())==entries,'DIRECTORY_CHANGED')
 return out

def main():
 need(sys.platform=='linux' and sys.flags.isolated==1 and os.getuid()==os.geteuid()==os.getgid()==os.getegid()==0 and socket.gethostname().split('.')[0]=='ido-staging-app-01','FIXED_ROOT_HOST_REQUIRED')
 return inspect()

if __name__=='__main__':
 try:result=main()
 except Exception as e:result={'status':'refused','code':str(e) if isinstance(e,ValueError) and str(e).isupper() and len(str(e))<100 else type(e).__name__}
 result.update(format='ido-0149-existing-export-observation-v1',filesWritten=0,servicesChanged=False,databaseWrites=0,credentialFilesRead=0,sourceReauthenticated=False,deploymentReady=False)
 print(json.dumps(result,sort_keys=True))
