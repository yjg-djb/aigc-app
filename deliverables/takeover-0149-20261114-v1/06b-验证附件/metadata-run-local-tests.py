"""Authorized isolated local test controller; no target host or Docker socket mount."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import time

HERE = Path(__file__).resolve().parent
OUT = HERE / 'validation-v1'
DOCKER = 'C:/Program Files/Docker/Docker/resources/bin/docker.exe'
IMAGE = 'sha256:a6e34c598f2467ed0e9a8d349809fcd8b5c603269512df273a0bb1784edc11b1'
LABEL = 'io.ido.lifecycle-file-metadata-test=20261114-v1'
ENV = {key: value for key, value in os.environ.items() if not key.upper().startswith('DOCKER_')}
RECORDS = []


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def run(step, args):
    start = time.monotonic()
    result = subprocess.run([DOCKER, '--context', 'desktop-linux', *args], env=ENV,
                            capture_output=True, timeout=60)
    (OUT / (step + '.stdout')).write_bytes(result.stdout)
    (OUT / (step + '.stderr')).write_bytes(result.stderr)
    RECORDS.append(dict(step=step, arguments=args, exitCode=result.returncode,
                        elapsedSeconds=round(time.monotonic()-start, 3),
                        stdoutSha256=sha(result.stdout), stderrSha256=sha(result.stderr)))
    (OUT / 'processes.json').write_text(json.dumps(RECORDS, indent=2)+'\n', encoding='utf-8')
    return result


def main():
    OUT.mkdir(exist_ok=False)
    context = run('context', ['context', 'inspect', 'desktop-linux'])
    if context.returncode:
        raise RuntimeError('LOCAL_CONTEXT_UNAVAILABLE')
    values = json.loads(context.stdout)
    if len(values) != 1 or values[0].get('Name') != 'desktop-linux' or values[0].get('Endpoints', {}).get('docker', {}).get('Host') != 'npipe:////./pipe/dockerDesktopLinuxEngine':
        raise RuntimeError('LOCAL_CONTEXT_REQUIRED')
    image = run('image', ['image', 'inspect', '--format', '{"id":{{json .Id}},"os":{{json .Os}},"arch":{{json .Architecture}}}', IMAGE])
    if image.returncode or json.loads(image.stdout) != dict(id=IMAGE, os='linux', arch='amd64'):
        raise RuntimeError('CACHED_IMAGE_CHANGED')
    pins = {name: dict(bytes=len((HERE/name).read_bytes()), sha256=sha((HERE/name).read_bytes()))
            for name in ('lifecycle-file-metadata.py', 'test_lifecycle_file_metadata_linux.py', 'run-local-tests.py')}
    test = run('linux-tests', ['run', '--rm', '--pull=never', '--network=none', '--read-only',
                              '--user=0:0', '--cap-drop=ALL', '--cap-add=CHOWN', '--cap-add=FOWNER',
                              '--cap-add=DAC_OVERRIDE', '--security-opt=no-new-privileges',
                              '--pids-limit=96', '--memory=256m', '--hostname=ido-staging-app-01',
                              '--label', LABEL, '--tmpfs', '/var/lib:rw,mode=755,size=32m',
                              '--mount', 'type=bind,source='+str(HERE)+',target=/input,readonly',
                              '--entrypoint=python', IMAGE, '-I', '-B', '/input/test_lifecycle_file_metadata_linux.py'])
    remaining = run('remaining-containers', ['ps', '-aq', '--filter', 'label='+LABEL])
    if remaining.returncode or remaining.stdout.strip():
        raise RuntimeError('TEST_CONTAINER_REMAINS')
    if test.returncode:
        raise RuntimeError('LOCAL_METADATA_TESTS_FAILED')
    report = json.loads(test.stdout)
    if report['moduleSha256'] != pins['lifecycle-file-metadata.py']['sha256'] or report['failures'] or report['errors'] or report['skipped'] or report['auditHookViolations']:
        raise RuntimeError('LOCAL_PROOF_INVALID')
    for name, pin in pins.items():
        if pin != dict(bytes=len((HERE/name).read_bytes()), sha256=sha((HERE/name).read_bytes())):
            raise RuntimeError('SOURCE_CHANGED_DURING_TEST')
    evidence = dict(status='lifecycle-file-metadata-local-validation-passed-not-host-executed', sourcePins=pins,
                    linuxProof=report, localDockerContext='desktop-linux', testImage=IMAGE,
                    sourceMountedReadOnly=True, fixtureStorage='disposable /var/lib tmpfs only',
                    network='none', dockerSocketMounted=False, businessVolumesMounted=False,
                    testContainerRemoved=True, serverChanged=False, clipboardChanged=False,
                    oldLifecycleToolChanged=False, userCommandExported=False)
    (OUT/'evidence.json').write_text(json.dumps(evidence, indent=2)+'\n', encoding='utf-8')
    print(json.dumps(dict(tests=report['testsRun'], skipped=0, sourcePin=pins['lifecycle-file-metadata.py'],
                         evidence=str(OUT/'evidence.json'), containerRemoved=True)))


if __name__ == '__main__':
    main()
