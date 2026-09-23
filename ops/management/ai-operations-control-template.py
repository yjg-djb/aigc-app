"""Generated fixed-delivery controller. Requires an explicit action digest.

No credential output. Stage only loads verified images/public files. Apply needs
separate consent for the exact maintenance scope and one fresh moderation call.
"""
import hashlib
import io
import json
import os
from pathlib import Path
import socket
import stat
import sys
import tarfile
import types

DELIVERY = None  # Replaced exactly once by the committed preparation tool.
PRESTAGE=Path('/home/ecs-user/designer-prestage-20260922-1e8f5f1fb/ai-operations-20260923-v1')

def require(value):
    if value is not True:raise ValueError('AI_OPERATIONS_CONTROL_REFUSED')
def digest(raw):return hashlib.sha256(raw).hexdigest()
def canonical(value):return json.dumps(value,sort_keys=True,separators=(',',':')).encode()
def read_fixed(name,pin):
    path=PRESTAGE/name
    require(path.parent==PRESTAGE and not PRESTAGE.is_symlink())
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
    try:
        before=os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_nlink==1 and before.st_size==pin['bytes'])
        with os.fdopen(fd,'rb',closefd=False) as stream:raw=stream.read(pin['bytes']+1)
        after=os.fstat(fd)
        require((before.st_ino,before.st_dev,before.st_size,before.st_mtime_ns,before.st_ctime_ns)==
            (after.st_ino,after.st_dev,after.st_size,after.st_mtime_ns,after.st_ctime_ns))
        require(len(raw)==pin['bytes'] and digest(raw)==pin['sha256']);return raw
    finally:os.close(fd)
def module(name,raw,path):
    result=types.ModuleType(name);result.__file__=str(path);exec(compile(raw,str(path),'exec'),result.__dict__);return result

def run(mode,consent):
    require(os.geteuid()==0 and sys.platform=='linux' and socket.gethostname().split('.')[0]=='ido-staging-app-01')
    require(isinstance(DELIVERY,dict) and mode in ('stage','check','apply','resume','cleanup'))
    package=DELIVERY['tools'];raw=read_fixed('ai-operations-maintenance-20260923-v1.tar.gz',package['archive'])
    initial={}
    with tarfile.open(fileobj=io.BytesIO(raw),mode='r:gz') as archive:
        for member in archive:
            require(member.isfile() and not member.issparse() and not member.linkname and member.size<=262144 and member.name not in initial)
            initial[member.name]=archive.extractfile(member).read(member.size+1)
    for name,pin in [('designer-orders/maintenance-installation.py',package['installer']),('management/ai-operations-installation.py',package['configuration'])]:
        require(dict(bytes=len(initial[name]),sha256=digest(initial[name]))==pin)
    # These two pinned modules only define verification/install functions.
    verifier=module('bootstrap_ai_installer',initial['designer-orders/maintenance-installation.py'],PRESTAGE/'bootstrap-installer.py')
    config=module('bootstrap_ai_config',initial['management/ai-operations-installation.py'],PRESTAGE/'bootstrap-config.py')
    config.configure(verifier)
    if mode=='stage':
        require(consent==DELIVERY['stageConsentSha256'])
        verifier.install(raw,package['archive']['sha256'],package['manifest']['sha256'])
    sources=verifier.verify(package['manifest']['sha256'])
    def load(name):return module('verified_ai_'+name.replace('/','_'),sources[name],verifier.ROOT/name)
    if mode=='stage':
        entry=load('designer-orders/maintenance-host-entry.py')
        context,_,_=entry.context(verifier,package['manifest']['sha256']);C=context['common'];C.target()
        # Input bytes are verified completely BEFORE handing anything to Docker.
        for name,pin in DELIVERY['images'].items():
            data=read_fixed(name,dict(bytes=pin['bytes'],sha256=pin['sha256']))
            C.docker(['image','load','--quiet'],data,timeout=300,limit=4096)
            require(C.inspect('image',pin['image'])['Id']==pin['image'])
            del data
        staging=load('management/stage-ai-operations-runtime.py')
        staging.stage(C,read_fixed('ai-operations-runtime-20260923-v1.tar.gz',DELIVERY['runtime']),load('management/derive-ai-operations-runtime.py'))
    entry=load('management/ai-operations-maintenance-entry.py')
    if mode in ('check','stage'):
        require(mode=='stage' or consent is None)
        return entry.execute(verifier,package['manifest']['sha256'],mode='check')
    expected=DELIVERY['maintenanceScope']
    require(consent==digest(canonical(expected)))
    return entry.execute(verifier,package['manifest']['sha256'],mode=mode,authorize=lambda scope:scope==expected)

if __name__=='__main__':
    try:
        require(len(sys.argv) in (2,3))
        result=run(sys.argv[1],sys.argv[2] if len(sys.argv)==3 else None)
        print(json.dumps(result,sort_keys=True))
    except BaseException:
        print('AI_OPERATIONS_CONTROL_FAILED: keep the original receipt and closed state; do not repeat paid calls.',file=sys.stderr)
        raise SystemExit(1) from None
