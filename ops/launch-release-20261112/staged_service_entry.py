"""Pinned nonroot systemd entry. No standalone authority from JSON flags."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import signal
import stat
import sys
import threading


def require(ok,code):
    if ok is not True:raise ValueError('OWNER_ENTRY_'+code)
def sha(raw):return hashlib.sha256(raw).hexdigest()
def canonical(value):return json.dumps(value,sort_keys=True,separators=(',',':'),allow_nan=False).encode('ascii')


def read(path,limit=131072):
    require(path.is_absolute() and '..' not in path.parts,'PATH')
    for parent in path.parents:
        m=parent.lstat();require(stat.S_ISDIR(m.st_mode) and m.st_uid==0 and not m.st_mode&0o022,'DIRECTORY')
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
    identity=lambda m:(m.st_dev,m.st_ino,m.st_mode,m.st_uid,m.st_gid,m.st_nlink,m.st_size,m.st_mtime_ns,m.st_ctime_ns)
    try:
        m=os.fstat(fd);require(stat.S_ISREG(m.st_mode) and m.st_uid==0 and m.st_nlink==1
            and stat.S_IMODE(m.st_mode)==0o444 and 0<m.st_size<=limit,'FILE')
        raw=os.read(fd,limit+1)
        require(len(raw)==m.st_size and identity(m)==identity(os.fstat(fd))==identity(path.lstat()),'FILE_CHANGED')
        return raw
    finally:os.close(fd)


class Package:
    def __init__(self,path,digest):
        self.path=path;self.raw=read(path)
        require(re.fullmatch('[a-f0-9]{64}',digest) is not None and sha(self.raw)==digest,'CAPSULE_DIGEST')
        value=json.loads(self.raw)
        self.maintenance=value.get('maintenance')
        basic={'staged_service_entry.py','maintenance_owner_channel.py'}
        if value.get('format')=='ido-launch0149-owner-entry-v1':
            require(set(value)=={'format','selection','sources'} and set(value['sources'])==basic,'SOURCE_SET')
        else:
            require(value.get('format')=='ido-launch0149-owner-entry-v2'
                and set(value)=={'format','selection','sources','maintenance'}
                and self.maintenance=='selected_maintenance.py'
                and basic|{self.maintenance}<=set(value['sources']),'CAPSULE')
        require(canonical(value)==self.raw and len(value['sources'])<=80,'CAPSULE')
        self.sources={}
        for name,pin in value['sources'].items():
            require(re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]{0,99}',name) is not None,'SOURCE_NAME')
            raw=read(path.parent/name,4194304);require(pin==dict(bytes=len(raw),sha256=sha(raw)),'SOURCE_PIN');self.sources[name]=raw
        require(Path(__file__)==path.parent/'staged_service_entry.py','SELF')
        self.s=value['selection'];self.recheck()
    def recheck(self):
        require(read(self.path)==self.raw and set(os.listdir(self.path.parent))==set(self.sources)|{self.path.name},'PACKAGE_CHANGED')
        for name,raw in self.sources.items():require(read(self.path.parent/name,4194304)==raw,'SOURCE_CHANGED')


def load(name,path):
    spec=importlib.util.spec_from_file_location(name,path);value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value);return value


def main():
    require(sys.platform=='linux' and len(sys.argv)==4 and sys.argv[1] in ('run','stop'),'ARGUMENTS')
    package=Package(Path(sys.argv[2]),sys.argv[3]);s=package.s
    require(os.getuid()==os.geteuid()==s['uid'] and os.getgid()==os.getegid()==s['gid'] and s['uid']>0,'IDENTITY')
    root=Path(s['runtimeDirectory']);manifest_raw=read(root/'ai-deployment-manifest.json',1048576)
    require(sha(manifest_raw)==s['runtimePins']['manifest'],'MANIFEST')
    manifest=json.loads(manifest_raw)
    for name in ('staged-runner.py','staged-owner.py','staged-protocol.py'):
        raw=read(root/'runtime'/name)
        require(manifest['files']['runtime/'+name]==dict(bytes=len(raw),sha256=sha(raw)),'RUNTIME_SOURCE')
    R=load('selected_runner',root/'runtime/staged-runner.py')
    O,inputs,plan=R.prepare_inputs(s['runtimePins']['manifest'],s['planSha256'])
    require(inputs.pins==s['runtimePins'] and plan['operationId']==s['operationId']
        and plan['executionId']==s['executionId'] and plan['authoritySha256']==s['authoritySha256'],'PLAN')
    channel=load('selected_maintenance_channel',package.path.parent/'maintenance_owner_channel.py')
    client=channel.Client(s,package.recheck)
    if sys.argv[1]=='stop':result=R.recover_owned(O,inputs,plan,external_guard=client.guard)
    else:
        stop=threading.Event()
        for sig in (signal.SIGTERM,signal.SIGINT):signal.signal(sig,lambda *_:stop.set())
        synchronize_start = s.get('synchronizeDatabaseStart') is True
        def guarded(action,state):
            nonlocal synchronize_start
            # Do not start another maintenance command after an observed stop.
            # Stop-only ownership verification remains independently available.
            if action=='run' and stop.is_set():raise ValueError('STAGED_CANCELLED')
            if action=='run' and continuation is not None:
                runtime_guard=getattr(continuation,'runtime_guard',None)
                if runtime_guard is not None:
                    require(callable(runtime_guard),'RUNTIME_GUARD')
                    decision=runtime_guard(state)
                    require(type(decision) is bool,'RUNTIME_GUARD_RESULT')
                    if decision:return True
            if action == 'run' and synchronize_start:
                synchronize_start = False
                decision = client.authorize_database_start(state, plan['startupTimeoutSeconds'], stop.is_set)
            else:
                decision = client.guard(action,state)
            if action == 'run' and stop.is_set():raise ValueError('STAGED_CANCELLED')
            return decision
        class Notify(R.Notifier):
            database_ready_reported=False
            def send(self,value):
                super().send(value)
                if value=='WATCHDOG=1' and not self.database_ready_reported:
                    # The original runner calls this only after a complete DB
                    # health check. Root additionally inspects actual DB state.
                    state=inputs.modules['linux-state'].RUNTIME.decode((Path('/')/Path(*inputs.modules['linux-state'].PARTS)/'state.json').read_bytes(),16384)
                    client.request('ready',state)
                    self.database_ready_reported=True
        continuation=None
        if package.maintenance is not None:
            package.recheck()
            continuation=load('selected_maintenance',package.path.parent/package.maintenance).prepare(package,client,inputs,plan)
            require(callable(continuation) and callable(getattr(continuation,'close',None)),'MAINTENANCE_ADAPTER')
            package.recheck()
        try:
            result=R.run_owned(O,inputs,plan,stop,external_guard=guarded,notifier_factory=Notify,maintenance=continuation)
        finally:
            if continuation is not None:continuation.close()
    print(json.dumps(result,sort_keys=True),flush=True)
    return 0 if result['status'] in ('staged-runner-stopped','staged-recovery-stopped') else 1


if __name__=='__main__':
    try:raise SystemExit(main())
    except Exception as error:
        code=str(error) if re.fullmatch('[A-Z0-9_]{1,100}',str(error)) else type(error).__name__
        print(json.dumps(dict(status='owner-entry-refused',code=code,deploymentReady=False)),flush=True);raise SystemExit(1)
