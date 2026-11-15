"""Fixed-host API construction entry. Run only as part of the final reviewed pack.

No receipt argument, alternate host, daemon, source, or fixture switch is accepted.
This module constructs an image; it cannot perform a deployment.
"""
import hashlib,json,os,re,shutil,socket,stat,sys,types,uuid
from pathlib import Path

CODE_PINS = {'api_image_pins.py': '4ad06fe36b80c1fdd64c83b4cf3f3fee8baafb1d5f14f79f484d9ff37bd3759f', 'api_image_context.py': '131be8bad409a0755d9d755206dde2e5b627fa1198c8f50ccb65ddd199d73657', 'api_image_build.py': '7a3764b2d5eb6014f8b4a0f014520ff2e92ec088b803a9c3ee4040cb18c6a811', 'image_command.py': 'afb21faf926eafe861700aef950b8864dea6bbf6e0677036660f80425b1fb53a'}
ACTIVE_JOB=None
BASELINE_SHA='1be80f988c873e18a39b4a5bff9b2c7204fae83517eb2e5d017e7ec4fc50c896'
def require(ok,code):
 if ok is not True:raise ValueError('APIIMAGE_HOST_'+code)
def safe_read(path,limit,digest=None):
 require(path.is_absolute(),'ABSOLUTE_PATH')
 parent=os.open('/',os.O_RDONLY|os.O_DIRECTORY)
 try:
  for component in path.parts[1:-1]:
   nxt=os.open(component,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW,dir_fd=parent)
   info=os.fstat(nxt)
   if not (stat.S_ISDIR(info.st_mode) and info.st_uid==0 and info.st_mode&0o022==0):os.close(nxt);raise ValueError('APIIMAGE_HOST_DIRECTORY_METADATA')
   os.close(parent);parent=nxt
  fd=os.open(path.name,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK,dir_fd=parent)
  try:
   before=os.fstat(fd);require(stat.S_ISREG(before.st_mode) and before.st_uid==0 and before.st_nlink==1 and before.st_mode&0o022==0 and before.st_size<=limit,'FILE_METADATA')
   raw=b''
   while len(raw)<=limit:
    part=os.read(fd,min(65536,limit+1-len(raw)))
    if not part:break
    raw+=part
   after=os.fstat(fd);identity=lambda value:tuple(getattr(value,key) for key in ('st_dev','st_ino','st_mode','st_uid','st_gid','st_nlink','st_size','st_mtime_ns','st_ctime_ns'))
   require(identity(before)==identity(after) and len(raw)==before.st_size and len(raw)<=limit,'FILE_CHANGED')
   if digest is not None:require(hashlib.sha256(raw).hexdigest()==digest,'FILE_PIN')
   return raw
  finally:os.close(fd)
 finally:os.close(parent)
def load(name,raw,path):
 module=types.ModuleType(name);module.__file__=str(path);sys.modules[name]=module
 exec(compile(raw,str(path),'exec'),module.__dict__);return module
def main():
 global ACTIVE_JOB
 require(sys.argv[1:]==['build-api'],'ARGUMENTS')
 require(sys.platform=='linux' and os.geteuid()==0 and socket.gethostname().split('.')[0]=='ido-staging-app-01','WRONG_HOST')
 require(sys.flags.isolated==1,'ISOLATED_PYTHON_REQUIRED')
 os.umask(0o077);here=Path(__file__).absolute().parent
 require(set(CODE_PINS)=={'api_image_pins.py','api_image_context.py','api_image_build.py','image_command.py'},'SOURCE_PINS')
 raw={name:safe_read(here/name,128*1024,digest) for name,digest in CODE_PINS.items()}
 baseline_raw=safe_read(here/'host-baseline.py',1024*1024,BASELINE_SHA)
 pins=load('api_image_pins',raw['api_image_pins.py'],here/'api_image_pins.py')
 compiler=load('api_image_context',raw['api_image_context.py'],here/'api_image_context.py')
 build_module=load('api_image_build',raw['api_image_build.py'],here/'api_image_build.py')
 command_module=load('image_command',raw['image_command.py'],here/'image_command.py')
 baseline=load('launch0149_api_baseline',baseline_raw,here/'host-baseline.py')
 bundle=safe_read(here/'api-image-inputs/api-candidate.json.gz',pins.CANDIDATE_BUNDLE_BYTES,pins.CANDIDATE_BUNDLE_SHA)
 compiler.candidate(bundle)
 # Authenticate before writing a job. Construction reauthenticates in-process.
 baseline.authenticate_details()
 sock=os.lstat('/var/run/docker.sock');require(stat.S_ISSOCK(sock.st_mode) and sock.st_uid==0,'DOCKER_SOCKET')
 require(shutil.disk_usage('/var/lib').free>=1024*1024*1024,'DISK_CAPACITY')
 job_id=uuid.uuid4().hex;job=Path('/var/lib')/('ido-launch0149-api-build-'+job_id);job.mkdir(mode=0o700)
 ACTIVE_JOB=str(job)
 config=job/'docker-config';config.mkdir(mode=0o700)
 env=dict(PATH='/usr/sbin:/usr/bin:/sbin:/bin',LANG='C.UTF-8',LC_ALL='C.UTF-8',DOCKER_CONFIG=str(config))
 command=command_module.Command(['/usr/bin/docker','--host','unix:///var/run/docker.sock'],env)
 proof=build_module.build(authenticate=baseline.authenticate_details,command=command,compiler=compiler,bundle=bundle,job=job,job_id=job_id,api_container='ido-mobile-candidate-v1-34bcd68236c945dcaa6c181b1d505867-api',builder='default',scope='authenticated-production-host')
 print(json.dumps(dict(proof,jobPath=str(job)),sort_keys=True));return 0
if __name__=='__main__':
 try:sys.exit(main())
 except Exception as error:
  code=str(error);code=code if re.fullmatch('[A-Z0-9_]{1,120}',code) else type(error).__name__
  print(json.dumps(dict(status='api-image-build-refused',code=code,jobPath=ACTIVE_JOB,automaticRetry=False,servicesChanged=False,databaseWrites=0,deploymentReady=False)));sys.exit(1)
