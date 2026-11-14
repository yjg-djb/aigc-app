"""Run only isolated cached local Linux tests; never execute the target host command."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import time

HERE=Path(__file__).resolve().parent
EVIDENCE=HERE/'validation-v3'
DOCKER=Path('C:/Program Files/Docker/Docker/resources/bin/docker.exe')
IMAGE='sha256:a6e34c598f2467ed0e9a8d349809fcd8b5c603269512df273a0bb1784edc11b1'
LABEL='io.ido.combined-observation-test=20261114-v3-layer-progress-scope'
ENV={k:v for k,v in os.environ.items() if not k.upper().startswith('DOCKER_')}
PROCESSES=[]

def sha(raw):return hashlib.sha256(raw).hexdigest()
def run(step,args,timeout=60):
    start=time.monotonic()
    result=subprocess.run([str(DOCKER),'--context','desktop-linux',*args],env=ENV,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=timeout)
    (EVIDENCE/(step+'.stdout.log')).write_bytes(result.stdout)
    (EVIDENCE/(step+'.stderr.log')).write_bytes(result.stderr)
    PROCESSES.append(dict(step=step,arguments=args,exitCode=result.returncode,elapsedSeconds=round(time.monotonic()-start,3),stdoutSha256=sha(result.stdout),stderrSha256=sha(result.stderr)))
    (EVIDENCE/'processes.json').write_text(json.dumps(PROCESSES,indent=2)+'\n',encoding='utf-8')
    if result.returncode:raise RuntimeError('LOCAL_VALIDATION_STEP_FAILED_'+step)
    return result

def main():
    EVIDENCE.mkdir(exist_ok=False)
    context=json.loads(run('context',['context','inspect','desktop-linux']).stdout)
    if len(context)!=1 or context[0].get('Name')!='desktop-linux' or context[0].get('Endpoints',{}).get('docker',{}).get('Host')!='npipe:////./pipe/dockerDesktopLinuxEngine':
        raise RuntimeError('LOCAL_CONTEXT_REQUIRED')
    image=json.loads(run('image',['image','inspect','--format','{"id":{{json .Id}},"os":{{json .Os}},"architecture":{{json .Architecture}}}',IMAGE]).stdout)
    if image!={'id':IMAGE,'os':'linux','architecture':'amd64'}:raise RuntimeError('CACHED_IMAGE_CHANGED')
    result=run('linux-wrapper-tests',['run','--rm','--pull=never','--network=none','--read-only','--user=0:0','--cap-drop=ALL','--security-opt=no-new-privileges','--pids-limit=96','--memory=256m','--hostname=ido-staging-app-01','--label',LABEL,'--mount','type=bind,source='+str(HERE)+',target=/input,readonly','--entrypoint=python',IMAGE,'-I','-B','/input/test_combined_memory.py'])
    remaining=run('remaining-containers',['ps','-aq','--filter','label='+LABEL]).stdout.strip()
    if remaining:raise RuntimeError('OWNED_CONTAINER_REMAINS')
    if b'Ran 17 tests' not in result.stderr or b'\nOK\n' not in result.stderr:raise RuntimeError('UNEXPECTED_TEST_SUMMARY')
    metadata=json.loads((HERE/'command-metadata.json').read_bytes())
    evidence=dict(status='combined-memory-wrapper-local-tests-passed-not-host-executed',tests=17,skipped=0,actualLinux=True,
        positiveOrchestration='synthetic image/lifecycle modules only; not host systemd or baseline acceptance',
        realFrozenModules='delivered base heredoc exercised; missing baseline refused before lifecycle',
        crossPhaseBindingTests=['runtime template mismatch','historical progress manifest is separate from current runtime','missing/invalid digest'],
        crossPhaseAtomic=False,containerRemoved=True,network='none',dockerSocketMounted=False,businessVolumesMounted=False,
        publicSourceDirectoryMountedReadOnly=True,serverChanged=False,clipboardChanged=False,formalDelivery=False,productionModulesChangedDuringWrapperRun=False,
        commandMetadataSha256=sha((HERE/'command-metadata.json').read_bytes()),commandMetadata=metadata,
        testSources={name:dict(bytes=len((HERE/name).read_bytes()),sha256=sha((HERE/name).read_bytes())) for name in ['prepare-command.py','combined-template.py','test_combined_memory.py','run-local-validation.py']},
        sourceCommits=dict(image='bd87491e0',lifecycle='0714c1248'),
        sourceRegressionBasis=dict(image='actual repo .tmp/host-image-audit-20261114-v6/evidence.json: 32 passed',lifecycle='parent validation: 10 pure plus 4 actual Linux filesystem groups; not rerun by combined wrapper'))
    (EVIDENCE/'evidence.json').write_text(json.dumps(evidence,indent=2)+'\n',encoding='utf-8')
    print(json.dumps(dict(tests=17,skipped=0,exitCode=0,containerRemoved=True,commandSha256=metadata['sudoCommand']['sha256'],maximumShellInputLineBytes=metadata['maximumShellInputLineBytes'],evidence=str(EVIDENCE/'evidence.json'))))

if __name__=='__main__':main()
