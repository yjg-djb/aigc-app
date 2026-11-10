"""One-shot host orchestration: read-only baseline, sibling image build, sealed forward switch.
The maintenance controller is sealed from the actual image receipt BEFORE the switch starts.
"""
import base64,contextlib,gzip,hashlib,io,json,os,re,socket,subprocess,sys,types
from pathlib import Path
BUNDLE=None
BUNDLE_SHA=None
CONTROLLER_SOURCE=None
JOB='ido-ai-quota-release-20261110-v1'
IMAGE_JOB='ido-ai-quota-api-20261110-v1'
PRIVATE=Path('/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867')
def sha(b):return hashlib.sha256(b).hexdigest()
def require(v,code):
 if not v:raise ValueError(code)
def module(name,raw,path):
 m=types.ModuleType(name);m.__file__=str(path);exec(compile(raw,str(path),'exec'),m.__dict__);return m
def newfile(p,b,mode):
 fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,mode)
 with os.fdopen(fd,'wb') as f:f.write(b);f.flush();os.fsync(f.fileno())
def seal_switch(raw,receipt,receipt_raw,read32=None,prepare=None):
 Q=module('quota_template',raw,PRIVATE/JOB/'switch.py');Q.HOST_RECEIPT=receipt;Q.HOST_RECEIPT_SHA=sha(receipt_raw)
 plan=gzip.decompress(base64.b85decode(Q.PLAN_B_ENTRY));require(sha(plan)==Q.PLAN_B_SHA,'QUOTA_PLAN_BYTES_CHANGED')
 X=Q.module('quota_plan',plan,Q.__file__);R=X.load('quota_recovery',X.unpack(X.RECOVERY_ENTRY,X.RECOVERY_SCRIPT_SHA,'QUOTA_RECOVERY_BYTES_CHANGED'),Path(Q.__file__))
 U=R.sealed_codex(Path(Q.__file__));value,files=U.payload();D1,E,value=(prepare or U.prepare)(value,files)
 if read32 is None:
  C=U.load('quota_common',files['deployment-common.py'],Path(D1.BEFORE)/'operations/deployment-common.py');C.target();read32=lambda n:C.read(Path(D1.BEFORE)/n)
 web={n.removeprefix('web/'):b for n,b in files.items() if n.startswith('web/')}
 _,_,_,e8=Q.derive(X,R,U,files,D1,read32,web,plan,verify_pin=False)
 pins=dict(manifest=sha(e8['ai-deployment-manifest.json']),template=sha(e8['runtime/linux-runtime-template.json']))
 for k,v in dict(HOST_RECEIPT=receipt,HOST_RECEIPT_SHA=sha(receipt_raw),PINS=pins).items():
  marker=(k+'=None\n').encode();require(raw.count(marker)==1,'QUOTA_TEMPLATE_PIN_'+k);raw=raw.replace(marker,(k+'='+repr(v)+'\n').encode())
 compile(raw,'sealed-quota-switch.py','exec');return raw,pins
def main():
 require(sys.argv[1:]==['release-quota'],'QUOTA_RELEASE_ARGUMENTS')
 require(sys.platform=='linux' and os.geteuid()==0 and socket.gethostname().split('.')[0]=='ido-staging-app-01','QUOTA_WRONG_HOST')
 require(Path(__file__)==PRIVATE/JOB/'run.py','QUOTA_JOB_PATH_CHANGED');os.umask(0o077)
 packed=gzip.decompress(base64.b85decode(BUNDLE));require(sha(packed)==BUNDLE_SHA,'QUOTA_BUNDLE_CHANGED')
 assets={n:base64.b85decode(b) for n,b in json.loads(packed).items()}
 home=Path(__file__).parent
 probe=module('quota_baseline',assets['preflight.py'],home/'preflight.py')
 capture=io.StringIO()
 with contextlib.redirect_stdout(capture):status=probe.main()
 report=json.loads(capture.getvalue());newfile(home/'baseline.json',json.dumps(report,sort_keys=True).encode()+b'\n',0o400)
 print(json.dumps(dict(status=report['status'],readOnly=True,admissionOpen=report['admissionOpen'],activeAiJobs=report['database']['activeAiJobs'],sourceFiles=len(report['actual']['sourceFiles']))),flush=True)
 require(status==0,'QUOTA_BASELINE_NOT_MATCHED')
 folder=Path('/var/tmp')/IMAGE_JOB;require(not folder.exists() and not folder.is_symlink(),'QUOTA_IMAGE_JOB_ALREADY_EXISTS');folder.mkdir(mode=0o700)
 context=folder/'context';context.mkdir(mode=0o700)
 for name,b in assets.items():
  if not name.startswith('context/'):continue
  rel=Path(name.removeprefix('context/'));require(not rel.is_absolute() and '..' not in rel.parts,'QUOTA_CONTEXT_PATH')
  path=context/rel;path.parent.mkdir(parents=True,exist_ok=True,mode=0o700);newfile(path,b,0o400)
 builder=module('quota_builder',assets['build.py'],home/'build.py')
 receipt=builder.build(context,folder/'receipt.json');receipt_raw=(folder/'receipt.json').read_bytes()
 require(json.loads(receipt_raw)==receipt,'QUOTA_IMAGE_RECEIPT_CHANGED')
 raw,pins=seal_switch(assets['switch-quota.py'],receipt,receipt_raw)
 newfile(home/'switch.py',raw,0o400)
 newfile(home/'binding.json',json.dumps(dict(apiImage=receipt['apiImage'],sourceCommit=receipt['sourceCommit'],receiptSha256=sha(receipt_raw),switchSha256=sha(raw),pins=pins,controllerSource=CONTROLLER_SOURCE),sort_keys=True).encode()+b'\n',0o400)
 print(json.dumps(dict(status='quota-image-verified-switch-starting',apiImage=receipt['apiImage'],manifest=pins['manifest'],mobileBuilds=0)),flush=True)
 return subprocess.run(['/usr/bin/python3','-I','-B','-u',str(home/'switch.py'),'switch-quota'],env=builder.ENV).returncode
if __name__=='__main__':
 try:sys.exit(main())
 except Exception as error:
  message=str(error);code=message if re.fullmatch('[A-Z0-9_]{1,100}',message) else type(error).__name__
  print(json.dumps(dict(status='quota-release-incomplete',code=code,automaticRetry=False,mobileBuilds=0)),flush=True);sys.exit(1)
