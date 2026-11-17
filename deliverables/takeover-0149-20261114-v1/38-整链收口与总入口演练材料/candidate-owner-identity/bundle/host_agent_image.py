"""Fixed-host Agent image entry; no service switch or migration capability."""
import hashlib,importlib.util,json,os,re,socket,stat,sys,types,uuid
from pathlib import Path
CODE_PINS = {'agent_image_pins.py': '69d7c13d39b4660fd21df461421d424323c70a41675e46836338af8b9d84bd35', 'agent_image_context.py': '40c727f95bed4f7467dd538d5b2c17e2087ed59b25022c4339a4c8d7e2eb1932', 'agent_image_build.py': 'a7db1d4a1e5ba6cca26b5f242d1d7aea5213f8f698f8309630d473553b64d56a', 'agent_runtime_check.py': '5ccc8ab29ab0799441baa77cd6f6282c1cfa0c7333012da723b21ed4595c417a', 'image_command.py': 'afb21faf926eafe861700aef950b8864dea6bbf6e0677036660f80425b1fb53a', 'api_image_build.py': '7a3764b2d5eb6014f8b4a0f014520ff2e92ec088b803a9c3ee4040cb18c6a811', 'archive_inspector.py': '176ae82c30b72cddac2a37cc6120bcce4dbfc6fc88abaa275cc6211ceb25dc7d', 'archive_tree.py': 'b8fe64cf89df9e0f49be72c35c72bbca49b8f067238232dd4e2c46cc0125d4ac', 'flatten_image.py': '26acbf6190878fd8d9dcb490725868bd9843800b3e679583a2d83baf89c3f7b3', 'capture_local_archive.py': '8ad787bc3db8e2943d4b200d49689213f7fd1be7ee9a4a38c8415e41d979eefb', 'dependency_probe.py': 'b7f1060491790a405966693e9a17073dc9bd62e8fba77a4aa150c30335cd57c8', 'capability_probe.py': '97782eae8b43159b2fb83ec54f3063640dbef303ab40f8a5ccd2975e0c7e244c', 'tree_runtime_probe.py': '7ed4a1202b1ba2b8ab244c2de0c78bb6e0f71f86a2ffbf7e53fdd91b05dc24dc'}
BASELINE_SHA='1be80f988c873e18a39b4a5bff9b2c7204fae83517eb2e5d017e7ec4fc50c896'
ACTIVE_JOB=None
def require(ok,code):
 if ok is not True:raise ValueError('AGENTIMAGE_HOST_'+code)
def read_source(path,limit,digest):
 require(path.is_absolute(),'PATH');parent=os.open('/',os.O_RDONLY|os.O_DIRECTORY)
 try:
  for part in path.parts[1:-1]:
   fd=os.open(part,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW,dir_fd=parent);s=os.fstat(fd)
   if not (s.st_uid==0 and s.st_mode&0o022==0):os.close(fd);raise ValueError('AGENTIMAGE_HOST_DIRECTORY')
   os.close(parent);parent=fd
  fd=os.open(path.name,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK,dir_fd=parent)
  try:
   before=os.fstat(fd);require(stat.S_ISREG(before.st_mode) and before.st_uid==0 and before.st_nlink==1 and before.st_mode&0o022==0 and before.st_size<=limit,'FILE')
   raw=b''
   while len(raw)<=limit:
    block=os.read(fd,min(65536,limit+1-len(raw)))
    if not block:break
    raw+=block
   fields=('st_dev','st_ino','st_uid','st_gid','st_mode','st_size','st_nlink','st_mtime_ns','st_ctime_ns');after=os.fstat(fd)
   require(all(getattr(before,k)==getattr(after,k) for k in fields) and len(raw)==before.st_size and hashlib.sha256(raw).hexdigest()==digest,'PIN')
   return raw
  finally:os.close(fd)
 finally:os.close(parent)
def load(name,raw,path):
 value=types.ModuleType(name);value.__file__=str(path);sys.modules[name]=value;exec(compile(raw,str(path),'exec'),value.__dict__);return value
def main():
 global ACTIVE_JOB
 require(sys.argv[1:]==['build-agent'],'ARGUMENTS')
 require(sys.platform=='linux' and os.geteuid()==0 and socket.gethostname().split('.')[0]=='ido-staging-app-01','WRONG_HOST')
 require(sys.flags.isolated==1,'ISOLATED_PYTHON')
 required={'agent_image_pins.py','agent_image_context.py','agent_image_build.py','agent_runtime_check.py','image_command.py','api_image_build.py','archive_inspector.py','archive_tree.py','flatten_image.py','capture_local_archive.py','dependency_probe.py','capability_probe.py','tree_runtime_probe.py'}
 require(set(CODE_PINS)==required,'CODE_PINS');os.umask(0o077);here=Path(__file__).absolute().parent
 raw={n:read_source(here/n,256*1024,pin) for n,pin in CODE_PINS.items()}
 baseline_raw=read_source(here/'host-baseline.py',1024*1024,BASELINE_SHA);baseline=load('agent_authenticated_baseline',baseline_raw,here/'host-baseline.py')
 baseline.authenticate_details()
 sock=os.lstat('/var/run/docker.sock');require(stat.S_ISSOCK(sock.st_mode) and sock.st_uid==0,'DOCKER_SOCKET')
 mem={line.split(':')[0]:int(line.split()[1])*1024 for line in Path('/proc/meminfo').read_text().splitlines() if line.startswith(('MemTotal:','MemAvailable:'))}
 require(mem.get('MemAvailable',0)>=1024**3,'AVAILABLE_MEMORY')
 import resource
 resource.setrlimit(resource.RLIMIT_AS,(2*1024**3,2*1024**3));resource.setrlimit(resource.RLIMIT_FSIZE,(2*1024**3,2*1024**3))
 job_id=uuid.uuid4().hex;job=Path('/var/lib')/('ido-launch0149-agent-build-'+job_id);job.mkdir(mode=0o700);ACTIVE_JOB=str(job)
 sealed=job/'modules';sealed.mkdir(mode=0o700)
 for name,data in raw.items():
  with (sealed/name).open('xb') as f:f.write(data);f.flush();os.fsync(f.fileno())
  (sealed/name).chmod(0o400)
 # Libraries use relative file imports. All such imports read these new private,
 # digest-checked copies, rather than reopening a caller-controlled directory.
 modules={}
 for name in ('agent_image_pins','agent_image_context','api_image_build','image_command','agent_runtime_check','agent_image_build','flatten_image','capture_local_archive'):
  modules[name]=load(name,raw[name+'.py'],sealed/(name+'.py'))
 pins=modules['agent_image_pins'];compiler=modules['agent_image_context']
 bundle=read_source(here/'agent-image-inputs/candidate.json.gz',pins.BUNDLE_BYTES,pins.BUNDLE_SHA)
 config=job/'docker-config';config.mkdir(mode=0o700)
 env=dict(PATH='/usr/sbin:/usr/bin:/sbin:/bin',LANG='C.UTF-8',LC_ALL='C.UTF-8',DOCKER_CONFIG=str(config),PYTHONDONTWRITEBYTECODE='1')
 prefix=['/usr/bin/docker','--host','unix:///var/run/docker.sock'];command=modules['image_command'].Command(prefix,env)
 capture=modules['capture_local_archive'];capture.ENV=env
 record=modules['api_image_build'].record
 def stream(args,output,limit,seconds,input_path=None):
  with open(output,'xb') as dst:
   if input_path:
    with open(input_path,'rb') as src:result=capture.capture([*prefix,*args],dst,limit,seconds,input_file=src)
   else:result=capture.capture([*prefix,*args],dst,limit,seconds)
  record(job,output.name+'-capture',result);require(result['code']=='LOCAL_SAVE_COMPLETE','STREAM_FAILED');return result
 result=modules['agent_image_build'].build(authenticate=baseline.authenticate_details,command=command,stream=stream,compiler=compiler,flatten=modules['flatten_image'],runtime_check=modules['agent_runtime_check'],bundle=bundle,probes={n:raw[n] for n in ('dependency_probe.py','capability_probe.py','tree_runtime_probe.py')},job=job,job_id=job_id,agent_container='ido-mobile-candidate-v1-34bcd68236c945dcaa6c181b1d505867-agent',builder='default',scope='authenticated-production-host')
 for name,data in raw.items():require(read_source(sealed/name,len(data),CODE_PINS[name])==data,'MODULE_CHANGED')
 print(json.dumps(dict(result,jobPath=str(job)),sort_keys=True));return 0
if __name__=='__main__':
 try:sys.exit(main())
 except Exception as error:
  code=str(error);code=code if re.fullmatch('[A-Z0-9_]{1,120}',code) else type(error).__name__
  print(json.dumps(dict(status='agent-image-build-refused',code=code,jobPath=ACTIVE_JOB,automaticRetry=False,deploymentReady=False)));sys.exit(1)
