"""Pinned root-only lifecycle entry; package builder/host authorization are external.

Accepts only a root-owned capsule hash embedded in the installed unit. There is
no install, migrate, open-admission, restart or resume command in this entry.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import sys


def require(ok,code):
    if ok is not True:raise ValueError(code)


def canonical(value):return json.dumps(value,sort_keys=True,separators=(',',':'),allow_nan=False).encode('ascii')


def read(path,mode,limit):
    require(path.is_absolute() and '..' not in path.parts,'GUARDIAN_ENTRY_PATH')
    for directory in (path.parent,*path.parent.parents):
        s=directory.lstat();require(stat.S_ISDIR(s.st_mode) and s.st_uid==s.st_gid==0 and not s.st_mode&0o022,'GUARDIAN_ENTRY_PARENT')
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
    try:
        s=os.fstat(fd);identity=lambda v:(v.st_dev,v.st_ino,v.st_uid,v.st_gid,v.st_mode,v.st_nlink,v.st_size,v.st_mtime_ns,v.st_ctime_ns)
        require(stat.S_ISREG(s.st_mode) and s.st_uid==s.st_gid==0 and s.st_nlink==1
            and stat.S_IMODE(s.st_mode)==mode and 0<s.st_size<=limit,'GUARDIAN_ENTRY_FILE')
        raw=os.read(fd,limit+1)
        require(len(raw)==s.st_size and identity(s)==identity(os.fstat(fd))==identity(path.lstat()),'GUARDIAN_ENTRY_CHANGED')
        return raw
    finally:os.close(fd)


class Package:
    def __init__(self,path,digest):
        self.path=path;self.digest=digest;self.raw=read(path,0o400,131072)
        require(hashlib.sha256(self.raw).hexdigest()==digest,'GUARDIAN_ENTRY_CAPSULE_HASH')
        self.value=json.loads(self.raw);require(canonical(self.value)==self.raw,'GUARDIAN_ENTRY_ENCODING')
        require(set(self.value)=={'format','config','sources'} and self.value['format']=='ido-launch0149-guardian-package-v1','GUARDIAN_ENTRY_SCHEMA')
        require(type(self.value['sources']) is dict and 5<=len(self.value['sources'])<=16,'GUARDIAN_ENTRY_SOURCES')
        self.sources={}
        for name,pin in self.value['sources'].items():
            require(re.fullmatch(r'[a-z][a-z0-9_-]+\.py',name) is not None,'GUARDIAN_ENTRY_SOURCE_NAME')
            raw=read(path.parent/name,0o444,131072)
            require(pin==dict(bytes=len(raw),sha256=hashlib.sha256(raw).hexdigest()),'GUARDIAN_ENTRY_SOURCE_PIN')
            compile(raw,name,'exec');self.sources[name]=raw
        require(Path(__file__)==path.parent/'runtime_guardian_entry.py'
            and 'runtime_guardian_entry.py' in self.sources and 'runtime_guardian_adapter.py' in self.sources,'GUARDIAN_ENTRY_SELF_PIN')
        self.recheck()
    def recheck(self):
        require(read(self.path,0o400,131072)==self.raw,'GUARDIAN_ENTRY_CAPSULE_CHANGED')
        require(set(os.listdir(self.path.parent))==set(self.sources)|{self.path.name},'GUARDIAN_ENTRY_PACKAGE_MEMBERS')
        for name,raw in self.sources.items():require(read(self.path.parent/name,0o444,131072)==raw,'GUARDIAN_ENTRY_SOURCE_CHANGED')


def main():
    require(sys.platform=='linux' and os.geteuid()==0,'GUARDIAN_ENTRY_ROOT_REQUIRED')
    require(len(sys.argv)==4 and sys.argv[1] in ('serve','stop') and re.fullmatch('[a-f0-9]{64}',sys.argv[3]) is not None,'GUARDIAN_ENTRY_ARGUMENTS')
    package=Package(Path(sys.argv[2]),sys.argv[3]);config=package.value['config']
    require(config['ownerUnit']!=config['guardianUnit']
        and type(config['stopTimeoutSeconds']) is int and 1<=config['stopTimeoutSeconds']<=300
        and type(config['handoffTimeoutSeconds']) is int and 1<=config['handoffTimeoutSeconds']<=14400,'GUARDIAN_ENTRY_CONFIG')
    sys.path.insert(0,str(package.path.parent))
    import runtime_guardian as G
    G.A.MAIN=config['ownerUnit'];G.A.SERVICE_USER=config['ownerUser']
    if sys.argv[1]=='serve':
        import runtime_guardian_adapter as adapter
        value=G.serve(config,package,adapter)
    else:value=G.stop(config,package)
    print(json.dumps(value,sort_keys=True),flush=True)
    return 0 if value['status'] in ('guardian-stopping','closed-revoked-owner-unit-stopped') else 1


if __name__=='__main__':
    try:raise SystemExit(main())
    except Exception as error:
        message=str(error);code=message if re.fullmatch('[A-Z0-9_]{1,100}',message) else type(error).__name__
        print(json.dumps(dict(status='guardian-entry-refused',code=code,deploymentReady=False)),flush=True)
        raise SystemExit(1)
