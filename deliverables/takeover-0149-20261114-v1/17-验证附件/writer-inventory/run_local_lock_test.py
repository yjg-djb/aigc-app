"""Fixed cached Docker Desktop Linux only; synthetic tmpfs, no business mounts."""
import base64,hashlib,importlib.util,json,uuid
from pathlib import Path
HERE=Path(__file__).resolve().parent
HELPER=HERE/'source-snapshots/capture_local_archive.py'
spec=importlib.util.spec_from_file_location('capture',HELPER);C=importlib.util.module_from_spec(spec);spec.loader.exec_module(C)
EXPECTED_CAPTURE='8ad787bc3db8e2943d4b200d49689213f7fd1be7ee9a4a38c8415e41d979eefb'
if hashlib.sha256(HELPER.read_bytes()).hexdigest()!=EXPECTED_CAPTURE:raise SystemExit('CAPTURE_SOURCE_CHANGED')
ctx=json.loads(C.safe_command(['context','inspect','desktop-linux']))
if len(ctx)!=1 or ctx[0].get('Name')!='desktop-linux' or ctx[0].get('Endpoints',{}).get('docker',{}).get('Host')!='npipe:////./pipe/dockerDesktopLinuxEngine':raise SystemExit('LOCAL_CONTEXT_REQUIRED')
before=C.binding()
inputs={}
for name in ('deployment-common.py','backup-source.py'):
    raw=(HERE/'source-snapshots'/name).read_bytes()
    inputs[name]={'base64':base64.b64encode(raw).decode(),'sha256':hashlib.sha256(raw).hexdigest()}
raw=(HERE/'test_original_writer_lock_linux.py').read_bytes()
if raw.count(b'SOURCE_JSON = None')!=1:raise SystemExit('TEST_ANCHOR')
program=raw.replace(b'SOURCE_JSON = None',('SOURCE_JSON = '+repr(inputs)).encode())
name='ido-writer-lock-'+uuid.uuid4().hex[:16]
out=HERE/'linux-validation';out.mkdir(exist_ok=False)
(out/'sealed-test.py').write_bytes(program)
args=[C.DOCKER,'--context','desktop-linux','run','--rm','--pull=never','--network=none','--read-only','--tmpfs','/run:rw,nosuid,nodev,size=16m','--cap-drop=ALL','--security-opt=no-new-privileges','--user=0:0','--memory=128m','--pids-limit=32','--label','io.ido.writer-lock-local='+name,'--name',name,'-i','--entrypoint=python',C.IMAGE,'-I','-B','-']
with (out/'sealed-test.py').open('rb') as src,(out/'stdout.txt').open('xb') as output:
    result=C.capture(args,output,1024**2,60,input_file=src)
remaining=C.safe_command(['ps','-a','--filter','label=io.ido.writer-lock-local='+name,'--format','{{.Names}}']).decode().splitlines()
proof={'status':'passed' if result['code']=='LOCAL_SAVE_COMPLETE' and not remaining else 'failed','arguments':args,'process':result,'sourcePins':{k:v['sha256'] for k,v in inputs.items()},'testSourceSha256':hashlib.sha256(raw).hexdigest(),'sealedTestSha256':hashlib.sha256(program).hexdigest(),'sourceBindingStable':before==C.binding(),'ownedContainerRemoved':not remaining,'hostActions':0,'businessMounts':0,'pulls':0,'realLinuxFlock':True,'syntheticRootPaths':True,'serverWriterAuthentication':False}
(out/'evidence.json').write_text(json.dumps(proof,indent=2)+'\n',encoding='utf-8',newline='\n')
print(json.dumps(proof))
raise SystemExit(0 if proof['status']=='passed' and proof['sourceBindingStable'] else 1)
