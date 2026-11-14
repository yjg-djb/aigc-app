"""Local-only immutable-image save test. Writes private scratch; no host entry."""
import base64
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import queue
import subprocess
import sys
import tempfile
import threading
import time

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location('archive_subject', HERE/'archive_inspector.py')
M = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(M)
DOCKER = 'C:/Program Files/Docker/Docker/resources/bin/docker.exe'
IMAGE = 'sha256:65628631586afd191c189ac0477e3eebd592ba7cca2d18a224fc6c6899859c69'
ENV = {key: value for key, value in os.environ.items() if not key.upper().startswith('DOCKER_')}
FORMAT = '{"id":{{json .Id}},"os":{{json .Os}},"architecture":{{json .Architecture}},"rootfs":{{json .RootFS}},"config":{{json .Config}}}'


def safe_command(args, timeout=30):
    output = io.BytesIO()
    result = capture([DOCKER, '--context', 'desktop-linux', *args], output, 1024*1024, timeout, durable=False)
    if result['code'] != 'LOCAL_SAVE_COMPLETE':
        raise RuntimeError('LOCAL_DOCKER_READ_FAILED')
    return output.getvalue()


def binding():
    value = json.loads(safe_command(['image', 'inspect', '--format', FORMAT, IMAGE]))
    if value['id'] != IMAGE or value['os'] != 'linux' or value['architecture'] != 'amd64' or value['rootfs']['Type'] != 'layers' or len(value['rootfs']['Layers']) != 24:
        raise RuntimeError('LOCAL_CACHED_IMAGE_BINDING_CHANGED')
    escaped = {'present': 'ArgsEscaped' in value['config']}
    if escaped['present']:
        escaped['value'] = value['config']['ArgsEscaped']
    return dict(imageId=IMAGE, os='linux', architecture='amd64', diffIds=value['rootfs']['Layers'],
                configSha256=M.sha(M.canonical(value['config'])), argsEscaped=escaped)


def private_windows_directory(path):
    # Inspect the ACL of our newly created directory; never modify existing ACLs.
    quoted = str(path).replace("'", "''")
    script = """$ErrorActionPreference='Stop'
$a=[System.IO.Directory]::GetAccessControl('"""+quoted+"""')
$me=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$owner=$a.GetOwner([Security.Principal.SecurityIdentifier]).Value
$rules=@($a.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]))
$allowed=@($me,'S-1-5-18','S-1-5-32-544')
if($owner -eq $me){$allowed+=('S-1-3-4')}
$bad=@($rules | Where-Object {$_.AccessControlType -eq 'Allow' -and $_.IdentityReference.Value -notin $allowed})
[PSCustomObject]@{restricted=($bad.Count -eq 0 -and $owner -eq $me);ownerMatchesCurrentUser=($owner -eq $me);ruleCount=$rules.Count} | ConvertTo-Json -Compress
"""
    output = io.BytesIO()
    command = ['C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe', '-NoProfile', '-NonInteractive',
               '-EncodedCommand', base64.b64encode(script.encode('utf-16-le')).decode()]
    result = capture(command, output, 8192, 20, durable=False)
    if result['code'] != 'LOCAL_SAVE_COMPLETE':
        raise RuntimeError('LOCAL_PRIVATE_ACL_CHECK_FAILED')
    value = json.loads(output.getvalue())
    if value.get('restricted') is not True or value.get('ruleCount', 0) < 1:
        raise RuntimeError('LOCAL_PRIVATE_ACL_REQUIRED')
    return value


def capture(args, output, max_bytes, seconds, cancelled=lambda: False, durable=True, input_file=None):
    """Bounded pipe queue; cancellation kills/reaps only the owned exporter child."""
    started = time.monotonic()
    child = subprocess.Popen(args, env=ENV, stdin=input_file if input_file is not None else subprocess.DEVNULL, stdout=subprocess.PIPE,
                             stderr=subprocess.DEVNULL)
    chunks = queue.Queue(maxsize=4)
    stopping = threading.Event()
    def put(value):
        while not stopping.is_set():
            try:
                chunks.put(value, timeout=0.1)
                return
            except queue.Full:
                pass
    def reader():
        try:
            while not stopping.is_set():
                value = child.stdout.read(M.CHUNK)
                put(value)
                if not value:
                    return
        except Exception:
            put(None)
    worker = threading.Thread(target=reader, name='local-save-reader', daemon=True)
    worker.start()
    written, digest, code, cleanup_errors = 0, hashlib.sha256(), 'LOCAL_SAVE_COMPLETE', []
    try:
        while True:
            if cancelled():
                raise RuntimeError('LOCAL_SAVE_CANCELLED')
            if time.monotonic()-started > seconds:
                raise RuntimeError('LOCAL_SAVE_TIMEOUT')
            try:
                value = chunks.get(timeout=0.1)
            except queue.Empty:
                continue
            if value is None:
                raise RuntimeError('LOCAL_SAVE_PIPE_FAILED')
            if not value:
                break
            if written+len(value) > max_bytes:
                raise RuntimeError('LOCAL_SAVE_SIZE_LIMIT')
            pending = memoryview(value)
            while pending:
                size = output.write(pending)
                if type(size) is not int or size <= 0 or size > len(pending):
                    raise RuntimeError('LOCAL_SAVE_WRITE_FAILED')
                written += size
                digest.update(pending[:size])
                pending = pending[size:]
        if child.wait(timeout=5) != 0:
            raise RuntimeError('LOCAL_SAVE_PROCESS_FAILED')
        try:
            output.flush()
        except Exception:
            raise RuntimeError('LOCAL_SAVE_FLUSH_FAILED') from None
        if durable:
            try:
                os.fsync(output.fileno())
            except Exception:
                raise RuntimeError('LOCAL_SAVE_FSYNC_FAILED') from None
    except BaseException as error:
        code = str(error) if type(error) is RuntimeError and str(error).startswith('LOCAL_SAVE_') else 'LOCAL_SAVE_INTERRUPTED'
    finally:
        stopping.set()
        if child.poll() is None:
            try:
                child.kill()
            except Exception:
                cleanup_errors.append('LOCAL_SAVE_KILL_FAILED')
        try:
            child.wait(timeout=5)
        except Exception:
            cleanup_errors.append('LOCAL_SAVE_REAP_FAILED')
        worker.join(timeout=5)
        if worker.is_alive():
            cleanup_errors.append('LOCAL_SAVE_READER_NOT_STOPPED')
        else:
            try:
                child.stdout.close()
            except Exception:
                cleanup_errors.append('LOCAL_SAVE_PIPE_CLOSE_FAILED')
        if cleanup_errors and code == 'LOCAL_SAVE_COMPLETE':
            code = 'LOCAL_SAVE_CLEANUP_FAILED'
    return dict(code=code, exitCode=child.returncode, bytesWritten=written,
                sha256=digest.hexdigest(), childReaped=child.poll() is not None,
                readerStopped=not worker.is_alive(), cleanupErrors=cleanup_errors,
                elapsedSeconds=round(time.monotonic()-started, 3))


def main():
    if sys.platform != 'win32' or sys.argv[1:]:
        raise RuntimeError('LOCAL_WINDOWS_FIXED_RUNNER_REQUIRED')
    context = json.loads(safe_command(['context', 'inspect', 'desktop-linux']))
    if len(context) != 1 or context[0].get('Name') != 'desktop-linux' or context[0].get('Endpoints', {}).get('docker', {}).get('Host') != 'npipe:////./pipe/dockerDesktopLinuxEngine':
        raise RuntimeError('LOCAL_CONTEXT_REQUIRED')
    before = binding()
    out = HERE/'real-validation-v3'
    out.mkdir(exist_ok=False)
    scratch = Path(tempfile.mkdtemp(prefix='owned-image-save-', dir=out))
    archive = scratch/'image.tar'
    acl = private_windows_directory(scratch)
    pins = {name:dict(bytes=len((HERE/name).read_bytes()), sha256=M.sha((HERE/name).read_bytes()))
            for name in ('archive_inspector.py', 'capture_local_archive.py', 'test_archive_inspector.py')}
    args = [DOCKER, '--context', 'desktop-linux', 'image', 'save', IMAGE]
    stream = archive.open('xb')
    try:
        saved = capture(args, stream, M.DEFAULT_LIMITS['archiveBytes'], M.DEFAULT_LIMITS['seconds'])
    finally:
        try:
            stream.close()
        except Exception:
            if 'saved' in locals():
                saved['cleanupErrors'].append('LOCAL_SAVE_FILE_CLOSE_FAILED')
                if saved['code'] == 'LOCAL_SAVE_COMPLETE':
                    saved['code'] = 'LOCAL_SAVE_CLEANUP_FAILED'
    (out/'save-process.json').write_text(json.dumps(dict(arguments=args, **saved), indent=2)+'\n', encoding='utf-8')
    if saved['code'] != 'LOCAL_SAVE_COMPLETE':
        raise RuntimeError(saved['code'])
    with archive.open('rb') as stream:
        result = M.inspect_archive(stream, before)
    (out/'archive-proof.json').write_text(json.dumps(result, indent=2)+'\n', encoding='utf-8')
    same = before == binding()
    source_stable = all(pin == dict(bytes=len((HERE/name).read_bytes()), sha256=M.sha((HERE/name).read_bytes())) for name, pin in pins.items())
    own_scope = scratch.resolve().parent == out.resolve() and scratch.name.startswith('owned-image-save-')
    report = dict(status='local-cached-archive-inspected-not-host', sourcePins=pins, expectedImage=IMAGE,
                  cachedImageLayers=24, actualHost167LayerArchiveVerified=False, imageBindingStable=same, sourcePinsStable=source_stable,
                  privateScratchAclVerified=acl['restricted'], scratchBytesWritten=saved['bytesWritten'],
                  exportProcess=saved, parserStatus=result['status'], archiveProofSha256=M.sha((out/'archive-proof.json').read_bytes()),
                  noExtractLoadBuild=True, containersCreated=0, serverChanged=False, paidCalls=0,
                  imageSaveWritesScratch=True, scratchRemoved=False)
    if result['status'] == 'archive-inventory-verified' and same and source_stable and own_scope:
        archive.unlink()
        scratch.rmdir()
        report['scratchRemoved'] = True
    else:
        report['retainedPrivateScratch'] = str(scratch)
    (out/'evidence.json').write_text(json.dumps(report, indent=2)+'\n', encoding='utf-8')
    print(json.dumps({key:report[key] for key in ('status', 'parserStatus', 'expectedImage', 'cachedImageLayers',
                                                'scratchBytesWritten', 'scratchRemoved', 'actualHost167LayerArchiveVerified')}))
    return 0 if result['status'] != 'archive-refused' and same and source_stable else 1


if __name__ == '__main__':
    sys.exit(main())
