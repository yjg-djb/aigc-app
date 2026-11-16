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
        payload = stream.read(28893)
    if len(payload) != 28892 or hashlib.sha256(payload).hexdigest() != '2f7e25494d7c0d80236587b5e053b6c5ff79ecb121a1be4a83bb388aa44b144f':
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
