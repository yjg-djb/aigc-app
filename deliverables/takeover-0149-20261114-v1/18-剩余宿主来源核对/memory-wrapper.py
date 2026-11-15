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
        payload = stream.read(12367)
    if len(payload) != 12366 or hashlib.sha256(payload).hexdigest() != '03b37898ad5ee0497984942c488a89aca858924fa031dd592bee329b239e8fc8':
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
