"""Deterministic release bundle and bounded encrypted recovery transport."""
import hashlib,io,json,os,re,stat,uuid,zipfile
from pathlib import Path

MAX=300*1024*1024
MATERIALS={'receipt.json','backup-envelope.json','journal-envelope.json','app.binding.json','app.dump.aesgcm','identity.binding.json','identity.dump.aesgcm'}
def require(ok,code):
    if ok is not True:raise ValueError('EXECUTION_'+code)
def canonical(value):return json.dumps(value,sort_keys=True,separators=(',',':'),allow_nan=False).encode()+b'\n'
def sha(raw):return hashlib.sha256(raw).hexdigest()
def pin(raw):return dict(bytes=len(raw),sha256=sha(raw))
def name(value):return type(value) is str and re.fullmatch(r'[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*',value) is not None and all(x not in ('.','..') for x in value.split('/'))
def read(path,limit,*,owner=None,mode=None):
    path=Path(path);require(path.is_absolute() and '..' not in path.parts,'PATH')
    for p in (*reversed(path.parents),path):
        s=p.lstat();require(not stat.S_ISLNK(s.st_mode) and not (getattr(s,'st_file_attributes',0)&0x400),'LINK')
        if owner is not None:
            require(s.st_uid in (0,owner) and not s.st_mode&0o022,'PATH_OWNER')
    fd=os.open(path,os.O_RDONLY|getattr(os,'O_NOFOLLOW',0)|getattr(os,'O_NONBLOCK',0)|getattr(os,'O_BINARY',0))
    try:
        s=os.fstat(fd);require(stat.S_ISREG(s.st_mode) and s.st_nlink==1 and 0<s.st_size<=limit,'FILE')
        if owner is not None:require(s.st_uid==owner and (mode is None or stat.S_IMODE(s.st_mode)==mode),'FILE_OWNER')
        with os.fdopen(fd,'rb',closefd=False) as stream:raw=stream.read(limit+1)
        identity=lambda x:(x.st_dev,x.st_ino,x.st_mode,x.st_uid,x.st_gid,x.st_nlink,x.st_size,x.st_mtime_ns)
        end=os.fstat(fd);named=path.lstat()
        # Windows fstat reports ctime differently from lstat on this runtime;
        # compare ctime within the same API and retain inode/size/mtime/path.
        require(len(raw)==s.st_size and identity(s)==identity(end)==identity(named) and s.st_ctime_ns==end.st_ctime_ns
            and (os.name=='nt' or s.st_ctime_ns==named.st_ctime_ns),'READ_CHANGED');return raw
    finally:os.close(fd)
def write(path,raw,mode=0o400):
    fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|getattr(os,'O_NOFOLLOW',0)|getattr(os,'O_BINARY',0),mode)
    try:
        with os.fdopen(fd,'wb',closefd=False) as stream:stream.write(raw);stream.flush();os.fsync(fd)
    finally:os.close(fd)
    if os.name!='nt':
        fd=os.open(Path(path).parent,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
        try:os.fsync(fd)
        finally:os.close(fd)
def archive(files):
    require(type(files) is dict and 0<len(files)<=200 and sum(map(len,files.values()))<=MAX,'ARCHIVE_SIZE')
    out=io.BytesIO()
    with zipfile.ZipFile(out,'w',compression=zipfile.ZIP_STORED) as z:
        for n,b in sorted(files.items()):
            require(name(n) and type(b) is bytes,'ARCHIVE_MEMBER');i=zipfile.ZipInfo(n,(2026,11,16,0,0,0));i.external_attr=(stat.S_IFREG|0o444)<<16;z.writestr(i,b)
    raw=out.getvalue();require(len(raw)<=MAX,'ARCHIVE_SIZE');return raw
def unpack(raw,expected=None):
    require(type(raw) is bytes and 0<len(raw)<=MAX,'ARCHIVE_SIZE')
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        rows=z.infolist();names=[r.filename for r in rows]
        require(0<len(rows)<=200 and len(set(names))==len(names) and all(name(n) for n in names),'ARCHIVE_MEMBERS')
        if expected is not None:require(set(names)==set(expected),'ARCHIVE_MEMBERS')
        require(sum(r.file_size for r in rows)<=MAX and all(r.compress_type==zipfile.ZIP_STORED and not r.flag_bits&1 and stat.S_IFMT(r.external_attr>>16) in (0,stat.S_IFREG) for r in rows),'ARCHIVE_FORMAT')
        return {r.filename:z.read(r) for r in rows}
def verify_bundle(root,digest,*,linux=False):
    require(re.fullmatch('[a-f0-9]{64}',digest) is not None,'BUNDLE_DIGEST');root=Path(root)
    raw=read(root/'manifest.json',131072,owner=0 if linux else None);require(sha(raw)==digest,'BUNDLE_MANIFEST')
    manifest=json.loads(raw);require(canonical(manifest)==raw and set(manifest)=={'format','sourceCommit','files'} and manifest['format']=='ido-launch0149-execution-bundle-v1','BUNDLE_FORMAT')
    require(type(manifest['files']) is dict and 50<=len(manifest['files'])<=150,'BUNDLE_MEMBERS')
    files={}
    for n,p in manifest['files'].items():
        require(name(n) and type(p['bytes']) is int and 0<p['bytes']<=MAX,'BUNDLE_MEMBER')
        b=read(root/n,p['bytes'],owner=0 if linux else None);require(pin(b)==p,'BUNDLE_SOURCE');files[n]=b
    require(sum(map(len,files.values()))<=MAX,'BUNDLE_SIZE')
    seen=set()
    for directory,folders,members in os.walk(root,followlinks=False):
        for folder in folders:require(not (Path(directory)/folder).is_symlink(),'BUNDLE_DIRECTORY_LINK')
        for member in members:seen.add((Path(directory)/member).relative_to(root).as_posix())
    require(seen==set(files)|{'manifest.json'},'BUNDLE_TREE');return manifest,files
def recovery_packet(operation,capsule,request):
    require(str(uuid.UUID(operation))==operation and request['operationId']==operation,'RECOVERY_OPERATION')
    require(re.fullmatch('[a-f0-9]{64}',capsule) is not None,'RECOVERY_CAPSULE')
    files=dict(request['files'],**{'receipt.json':request['receipt'],'backup-envelope.json':request['backupEnvelope'],'journal-envelope.json':request['journalEnvelope']})
    require(set(files)==MATERIALS,'RECOVERY_MATERIALS')
    record=dict(format='ido-launch0149-recovery-transfer-v1',operationId=operation,capsuleSha256=capsule,files={n:pin(b) for n,b in files.items()})
    return archive(dict(files,**{'request.json':canonical(record)}))
def parse_recovery(raw,operation,capsule):
    require(str(uuid.UUID(operation))==operation and re.fullmatch('[a-f0-9]{64}',capsule) is not None,'RECOVERY_SCOPE')
    files=unpack(raw,MATERIALS|{'request.json'});encoded=files.pop('request.json');record=json.loads(encoded)
    require(canonical(record)==encoded,'RECOVERY_ENCODING')
    require(record==dict(format='ido-launch0149-recovery-transfer-v1',operationId=operation,capsuleSha256=capsule,files={n:pin(b) for n,b in files.items()}),'RECOVERY_BINDING')
    return files
