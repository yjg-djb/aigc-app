"""Run bounded local Linux wrapper regressions without target host access."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import time

HERE=Path(__file__).resolve().parent
OUT=HERE/'validation-v1'
DOCKER=Path('C:/Program Files/Docker/Docker/resources/bin/docker.exe')
IMAGE='sha256:a6e34c598f2467ed0e9a8d349809fcd8b5c603269512df273a0bb1784edc11b1'
LABEL='io.ido.lifecycle-detail-wrapper-test=20261114-v1'
ENV={key:value for key,value in os.environ.items() if not key.upper().startswith('DOCKER_')}
PROCESSES=[]


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def run(name,args):
    start=time.monotonic()
    result=subprocess.run([str(DOCKER),'--context','desktop-linux',*args],env=ENV,capture_output=True,timeout=60)
    (OUT/(name+'.stdout')).write_bytes(result.stdout)
    (OUT/(name+'.stderr')).write_bytes(result.stderr)
    PROCESSES.append(dict(name=name,exitCode=result.returncode,elapsedSeconds=round(time.monotonic()-start,3),
        stdoutSha256=sha(result.stdout),stderrSha256=sha(result.stderr),arguments=args))
    (OUT/'processes.json').write_bytes((json.dumps(PROCESSES,indent=2)+'\n').encode())
    if result.returncode:
        raise RuntimeError('LOCAL_DETAIL_STEP_FAILED_'+name)
    return result.stdout,result.stderr


def main():
    OUT.mkdir(exist_ok=False)
    raw,_=run('context',['context','inspect','desktop-linux'])
    value=json.loads(raw)
    assert len(value)==1 and value[0]['Name']=='desktop-linux'
    assert value[0]['Endpoints']['docker']['Host']=='npipe:////./pipe/dockerDesktopLinuxEngine'
    raw,_=run('image',['image','inspect','--format','{"id":{{json .Id}},"os":{{json .Os}},"architecture":{{json .Architecture}}}',IMAGE])
    assert json.loads(raw)=={'id':IMAGE,'os':'linux','architecture':'amd64'}
    stdout,stderr=run('tests',['run','--rm','--pull=never','--network=none','--read-only','--user=0:0','--cap-drop=ALL',
        '--security-opt=no-new-privileges','--pids-limit=96','--memory=256m','--hostname=ido-staging-app-01','--label',LABEL,
        '--mount','type=bind,source='+str(HERE)+',target=/input,readonly','--entrypoint=python',IMAGE,
        '-I','-B','/input/test_detail_memory.py'])
    assert b'Ran 10 tests' in stderr and b'\nOK\n' in stderr
    remaining,_=run('remaining',['ps','-aq','--filter','label='+LABEL])
    assert not remaining.strip()
    metadata=json.loads((HERE/'command-metadata.json').read_bytes())
    result=dict(status='detail-memory-wrapper-local-tests-passed-not-host-executed',tests=10,skipped=0,
        actualLinux=True,sourcePins=metadata['modulePins'],commandPin=metadata['command'],
        positiveOrchestration='synthetic metadata/lifecycle/detail modules',
        realFrozenModules='exact command exercised in fixed-host-name isolated Linux with no deployed files/systemd; partial blockers preserved',
        actualSystemdDaemonTested=False,interactiveSudoTested=False,containerRemoved=True,
        network='none',dockerSocketMounted=False,businessVolumesMounted=False,serverChanged=False,
        buildReady=False,deploymentReady=False,
        testSources={name:{'bytes':len((HERE/name).read_bytes()),'sha256':sha((HERE/name).read_bytes())} for name in
            ('detail-template.py','prepare-command.py','sealed-memory-command.py','test_detail_memory.py','run-local-validation.py')})
    (OUT/'evidence.json').write_bytes((json.dumps(result,indent=2)+'\n').encode())
    print(json.dumps({'tests':10,'skipped':0,'containerRemoved':True,'commandSha256':metadata['command']['sha256']}))


if __name__=='__main__':
    main()
