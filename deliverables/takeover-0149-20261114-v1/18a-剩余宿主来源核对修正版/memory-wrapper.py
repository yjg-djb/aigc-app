import base64,gzip,hashlib,io,json,os,runpy,socket,sys
fd = output = null = None
def emit_failure(code):
    value = {"format":"ido-launch0149-remaining-host-v1","status":"remaining-host-refused","phase":"wrapper","code":code,"buildReady":False,"deploymentReady":False,"servicesChanged":False,"databaseWrites":0}
    pending = memoryview((json.dumps(value,sort_keys=True)+"\n").encode())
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
        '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',
        validate=True)
    if len(compressed) > 200000:
        emit_failure('DETAIL_SOURCE_LIMIT')
    with gzip.GzipFile(fileobj=io.BytesIO(compressed)) as stream:
        payload = stream.read(14916)
    if len(payload) != 14915 or hashlib.sha256(payload).hexdigest() != '86bf333da7587b8fa0603b96f88562c45e58c03ae301f704343071c620167f71':
        emit_failure('DETAIL_SOURCE_DIGEST_MISMATCH')
    fd = os.memfd_create('ido0149-remaining-host',os.MFD_CLOEXEC | os.MFD_ALLOW_SEALING)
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
    runpy.run_path(sys.argv[0],run_name='__main__',init_globals={'_DETAIL_OUTPUT_FD':output})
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
