import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import uuid

HERE=Path(__file__).resolve().parent
SOURCE=Path(sys.argv[1]).resolve() if len(sys.argv)==2 else HERE
pin=lambda raw:dict(bytes=len(raw),sha256=hashlib.sha256(raw).hexdigest())
names=('maintenance_journal.py','test_maintenance_journal.py','maintenance-journal.md','deployment_lease.py')
sources={name:pin((SOURCE/name).read_bytes()) for name in names}
assert sources['deployment_lease.py']['sha256']=='994ff96e6218e77d5176157366d2714c169fafd2b49a8a8d706f6bc8c206477f'
output=HERE/('validation-'+uuid.uuid4().hex);output.mkdir()
path=str(SOURCE/'test_maintenance_journal.py').replace('\\','/')
assert path.startswith('C:/Users/pp/Documents/Codex/')
command=['wsl.exe','-d','Ubuntu','-u','root','--exec','python3','-B','/mnt/c/'+path[3:]]
result=subprocess.run(command,capture_output=True,timeout=60)
for name,data in (('stdout.bin',result.stdout),('stderr.bin',result.stderr)):(output/name).write_bytes(data)
count=re.search(rb'Ran (\d+) tests',result.stderr)
assert result.returncode==0 and count is not None and int(count[1])==23 and b'\nOK\n' in result.stderr
assert sources=={name:pin((SOURCE/name).read_bytes()) for name in names}
probe="import json,pathlib; print(json.dumps({'testDirectoriesRemaining':len(list(pathlib.Path('/run').glob('ido-maintenance-journal-test-*')))}))"
cleanup=subprocess.run(['wsl.exe','-d','Ubuntu','-u','root','--exec','python3','-B','-c',probe],capture_output=True,timeout=15)
assert cleanup.returncode==0
clean=json.loads(cleanup.stdout);assert clean['testDirectoriesRemaining']==0
report=dict(format='ido-launch0149-maintenance-journal-local-proof-v1',status='real-linux-tests-passed',
    tests=23,skipped=0,sourceDirectory=str(SOURCE),sourcePins=sources,originalDeploymentLeaseReal=True,
    realLinuxFileSystemAndFlock=True,realForkAndAbruptProcessExit=True,fsyncReplaceFailuresInjected=True,
    planAuthenticationAndBusinessEvidenceSynthetic=True,externalServicesExecuted=False,
    originalProgressWrites=0,partialStateNotRecreated=True,existingOperationDispatchAllowed=False,
    rejectedDispatchCanConfirm=False,cleanup=clean,serverExecuted=False,serverChanged=False,
    writerQuiescenceVerified=False,deploymentReady=False,
    rawLogs={name:pin((output/name).read_bytes()) for name in ('stdout.bin','stderr.bin')})
(output/'evidence.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(json.dumps(dict(status=report['status'],tests=23,path=str(output/'evidence.json'),evidence=pin((output/'evidence.json').read_bytes()))))
