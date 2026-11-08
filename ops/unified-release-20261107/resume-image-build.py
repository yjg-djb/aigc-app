"""Repair the single sealed parent-receipt label and resume using the already uploaded context."""
import hashlib,json,os,re,socket,stat,subprocess
from pathlib import Path
OLD_UNIT='ido-unified-images-e6a90734c394'
NEW_UNIT=OLD_UNIT+'-r2'
OLD=Path('/var/tmp')/OLD_UNIT
NEW=Path('/var/tmp')/NEW_UNIT
OLD_SHA='aad7ff33ecd0e6b6f39ad6725b96a0c0bb669ca46f4762a21bf08f85c790e94a'
NEW_SHA='74b2ec13150e500ef203e37b953668b16db232600b85e478063755ec7b5829de'
INPUTS_SHA='7da8cf7c0241dc2bd7110a9c0541711674693c52b72921830194eb29dee53dcd'
ENV={'PATH':'/usr/sbin:/usr/bin:/sbin:/bin','LANG':'C.UTF-8','LC_ALL':'C.UTF-8'}
FAILURE=dict(status='unified-image-preparation-failed',code='MAINLINE_AI_AGENT_PARENT_PROOF',servicesChanged=False,databaseWrites=0,mobileBuilds=0)
def require(value,code):
 if not value:raise ValueError(code)
def digest(raw):return hashlib.sha256(raw).hexdigest()
def root_directory(path):
 info=path.lstat();require(stat.S_ISDIR(info.st_mode) and info.st_uid==0 and info.st_mode&0o077==0,'RESUME_DIRECTORY_IDENTITY')
def root_file(path,limit):
 fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
 try:
  info=os.fstat(fd)
  require(stat.S_ISREG(info.st_mode) and info.st_uid==0 and info.st_nlink==1 and info.st_mode&0o077==0 and info.st_size<=limit,'RESUME_FILE_IDENTITY')
  with os.fdopen(fd,'rb',closefd=False) as stream:raw=stream.read(limit+1)
  require(len(raw)==info.st_size,'RESUME_FILE_CHANGED');return raw
 finally:os.close(fd)
def repaired_bytes(raw):
 require(digest(raw)==OLD_SHA,'RESUME_OLD_RUNNER_CHANGED')
 before=b'"status":"unified-agent-source-verified"';after=b'"status":"creation-review12-agent-source-verified"'
 require(raw.count(before)==1,'RESUME_REPAIR_SCOPE')
 result=raw.replace(before,after,1)
 require(digest(result)==NEW_SHA,'RESUME_NEW_RUNNER_CHANGED')
 compile(result,'sealed-build-images.py','exec');return result
def prepare(old,new):
 root_directory(old);root_directory(old/'context')
 require(not (old/'receipt.json').exists() and not (old/'receipt.json').is_symlink(),'RESUME_PREVIOUS_SUCCESS')
 lines=root_file(old/'progress.log',65536).splitlines()
 require(len(lines)==1 and json.loads(lines[-1])==FAILURE,'RESUME_PREVIOUS_FAILURE_CHANGED')
 raw=repaired_bytes(root_file(old/'build-images.py',65536))
 namespace={'__name__':'sealed_image_builder'}
 exec(compile(raw,'sealed-build-images.py','exec'),namespace)
 namespace['context'](old/'context',INPUTS_SHA)
 # Both fixed proof dictionaries still have to pass the actual offline parent-image check in the runner.
 require(namespace['AGENT_PARENT_PROOF']['status']=='creation-review12-agent-source-verified','RESUME_PARENT_PROOF')
 new.mkdir(mode=0o700)
 for name,data,mode in [('build-images.py',raw,0o400),('progress.log',b'',0o600)]:
  fd=os.open(new/name,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,mode)
  with os.fdopen(fd,'wb') as stream:stream.write(data);stream.flush();os.fsync(stream.fileno())
 return raw
def main():
 require(os.geteuid()==0 and socket.gethostname().split('.')[0]=='ido-staging-app-01','RESUME_WRONG_HOST')
 previous=subprocess.run(['/usr/bin/systemctl','show',OLD_UNIT+'.service','--no-pager','--property=ActiveState,SubState,Result,ExecMainStatus'],env=ENV,capture_output=True,timeout=15)
 require(previous.returncode==0 and len(previous.stdout)<4096,'RESUME_UNIT_QUERY')
 state=dict(line.split('=',1) for line in previous.stdout.decode().splitlines())
 require(state==dict(ActiveState='failed',SubState='failed',Result='exit-code',ExecMainStatus='1'),'RESUME_PREVIOUS_UNIT_CHANGED')
 os.umask(0o077);prepare(OLD,NEW)
 launched=subprocess.run(['/usr/bin/systemd-run','--unit='+NEW_UNIT,'--property=Type=exec','--property=Restart=no','--property=UMask=0077',
  '--property=StandardInput=null','--property=StandardOutput=append:'+str(NEW/'progress.log'),
  '--property=StandardError=append:'+str(NEW/'progress.log'),'/usr/bin/python3','-I','-B','-u',str(NEW/'build-images.py'),str(OLD/'context'),INPUTS_SHA,str(NEW/'receipt.json')],env=ENV,capture_output=True,timeout=20)
 require(launched.returncode==0,'RESUME_LAUNCH_UNCONFIRMED_CHECK_UNIT')
 print(json.dumps(dict(status='unified-images-resumed',unit=NEW_UNIT,contextReused=True,servicesChanged=False)))
if __name__=='__main__':
 try:main()
 except Exception as error:
  code=str(error)
  print(json.dumps(dict(status='unified-resume-refused',code=code if re.fullmatch('[A-Z_]{3,80}',code) else 'RESUME_CHECK_FAILED',servicesChanged=False)))
  raise SystemExit(1)
