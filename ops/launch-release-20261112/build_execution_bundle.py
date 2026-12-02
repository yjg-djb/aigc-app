"""Package already frozen sources/inputs; never build an APP or call a server."""
import argparse,ast,json,re
from pathlib import Path
import execution_bundle as E

EXTRA=('host_release_prepare.py','host_execution_entry.py','host_execution_controller.py','execution_bundle.py','windows_recovery_accept.py','isolated_read_intake.py','isolated_existing_install.py')

def extractor(archive_sha,manifest_sha):
    prefix='ARCHIVE_SHA256='+repr(archive_sha)+'\nMANIFEST_SHA256='+repr(manifest_sha)+'\n'
    return (prefix+'''import hashlib,io,json,os,socket,stat,sys,zipfile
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
        require(all(not n.startswith('/') and '\\\\' not in n and ':' not in n and all(p not in ('','.','..') for p in n.split('/')) for n in names),'ARCHIVE_PATH')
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
''').encode()
def build(ops,output,*,retained=None,stopped=None):
    E.require(not output.exists(),'OUTPUT_EXISTS');tree=ast.parse((ops/'host_release_prepare.py').read_bytes())
    values={n.targets[0].id:ast.literal_eval(n.value) for n in tree.body if isinstance(n,ast.Assign) and isinstance(n.targets[0],ast.Name) and n.targets[0].id in ('CODE_PINS','INPUT_PINS')}
    files={}
    for name,digest in values['CODE_PINS'].items():
        raw=(ops/name).read_bytes();E.require(E.sha(raw)==digest,'BUILD_SOURCE_PIN');files[name]=raw
    for name,pin in values['INPUT_PINS'].items():
        raw=(ops/name).read_bytes();E.require(E.pin(raw)==pin,'BUILD_INPUT_PIN');files[name]=raw
    for name in EXTRA:
        if name not in files:
            raw=(ops/name).read_bytes()
            # This intake predates the per-file LF rules. The release uses its Git source bytes.
            files[name]=raw.replace(b'\r\n',b'\n') if name=='isolated_read_intake.py' else raw
    if retained is not None:
        from retained_0148 import BINDING, binding
        binding(retained)
        files[BINDING] = retained
        files['retained_0148.py'] = (ops/'retained_0148.py').read_bytes()
    if stopped is not None:
        import stopped_predecessor as S
        E.require(retained is not None, 'STOPPED_PREDECESSOR_CHAIN')
        current = S.binding(stopped)
        from retained_0148 import Handoff, DEPLOYMENT
        earlier = Handoff(retained)
        E.require(current['executionId'] == DEPLOYMENT and
                  current['operationId'] not in {item.operation for item in earlier.history},
                  'STOPPED_PREDECESSOR_IDENTITY')
        files[S.BINDING] = stopped
        files['stopped_predecessor.py'] = (ops/'stopped_predecessor.py').read_bytes()
    for name,raw in files.items():
        if name.endswith('.py'):compile(raw,name,'exec')
    # Use the immutable declared release source, independently checked by prepare.
    source_tree=ast.parse(files['release_prepare.py'])
    commit=ast.literal_eval(next(n.value for n in source_tree.body if isinstance(n,ast.Assign) and isinstance(n.targets[0],ast.Name) and n.targets[0].id=='SOURCE'))
    E.require(re.fullmatch('[a-f0-9]{40}',commit) is not None,'BUILD_COMMIT')
    manifest=E.canonical(dict(format='ido-launch0149-execution-bundle-v1',sourceCommit=commit,files={n:E.pin(b) for n,b in sorted(files.items())}))
    raw=E.archive(dict(files,**{'manifest.json':manifest}));output.mkdir()
    for n,b in dict(files,**{'manifest.json':manifest}).items():
        path=output/'bundle'/n;path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(b)
    (output/'ido-0149-execution.zip').write_bytes(raw)
    installer=extractor(E.sha(raw),E.sha(manifest));compile(installer,'extract-package.py','exec')
    (output/'extract-package.py').write_bytes(installer)
    result=dict(format='ido-launch0149-execution-artifact-v1',status='packaged-for-rehearsal',manifestSha256=E.sha(manifest),archiveSha256=E.sha(raw),archiveBytes=len(raw),files=len(files),
        extractorSha256=E.sha(installer),businessSourceCommit=commit,wholePackageRehearsal=False,deploymentReady=False,serverActions=0,mobileBuilds=0)
    (output/'artifact.json').write_bytes(E.canonical(result));return result
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--ops',type=Path,required=True);p.add_argument('--output',type=Path,required=True)
    p.add_argument('--retained-binding',type=Path)
    p.add_argument('--stopped-binding',type=Path)
    a=p.parse_args()
    print(json.dumps(build(a.ops,a.output,retained=a.retained_binding.read_bytes() if a.retained_binding else None,
                           stopped=a.stopped_binding.read_bytes() if a.stopped_binding else None),sort_keys=True))
