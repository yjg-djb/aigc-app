"""Fixed, verified source delivery; check is read-only, apply/cleanup require its exact digest."""
import hashlib
import json
import os
from pathlib import Path
import stat
import sys
import types

ROOT=Path('/srv/ido-mobile-candidate-v1/consumer-session-policy-20260923-v1')


def run(mode, digest):
    if mode not in ('check','apply','cleanup') or sys.platform!='linux' or os.geteuid()!=0:
        raise ValueError('SESSION_ENTRY_REFUSED')
    def read(path):
        for parent in (path.parent,*path.parent.parents):
            info=parent.lstat()
            if not stat.S_ISDIR(info.st_mode) or info.st_uid!=0 or info.st_mode&0o022: raise ValueError('SESSION_DELIVERY_DIRECTORY')
        with os.fdopen(os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK),'rb') as stream:
            info=os.fstat(stream.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_uid!=0 or info.st_nlink!=1 or info.st_mode&0o022 or info.st_size>262144:
                raise ValueError('SESSION_DELIVERY_FILE')
            raw=stream.read(262145)
            if len(raw)!=info.st_size: raise ValueError('SESSION_DELIVERY_READ')
            return raw
    raw=read(ROOT/'delivery.json')
    if hashlib.sha256(raw).hexdigest()!=digest: raise ValueError('SESSION_DELIVERY_DIGEST')
    descriptor=json.loads(raw); sources={}
    for name,pin in descriptor['files'].items():
        if not name.startswith('ops/mobile-candidate/') or '..' in name.split('/'): raise ValueError('SESSION_DELIVERY_PATH')
        source=read(ROOT/name)
        if pin!=dict(bytes=len(source),sha256=hashlib.sha256(source).hexdigest()): raise ValueError('SESSION_DELIVERY_CHANGED')
        sources[name]=source
    if set(str(p.relative_to(ROOT)).replace('\\','/') for p in ROOT.rglob('*') if p.is_file())!=set(sources)|{'delivery.json'}:
        raise ValueError('SESSION_DELIVERY_EXTRAS')
    def load(name):
        key='ops/mobile-candidate/'+name
        module=types.ModuleType('session_'+name.replace('-','_'));module.__file__=str(ROOT/key)
        exec(compile(sources[key],str(ROOT/key),'exec'),module.__dict__);return module
    binding=load('consumer-session-live-binding.py');bound=binding.open_binding()
    try: host=load('consumer-session-live-host.py').SessionHost(bound,ROOT,load,binding,digest)
    except BaseException: bound.close();raise
    try: return host.check() if mode=='check' else getattr(host,mode)(digest)
    finally: host.close()


if __name__=='__main__':
    try:
        if len(sys.argv)!=3: raise ValueError('SESSION_ARGUMENTS')
        print(json.dumps(run(sys.argv[1],sys.argv[2]),sort_keys=True))
    except BaseException as error:
        import traceback
        print(json.dumps(dict(status='session-maintenance-stopped',error=type(error).__name__,
            frames=[dict(file=Path(f.filename).name,line=f.lineno,function=f.name) for f in traceback.extract_tb(error.__traceback__)])))
        sys.exit(1)
