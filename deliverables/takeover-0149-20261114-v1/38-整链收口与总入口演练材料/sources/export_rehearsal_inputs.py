"""Export immutable, authenticated code and exact images for a local host replica.

Executed by the user on the fixed staging host. No service/DB/volume operations,
credential files, container filesystem exports, or private-key reads.
"""
import hashlib,importlib.util,json,os,pwd,re,socket,stat,subprocess,sys,tarfile,time,uuid,zipfile
from pathlib import Path

DEPLOYMENT='34bcd68236c945dcaa6c181b1d505867'
IMAGES={
 'api':'sha256:80e35be3545ec8d2be27de90ead44b31a1f2a93958ff381d482d45639b5c3cea',
 'api-parent':'sha256:66515b6db4640850f968d6686823e6373e028b05b9eb5474516ff8d9398294e7',
 'agent':'sha256:d614d73b4d8583c44e2340c1d62c8d854bf06af6f51116be73f0fe21550e79f1',
 'agent-parent':'sha256:78161170d217f959d7918144e1c190fe2654361a3c93f7d309080ecada944d23',
 'signer':'sha256:d38f7d52ca0fc1e8b160e65f758dbf3eab033f7ec3f58102ea214f52fee2a8ae'}
DOCKER=['/usr/bin/docker','--host','unix:///var/run/docker.sock']
ENV={'PATH':'/usr/sbin:/usr/bin:/sbin:/bin','LC_ALL':'C','HOME':'/nonexistent'}
LIMIT=2*1024**3

def need(ok,code):
 if ok is not True:raise ValueError('REPLICA_INPUT_'+code)
def canonical(v):return json.dumps(v,sort_keys=True,separators=(',',':')).encode()
def sha(b):return hashlib.sha256(b).hexdigest()
def baseline_binding(value):return {k:v for k,v in value.items() if k not in ('observedAt','coreControls')}
def file_sha(path):
 h=hashlib.sha256()
 with Path(path).open('rb') as f:
  for b in iter(lambda:f.read(1024**2),b''):h.update(b)
 return h.hexdigest()
def command(args):
 r=subprocess.run([*DOCKER,*args],stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,env=ENV,timeout=30)
 need(r.returncode==0 and len(r.stdout)<4*1024**2,'DOCKER_READ');return r.stdout
def live():
 names={k:('ido-alipay-signer-20260910-v1' if k=='signer' else 'ido-mobile-candidate-v1-'+DEPLOYMENT+'-'+k) for k in ('api','agent','signer')}
 rows=json.loads(command(['container','inspect',*names.values()]));result={}
 for role,name in names.items():
  found=[v for v in rows if v['Name']=='/'+name];need(len(found)==1,'LIVE_SET');v=found[0]
  need(v['Image']==IMAGES[role] and v['State']['Running'] is True,'LIVE_BINDING')
  result[role]={'id':v['Id'],'image':v['Image'],'startedAt':v['State']['StartedAt'],'restarts':v['RestartCount']}
 need(len(rows)==3,'LIVE_COUNT');return result

def load_baseline(root):
 spec=importlib.util.spec_from_file_location('replica_baseline',root/'host-baseline.py')
 value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value);return value

def capture_sources(root):
 import host_unit_control as H,core_control_sources as K,retention_control_sources as R,remaining_control_sources as S,full_host_controls as F
 B=load_baseline(root);reader=B.Reader();contents={};metadata={}
 try:
  baseline=B._authenticate(reader);reader.recheck()
  for path,(identity,digest,mode,limit) in list(reader.files.items()):
   raw=reader.read(path,limit=limit,mode=mode);need(sha(raw)==digest,'BASELINE_CHANGED')
   contents[str(path)]=raw;metadata[str(path)]={'mode':format(mode,'04o'),'uid':identity[3],'gid':identity[4]}
  observed,core=K.capture_authenticated(B,backup_template=(root/'control-source-inputs/backup-source.py').read_bytes(),read=H.read,configuration=H.configuration)
  need(baseline_binding(observed['report'])==baseline_binding(baseline['report']),'BASELINE_REPEAT')
  legacy=R.observe((root/'control-source-inputs/retention-units.json').read_bytes(),read=H.read,configuration=H.configuration,discover=lambda:R.inventory(H.command))
  def signer():
   rows=json.loads(command(['container','inspect',S.NAME]));need(len(rows)==1,'SIGNER_SET');return rows[0]
  remaining=S.observe((root/'control-source-inputs/remaining-controls.json').read_bytes(),read=H.read,manager=H.configuration,inspect=signer)
  proof=F.FullProof(core,legacy,remaining);proof.verify_sources()
  for name,digest in proof.sources.items():
   need(not re.search(r'(^|/)([^/]*\.(env|key|pem|p12|pfx)|credential[^/]*|secret[^/]*)$',name,re.I),'CREDENTIAL_PATH')
   path=Path(name);raw=H.read(path);need(sha(raw)==digest,'CONTROL_SOURCE_CHANGED')
   info=path.lstat();need(stat.S_ISREG(info.st_mode) and info.st_uid==0,'CONTROL_METADATA')
   if name in contents:need(contents[name]==raw,'SOURCE_OVERLAP')
   contents[name]=raw;metadata[name]={'mode':format(stat.S_IMODE(info.st_mode),'04o'),'uid':info.st_uid,'gid':info.st_gid}
  need(200<=len(contents)<=600 and sum(map(len,contents.values()))<=128*1024**2,'SOURCE_SIZE')
  reader.recheck();proof.verify_sources()
  directories={}
  for name in contents:
   for parent in Path(name).parents:
    info=parent.lstat();need(stat.S_ISDIR(info.st_mode) and not stat.S_ISLNK(info.st_mode),'SOURCE_PARENT')
    directories[str(parent)]={'mode':format(stat.S_IMODE(info.st_mode),'04o'),'uid':info.st_uid,'gid':info.st_gid}
  summary={'baseline':baseline_binding(baseline['report']),'controls':proof.summary(),'unitConfigurations':proof.units,'directories':directories}
  return contents,metadata,summary
 finally:reader.close()

def source_archive(path,contents,metadata,summary):
 manifest={'format':'ido-0149-replica-sources-v1','files':{name:{**metadata[name],'bytes':len(raw),'sha256':sha(raw)} for name,raw in contents.items()},**summary}
 with path.open('xb') as stream:
  with zipfile.ZipFile(stream,'w',compression=zipfile.ZIP_DEFLATED) as z:
   z.writestr('manifest.json',canonical(manifest))
   for name,raw in sorted(contents.items()):
    need(name.startswith('/') and '..' not in Path(name).parts,'ARCHIVE_PATH');z.writestr('files/'+name[1:],raw)
  stream.flush();os.fsync(stream.fileno())
 with zipfile.ZipFile(path) as z:
  need(z.testzip() is None and json.loads(z.read('manifest.json'))==manifest,'SOURCE_ARCHIVE_VERIFY')
  need(all(z.read('files/'+name[1:])==raw for name,raw in contents.items()),'SOURCE_ARCHIVE_BYTES')
 return manifest

def export_images(path):
 # Same IDs from the authenticated host observation; image save excludes all
 # bind mounts, volumes and writable container layers.
 import archive_inspector as A
 bindings={}
 for role,ref in IMAGES.items():
  rows=json.loads(command(['image','inspect',ref]));need(len(rows)==1 and rows[0]['Id']==ref,'IMAGE_ID');row=rows[0]
  escaped={'present':'ArgsEscaped' in row['Config']}
  if escaped['present']:escaped['value']=row['Config']['ArgsEscaped']
  bindings[role]=dict(imageId=ref,os=row['Os'],architecture=row['Architecture'],diffIds=row['RootFS']['Layers'],configSha256=A.sha(A.canonical(row['Config'])),argsEscaped=escaped)
 with path.open('xb') as out:
  r=subprocess.run([*DOCKER,'image','save',*IMAGES.values()],stdin=subprocess.DEVNULL,stdout=out,stderr=subprocess.DEVNULL,env=ENV,timeout=900)
  out.flush();os.fsync(out.fileno())
 need(r.returncode==0 and 0<path.stat().st_size<=LIMIT,'IMAGE_EXPORT')
 for role,binding in bindings.items():
  with path.open('rb') as stream:report=A.inspect_archive(stream,binding,limits={'archiveBytes':LIMIT})
  need(report.get('allDiffIdsVerified') is True and report.get('configInspectDigestVerified') is True and report.get('allLayerTarScansComplete') is True,'IMAGE_ARCHIVE_'+str(report.get('code','BINDING')))
 return bindings

def main(root):
 need(sys.platform=='linux' and sys.flags.isolated==1 and os.getuid()==os.geteuid()==os.getgid()==os.getegid()==0 and socket.gethostname().split('.')[0]=='ido-staging-app-01','FIXED_HOST')
 os.umask(0o077);account=pwd.getpwnam('ecs-user');need(account.pw_uid==account.pw_gid==1000,'ACCOUNT')
 import resource
 resource.setrlimit(resource.RLIMIT_FSIZE,(LIMIT,LIMIT))
 parent_directory=Path('/var/lib')
 for parent in (parent_directory,*parent_directory.parents):
  s=parent.lstat();need(stat.S_ISDIR(s.st_mode) and not stat.S_ISLNK(s.st_mode) and s.st_uid==s.st_gid==0 and not s.st_mode&0o022,'EXPORT_PARENT')
 before=live();contents,metadata,summary=capture_sources(root)
 need(summary['baseline']['apiImage']==IMAGES['api'] and summary['baseline']['agentImage']==IMAGES['agent'],'BASELINE_IMAGES')
 need(os.statvfs(parent_directory).f_bavail*os.statvfs(parent_directory).f_frsize>=4*1024**3,'DISK_SPACE')
 target=parent_directory/'ido-0149-rehearsal-inputs-20261117-v1';target.mkdir(mode=0o700)
 source_archive(target/'authenticated-sources.zip',contents,metadata,summary)
 image_bindings=export_images(target/'immutable-images.tar')
 need(live()==before,'LIVE_CHANGED_DURING_EXPORT')
 checked,checked_meta,checked_summary=capture_sources(root)
 need(checked==contents and checked_meta==metadata and checked_summary['baseline']==summary['baseline'],'SOURCE_CHANGED_DURING_EXPORT')
 files={p.name:{'bytes':p.stat().st_size,'sha256':file_sha(p)} for p in target.iterdir()}
 result={'format':'ido-0149-replica-input-export-v1','status':'exported','directory':str(target),'files':files,'images':IMAGES,
  'imageBindings':image_bindings,'authenticatedSourceFiles':len(contents),'servicesChanged':False,'databaseWrites':0,'credentialFilesRead':0,'containerFilesystemsExported':0,'deploymentReady':False}
 with (target/'receipt.json').open('xb') as out:out.write(canonical(result));out.flush();os.fsync(out.fileno())
 for path in target.iterdir():os.chmod(path,0o600);os.chown(path,1000,1000)
 os.chown(target,1000,1000)
 print(json.dumps(result,sort_keys=True),flush=True)

if __name__=='__main__':
 try:main(Path(__file__).resolve().parent)
 except Exception as error:
  code=str(error);code=code if re.fullmatch('[A-Z0-9_]{1,120}',code) else type(error).__name__
  print(json.dumps({'status':'refused','code':code,'servicesChanged':False,'databaseWrites':0,'deploymentReady':False,'automaticCleanup':False}),flush=True);sys.exit(1)
