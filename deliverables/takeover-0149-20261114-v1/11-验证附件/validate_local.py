"""Windows orchestration for local WSL root tests, capturing raw evidence."""
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import uuid

HERE = Path(__file__).resolve().parent
SOURCE = Path(sys.argv[1]).resolve() if len(sys.argv) == 2 else HERE
names = ('deployment_lease.py', 'test_deployment_lease.py', 'deployment-lease.md')
pin = lambda raw: dict(bytes=len(raw), sha256=hashlib.sha256(raw).hexdigest())
before = {name: pin((SOURCE / name).read_bytes()) for name in names}
output = HERE / ('validation-' + uuid.uuid4().hex)
output.mkdir()
path = str(SOURCE / 'test_deployment_lease.py').replace('\\', '/')
assert path.startswith('C:/Users/pp/Documents/Codex/')
linux_path = '/mnt/c/' + path[3:]
command = ['wsl.exe', '-d', 'Ubuntu', '-u', 'root', '--exec', 'python3', '-B', linux_path]
result = subprocess.run(command, capture_output=True, timeout=60)
for name, data in (('stdout.bin', result.stdout), ('stderr.bin', result.stderr)):
    (output / name).write_bytes(data)
count = re.search(rb'Ran (\d+) tests', result.stderr)
assert result.returncode == 0 and count is not None and b'\nOK\n' in result.stderr
assert int(count[1]) == 23
after = {name: pin((SOURCE / name).read_bytes()) for name in names}
assert before == after
probe = "import json,pathlib; print(json.dumps({'testDirectoriesRemaining':len(list(pathlib.Path('/run').glob('ido-lease-test-*')))}))"
cleanup = subprocess.run(['wsl.exe', '-d', 'Ubuntu', '-u', 'root', '--exec', 'python3', '-B', '-c', probe],
                         capture_output=True, timeout=15)
assert cleanup.returncode == 0
value = json.loads(cleanup.stdout)
assert value['testDirectoriesRemaining'] == 0
report = dict(format='ido-launch0149-local-deployment-lease-proof-v1',
              status='local-linux-lock-tests-passed', tests=23, skipped=0,
              sourceDirectory=str(SOURCE), sourcePins=before,
              originalProgressHistoryAuthentication='synthetic-callback-in-tests',
              realLinuxFilesystem=True, realCrossProcessFlock=True, realFork=True,
              directoryCleanup=value, progressWrites=0, serverExecuted=False,
              serverChanged=False, databaseWrites=0, servicesChanged=False,
              timersSuppressed=False, writersQuiescent=False, fullControllerVerified=False,
              deploymentReady=False, outputPins={name:pin((output / name).read_bytes()) for name in ('stdout.bin','stderr.bin')})
(output / 'evidence.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
print(json.dumps(dict(status=report['status'], tests=23, path=str(output / 'evidence.json'),
                     evidence=pin((output / 'evidence.json').read_bytes())), ensure_ascii=False))
