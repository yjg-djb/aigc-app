"""Explicitly approved local WSL manager test; no server or business resources."""
import base64
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import uuid

HERE = Path(__file__).resolve().parent
SOURCES = HERE.parent/'staged-runner-20261114'
EXPECTED = {'staged-owner.py':'25e1ba0ec442263956fa7a305f443041756eb2e738ec409d369e1420bee1b9f9',
            'staged-runner.py':'17fc6629f80d432b144c82df52aca231557d72e9dc1e0e71e8f2f6c6b99a7137'}
WSL = 'C:/Windows/System32/wsl.exe'


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def main():
    if sys.platform != 'win32':
        raise RuntimeError('WINDOWS_LOCAL_TEST_CONTROLLER_REQUIRED')
    paths = {name:SOURCES/name for name in ('staged-runner.py','staged-owner.py','staged-protocol.py')}
    paths['manager-fixture.py'] = HERE/'manager-fixture.py'
    files = {name:path.read_bytes() for name,path in paths.items()}
    for name,pin in EXPECTED.items():
        if sha(files[name]) != pin:
            raise RuntimeError('FROZEN_SOURCE_CHANGED')
    protocol = Path('C:/Users/pp/Documents/Codex/ido-account-deletion/ops/launch-release-20261112/staged-protocol.py').read_bytes()
    if files['staged-protocol.py'] != protocol:
        raise RuntimeError('ORIGINAL_PROTOCOL_COPY_CHANGED')
    run_id = str(uuid.uuid4())
    out = HERE/('manager-validation-'+run_id)
    out.mkdir(exist_ok=False)
    pins = {name:dict(bytes=len(raw),sha256=sha(raw)) for name,raw in files.items()}
    payload = dict(runId=run_id,pins=pins,files={name:base64.b64encode(raw).decode() for name,raw in files.items()})
    controller = (HERE/'manager-controller.py').read_bytes()
    (out/'input-pins.json').write_text(json.dumps(dict(sourcePins=pins,controllerSha256=sha(controller),
        runnerSha256=sha(Path(__file__).read_bytes()),localDistribution='Ubuntu'),indent=2)+'\n',encoding='utf8')
    bootstrap = ('import base64,json\np=json.loads(base64.b64decode("'+base64.b64encode(json.dumps(payload).encode()).decode()+'"))\n'
        's=base64.b64decode("'+base64.b64encode(controller).decode()+'")\n'
        'exec(compile(s,"<owned-local-manager-controller>","exec"),{"__payload__":p,"__name__":"__main__"})\n').encode()
    start = time.monotonic()
    result = subprocess.run([WSL,'--distribution','Ubuntu','--user','root','--exec','/usr/bin/python3','-I','-B','-'],
                            input=bootstrap,capture_output=True,timeout=120)
    (out/'wsl.stdout').write_bytes(result.stdout)
    (out/'wsl.stderr').write_bytes(result.stderr)
    process = dict(exitCode=result.returncode,elapsedSeconds=round(time.monotonic()-start,3),
                   stdoutSha256=sha(result.stdout),stderrSha256=sha(result.stderr))
    (out/'process.json').write_text(json.dumps(process,indent=2)+'\n',encoding='utf8')
    if result.returncode:
        raise RuntimeError('LOCAL_MANAGER_TEST_EXIT_FAILED:'+str(out))
    proof = json.loads(result.stdout)
    (out/'proof.json').write_text(json.dumps(proof,indent=2)+'\n',encoding='utf8')
    for name,path in paths.items():
        if path.read_bytes()!=files[name]:
            raise RuntimeError('INPUT_CHANGED_DURING_MANAGER_TEST')
    if proof['status'] != 'passed' or not proof['unitsRemoved'] or not proof['fixtureDirectoryRemoved']:
        raise RuntimeError('LOCAL_MANAGER_TEST_FAILED_SEE_PROOF:'+str(out))
    summary = dict(status='local-manager-fixture-passed',cases=len(proof['records']),
        evidence=str(out/'proof.json'),proofSha256=sha((out/'proof.json').read_bytes()),
        managerBehaviorVerified=True,fullStagedSystemdIntegrationVerified=False,
        unitsRemoved=True,fixtureDirectoryRemoved=True,sourcePins=pins)
    print(json.dumps(summary,sort_keys=True))


if __name__ == '__main__':
    main()
