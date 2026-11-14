import base64
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import uuid

HERE=Path(__file__).resolve().parent
REPO=Path('C:/Users/pp/Documents/Codex/ido-account-deletion')
def sha(raw):return hashlib.sha256(raw).hexdigest()
assert sys.platform=='win32'
paths={'namespace-probe.py':HERE/'namespace-probe.py',
    'linux-credentials.py':REPO/'.tmp/creation-display-release-20261111-v1/runtime/runtime/linux-credentials.py',
    'staged-runner.py':REPO/'ops/launch-release-20261112/staged-runner.py'}
files={k:p.read_bytes() for k,p in paths.items()}
assert sha(files['staged-runner.py'])=='17fc6629f80d432b144c82df52aca231557d72e9dc1e0e71e8f2f6c6b99a7137'
run=str(uuid.uuid4());out=HERE/('namespace-validation-'+run);out.mkdir()
controller=(HERE/'namespace-controller.py').read_bytes()
payload=dict(runId=run,pins={k:dict(bytes=len(v),sha256=sha(v)) for k,v in files.items()},
    files={k:base64.b64encode(v).decode() for k,v in files.items()})
bootstrap=('import json,base64\np=json.loads(base64.b64decode('+repr(base64.b64encode(json.dumps(payload).encode()).decode())+'))\n'
    's=base64.b64decode('+repr(base64.b64encode(controller).decode())+')\n'
    'exec(compile(s,"<owned-namespace-controller>","exec"),{"__payload__":p})\n').encode()
(out/'input-pins.json').write_text(json.dumps(dict(sourcePins=payload['pins'],controllerSha256=sha(controller),runnerSha256=sha(Path(__file__).read_bytes())),indent=2)+'\n')
result=subprocess.run(['C:/Windows/System32/wsl.exe','--distribution','Ubuntu','--user','root','--exec','/usr/bin/python3','-I','-B','-'],input=bootstrap,capture_output=True,timeout=60)
(out/'wsl.stdout').write_bytes(result.stdout);(out/'wsl.stderr').write_bytes(result.stderr)
(out/'process.json').write_text(json.dumps(dict(exitCode=result.returncode,stdoutSha256=sha(result.stdout),stderrSha256=sha(result.stderr)),indent=2)+'\n')
assert all(p.read_bytes()==files[k] for k,p in paths.items())
if result.returncode:raise RuntimeError('LOCAL_NAMESPACE_CONTROLLER_FAILED:'+str(out))
proof=json.loads(result.stdout);(out/'proof.json').write_text(json.dumps(proof,indent=2)+'\n')
print(json.dumps(dict(status=proof['status'],proof=str(out/'proof.json'),proofSha256=sha((out/'proof.json').read_bytes()))))
raise SystemExit(0 if proof['status']=='passed' else 1)
