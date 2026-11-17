"""Independent runtime lstat/content oracle. Fixed exclusions, JSONL metadata only."""
import hashlib
import json
import os
import stat

EXCLUDED={'/proc','/sys','/dev','/etc/hosts','/etc/hostname','/etc/resolv.conf','/.dockerenv'}
seen=0
path_bytes=0

def walk(directory):
    global seen,path_bytes
    for entry in sorted(os.scandir(directory),key=lambda item:item.name):
        p=entry.path
        if p in EXCLUDED:continue
        before=os.lstat(p)
        kind='directory' if stat.S_ISDIR(before.st_mode) else 'file' if stat.S_ISREG(before.st_mode) else 'symlink' if stat.S_ISLNK(before.st_mode) else 'special'
        if kind=='special':raise RuntimeError('ORACLE_SPECIAL_UNSUPPORTED')
        seen+=1;path_bytes+=len(p.encode())
        if seen>250000 or path_bytes>128*1024**2:raise RuntimeError('ORACLE_LIMIT')
        attrs=os.listxattr(p,follow_symlinks=False)
        if attrs:raise RuntimeError('ORACLE_XATTR_PRESENT')
        row=dict(path=p[1:],kind=kind,mode=stat.S_IMODE(before.st_mode),uid=before.st_uid,gid=before.st_gid,mtimeNs=str(before.st_mtime_ns))
        if kind=='file':
            digest=hashlib.sha256()
            fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW)
            try:
                opened=os.fstat(fd)
                if (opened.st_ino,opened.st_dev)!=(before.st_ino,before.st_dev):raise RuntimeError('ORACLE_RACE')
                while True:
                    b=os.read(fd,65536)
                    if not b:break
                    digest.update(b)
            finally:os.close(fd)
            row.update(bytes=before.st_size,sha256=digest.hexdigest(),device=before.st_dev,inode=before.st_ino,nlink=before.st_nlink)
        elif kind=='symlink':row['target']=os.readlink(p)
        after=os.lstat(p)
        fields=('st_dev','st_ino','st_mode','st_uid','st_gid','st_size','st_nlink','st_mtime_ns','st_ctime_ns')
        if any(getattr(before,k)!=getattr(after,k) for k in fields):raise RuntimeError('ORACLE_RACE')
        print(json.dumps(row,sort_keys=True,separators=(',',':')),flush=True)
        if kind=='directory':walk(p)

walk('/')
