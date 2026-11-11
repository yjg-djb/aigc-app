"""Bind the new release to original, authenticated on-host quota receipts.

Reading a screenshot never seals a receipt. The prior published entry is pinned
by its delivered SHA, and reproduces the prior maintenance controller exactly.
No admission or service mutation occurs until both sibling build and binding pass.
"""
import ast,base64,contextlib,gzip,hashlib,io,json,math,os,re,socket,stat,subprocess,sys,types
from pathlib import Path
BUNDLE=None
BUNDLE_SHA=None
CONTROLLER_SOURCE=None
REPAIR_SOURCE=None
ID='34bcd68236c945dcaa6c181b1d505867'
JOB='ido-creation-display-release-20261111-v2'
IMAGE_JOB='ido-creation-display-api-20261111-v1'
PRIVATE=Path('/var/lib/ido-ai-deployment-'+ID)
PRIOR_JOB='ido-ai-quota-release-20261110-v1'
PRIOR_OPERATION='ai-quota-switch-20261110-v1'
PRIOR_ENTRY_SHA='90ff63d76e4e8f3df526246e3b3788fb56599251c46bf5b33e0cdde4933111af'
PRIOR_SOURCE='4592d90035abd9f7f0361ad7dbf8b53b0c76caa0'
PRIOR_MANIFEST='b6b687353fa5126c5d242ca9f3458682ce16bc685653f65f5862439170519718'
PRIOR_RECEIPT=Path('/var/tmp/ido-ai-quota-api-20261110-v1/receipt.json')
BEFORE=Path('/srv/ido-mobile-candidate-v1/ai-quota-accounts-20261110-v1')

def sha(raw):return hashlib.sha256(raw).hexdigest()

def require(ok,code):
 if not ok:raise ValueError(code)

def module(name,raw,path):
 m=types.ModuleType(name);m.__file__=str(path);exec(compile(raw,str(path),'exec'),m.__dict__);return m

def read(path,limit=32000000,mode=0o400):
 fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
 try:
  st=os.fstat(fd)
  require(stat.S_ISREG(st.st_mode) and st.st_nlink==1 and st.st_uid==0 and st.st_gid==0
   and stat.S_IMODE(st.st_mode)==mode and 0<st.st_size<=limit,'CREATION_INPUT_METADATA')
  with os.fdopen(fd,'rb',closefd=False) as stream:raw=stream.read(limit+1)
  require(len(raw)==st.st_size,'CREATION_INPUT_SIZE');return raw
 finally:os.close(fd)

def newfile(path,raw,mode=0o400):
 fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,mode)
 with os.fdopen(fd,'wb') as stream:stream.write(raw);stream.flush();os.fsync(stream.fileno())

def unpack(value,digest):
 raw=gzip.decompress(base64.b85decode(value));require(sha(raw)==digest,'CREATION_BUNDLE_CHANGED')
 return {name:base64.b85decode(data) for name,data in json.loads(raw).items()}

def inject(raw,values,spacing=''):
 for key,value in values.items():
  marker=('\n'+key+spacing+'='+spacing+'None').encode()
  require(raw.count(marker)==1,'CREATION_PIN_'+key)
  raw=raw.replace(marker,('\n'+key+spacing+'='+spacing+repr(value)).encode(),1)
 compile(raw,'sealed-input.py','exec');return raw

def original_receipt_order(raw,receipt):
 """Read data, never execute the host controller; exact reconstruction follows.

 The original builder returned insertion-ordered dictionaries but wrote sorted
 JSON. Its publisher sealed repr(returned_receipt), including nested key order.
 Recover that representation from the host file only after matching its complete
 JSON value; the authenticated publisher still has to reproduce every byte.
 """
 code='CREATION_PRIOR_RECEIPT_LITERAL'
 try:tree=ast.parse(raw)
 except (SyntaxError,ValueError,RecursionError):raise ValueError(code) from None
 stores=[n for n in ast.walk(tree) if isinstance(n,ast.Name) and isinstance(n.ctx,ast.Store) and n.id=='HOST_RECEIPT']
 assignments=[n for n in tree.body if isinstance(n,ast.Assign) and len(n.targets)==1
  and isinstance(n.targets[0],ast.Name) and n.targets[0].id=='HOST_RECEIPT']
 require(len(stores)==len(assignments)==1,code)
 def literal(node):
  if isinstance(node,ast.Dict):
   value={}
   for key,item in zip(node.keys,node.values):
    require(isinstance(key,ast.Constant) and type(key.value) is str and key.value not in value,code)
    value[key.value]=literal(item)
   return value
  if isinstance(node,ast.List):return [literal(item) for item in node.elts]
  if isinstance(node,ast.UnaryOp) and isinstance(node.op,ast.USub) and isinstance(node.operand,ast.Constant):
   value=node.operand.value;require(type(value) in (int,float),code);value=-value
  else:
   require(isinstance(node,ast.Constant),code);value=node.value
  require(type(value) in (str,bool,int,float,type(None)),code)
  require(type(value) is not float or math.isfinite(value),code)
  return value
 def canonical(value):
  def valid(item):
   if type(item) is dict:
    require(all(type(key) is str for key in item),code)
    for child in item.values():valid(child)
   elif type(item) is list:
    for child in item:valid(child)
   else:
    require(type(item) in (str,bool,int,float,type(None)),code)
    require(type(item) is not float or math.isfinite(item),code)
  valid(value)
  return json.dumps(value,sort_keys=True,separators=(',',':'),allow_nan=False)
 try:
  original=literal(assignments[0].value)
  require(type(original) is dict and type(receipt) is dict,code)
  require(canonical(original)==canonical(receipt),'CREATION_PRIOR_RECEIPT_LITERAL_CHANGED')
 except RecursionError:raise ValueError(code) from None
 return original

def trusted_previous(reader=read,read32=None,prepare=None):
 """Authenticate the original release before evaluating any of its code."""
 prior_raw=reader(PRIVATE/PRIOR_JOB/'run.py')
 require(sha(prior_raw)==PRIOR_ENTRY_SHA,'CREATION_PRIOR_PUBLISHER_CHANGED')
 prior=module('trusted_quota_entry',prior_raw,PRIVATE/PRIOR_JOB/'run.py')
 assets=unpack(prior.BUNDLE,prior.BUNDLE_SHA)
 receipt_raw=reader(PRIOR_RECEIPT,limit=1000000,mode=0o600);receipt=json.loads(receipt_raw)
 old_builder=module('trusted_quota_builder',assets['build.py'],PRIVATE/PRIOR_JOB/'build.py')
 expected_labels=dict(old_builder.FAILED_UNIFIED_LABELS)
 expected_labels.update({'io.ido.unified.source-commit':PRIOR_SOURCE,'io.ido.unified.source-manifest':PRIOR_MANIFEST})
 require(receipt.get('status')=='api-hotfix-image-built-not-deployed'
  and receipt.get('sourceCommit')==old_builder.HOTFIX_COMMIT==PRIOR_SOURCE
  and receipt.get('sourceManifestSha256')==old_builder.HOTFIX_SOURCE_MANIFEST==PRIOR_MANIFEST
  and receipt.get('parentImage')==old_builder.PARENT
  and receipt.get('failedApiImage')==old_builder.FAILED
  and receipt.get('labels')==expected_labels,'CREATION_PRIOR_RECEIPT_PROVENANCE')
 require(re.fullmatch('sha256:[a-f0-9]{64}',receipt.get('apiImage','')) is not None
  and receipt.get('imagesBuilt')==1 and receipt.get('layersSameAsFailedImage') is True
  and receipt.get('servicesChanged') is False
  and all(receipt.get(key)==0 for key in ('databaseWrites','mobileBuilds','paidCalls')),'CREATION_PRIOR_RECEIPT_SCOPE')
 prior_maintenance=reader(PRIVATE/PRIOR_JOB/'switch.py')
 receipt_for_sealing=original_receipt_order(prior_maintenance,receipt)
 maintenance,pins=prior.seal_switch(assets['switch-quota.py'],receipt_for_sealing,receipt_raw,read32=read32,prepare=prepare)
 binding=dict(apiImage=receipt['apiImage'],sourceCommit=receipt['sourceCommit'],receiptSha256=sha(receipt_raw),
  switchSha256=sha(maintenance),pins=pins,controllerSource=prior.CONTROLLER_SOURCE)
 require(json.loads(reader(PRIVATE/PRIOR_JOB/'binding.json'))==binding,'CREATION_PRIOR_BINDING_CHANGED')
 require(prior_maintenance==maintenance
  and reader(PRIVATE/PRIOR_OPERATION/'maintenance.py')==maintenance,'CREATION_PRIOR_CONTROLLER_CHANGED')
 for key,name in [('manifest','ai-deployment-manifest.json'),('template','runtime/linux-runtime-template.json')]:
  require(sha(reader(BEFORE/name,mode=0o444))==pins[key],'CREATION_PRIOR_RUNTIME_CHANGED')
 complete=json.loads(reader(PRIVATE/PRIOR_OPERATION/'complete.json'))
 for key,value in dict(aiQuotaAccountsLive=True,servicesHealthy=True,admissionOpen=True,
  apiImage=receipt['apiImage'],manifestSha256=pins['manifest'],imageReceiptSha256=sha(receipt_raw),retentionOwner=PRIOR_OPERATION).items():
  require(complete.get(key)==value,'CREATION_PRIOR_NOT_COMPLETE')
 source=assets['context/payload/unified-release-source.json']
 require(sha(source)==PRIOR_MANIFEST,'CREATION_PRIOR_SOURCE_CHANGED')
 return dict(receipt=receipt,receiptRawSha256=sha(receipt_raw),pins=pins,maintenanceSha256=sha(maintenance),source=json.loads(source))

def bind_builder(raw,previous):
 receipt=previous['receipt']
 return inject(raw,dict(PARENT=receipt['parentImage'],FAILED=receipt['apiImage'],FAILED_UNIFIED_LABELS=receipt['labels']),' ')

def seal_switch(raw,receipt,receipt_raw,previous,read32=None,prepare=None):
 raw=inject(raw,dict(BEFORE_RECEIPT=previous['receipt'],BEFORE_RECEIPT_SHA=previous['receiptRawSha256'],
  BEFORE_PINS=previous['pins'],PREVIOUS_SCRIPT_SHA=previous['maintenanceSha256']))
 Q=module('creation_template',raw,PRIVATE/JOB/'switch.py');Q.HOST_RECEIPT=receipt;Q.HOST_RECEIPT_SHA=sha(receipt_raw)
 plan=gzip.decompress(base64.b85decode(Q.PLAN_B_ENTRY));require(sha(plan)==Q.PLAN_B_SHA,'CREATION_PLAN_BYTES_CHANGED')
 X=Q.module('creation_plan',plan,Q.__file__)
 R=X.load('creation_recovery',X.unpack(X.RECOVERY_ENTRY,X.RECOVERY_SCRIPT_SHA,'CREATION_RECOVERY_BYTES_CHANGED'),Path(Q.__file__))
 U=R.sealed_codex(Path(Q.__file__));value,files=U.payload();D1,E,value=(prepare or U.prepare)(value,files)
 if read32 is None:
  C=U.load('creation_common',files['deployment-common.py'],Path(D1.BEFORE)/'operations/deployment-common.py');C.target();read32=lambda n:C.read(Path(D1.BEFORE)/n)
 web={n.removeprefix('web/'):b for n,b in files.items() if n.startswith('web/')}
 _,_,_,after=Q.derive(X,R,U,files,D1,read32,web,plan,verify_pin=False)
 pins=dict(manifest=sha(after['ai-deployment-manifest.json']),template=sha(after['runtime/linux-runtime-template.json']))
 return inject(raw,dict(HOST_RECEIPT=receipt,HOST_RECEIPT_SHA=sha(receipt_raw),PINS=pins)),pins

def baseline_expected(previous,scope):
 source=previous['source'];receipt=previous['receipt']
 require(source['sourceCommit']==PRIOR_SOURCE,'CREATION_PRIOR_SOURCE_COMMIT')
 return dict(manifestSha256=previous['pins']['manifest'],templateSha256=previous['pins']['template'],
  apiImage=receipt['apiImage'],agentImage='sha256:d614d73b4d8583c44e2340c1d62c8d854bf06af6f51116be73f0fe21550e79f1',
  schema='0148_display_payload_erasure_candidate',sourceFiles={n:source['files'][n]['sha256'] for n in scope['files'] if n in source['files']})


REFUSED_JOB='ido-creation-display-release-20261111-v1'
REFUSED_ENTRY_SHA='d94e34e88519d57e17f8aecc5b2f7e8ea6364f7ca9bc3572ca5eac9674a33a1d'

def verify_previous_refusal():
 """Read-only: this repair is valid solely before v1 built or switched anything."""
 folder=PRIVATE/REFUSED_JOB
 info=folder.lstat()
 require(stat.S_ISDIR(info.st_mode) and info.st_uid==info.st_gid==0
  and stat.S_IMODE(info.st_mode)==0o700,'CREATION_REFUSAL_DIRECTORY_CHANGED')
 require({p.name for p in folder.iterdir()}=={'run.py','progress.log'},'CREATION_REFUSAL_SCOPE_CHANGED')
 require(sha(read(folder/'run.py'))==REFUSED_ENTRY_SHA,'CREATION_REFUSAL_ENTRY_CHANGED')
 log=read(folder/'progress.log',limit=2048,mode=0o600)
 lines=log.decode().splitlines()
 require(len(lines)==1 and json.loads(lines[0])==dict(status='creation-release-incomplete',
  code='CREATION_PRIOR_BINDING_CHANGED',automaticRetry=False,mobileBuilds=0),'CREATION_REFUSAL_LOG_CHANGED')
 props=('ActiveState','SubState','Result','ExecMainCode','ExecMainStatus','MainPID','ControlPID')
 result=subprocess.run(['/usr/bin/systemctl','show',REFUSED_JOB+'.service','--no-pager','--property='+','.join(props)],
  capture_output=True,timeout=20,env={'PATH':'/usr/sbin:/usr/bin:/sbin:/bin','LANG':'C.UTF-8','LC_ALL':'C.UTF-8'})
 require(result.returncode==0,'CREATION_REFUSAL_UNIT_READ_FAILED')
 state=dict(line.split('=',1) for line in result.stdout.decode().splitlines() if '=' in line)
 require(state==dict(ActiveState='failed',SubState='failed',Result='exit-code',ExecMainCode='1',
  ExecMainStatus='1',MainPID='0',ControlPID='0'),'CREATION_REFUSAL_UNIT_CHANGED')
 for path in (Path('/var/tmp')/IMAGE_JOB,PRIVATE/'creation-display-switch-20261111-v1',
  Path('/srv/ido-mobile-candidate-v1/creation-display-20261111-v1')):
  require(not path.exists() and not path.is_symlink(),'CREATION_REFUSAL_ALREADY_ADVANCED')
 require(read(folder/'progress.log',limit=2048,mode=0o600)==log,'CREATION_REFUSAL_CHANGED_DURING_CHECK')
 return dict(status='creation-prior-refusal-verified',previousJob=REFUSED_JOB,logSha256=sha(log),servicesChanged=False)

def main():
 require(sys.argv[1:]==['release-creation'],'CREATION_RELEASE_ARGUMENTS')
 require(sys.platform=='linux' and os.geteuid()==0 and socket.gethostname().split('.')[0]=='ido-staging-app-01','CREATION_WRONG_HOST')
 require(Path(__file__)==PRIVATE/JOB/'run.py','CREATION_JOB_PATH_CHANGED');os.umask(0o077)
 assets=unpack(BUNDLE,BUNDLE_SHA);home=Path(__file__).parent;scope=json.loads(assets['scope.json'])
 refused=verify_previous_refusal()
 previous=trusted_previous()
 newfile(home/'previous-refusal.json',json.dumps(refused,sort_keys=True).encode()+b'\n')
 print(json.dumps(refused),flush=True)
 for name in ('failure.json','recovery-required.json','recovered-v6.json','recovered-old.json'):
  path=PRIVATE/PRIOR_OPERATION/name;require(not path.exists() and not path.is_symlink(),'CREATION_PRIOR_FAILURE')
 probe=module('creation_baseline',assets['preflight.py'],home/'preflight.py')
 probe.EXPECTED=baseline_expected(previous,scope)
 capture=io.StringIO()
 with contextlib.redirect_stdout(capture):status=probe.main()
 report=json.loads(capture.getvalue());newfile(home/'baseline.json',json.dumps(report,sort_keys=True).encode()+b'\n')
 print(json.dumps(dict(status=report['status'],readOnly=True,admissionOpen=report['admissionOpen'],activeAiJobs=report['database']['activeAiJobs'],sourceFiles=len(report['actual']['sourceFiles']))),flush=True)
 require(status==0,'CREATION_BASELINE_NOT_MATCHED')
 bound=bind_builder(assets['build-template.py'],previous)
 newfile(home/'build.py',bound);builder=module('creation_builder',bound,home/'build.py')
 require(builder.HOTFIX_COMMIT==scope['fixCommit'] and builder.HOTFIX_SOURCE_MANIFEST==scope['sourceManifestSha256'],'CREATION_BUILD_SOURCE_CHANGED')
 folder=Path('/var/tmp')/IMAGE_JOB;require(not folder.exists() and not folder.is_symlink(),'CREATION_IMAGE_JOB_ALREADY_EXISTS');folder.mkdir(mode=0o700)
 context=folder/'context';context.mkdir(mode=0o700)
 for name,data in assets.items():
  if not name.startswith('context/'):continue
  rel=Path(name.removeprefix('context/'));require(not rel.is_absolute() and '..' not in rel.parts,'CREATION_CONTEXT_PATH')
  path=context/rel;path.parent.mkdir(parents=True,exist_ok=True,mode=0o700);newfile(path,data)
 receipt=builder.build(context,folder/'receipt.json');receipt_raw=read(folder/'receipt.json',limit=1000000,mode=0o600)
 require(json.loads(receipt_raw)==receipt,'CREATION_IMAGE_RECEIPT_CHANGED')
 receipt=json.loads(receipt_raw)  # Seal future releases from the persisted JSON order.
 # Revalidate immutable baseline bytes after the build, before sealing the switch.
 require(trusted_previous()==previous,'CREATION_BASELINE_CHANGED_DURING_BUILD')
 raw,pins=seal_switch(assets['switch-creation.py'],receipt,receipt_raw,previous)
 newfile(home/'switch.py',raw)
 binding=dict(apiImage=receipt['apiImage'],sourceCommit=receipt['sourceCommit'],receiptSha256=sha(receipt_raw),switchSha256=sha(raw),
  pins=pins,controllerSource=CONTROLLER_SOURCE,entryPatchSource=REPAIR_SOURCE,priorReceiptSha256=previous['receiptRawSha256'],priorMaintenanceSha256=previous['maintenanceSha256'])
 newfile(home/'binding.json',json.dumps(binding,sort_keys=True).encode()+b'\n')
 print(json.dumps(dict(status='creation-image-verified-switch-starting',apiImage=receipt['apiImage'],manifest=pins['manifest'],mobileBuilds=0)),flush=True)
 return subprocess.run(['/usr/bin/python3','-I','-B','-u',str(home/'switch.py'),'switch-creation'],env=builder.ENV).returncode

if __name__=='__main__':
 try:sys.exit(main())
 except Exception as error:
  message=str(error);code=message if re.fullmatch('[A-Z0-9_]{1,100}',message) else type(error).__name__
  print(json.dumps(dict(status='creation-release-incomplete',code=code,automaticRetry=False,mobileBuilds=0)),flush=True);sys.exit(1)
