"""Run only on verified local Docker Desktop; pass sources on stdin, mount none."""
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
WORKSPACE = HERE.parent.parent
ACTUAL = Path('C:/Users/pp/Documents/Codex/ido-account-deletion')
DOCKER = 'C:/Program Files/Docker/Docker/resources/bin/docker.exe'
IMAGE = 'sha256:a6e34c598f2467ed0e9a8d349809fcd8b5c603269512df273a0bb1784edc11b1'
META_SHA = 'fd4a51317182e46954082b0a22942c4f4403c0863f1dda2d8a714ae940d1d876'
LIFECYCLE_SHA = '879493900b9b134b3bb6adcbfc06511062fc46619af5e52d000171ceb90aa919'
ENV = {k: v for k, v in os.environ.items() if not k.upper().startswith('DOCKER_')}


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def main():
    if sys.platform != 'win32':
        raise RuntimeError('LOCAL_WINDOWS_RUNNER_REQUIRED')
    run_id = uuid.uuid4().hex
    out = HERE / ('validation-' + run_id)
    out.mkdir(exist_ok=False)
    records = []

    def call(step, args, data=None, timeout=30):
        start = time.monotonic()
        result = subprocess.run([DOCKER, '--context', 'desktop-linux', *args], input=data,
                                env=ENV, capture_output=True, timeout=timeout)
        (out/(step+'.stdout')).write_bytes(result.stdout)
        (out/(step+'.stderr')).write_bytes(result.stderr)
        records.append(dict(step=step, arguments=args, exitCode=result.returncode,
                            elapsedSeconds=round(time.monotonic()-start, 3),
                            stdoutSha256=sha(result.stdout), stderrSha256=sha(result.stderr)))
        (out/'processes.json').write_text(json.dumps(records, indent=2)+'\n', encoding='utf8')
        return result

    context = call('context', ['context', 'inspect', 'desktop-linux'])
    value = json.loads(context.stdout)
    if context.returncode or len(value) != 1 or value[0].get('Name') != 'desktop-linux' or value[0].get('Endpoints', {}).get('docker', {}).get('Host') != 'npipe:////./pipe/dockerDesktopLinuxEngine':
        raise RuntimeError('EXACT_LOCAL_CONTEXT_REQUIRED')
    inspected = call('image', ['image', 'inspect', '--format', '{"id":{{json .Id}},"os":{{json .Os}},"arch":{{json .Architecture}}}', IMAGE])
    if inspected.returncode or json.loads(inspected.stdout) != dict(id=IMAGE, os='linux', arch='amd64'):
        raise RuntimeError('FIXED_CACHED_IMAGE_REQUIRED')
    paths = {'metadata.py': WORKSPACE/'.tmp/lifecycle-file-diagnostic-20261114/lifecycle-file-metadata.py',
             'lifecycle.py': ACTUAL/'ops/launch-release-20261112/host-lifecycle-observation.py',
             'detail.py': HERE/'detail-observation.py'}
    sources = {key: path.read_bytes() for key, path in paths.items()}
    if sha(sources['metadata.py']) != META_SHA or sha(sources['lifecycle.py']) != LIFECYCLE_SHA:
        raise RuntimeError('SEALED_INPUT_CHANGED')
    test_path = HERE/'test-detail-linux.py'
    test = test_path.read_bytes()
    pins = {key: dict(path=str(paths[key]), bytes=len(raw), sha256=sha(raw)) for key, raw in sources.items()}
    pins['test.py'] = dict(path=str(test_path), bytes=len(test), sha256=sha(test))
    payload = base64.b64encode(json.dumps({key: raw.decode() for key, raw in sources.items()} | {'test.py': test.decode()}).encode()).decode()
    program = ('import base64,json\np=json.loads(base64.b64decode("'+payload+'"))\n'
               'source=p.pop("test.py")\nexec(compile(source,"/memory/test-detail-linux.py","exec"),'
               '{"__name__":"__main__","__module_sources__":p})\n').encode()
    name = 'ido-detail-test-' + run_id
    label_key = 'io.ido.lifecycle-detail-test'
    label = label_key+'='+run_id
    removed = False
    test_result = None
    try:
        test_result = call('linux-tests', ['run', '--rm', '--name', name, '--pull=never', '--network=none',
            '--read-only', '--user=0:0', '--cap-drop=ALL', '--cap-add=CHOWN', '--cap-add=FOWNER',
            '--cap-add=DAC_OVERRIDE', '--security-opt=no-new-privileges', '--memory=256m', '--pids-limit=96',
            '--hostname=ido-staging-app-01', '--label', label,
            '--tmpfs', '/var/lib:rw,mode=755,size=32m', '-i', '--entrypoint=python', IMAGE, '-I', '-B', '-'],
            data=program, timeout=90)
    finally:
        remaining = call('remaining', ['ps', '-aq', '--filter', 'label='+label])
        if remaining.returncode:
            raise RuntimeError('LOCAL_CLEANUP_UNCONFIRMED')
        ids = remaining.stdout.decode().split()
        for identifier in ids:
            check = call('owned-inspect', ['container', 'inspect', '--format', '{"id":{{json .Id}},"name":{{json .Name}},"image":{{json .Image}},"labels":{{json .Config.Labels}}}', identifier])
            checked = json.loads(check.stdout)
            if check.returncode or checked['name'] != '/'+name or checked['image'] != IMAGE or checked['labels'].get(label_key) != run_id or not checked['id'].startswith(identifier):
                raise RuntimeError('LOCAL_CLEANUP_OWNERSHIP_REFUSED')
            removed_result = call('owned-remove', ['rm', '-f', checked['id']])
            if removed_result.returncode:
                raise RuntimeError('LOCAL_CLEANUP_FAILED')
        final = call('cleanup-verified', ['ps', '-aq', '--filter', 'label='+label])
        removed = final.returncode == 0 and not final.stdout.strip()
    if not removed or test_result is None or test_result.returncode:
        raise RuntimeError('LOCAL_DETAIL_TEST_FAILED_SEE_RECORDED_OUTPUT')
    proof = json.loads(test_result.stdout)
    if proof['failures'] or proof['errors'] or proof['skipped'] or proof['forbiddenEvents']:
        raise RuntimeError('LOCAL_DETAIL_PROOF_FAILED')
    for key, raw in sources.items():
        if proof['modulePins'][key] != sha(raw) or paths[key].read_bytes() != raw:
            raise RuntimeError('SOURCE_CHANGED_DURING_TEST')
    if test_path.read_bytes() != test:
        raise RuntimeError('TEST_CHANGED_DURING_RUN')
    evidence = dict(status='local-linux-lifecycle-detail-passed-not-host-executed', sourcePins=pins,
                    proof=proof, testContainerRemoved=removed, network='none', hostMounts=0,
                    dockerSocketMounted=False, businessVolumesMounted=False, testImage=IMAGE,
                    syntheticSystemctl=True, syntheticNssUid=1000,
                    realLinuxPermissionsAndFiles=True, hostExecution=False, clipboardChanged=False,
                    productionFilesChanged=False, userCommandExported=False)
    (out/'evidence.json').write_text(json.dumps(evidence, indent=2)+'\n', encoding='utf8')
    print(json.dumps(dict(tests=proof['testsRun'], skipped=proof['skipped'], evidence=str(out/'evidence.json'),
                         sourcePin=pins['detail.py'], testContainerRemoved=removed)))


if __name__ == '__main__':
    main()
