"""Materialize only this job's role credentials into protected tmpfs paths before container startup."""
import fcntl
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import stat
import sys

from successor_contract import BASE, CHANNELS, DB, JOB, LOGIN, ROLE_UID
from verify_scope_layout import validate

CREDS=Path("/run/credentials/ido-0149-scope-inputs.service")
PARENT=Path(BASE).parent


def require(ok):
    if not ok:raise RuntimeError("SUCCESSOR_CREDENTIAL_METADATA_OR_CONTRACT_INVALID")


def safe_dir(path, mode=None):
    for current in (path,*path.parents):
        m=current.lstat()
        require(stat.S_ISDIR(m.st_mode) and m.st_uid==0 and not(m.st_mode&0o022))
    if mode is not None:require(stat.S_IMODE(path.stat().st_mode)==mode)


def load(name):
    safe_dir(CREDS)
    flags=os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC
    with os.fdopen(os.open(CREDS/name,flags),"rb") as f:
        before=os.fstat(f.fileno())
        require(stat.S_ISREG(before.st_mode) and before.st_nlink==1 and before.st_uid==0
                and stat.S_IMODE(before.st_mode) in (0o400,0o600) and 0<before.st_size<=4096)
        raw=f.read(4097)
        after=os.fstat(f.fileno())
        require((before.st_ino,before.st_size,before.st_mtime_ns)==(after.st_ino,after.st_size,after.st_mtime_ns))
    return raw.removesuffix(b"\n")


def materialize():
    require(sys.platform=="linux" and os.getuid()==0)
    safe_dir(PARENT,0o700)
    input_names={"db-"+r for r in LOGIN}|{"token-"+k for k in CHANNELS if k!="management-web"}
    safe_dir(CREDS);require({p.name for p in CREDS.iterdir()}==input_names)
    materials={};passwords=set()
    for role,login in LOGIN.items():
        raw=load("db-"+role)
        pattern=rb"postgresql://"+login.encode()+rb":([a-f0-9]{64})@app-db:5432/"+DB.encode()
        match=re.fullmatch(pattern,raw);require(match and match.group(1) not in passwords)
        passwords.add(match.group(1));materials["login/"+role]=raw
    tokens=set()
    for ch in CHANNELS:
        if ch=="management-web":continue
        raw=load("token-"+ch)
        require(re.fullmatch(rb"[A-Za-z0-9_-]{43,86}",raw) and raw not in tokens and raw not in passwords)
        tokens.add(raw);materials["tokens/"+ch]=raw
    with _directory_lock(PARENT):
        root=Path(BASE)
        if root.exists():
            validate(root)
            require(all(hmac.compare_digest((root/name).read_bytes(),expected) for name,expected in materials.items()))
            return {"status":"verified-existing","roles":len(LOGIN),"channels":len(CHANNELS)}
        pending=PARENT/(".prepare-"+secrets.token_hex(16))
        pending.mkdir(mode=0o700)
        made=[]
        try:
            for sub in ("login","tokens","channels"):
                d=pending/sub;d.mkdir(mode=0o700);made.append(d)
            for channel in CHANNELS:
                d=pending/"channels"/channel;d.mkdir(mode=0o750);os.chown(d,1000,1000);os.chmod(d,0o750);made.append(d)
            for name,secret in materials.items():
                f=pending/name
                uid=ROLE_UID[name.split('/',1)[1]] if name.startswith('login/') else 1000
                with f.open("xb") as stream:
                    made.append(f);os.fchmod(stream.fileno(),0o400);stream.write(secret)
                    stream.flush();os.fchown(stream.fileno(),uid,uid)
            pending.rename(root)
        finally:
            if pending.exists():
                for new in reversed(made):
                    if new.is_dir():new.rmdir()
                    else:new.unlink()
                pending.rmdir()
        validate(root)
        return {"status":"materialized","roles":len(LOGIN),"channels":len(CHANNELS)}


class _directory_lock:
    def __init__(self,path):self.path=path
    def __enter__(self):
        self.handle=os.open(self.path,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW|os.O_CLOEXEC)
        fcntl.flock(self.handle,fcntl.LOCK_EX)
    def __exit__(self,*unused):os.close(self.handle)

if __name__=="__main__":
    try: print(json.dumps(materialize()))
    except Exception:
        print("SUCCESSOR_CREDENTIAL_PREPARATION_FAILED",file=sys.stderr)
        sys.exit(1)

