"""Generated fixed-host purchase runner. The user-facing command pins this file."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path, PurePosixPath
import re
import socket
import stat
import sys
import time

SOURCE_COMMIT = None
SOURCES = None
FROZEN = None
SOURCE_MANIFEST = None
SOURCE_SHA = 'e1d172f4d0064e7468474736eb252d4fecefee3f32119b4f405a8bd69cc53d4a'
BASE = Path('/srv/ido-mobile-candidate-v1')


def require(ok,code='PURCHASE_PACKAGE_REFUSED'):
    if ok is not True:raise ValueError(code)


def sha(raw):return hashlib.sha256(raw).hexdigest()


def directory(path):
    info=path.lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid==0 and not info.st_mode&0o022)


def payload():
    require(re.fullmatch('[a-f0-9]{40}',SOURCE_COMMIT) is not None)
    require(sha(SOURCE_MANIFEST.encode())==SOURCE_SHA)
    manifest=json.loads(SOURCE_MANIFEST)
    expected={name.removeprefix('ops/designer-orders/'):pin for name,pin in manifest['files'].items()
              if name.startswith('ops/designer-orders/')}
    require(len(expected)==12 and set(FROZEN)==set(expected))
    result={'frozen/purchase-source-manifest.json':SOURCE_MANIFEST.encode()}
    for name,raw in FROZEN.items():
        data=raw.encode();require(expected[name]['sha256']==sha(data) and expected[name]['bytes']==len(data))
        result['frozen/maintenance/'+name]=data
    for name,item in SOURCES.items():
        require(name.startswith('ops/') and name.endswith('.py'))
        raw=item['source'].encode();require(sha(raw)==item['sha256'])
        compile(raw,name,'exec');result['host/'+name]=raw
    for name in result:
        path=PurePosixPath(name)
        require(not path.is_absolute() and path.as_posix()==name and '..' not in path.parts
                and '\\' not in name and ':' not in name)
    return result


def read_file(path,raw):
    flags=os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC
    fd=os.open(path,flags)
    try:
        before=os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_uid==0 and before.st_nlink==1
                and stat.S_IMODE(before.st_mode)==0o444 and before.st_size==len(raw))
        with os.fdopen(fd,'rb',closefd=False) as stream:actual=stream.read(len(raw)+1)
        identity=lambda m:(m.st_dev,m.st_ino,m.st_mode,m.st_uid,m.st_gid,m.st_nlink,m.st_size,m.st_mtime_ns,m.st_ctime_ns)
        require(actual==raw and identity(before)==identity(os.fstat(fd))==identity(path.lstat()))
    finally:os.close(fd)


def stage():
    files=payload();root=BASE/('purchase-controller-'+SOURCE_COMMIT[:12])
    for parent in (BASE,*BASE.parents):directory(parent)
    if not root.exists():root.mkdir(mode=0o755)
    directory(root)
    for name,raw in files.items():
        target=root/name
        for folder in reversed(target.parent.relative_to(root).parents):
            if folder==Path('.'):continue
            path=root/folder
            if not path.exists():path.mkdir(mode=0o755)
            directory(path)
        if not target.parent.exists():target.parent.mkdir(mode=0o755)
        directory(target.parent)
        if not target.exists() and not target.is_symlink():
            fd=os.open(target,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,0o444)
            with os.fdopen(fd,'wb') as stream:
                stream.write(raw);stream.flush();os.fsync(stream.fileno());os.fchmod(stream.fileno(),0o444)
        read_file(target,raw)
    def verify():
        for parent in (root,*root.parents):directory(parent)
        for path in root.rglob('*'):
            require(not path.is_symlink())
            if path.is_dir():directory(path)
            else:require(path.relative_to(root).as_posix() in files)
        for name,raw in files.items():read_file(root/name,raw)
        return True
    verify()
    # Persist public code before any service or database operation can start.
    for folder in [root,*[p for p in root.rglob('*') if p.is_dir()],BASE]:
        fd=os.open(folder,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW|os.O_CLOEXEC)
        try:os.fsync(fd)
        finally:os.close(fd)
    return root,verify


def run():
    report=dict(status='purchase-execution-incomplete',stage='host',sourceCommit=SOURCE_COMMIT,
                mobileBuilds=0,imagesBuilt=0,businessFlowsTested=False,paymentTested=False)
    began=time.monotonic()
    def progress(stage):
        require(type(stage) is str and re.fullmatch('[a-z][a-z0-9-]{0,79}',stage) is not None)
        report['stage']=stage
        print(json.dumps(dict(status='purchase-execution-progress',stage=stage,
            elapsedSeconds=round(time.monotonic()-began))),flush=True)
    try:
        require(sys.platform=='linux' and os.geteuid()==0
                and socket.gethostname().split('.')[0]=='ido-staging-app-01','PURCHASE_WRONG_HOST')
        require(len(sys.argv)==2 and sys.argv[1] in ('apply','resume','recover-install','stop'),
                'PURCHASE_EXPLICIT_MODE_REQUIRED')
        mode=sys.argv[1];report['mode']=mode
        os.umask(0o022);sys.dont_write_bytecode=True
        progress('fixed-controller-and-frozen-maintenance')
        root,verify=stage()
        def load(name):
            verify();path=root/'host'/name
            spec=importlib.util.spec_from_file_location(path.stem,path)
            value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value)
            return value
        execution=load('ops/designer-orders/purchase-execution.py')
        backup=load('ops/management/backup-rehearsal.py')
        common=execution.I.L.load_common(execution.I.R.ROOT/'operations/deployment-common.py')
        progress('purchase-maintenance')
        result=execution.execute(common,verify,str(root/'frozen/maintenance'),backup,mode=mode,report=progress)
        report.update(result,stage='complete',controllerDirectory=str(root))
    except (Exception,KeyboardInterrupt) as error:
        code='PURCHASE_EXECUTION_INTERRUPTED' if isinstance(error,KeyboardInterrupt) else str(error)
        if not code or len(code)>100 or any(c not in 'ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789' for c in code):
            code='PURCHASE_EXECUTION_FAILED'
        report.update(status='purchase-execution-stopped',code=code,errorType=type(error).__name__,
                      liveStateVerified=False,automaticRetry=False)
        report['elapsedSeconds']=round(time.monotonic()-began)
        print(json.dumps(report,sort_keys=True),flush=True)
        return 130 if isinstance(error,KeyboardInterrupt) else 1
    report['elapsedSeconds']=round(time.monotonic()-began)
    print(json.dumps(report,sort_keys=True),flush=True);return 0


if __name__=='__main__':sys.exit(run())
