"""Prepare reviewed 06 read-only command locally; never execute it on a host."""
import base64
import gzip
import hashlib
import json
from pathlib import Path

ROOT = Path('C:/Users/pp/Documents/Codex/ido-account-deletion')
HERE = Path(__file__).resolve().parent
DELIMITER = 'IDO_0149_COMBINED_OBSERVATION_V2_MEMORY_20261114'
PINS = {
    'image': ('host-image-audit.py', 28670, '491bc8db8ebfeb385f797462930485bf7a0c1c4c9dc219abd9e60b9d3a0b0c45'),
    'lifecycle': ('host-lifecycle-observation.py', 11545, '879493900b9b134b3bb6adcbfc06511062fc46619af5e52d000171ceb90aa919'),
}


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def packed(raw):
    compressed = bytearray(gzip.compress(raw, mtime=0))
    compressed[9] = 255
    return base64.b64encode(compressed).decode('ascii')


def combined_source(image, lifecycle):
    template = (HERE / 'combined-template.py').read_text(encoding='utf-8')
    sources = {'image': image, 'lifecycle': lifecycle}
    bundle = {key: dict(bytes=len(raw), sha256=sha(raw), gzipBase64=packed(raw)) for key, raw in sources.items()}
    return template.replace('__MODULE_BUNDLE__', repr(bundle)).encode('utf-8')


def memory_wrapper(raw):
    payload = packed(raw)
    payload_lines = '\n'.join('        ' + repr(payload[index:index+160]) for index in range(0, len(payload), 160))
    return f'''import base64,gzip,hashlib,io,json,os,runpy,socket,sys
fd = output = null = None
def emit_failure(code):
    value = {{"format":"ido-launch0149-combined-observation-v1","status":"combined-observation-refused","phase":"wrapper","code":code,"buildReady":False,"deploymentReady":False,"servicesChanged":False,"databaseWrites":0}}
    pending = memoryview((json.dumps(value,sort_keys=True)+"\\n").encode())
    while pending:
        size = os.write(output if output is not None else 1,pending)
        if size <= 0: raise SystemExit(2)
        pending = pending[size:]
    raise SystemExit(2)
try:
    output = os.dup(1)
    null = os.open('/dev/null',os.O_WRONLY | os.O_CLOEXEC)
    os.dup2(null,1)
    os.dup2(null,2)
    if sys.argv[1:] != ['collect']:
        emit_failure('COMBINED_ARGUMENTS')
    if sys.platform != 'linux' or not hasattr(os,'memfd_create'):
        emit_failure('COMBINED_LINUX_MEMFD_REQUIRED')
    if os.geteuid() != 0 or os.getegid() != 0 or socket.gethostname().split('.')[0] != 'ido-staging-app-01':
        emit_failure('COMBINED_WRONG_HOST')
    import fcntl
    compressed = base64.b64decode(
{payload_lines},
        validate=True)
    if len(compressed) > 200000:
        emit_failure('COMBINED_SOURCE_LIMIT')
    with gzip.GzipFile(fileobj=io.BytesIO(compressed)) as stream:
        payload = stream.read({len(raw)+1})
    if len(payload) != {len(raw)} or hashlib.sha256(payload).hexdigest() != '{sha(raw)}':
        emit_failure('COMBINED_SOURCE_DIGEST_MISMATCH')
    fd = os.memfd_create('ido0149-combined-observation',os.MFD_CLOEXEC | os.MFD_ALLOW_SEALING)
    pending = memoryview(payload)
    while pending:
        size = os.write(fd,pending)
        if size <= 0: emit_failure('COMBINED_MEMORY_WRITE_FAILED')
        pending = pending[size:]
    seals = fcntl.F_SEAL_WRITE | fcntl.F_SEAL_GROW | fcntl.F_SEAL_SHRINK | fcntl.F_SEAL_SEAL
    fcntl.fcntl(fd,fcntl.F_ADD_SEALS,seals)
    if fcntl.fcntl(fd,fcntl.F_GET_SEALS) != seals:
        emit_failure('COMBINED_MEMORY_SEAL_FAILED')
    os.lseek(fd,0,os.SEEK_SET)
    sys.argv = ['/proc/self/fd/' + str(fd),'collect']
    runpy.run_path(sys.argv[0],run_name='__main__',init_globals={{'_COMBINED_OUTPUT_FD':output}})
except SystemExit as error:
    if type(error.code) is int and error.code in (0,1,2):
        raise
    emit_failure('COMBINED_UNEXPECTED_EXIT')
except BaseException:
    emit_failure('COMBINED_MEMORY_RUN_FAILED')
finally:
    for handle in (fd,null,output):
        if handle is not None:
            os.close(handle)
'''


def command(raw, sudo=False):
    return ('sudo ' if sudo else '') + "python3 -I -B - collect <<'" + DELIMITER + "'\n" + memory_wrapper(raw) + DELIMITER + '\n'


def main():
    sources = {}
    for key, (name, size, expected) in PINS.items():
        raw = (ROOT / 'ops/launch-release-20261112' / name).read_bytes()
        if len(raw) != size or sha(raw) != expected:
            raise ValueError('FROZEN_MODULE_CHANGED')
        sources[key] = raw
        (HERE / ('sealed-' + name)).write_bytes(raw)
    raw = combined_source(sources['image'], sources['lifecycle'])
    compile(raw, 'combined-sealed.py', 'exec')
    (HERE / 'combined-sealed.py').write_bytes(raw)
    wrapper = memory_wrapper(raw).encode()
    base, sudo = command(raw).encode(), command(raw, sudo=True).encode()
    for name, content in [('memory-wrapper.py', wrapper), ('06-combined-readonly-command.txt', sudo), ('base-command-test-only.txt', base)]:
        with (HERE / name).open('xb') as stream:
            stream.write(content)
    assert sudo == b'sudo ' + base and b'\r' not in sudo
    metadata = dict(status='combined-command-draft-not-host-executed',
        modulePins={key: dict(name=value[0], bytes=value[1], sha256=value[2]) for key, value in PINS.items()},
        combinedSource=dict(bytes=len(raw), sha256=sha(raw)), wrapper=dict(bytes=len(wrapper), sha256=sha(wrapper)),
        sudoCommand=dict(bytes=len(sudo), characters=len(sudo.decode()), sha256=sha(sudo)),
        baseCommand=dict(bytes=len(base), sha256=sha(base)), fixedArguments=['collect'],
        outputLimitBytes=262144, rawSudoPrefix=True, filesystemFallback=False, outerPayloadLineWidth=160,
        maximumShellInputLineBytes=max(map(len, sudo.splitlines())),
        serverExecuted=False, clipboardChanged=False, formalDelivery=False)
    (HERE / 'command-metadata.json').write_text(json.dumps(metadata, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(metadata, sort_keys=True))


if __name__ == '__main__':
    main()
