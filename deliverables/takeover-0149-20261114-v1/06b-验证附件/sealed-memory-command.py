"""Fixed-host sealed-memory command builder, derived from reviewed 06a wrapper."""
import base64
import gzip
import hashlib

DELIMITER = "IDO_0149_LIFECYCLE_DETAIL_MEMORY_20261114"

def sha(raw):
    return hashlib.sha256(raw).hexdigest()

def packed(raw):
    compressed = bytearray(gzip.compress(raw, mtime=0))
    compressed[9] = 255
    return base64.b64encode(compressed).decode('ascii')

def memory_wrapper(raw):
    payload = packed(raw)
    payload_lines = '\n'.join('        ' + repr(payload[index:index+160]) for index in range(0, len(payload), 160))
    return f'''import base64,gzip,hashlib,io,json,os,runpy,socket,sys
fd = output = null = None
def emit_failure(code):
    value = {{"format":"ido-launch0149-lifecycle-detail-v1","status":"lifecycle-detail-refused","phase":"wrapper","code":code,"buildReady":False,"deploymentReady":False,"servicesChanged":False,"databaseWrites":0}}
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
        emit_failure('DETAIL_ARGUMENTS')
    if sys.platform != 'linux' or not hasattr(os,'memfd_create'):
        emit_failure('DETAIL_LINUX_MEMFD_REQUIRED')
    if os.geteuid() != 0 or os.getegid() != 0 or socket.gethostname().split('.')[0] != 'ido-staging-app-01':
        emit_failure('DETAIL_WRONG_HOST')
    import fcntl
    compressed = base64.b64decode(
{payload_lines},
        validate=True)
    if len(compressed) > 200000:
        emit_failure('DETAIL_SOURCE_LIMIT')
    with gzip.GzipFile(fileobj=io.BytesIO(compressed)) as stream:
        payload = stream.read({len(raw)+1})
    if len(payload) != {len(raw)} or hashlib.sha256(payload).hexdigest() != '{sha(raw)}':
        emit_failure('DETAIL_SOURCE_DIGEST_MISMATCH')
    fd = os.memfd_create('ido0149-lifecycle-detail',os.MFD_CLOEXEC | os.MFD_ALLOW_SEALING)
    pending = memoryview(payload)
    while pending:
        size = os.write(fd,pending)
        if size <= 0: emit_failure('DETAIL_MEMORY_WRITE_FAILED')
        pending = pending[size:]
    seals = fcntl.F_SEAL_WRITE | fcntl.F_SEAL_GROW | fcntl.F_SEAL_SHRINK | fcntl.F_SEAL_SEAL
    fcntl.fcntl(fd,fcntl.F_ADD_SEALS,seals)
    if fcntl.fcntl(fd,fcntl.F_GET_SEALS) != seals:
        emit_failure('DETAIL_MEMORY_SEAL_FAILED')
    os.lseek(fd,0,os.SEEK_SET)
    sys.argv = ['/proc/self/fd/' + str(fd),'collect']
    runpy.run_path(sys.argv[0],run_name='__main__',init_globals={{'_DETAIL_OUTPUT_FD':output}})
except SystemExit as error:
    if type(error.code) is int and error.code in (0,1,2):
        raise
    emit_failure('DETAIL_UNEXPECTED_EXIT')
except BaseException:
    emit_failure('DETAIL_MEMORY_RUN_FAILED')
finally:
    for handle in (fd,null,output):
        if handle is not None:
            os.close(handle)
'''

def command(raw, sudo=False):
    return ('sudo ' if sudo else '') + "python3 -I -B - collect <<'" + DELIMITER + "'\n" + memory_wrapper(raw) + DELIMITER + '\n'
