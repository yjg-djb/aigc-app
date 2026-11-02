"""One manually started build job. Holds and checks uploaded bytes before extraction."""
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import socket
import stat
import subprocess
import tarfile

ARCHIVE = None
ARCHIVE_SHA = None
ARCHIVE_BYTES = None
UNIT = None
INPUTS_SHA = None


def need(ok, code):
    if not ok:
        raise SystemExit('ERASURE_LAUNCH_' + code)


def members(packed):
    output = {}
    with tarfile.open(fileobj=io.BytesIO(packed),mode='r:gz') as archive:
        total = 0
        for item in archive:
            path = PurePosixPath(item.name)
            total += item.size
            need(len(output)<256 and item.isfile() and 0<=item.size<=8000000 and total<=32000000,'ARCHIVE_LIMIT')
            need(not path.is_absolute() and path.as_posix()==item.name and '..' not in path.parts
                 and '\\' not in item.name and ':' not in item.name and item.name not in output,'ARCHIVE_PATH')
            need(item.name=='build.py' or item.name.startswith('context/'),'ARCHIVE_SCOPE')
            data=archive.extractfile(item).read(item.size+1)
            need(len(data)==item.size,'ARCHIVE_TRUNCATED')
            output[item.name]=data
    need('build.py' in output and 'context/inputs.json' in output,'ARCHIVE_MISSING')
    # Validate all paths and file/prefix collisions before writing anything.
    need(not any(str(parent) in output for name in output for parent in PurePosixPath(name).parents),'ARCHIVE_COLLISION')
    return output


def main():
    need(os.geteuid()==0 and socket.gethostname().split('.')[0]=='ido-staging-app-01','HOST')
    fd=os.open(ARCHIVE,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
    with os.fdopen(fd,'rb') as stream:
        before=os.fstat(stream.fileno())
        need(stat.S_ISREG(before.st_mode) and before.st_nlink==1 and before.st_size==ARCHIVE_BYTES,'UPLOAD_FILE')
        packed=stream.read(ARCHIVE_BYTES+1)
    need(len(packed)==ARCHIVE_BYTES and hashlib.sha256(packed).hexdigest()==ARCHIVE_SHA,'UPLOAD_CHANGED')
    files=members(packed)
    need(hashlib.sha256(files['context/inputs.json']).hexdigest()==INPUTS_SHA,'INPUTS_CHANGED')
    os.umask(0o077)
    folder=Path('/var/tmp')/UNIT
    need(not folder.exists() and not folder.is_symlink(),'JOB_ALREADY_EXISTS_CHECK_STATUS')
    folder.mkdir(mode=0o700)
    for name,raw in files.items():
        path=folder/name;path.parent.mkdir(parents=True,mode=0o700,exist_ok=True)
        fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,0o400)
        with os.fdopen(fd,'wb') as out:
            out.write(raw);out.flush();os.fsync(out.fileno())
    log=folder/'progress.log'
    fd=os.open(log,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,0o600);os.close(fd)
    command=['/usr/bin/systemd-run','--unit='+UNIT,'--property=Type=exec','--property=Restart=no',
        '--property=RuntimeMaxSec=1200','--property=TimeoutStopSec=20','--property=KillMode=control-group',
        '--property=UMask=0077','--property=StandardInput=null','--property=StandardOutput=append:'+str(log),
        '--property=StandardError=append:'+str(log),'/usr/bin/python3','-I','-B','-u',str(folder/'build.py'),
        str(folder/'context'),INPUTS_SHA,str(folder/'receipt.json')]
    try:
        result=subprocess.run(command,capture_output=True,timeout=20)
        need(result.returncode==0,'START_UNCONFIRMED_CHECK_STATUS')
    except subprocess.TimeoutExpired:
        raise SystemExit('ERASURE_LAUNCH_START_UNCONFIRMED_CHECK_STATUS') from None
    print(json.dumps({'status':'account-erasure-image-build-launched','unit':UNIT,'log':str(log),
                      'servicesChanged':False,'databaseWrites':0,'workerStarted':False}))


if __name__=='__main__':
    main()
