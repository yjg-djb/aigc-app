"""Create a hash-bound v2 entry from the already delivered v1; no new payload upload."""
import ast,base64,difflib,gzip,hashlib,importlib.util,json,subprocess,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
HERE=ROOT/'ops/creation-display-release-20261111'
OUT=ROOT/'deliverables/creation-display-release-20261111-v2'
PRIVATE='/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867'
OLD_JOB='ido-creation-display-release-20261111-v1'
NEW_JOB='ido-creation-display-release-20261111-v2'
def sha(raw):return hashlib.sha256(raw).hexdigest()
def load(name,path):
 spec=importlib.util.spec_from_file_location(name,path);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
def constants(raw,names):
 result={}
 for n in ast.parse(raw).body:
  if isinstance(n,ast.Assign) and len(n.targets)==1 and isinstance(n.targets[0],ast.Name) and n.targets[0].id in names:
   assert n.targets[0].id not in result
   result[n.targets[0].id]=ast.literal_eval(n.value)
 assert set(result)==set(names)
 return result
def inputs(commit=None):
 handoff=json.loads((ROOT/'deliverables/creation-display-release-20261111-v1/handoff.json').read_bytes())
 packed=(ROOT/'deliverables/creation-display-release-20261111-v1'/handoff['filename']).read_bytes()
 assert len(packed)==handoff['bytes'] and sha(packed)==handoff['sha256']
 old=gzip.decompress(packed);assert sha(old)==handoff['entrySha256']=='d94e34e88519d57e17f8aecc5b2f7e8ea6364f7ca9bc3572ca5eac9674a33a1d'
 src=(HERE/'release-entry.py').read_bytes().replace(b'\r\n',b'\n')
 if commit:
  committed=subprocess.check_output(['git','show',commit+':ops/creation-display-release-20261111/release-entry.py'],cwd=ROOT)
  assert committed==src
 E=load('repair_entry_source',HERE/'release-entry.py')
 keep=constants(old,('BUNDLE','BUNDLE_SHA','CONTROLLER_SOURCE'))
 new=E.inject(src,dict(**keep,REPAIR_SOURCE=commit or 'local-unpublished-test'))
 assert constants(new,keep)==keep
 assert constants(new,('JOB',))['JOB']==NEW_JOB
 before=old.decode().splitlines(keepends=True);after=new.decode().splitlines(keepends=True)
 patches=[[a,b,''.join(after[c:d])] for op,a,b,c,d in difflib.SequenceMatcher(None,before,after,autojunk=False).get_opcodes() if op!='equal']
 reconstructed=[];cursor=0
 for start,end,value in patches:
  assert cursor<=start<=end<=len(before)
  reconstructed.extend(before[cursor:start]);reconstructed.append(value);cursor=end
 reconstructed.extend(before[cursor:]);assert ''.join(reconstructed).encode()==new
 patch_raw=json.dumps(patches,separators=(',',':')).encode()
 patch=base64.b64encode(gzip.compress(patch_raw,mtime=0)).decode()
 return E,old,new,patch,handoff

BOOTSTRAP="""import base64,gzip,hashlib,json,os,socket,stat,subprocess,types
from pathlib import Path
def require(ok,code):
 if not ok:raise SystemExit(code)
require(os.geteuid()==0 and socket.gethostname().split('.')[0]=='ido-staging-app-01','STOP: wrong host')
private=Path('@PRIVATE@')
for p in (Path('/'),Path('/var'),Path('/var/lib'),private):
 s=p.lstat();require(stat.S_ISDIR(s.st_mode) and s.st_uid==0 and s.st_gid==0 and not s.st_mode&0o022,'STOP: directory changed')
oldpath=private/'@OLD_JOB@'/'run.py'
fd=os.open(oldpath,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
try:
 s=os.fstat(fd);require(stat.S_ISREG(s.st_mode) and s.st_uid==0 and s.st_gid==0 and s.st_nlink==1 and stat.S_IMODE(s.st_mode)==0o400 and s.st_size==@OLD_SIZE@,'STOP: original entry changed')
 with os.fdopen(fd,'rb',closefd=False) as stream:old=stream.read(@OLD_SIZE@+1)
finally:os.close(fd)
require(hashlib.sha256(old).hexdigest()=='@OLD_SHA@','STOP: original source changed')
patches=json.loads(gzip.decompress(base64.b64decode('@PATCH@')))
lines=old.decode().splitlines(keepends=True);out=[];cursor=0
for start,end,value in patches:
 require(type(start)==type(end)==int and cursor<=start<=end<=len(lines) and type(value)==str,'STOP: patch changed')
 out.extend(lines[cursor:start]);out.append(value);cursor=end
out.extend(lines[cursor:]);raw=''.join(out).encode()
require(hashlib.sha256(raw).hexdigest()=='@NEW_SHA@','STOP: repaired source changed')
check=types.ModuleType('verified_repair');check.__file__=str(private/'@NEW_JOB@'/'run.py')
exec(compile(raw,check.__file__,'exec'),check.__dict__)
check.verify_previous_refusal()
os.umask(0o077);folder=private/'@NEW_JOB@';folder.mkdir(mode=0o700)
for name,data,mode in [('run.py',raw,0o400),('progress.log',b'',0o600)]:
 fd=os.open(folder/name,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,mode)
 with os.fdopen(fd,'wb') as stream:stream.write(data);stream.flush();os.fsync(stream.fileno())
r=subprocess.run(['/usr/bin/systemd-run','--unit=@NEW_JOB@','--property=Type=exec','--property=Restart=no','--property=UMask=0077','--property=StandardInput=null','--property=StandardOutput=append:'+str(folder/'progress.log'),'--property=StandardError=append:'+str(folder/'progress.log'),'/usr/bin/python3','-I','-B','-u',str(folder/'run.py'),'release-creation'],capture_output=True,timeout=20)
require(r.returncode==0,'STOP: launch unconfirmed; inspect status; do not rerun')
print(json.dumps(dict(status='creation-release-v2-launched',unit='@NEW_JOB@',oldServicesChanged=False)))
"""

def command(old,new,patch):
 s=BOOTSTRAP
 values=dict(PRIVATE=PRIVATE,OLD_JOB=OLD_JOB,NEW_JOB=NEW_JOB,OLD_SIZE=str(len(old)),OLD_SHA=sha(old),NEW_SHA=sha(new),PATCH=patch)
 for key,value in values.items():
  assert '@'+key+'@' in s
  s=s.replace('@'+key+'@',value)
 assert '@PRIVATE@' not in s
 compile(s,'launch-v2.py','exec')
 X=load('repair_export_path_checks',HERE/'export.py')
 assert PRIVATE in X.check_host_paths(s)
 return s

def export():
 commit=subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip()
 for relative in ('export-repair.py','release-entry.py'):
  assert subprocess.check_output(['git','show',commit+':ops/creation-display-release-20261111/'+relative],cwd=ROOT)==(HERE/relative).read_bytes().replace(b'\r\n',b'\n')
 E,old,new,patch,prior=inputs(commit)
 entry_proof_raw=(ROOT/'.tmp/creation-display-release-20261111-v1/entry-proof.json').read_bytes()
 proof=json.loads(entry_proof_raw)
 repair_raw=(ROOT/'.tmp/creation-display-release-20261111-v2/repair-proof.json').read_bytes()
 repair=json.loads(repair_raw)
 assert repair['status']=='linux-repair-launch-passed' and repair['actualServiceCalls']==0
 assert all(repair[k] is True for k in ('exactPatch','originalUnchanged','repeatRefused','launchFailureNotRetried','businessPayloadUnchanged'))
 for key,name in [('entrySourceSha256','release-entry.py'),('exportSourceSha256','export-repair.py'),('testSourceSha256','test-repair.py')]:
  assert repair[key]==sha((HERE/name).read_bytes().replace(b'\r\n',b'\n')),(key,name)
 assert proof['status']=='creation-entry-binding-passed'
 assert proof['entrySourceSha256']==sha((HERE/'release-entry.py').read_bytes().replace(b'\r\n',b'\n'))
 launch=command(old,new,patch)
 status=(ROOT/'deliverables/creation-display-release-20261111-v1/02查看结果.txt').read_text(encoding='utf-8').replace(OLD_JOB,NEW_JOB)
 OUT.mkdir(parents=True,exist_ok=False)
 (OUT/'01修复并发布.txt').write_text("sudo -n python3 -I -B - <<'IDO_CREATION_V2'\n"+launch+'IDO_CREATION_V2\n',encoding='utf-8',newline='\n')
 (OUT/'02查看结果.txt').write_text(status,encoding='utf-8',newline='\n')
 (OUT/'sealed-entry-v2.py.gz').write_bytes(gzip.compress(new,mtime=0))
 report=dict(status='creation-release-v2-ready-not-deployed',entryPatchSource=commit,innerControllerSource=prior['controllerSource'],fixCommit=prior['fixCommit'],oldEntrySha256=sha(old),entrySha256=sha(new),payloadUnchanged=True,unit=NEW_JOB,operation=prior['operation'],originalFailure='CREATION_PRIOR_BINDING_CHANGED',requiresUpload=False,entryProofSha256=sha(entry_proof_raw),repairProofSha256=sha(repair_raw),serverChanged=False,mobileBuilds=0)
 (OUT/'handoff.json').write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8',newline='\n')
 print(json.dumps(dict(destination=str(OUT),commandBytes=len(launch.encode()),patchBytes=len(patch),**report)))

if __name__=='__main__':export()
