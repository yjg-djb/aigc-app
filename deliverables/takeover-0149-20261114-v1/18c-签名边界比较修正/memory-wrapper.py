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
        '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'
        'ydZBdQAA',
        validate=True)
    if len(compressed) > 200000:
        emit_failure('DETAIL_SOURCE_LIMIT')
    with gzip.GzipFile(fileobj=io.BytesIO(compressed)) as stream:
        payload = stream.read(30018)
    if len(payload) != 30017 or hashlib.sha256(payload).hexdigest() != '909d4e8c730184ffed3fc56917b56b935ea69788e504a9d9001fc26417ed547e':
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
