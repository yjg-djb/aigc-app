import hashlib
import json
from pathlib import Path
import subprocess
import uuid

ROOT=Path('C:/Users/pp/Documents/Codex/ido-account-deletion')
HERE=Path(__file__).resolve().parent
OPS=ROOT/'ops/launch-release-20261112'
OUT=HERE/('maintenance-peer-formal-'+uuid.uuid4().hex);OUT.mkdir()
pin=lambda raw:dict(bytes=len(raw),sha256=hashlib.sha256(raw).hexdigest())
names=('maintenance_journal.py','test_maintenance_token_independent.py')
sources={name:pin((OPS/name).read_bytes()) for name in names}
assert sources['maintenance_journal.py']['sha256']=='9dae726c7fed30219dc1d57a79064688966692710d52af47efb222fb94f9c677'
path='/mnt/c/'+OPS.as_posix()[3:]
command=['wsl.exe','-d','Ubuntu','-u','root','--cd',path,'--exec','python3','-B','-m','unittest','-v','test_maintenance_token_independent']
result=subprocess.run(command,capture_output=True,timeout=30)
for name,data in (('stdout.bin',result.stdout),('stderr.bin',result.stderr)):(OUT/name).write_bytes(data)
assert result.returncode==0 and b'Ran 4 tests' in result.stderr and b'\nOK\n' in result.stderr
assert sources=={name:pin((OPS/name).read_bytes()) for name in names}
report=dict(status='formal-path-peer-tests-passed',tests=4,sourcePins=sources,
    persistenceMocked=True,leaseMocked=True,externalActionsExecuted=0,serverExecuted=False,
    rawLogs={name:pin((OUT/name).read_bytes()) for name in ('stdout.bin','stderr.bin')})
(OUT/'evidence.json').write_text(json.dumps(report,indent=2)+'\n',encoding='utf8')
print(json.dumps(dict(status=report['status'],tests=4,path=str(OUT),evidence=pin((OUT/'evidence.json').read_bytes()))))
