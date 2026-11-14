import hashlib
import json
from pathlib import Path
import subprocess
import sys
import uuid

root=Path('C:/Users/pp/Documents/Codex/ido-account-deletion')
ops=root/'ops/launch-release-20261112'
out=root/'.tmp'/('promotion-validation-'+uuid.uuid4().hex);out.mkdir()
names=('staged-owner.py','staged-protocol.py','staged-runner.py','test_staged_promotion.py','test_staged_protocol.py','test_staged_runner.py','test_staged_owner_linux.py')
def pin(raw):return dict(bytes=len(raw),sha256=hashlib.sha256(raw).hexdigest())
pins={name:pin((ops/name).read_bytes()) for name in names}
results=[]
for pattern in ('test_staged_promotion.py','test_staged_protocol.py','test_staged_runner.py'):
    run=subprocess.run([sys.executable,'-B','-m','unittest','discover','-s',str(ops),'-p',pattern,'-v'],cwd=root,capture_output=True,timeout=90)
    (out/(pattern+'.stdout.bin')).write_bytes(run.stdout);(out/(pattern+'.stderr.bin')).write_bytes(run.stderr)
    results.append(dict(pattern=pattern,exitCode=run.returncode,stdout=pin(run.stdout),stderr=pin(run.stderr)))
    assert run.returncode==0,run.stderr.decode(errors='replace')
assert pins=={name:pin((ops/name).read_bytes()) for name in names}
report=dict(status='passed',scope='unit-control-flow-not-host-rehearsal',sourcePins=pins,results=results,tests=38,deploymentReady=False)
(out/'unit-proof.json').write_text(json.dumps(report,indent=2)+'\n',encoding='utf8')
print(json.dumps(dict(status='unit-passed',evidence=str(out/'unit-proof.json'),tests=38)),flush=True)
run=subprocess.run([sys.executable,'-B',str(ops/'test_staged_owner_linux.py'),'--local'],cwd=root,capture_output=True,timeout=900)
(out/'linux-driver.stdout.bin').write_bytes(run.stdout);(out/'linux-driver.stderr.bin').write_bytes(run.stderr)
assert run.returncode==0,run.stderr.decode(errors='replace')[-5000:]
proof=json.loads(run.stdout)
assert proof['status']=='passed' and proof['caseCount']==18
assert pins=={name:pin((ops/name).read_bytes()) for name in names}
(out/'driver-proof.json').write_text(json.dumps(dict(status='passed',sourcePins=pins,linuxEvidence=proof['evidence'],
    stdout=pin(run.stdout),stderr=pin(run.stderr),deploymentReady=False),indent=2)+'\n',encoding='utf8')
print(json.dumps(dict(status='linux-passed',evidence=proof['evidence'],driver=str(out/'driver-proof.json'),cases=18)),flush=True)
