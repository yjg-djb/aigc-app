"""Upload launcher: verifies held archive bytes, creates one root-only job, then yields."""
import hashlib,io,json,os,socket,stat,subprocess,tarfile
from pathlib import Path,PurePosixPath
ARCHIVE = None
ARCHIVE_SHA = None
ARCHIVE_BYTES = None
UNIT = None
INPUTS_SHA = None

def require(ok,code):
 if not ok:raise SystemExit(code)

def unpack(packed,folder):
 with tarfile.open(fileobj=io.BytesIO(packed),mode='r:gz') as tar:
  members=tar.getmembers();seen=set();total=0
  require(0<len(members)<=100,'STOP: archive members')
  for item in members:
   path=PurePosixPath(item.name);total+=item.size
   require(item.isfile() and not path.is_absolute() and '..' not in path.parts and path.as_posix()==item.name
    and '\\' not in item.name and ':' not in item.name and item.name not in seen and 0<=item.size<=4000000 and total<=8000000,'STOP: archive paths')
   seen.add(item.name)
  require('build-images.py' in seen and 'context/inputs.json' in seen and all(n=='build-images.py' or n.startswith('context/') for n in seen),'STOP: archive scope')
  for item in members:
   target=folder/item.name;target.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
   fd=os.open(target,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,0o400)
   with os.fdopen(fd,'wb') as stream:stream.write(tar.extractfile(item).read());stream.flush();os.fsync(stream.fileno())

def main():
 require(os.geteuid()==0 and socket.gethostname().split('.')[0]=='ido-staging-app-01','STOP: wrong host')
 fd=os.open(ARCHIVE,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
 try:
  info=os.fstat(fd);require(stat.S_ISREG(info.st_mode) and info.st_size==ARCHIVE_BYTES and info.st_nlink==1,'STOP: upload file')
  with os.fdopen(fd,'rb',closefd=False) as stream:packed=stream.read(ARCHIVE_BYTES+1)
 finally:os.close(fd)
 require(len(packed)==ARCHIVE_BYTES and hashlib.sha256(packed).hexdigest()==ARCHIVE_SHA,'STOP: upload changed')
 os.umask(0o077);folder=Path('/var/tmp')/UNIT;folder.mkdir(mode=0o700)
 unpack(packed,folder)
 fd=os.open(folder/'progress.log',os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,0o600);os.close(fd)
 result=subprocess.run(['/usr/bin/systemd-run','--unit='+UNIT,'--property=Type=exec','--property=Restart=no','--property=UMask=0077',
  '--property=StandardInput=null','--property=StandardOutput=append:'+str(folder/'progress.log'),
  '--property=StandardError=append:'+str(folder/'progress.log'),'/usr/bin/python3','-I','-B','-u',str(folder/'build-images.py'),str(folder/'context'),INPUTS_SHA,str(folder/'receipt.json')],capture_output=True,timeout=20)
 require(result.returncode==0,'STOP: launch unconfirmed; inspect unit, do not rerun')
 print(json.dumps(dict(status='creation-review26-images-launched',unit=UNIT,log=str(folder/'progress.log'))))

if __name__=='__main__':main()
