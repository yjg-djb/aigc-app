"""Real Docker image precheck regression; synthetic history fixtures are not host evidence."""
import ast,copy,gzip,hashlib,importlib.util,json,subprocess,tempfile,types
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2];HERE=ROOT/'ops/ai-quota-release-20261110'
def load(n,p):
 s=importlib.util.spec_from_file_location(n,p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
M=load('cover',HERE/'switch-quota.py')
local_raw=(ROOT/'.tmp/ai-quota-release-20261110-v1/local-image-receipt.json').read_bytes()
local=json.loads(local_raw)
def docker(args,timeout=60):
 r=subprocess.run(['docker',*args],capture_output=True,timeout=timeout)
 assert r.returncode==0,(args[:2],r.stderr.decode(errors='replace')[-1500:])
 return r.stdout
def inspect(kind,name):return json.loads(docker([kind,'inspect',name]))[0]
image=inspect('image',local['apiImage']);baseline=inspect('image',local['failedApiImage'])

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
newraw=(HERE/'switch-quota.py').read_bytes()
assert run_check(M,newraw) is True
checks=['exact quota nested precheck passed real Docker metadata and offline image verifier']
# Every full-label modification must still fail, including inherited labels.
for key in image['Config']['Labels']:
 for operation in ('change','remove'):
  changed=copy.deepcopy(image)
  if operation=='change':changed['Config']['Labels'][key]+='-tampered'
  else:del changed['Config']['Labels'][key]
  rejected(lambda:M.verify_image_metadata(changed,baseline,local),'QUOTA_IMAGE_LABELS_CHANGED')
changed=copy.deepcopy(image);changed['Config']['Labels']['unexpected']='value'
rejected(lambda:M.verify_image_metadata(changed,baseline,local),'QUOTA_IMAGE_LABELS_CHANGED')
for target in ('image','baseline'):
 changed=copy.deepcopy(image if target=='image' else baseline);changed['Id']='sha256:'+'0'*64
 rejected(lambda:M.verify_image_metadata(changed if target=='image' else image,changed if target=='baseline' else baseline,local),'QUOTA_IMAGE_ID_CHANGED')
changed=copy.deepcopy(image);changed['RootFS']['Layers'].append('unexpected')
rejected(lambda:M.verify_image_metadata(changed,baseline,local),'QUOTA_IMAGE_LAYERS_CHANGED')
changed_receipt=copy.deepcopy(local);changed_receipt['labels']['io.ido.unified.source-commit']='wrong'
rejected(lambda:M.verify_image_metadata(image,baseline,changed_receipt),'QUOTA_IMAGE_PROVENANCE_CHANGED')
checks.append('all full labels, both image IDs, layer count and receipt provenance reject mutations')
receipt_override=b'{}\n';rejected(lambda:run_check(M,newraw),'QUOTA_HOST_RECEIPT_CHANGED');receipt_override=None
proof_override=b'{}';rejected(lambda:run_check(M,newraw),'QUOTA_IMAGE_PROOF_CHANGED');proof_override=None
checks.append('exact nested precheck rejects altered receipt bytes and image verifier output')

report=dict(status='quota-exact-image-check-passed',checks=checks,fullLabelMutationsRejected=len(image['Config']['Labels'])*2+1,serverChanged=False)
(ROOT/'.tmp/ai-quota-release-20261110-v1/image-check-proof.json').write_text(json.dumps(report,indent=2)+'\n')
print(json.dumps(report))
