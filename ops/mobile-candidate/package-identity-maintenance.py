"""Create a public, content-pinned installer; no secrets, network or deployment."""
import base64
import hashlib
import importlib.util
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('identity_server', Path(__file__).with_name('identity-server-maintenance.py'))
server = importlib.util.module_from_spec(spec); spec.loader.exec_module(server)

INSTALL = r'''
import base64,hashlib,json,os,socket,stat,sys,tempfile
from pathlib import Path,PurePosixPath
def require(value):
    if not value: raise ValueError('IDENTITY_PUBLIC_INSTALL_REFUSED')
require(sys.platform=='linux' and os.geteuid()==0 and socket.gethostname().split('.')[0]=='ido-staging-app-01')
require(sys.argv[1:]==['--install-public-only',PIN])
payload=json.loads(base64.b64decode(PAYLOAD,validate=True))
descriptor=base64.b64decode(payload.pop('delivery.json'),validate=True)
require(hashlib.sha256(descriptor).hexdigest()==PIN)
metadata=json.loads(descriptor)
require(metadata['format']=='ido-identity-maintenance-v1' and set(payload)==set(metadata['files']))
files={'delivery.json':descriptor}
for name,encoded in payload.items():
    path=PurePosixPath(name)
    require(not path.is_absolute() and '..' not in path.parts and len(path.parts)<12)
    raw=base64.b64decode(encoded,validate=True)
    require(metadata['files'][name]=={'bytes':len(raw),'sha256':hashlib.sha256(raw).hexdigest()})
    files[name]=raw
destination=Path('/srv/ido-mobile-candidate-v1/identity-alipay-maintenance-20260911-v3')
for folder in (destination.parent,*destination.parent.parents):
    info=folder.lstat();require(stat.S_ISDIR(info.st_mode) and info.st_uid==0 and not info.st_mode&0o022)
if destination.exists() or destination.is_symlink():
    require(not destination.is_symlink())
    require(all(not p.is_symlink() for p in destination.rglob('*')))
    existing=set(str(p.relative_to(destination)) for p in destination.rglob('*') if not p.is_dir())
    require(existing==set(files))
    for name,raw in files.items():
        path=destination/name
        for parent in (path.parent,*path.parent.parents):
            info=parent.lstat();require(stat.S_ISDIR(info.st_mode) and info.st_uid==0 and not info.st_mode&0o022)
        info=path.lstat();require(stat.S_ISREG(info.st_mode) and info.st_uid==0 and info.st_nlink==1 and stat.S_IMODE(info.st_mode)==0o444 and path.read_bytes()==raw)
else:
    temporary=Path(tempfile.mkdtemp(prefix='.identity-public-',dir=destination.parent))
    # An interrupted installation leaves only this root-owned, unpublished staging
    # directory; no recursive cleanup or overwrite of an existing delivery.
    os.chmod(temporary,0o755)
    for name,raw in files.items():
        path=temporary/name;path.parent.mkdir(parents=True,exist_ok=True)
        for parent in (path.parent,*path.parent.parents):
            if parent==temporary or parent.is_relative_to(temporary):os.chmod(parent,0o755)
        fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o444)
        with os.fdopen(fd,'wb') as stream:
            stream.write(raw);stream.flush();os.fchmod(stream.fileno(),0o444);os.fsync(stream.fileno())
    for folder in [p for p in temporary.rglob('*') if p.is_dir()]+[temporary]:
        fd=os.open(folder,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
        try:os.fsync(fd)
        finally:os.close(fd)
    require(not destination.exists())
    os.rename(temporary,destination)
    fd=os.open(destination.parent,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:os.fsync(fd)
    finally:os.close(fd)
print(json.dumps({'status':'identity-public-delivery-installed','deliverySha256':PIN,'files':len(files),'servicesChanged':False,'credentialsRead':False,'maintenanceExecuted':False}))
'''


def main():
    if sys.argv[1:] != ['--package-public']: raise SystemExit('EXPLICIT_PUBLIC_PACKAGE_REQUIRED')
    raw = {name: (ROOT / name).read_bytes() for name in server.FILES}
    descriptor = json.dumps({'format': 'ido-identity-maintenance-v1', 'files': {
        name: {'bytes': len(value), 'sha256': hashlib.sha256(value).hexdigest()} for name, value in raw.items()}}, sort_keys=True, separators=(',', ':')).encode()
    pin = hashlib.sha256(descriptor).hexdigest()
    raw['delivery.json'] = descriptor
    payload = base64.b64encode(json.dumps({name: base64.b64encode(value).decode() for name, value in raw.items()}, separators=(',', ':')).encode()).decode()
    directory = ROOT / '.tmp'; directory.mkdir(exist_ok=True)
    path = directory / 'install-identity-public.py'
    path.write_text('PIN=' + repr(pin) + '\nPAYLOAD=' + repr(payload) + '\n' + INSTALL, encoding='utf8', newline='\n')
    (directory / 'identity-delivery.json').write_bytes(descriptor)
    print(json.dumps({'status': 'public-package-created', 'deliverySha256': pin, 'installer': str(path), 'serverModified': False}))


if __name__ == '__main__': main()
