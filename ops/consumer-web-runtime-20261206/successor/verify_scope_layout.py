"""Verify owner/mode of the fixed 0149 mount sources. No credential or socket contents are opened."""
import os
import stat
from pathlib import Path
from successor_contract import BASE,CHANNELS,START,WEB,ROLE_UID

def validate(root=Path(BASE)):
    if os.name!="posix" or os.getuid()!=0 or str(root)!=BASE:raise ValueError("SUCCESSOR_LAYOUT_HOST_REQUIRED")
    parent=root
    for row in (root,*root.parents):
        meta=row.lstat()
        if not stat.S_ISDIR(meta.st_mode) or meta.st_uid!=0 or meta.st_mode&0o022:raise ValueError("SUCCESSOR_LAYOUT_PARENT_UNSAFE")
    def directory(path,uid,mode):
        m=path.lstat()
        if not (stat.S_ISDIR(m.st_mode) and m.st_uid==uid and m.st_gid==uid and stat.S_IMODE(m.st_mode)==mode):
            raise ValueError("SUCCESSOR_LAYOUT_DIRECTORY_INVALID")
    def private_file(path,uid):
        m=path.lstat()
        if not (stat.S_ISREG(m.st_mode) and m.st_nlink==1 and m.st_uid==m.st_gid==uid and stat.S_IMODE(m.st_mode)==0o400 and 0<m.st_size<=4096):
            raise ValueError("SUCCESSOR_LAYOUT_SECRET_METADATA_INVALID")
    directory(root,0,0o700)
    if {p.name for p in root.iterdir()}!={"login","tokens","channels"}:raise ValueError("SUCCESSOR_LAYOUT_UNEXPECTED_MEMBERS")
    for k in ("login","tokens","channels"):directory(root/k,0,0o700)
    scopes={"login":set(START),"tokens":set(CHANNELS)-{"management-web"},"channels":set(CHANNELS)}
    for kind,expected in scopes.items():
        paths={p.name:p for p in (root/kind).iterdir()}
        if set(paths)!=expected:raise ValueError("SUCCESSOR_LAYOUT_UNEXPECTED_MEMBERS")
        for path in paths.values():
            if kind=="channels":
                directory(path,1000,0o750)
                members=list(path.iterdir())
                if members:
                    if len(members)!=1 or members[0].name!="service.sock":raise ValueError("SUCCESSOR_CHANNEL_CONTENT_INVALID")
                    st=members[0].lstat()
                    if not stat.S_ISSOCK(st.st_mode) or st.st_uid!=st.st_gid or st.st_uid!=1000 or stat.S_IMODE(st.st_mode)!=0o660:
                        raise ValueError("SUCCESSOR_CHANNEL_SOCKET_METADATA_INVALID")
            else: private_file(path,ROLE_UID[path.name] if kind=='login' else 1000)
    return {"rolesWithDedicatedDbFiles":len(START),"readOnlyTokenFiles":3,"privateSocketDirectories":4,"credentialContentRead":False}

if __name__=="__main__":
    import json
    print(json.dumps(validate()))

