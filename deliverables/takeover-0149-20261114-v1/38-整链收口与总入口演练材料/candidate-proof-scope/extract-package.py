ARCHIVE_SHA256='bea09ee4e6fa0b677c7a1a1fe55a787ad65ad3633daf0fa6495901edd76d0a8d'
MANIFEST_SHA256='adf1ddad17215a7304229131e77e6fd0c001fbbb3eaf2da41829ff9f0310f36d'
import hashlib,io,json,os,socket,stat,sys,zipfile
from pathlib import Path
DESTINATION=Path('/srv/ido-launch0149-execution-'+MANIFEST_SHA256)
def require(ok,code):
    if ok is not True:raise ValueError('EXTRACT_'+code)
def extract(path):
    with Path(path).open('rb') as source:raw=source.read(300*1024**2+1)
    require(len(raw)<=300*1024**2 and hashlib.sha256(raw).hexdigest()==ARCHIVE_SHA256,'ARCHIVE_DIGEST')
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        rows=z.infolist();names=[r.filename for r in rows]
        require(0<len(rows)<=200 and len(set(names))==len(names),'ARCHIVE_MEMBERS')
        require(all(not n.startswith('/') and '\\' not in n and ':' not in n and all(p not in ('','.','..') for p in n.split('/')) for n in names),'ARCHIVE_PATH')
        require(sum(r.file_size for r in rows)<=300*1024**2 and all(r.compress_type==zipfile.ZIP_STORED and stat.S_IFMT(r.external_attr>>16)==stat.S_IFREG for r in rows),'ARCHIVE_FORMAT')
        files={r.filename:z.read(r) for r in rows}
    manifest=files.pop('manifest.json');require(hashlib.sha256(manifest).hexdigest()==MANIFEST_SHA256,'MANIFEST_DIGEST')
    values=json.loads(manifest);require(set(values['files'])==set(files),'MANIFEST_MEMBERS')
    for n,b in files.items():require(values['files'][n]==dict(bytes=len(b),sha256=hashlib.sha256(b).hexdigest()),'SOURCE_DIGEST')
    for parent in DESTINATION.parents:
        s=parent.lstat();require(stat.S_ISDIR(s.st_mode) and s.st_uid==s.st_gid==0 and not s.st_mode&0o022,'PARENT')
    DESTINATION.mkdir(mode=0o755)
    for n,b in sorted(dict(files,**{'manifest.json':manifest}).items()):
        path=DESTINATION/n;path.parent.mkdir(mode=0o755,parents=True,exist_ok=True)
        fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o444)
        try:
            with os.fdopen(fd,'wb',closefd=False) as out:out.write(b);out.flush();os.fsync(fd)
        finally:os.close(fd)
    for folder,_,_ in os.walk(DESTINATION,topdown=False):
        fd=os.open(folder,os.O_DIRECTORY|os.O_RDONLY|os.O_NOFOLLOW)
        try:os.fsync(fd)
        finally:os.close(fd)
    fd=os.open(DESTINATION.parent,os.O_DIRECTORY|os.O_RDONLY|os.O_NOFOLLOW)
    try:os.fsync(fd)
    finally:os.close(fd)
    return dict(status='package-extracted-only',bundle=str(DESTINATION),manifestSha256=MANIFEST_SHA256,servicesChanged=False,deploymentReady=False)
if __name__=='__main__':
    require(sys.flags.isolated==1 and sys.platform=='linux' and os.getuid()==os.geteuid()==os.getgid()==os.getegid()==0 and socket.gethostname().split('.')[0]=='ido-staging-app-01','FIXED_ROOT_HOST')
    require(len(sys.argv)==2,'ARCHIVE_PATH_REQUIRED')
    print(json.dumps(extract(sys.argv[1]),sort_keys=True))
