"""Real Docker image precheck regression; synthetic history fixtures are not host evidence."""
import ast,copy,gzip,hashlib,importlib.util,json,subprocess,tempfile,types
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2];HERE=ROOT/'ops/crowdfunding-cover-20261110'
def load(n,p):
 s=importlib.util.spec_from_file_location(n,p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
M=load('cover',HERE/'switch-cover.py')
local_raw=(ROOT/'.tmp/crowdfunding-release-20261110-v2/local-builder-receipt.json').read_bytes()
local=json.loads(local_raw)
def docker(args,timeout=60):
 r=subprocess.run(['docker',*args],capture_output=True,timeout=timeout)
 assert r.returncode==0,(args[:2],r.stderr.decode(errors='replace')[-1500:])
 return r.stdout
def inspect(kind,name):return json.loads(docker([kind,'inspect',name]))[0]
image=inspect('image',local['apiImage']);baseline=inspect('image',local['failedApiImage'])
oldraw=gzip.decompress((ROOT/'deliverables/crowdfunding-cover-switch-20261110-v1/crowdfunding-cover-switch-20261110-v1.py.gz').read_bytes())
old=types.ModuleType('old');old.__file__='old.py';exec(compile(oldraw,'old.py','exec'),old.__dict__)
def nested_check(raw):
 tree=ast.parse(raw);main=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='main')
 fn=next(n for n in main.body if isinstance(n,ast.FunctionDef) and n.name=='check_images')
 return ast.fix_missing_locations(ast.Module(body=[fn],type_ignores=[]))
# Run the exact delivered nested function, with real Docker. Only receipt-path
# plumbing is supplied locally; receipt bytes are the actual local build output.
proof_override=None
receipt_override=None
def transient(args,*a,**kw):
 raw=docker(args,timeout=180)
 return raw if proof_override is None else proof_override
def make_env(module,inspect_fn=inspect):
 return dict(module.__dict__,C=types.SimpleNamespace(inspect=inspect_fn,transient=transient),
   R=types.SimpleNamespace(replace_once=lambda raw,*a:raw),
   U=types.SimpleNamespace(load=lambda *a:types.SimpleNamespace(read_image_receipt=lambda:local_raw if receipt_override is None else receipt_override)),
   files={'entry-review32.py':b'local-path-plumbing'},D8=types.SimpleNamespace(IMAGE=local['apiImage']),
   X=types.SimpleNamespace(ID='cover-local-label-regression'),HOST_RECEIPT=local,HOST_RECEIPT_SHA=M.sha(local_raw))
def run_check(module,raw,inspect_fn=inspect):
 env=make_env(module,inspect_fn);exec(compile(nested_check(raw),'exact-image-check.py','exec'),env);return env['check_images']()
def rejected(fn,expected):
 try:fn()
 except ValueError as e:assert str(e)==expected,(str(e),expected)
 else:raise AssertionError('negative case accepted: '+expected)
rejected(lambda:run_check(old,oldraw),'COVER_IMAGE_LABELS_CHANGED')
newraw=(HERE/'switch-cover.py').read_bytes()
assert run_check(M,newraw) is True
checks=['exact v1 nested precheck rejected real image with inherited labels',
        'exact v2 nested precheck passed real Docker metadata and real offline image verifier']
# Every full-label modification must still fail, including inherited labels.
for key in image['Config']['Labels']:
 for operation in ('change','remove'):
  changed=copy.deepcopy(image)
  if operation=='change':changed['Config']['Labels'][key]+='-tampered'
  else:del changed['Config']['Labels'][key]
  rejected(lambda:M.verify_image_metadata(changed,baseline,local),'COVER_IMAGE_LABELS_CHANGED')
changed=copy.deepcopy(image);changed['Config']['Labels']['unexpected']='value'
rejected(lambda:M.verify_image_metadata(changed,baseline,local),'COVER_IMAGE_LABELS_CHANGED')
for target in ('image','baseline'):
 changed=copy.deepcopy(image if target=='image' else baseline);changed['Id']='sha256:'+'0'*64
 rejected(lambda:M.verify_image_metadata(changed if target=='image' else image,changed if target=='baseline' else baseline,local),'COVER_IMAGE_ID_CHANGED')
changed=copy.deepcopy(image);changed['RootFS']['Layers'].append('unexpected')
rejected(lambda:M.verify_image_metadata(changed,baseline,local),'COVER_IMAGE_LAYERS_CHANGED')
changed_receipt=copy.deepcopy(local);changed_receipt['labels']['io.ido.unified.source-commit']='wrong'
rejected(lambda:M.verify_image_metadata(image,baseline,changed_receipt),'COVER_IMAGE_PROVENANCE_CHANGED')
checks.append('all full labels, both image IDs, layer count and receipt provenance reject mutations')
receipt_override=b'{}\n';rejected(lambda:run_check(M,newraw),'COVER_HOST_RECEIPT_CHANGED');receipt_override=None
proof_override=b'{}';rejected(lambda:run_check(M,newraw),'COVER_IMAGE_PROOF_CHANGED');proof_override=None
checks.append('exact nested precheck rejects altered receipt bytes and image verifier output')
# History: immutable delivered script, explicit synthetic failure record, no server evidence fabricated.
original_after=M.AFTER
with tempfile.TemporaryDirectory() as tmp:
 root=Path(tmp);job=root/M.PREVIOUS_JOB;job.mkdir();M.AFTER=str(root/'new-runtime')
 (job/'run.py').write_bytes(oldraw)
 log=dict(status='cover-switch-refused',code='COVER_IMAGE_LABELS_CHANGED',automaticRetry=False,mobileBuilds=0)
 (job/'progress.log').write_text(json.dumps(log)+'\n',encoding='utf-8')
 unit=b'Result=exit-code\nExecMainStatus=1\nActiveState=failed\nSubState=failed\n'
 C=types.SimpleNamespace(PRIVATE=root,read=lambda p,**k:p.read_bytes(),command=lambda *a,**k:unit)
 assert M.verify_previous_refusal(C)
 for path in (root/'crowdfunding-cover-switch-20261110-v1',Path(M.AFTER)):
  path.mkdir();rejected(lambda:M.verify_previous_refusal(C),'COVER_PREVIOUS_MUTATION_DETECTED');path.rmdir()
 (job/'run.py').write_bytes(oldraw+b'\n');rejected(lambda:M.verify_previous_refusal(C),'COVER_PREVIOUS_SCRIPT_CHANGED');(job/'run.py').write_bytes(oldraw)
 (job/'progress.log').write_text(json.dumps(dict(log,code='OTHER_FAILURE'))+'\n',encoding='utf-8');rejected(lambda:M.verify_previous_refusal(C),'COVER_PREVIOUS_RESULT_CHANGED')
 (job/'progress.log').write_text(json.dumps(log)+'\n',encoding='utf-8')
 unit=b'ActiveState=active\nSubState=running\nResult=success\nExecMainStatus=0\n';rejected(lambda:M.verify_previous_refusal(C),'COVER_PREVIOUS_UNIT_CHANGED')
M.AFTER=original_after
checks.append('history guard rejects changed scripts/logs, running prior unit and evidence of staged runtime or switch intent')
# Runtime and application bytes are unchanged. Only controller operation/version differs.
D=load('derive',HERE/'derive-switch.py');derived=D.derive_local();X,R,U,files,D1,D7,D8,e7,e8,receipt,planraw=derived
M.HOST_RECEIPT=receipt;M.PINS=old.PINS
web={n.removeprefix('web/'):b for n,b in files.items() if n.startswith('web/')}
assert M.derive(X,R,U,files,D1,lambda n:(ROOT/'.tmp/live-runtime/live-review32'/n).read_bytes(),web,planraw)[2:]==(e7,e8)
for n,b in e8.items():assert (ROOT/'.tmp/crowdfunding-switch-20261110-v1/runtime-v8'/n).read_bytes()==b
checks.append('all 110 derived runtime files identical to already rehearsed v1 runtime')
report=dict(status='cover-switch-image-v2-passed',kind='local-real-docker-regression-not-server-evidence',
 image=local['apiImage'],baseline=local['failedApiImage'],fullLabels=len(image['Config']['Labels']),receiptLabels=len(local['labels']),
 mutatedLabelsRejected=len(image['Config']['Labels'])*2+1,checks=checks,serverChanged=False,mobileBuilds=0,
 limitations='local image IDs and layer counts differ from server; history/systemd fixtures are synthetic; actual server history is checked before staging or switching')
(HERE/'switch-image-proof-v2.json').write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8',newline='\n')
print(json.dumps(report))
