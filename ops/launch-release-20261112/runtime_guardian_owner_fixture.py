"""Isolated real-manager client. Business acceptance data is explicitly synthetic."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import socket
import struct
import sys
import time
import types

HERE=Path(__file__).parent;sys.path.insert(0,str(HERE))
import release_activation as A
import root_runtime_control as C
import maintenance_backup as B

config=json.loads(Path(sys.argv[1]).read_bytes());root=Path(config['root'])
def exception(kind,error,tb):
    import traceback
    code=str(error)
    cause=error.__context__
    safe_cause=str(cause) if cause is not None and __import__('re').fullmatch('[A-Z0-9_]{1,100}',str(cause)) else None
    write(root/'results/error.json',dict(type=kind.__name__,code=code if __import__('re').fullmatch('[A-Z0-9_]{1,100}',code) else 'FIXTURE_ERROR',causeCode=safe_cause,
        frames=[dict(file=Path(f.filename).name,line=f.lineno,function=f.name) for f in traceback.extract_tb(tb)]))
sys.excepthook=exception
A.MAIN=config['unit'];A.SERVICE_USER=config['user']  # Explicit test-only account name; actual UID/GID 1000.
spec=importlib.util.spec_from_file_location('original_admission',HERE/'linux-admission.py')
G=importlib.util.module_from_spec(spec);spec.loader.exec_module(G)
gate=types.SimpleNamespace(RECORD=G.RECORD,verify=lambda:G.verify(root/'admission'))

def write(path,value,mode=0o400,*,journal_state=False):
    raw=B.canonical(value)+(b'\n' if journal_state else b'');fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL,mode)
    with os.fdopen(fd,'wb') as f:f.write(raw);f.flush();os.fsync(f.fileno())
def wait(path):
    deadline=time.monotonic()+120
    while not path.exists():
        if time.monotonic()>deadline:raise ValueError('FIXTURE_WAIT_TIMEOUT')
        time.sleep(.02)

operation=config['operation'];state=config['state'];phase=config['phase'];verified=config['verified']
assert os.getuid()==os.geteuid()==1000
write(root/'owner/state.json',state,0o600,journal_state=True);write(root/'owner'/('launch0149-phase-'+operation+'.json'),phase,0o600)
activation=root/'owner'/('launch0149-activation-'+operation);activation.mkdir(mode=0o700)
write(activation/'verified.json',verified)
directory=os.open(root/'owner',os.O_RDONLY|os.O_DIRECTORY)
client=None
try:
    owner=types.SimpleNamespace(phase=types.SimpleNamespace(value=phase,operation=operation,directory=directory),
        journal=types.SimpleNamespace(snapshot=state,id=config['execution'],recheck=lambda:None),
        inputs=types.SimpleNamespace(pins=config['pins'],recheck=lambda:None),gate=gate,_cancelled=lambda:False)
    owner.report=lambda:dict(databaseIds=phase['promotion']['databaseIds'])
    def bounded():
        if time.time()>=phase['expiresAt']:raise ValueError('FIXTURE_MAINTENANCE_EXPIRED')
    session=A.Session(owner,None,bounded,lambda:None,lambda:client.close_admission(gate))
    session.result=verified;session.finished=True;session.expected_open=True
    session.read_journal=lambda:verified['journal'];owner.activation=session
    def check():
        assert gate.verify() is session.expected_open
        if session.runtime is None:bounded()
        session.check();return owner.report()
    owner.check=check
    def stop():
        session.close();phase['phase']='stopped'
        return dict(databaseStopConfirmed=True)
    owner.stop=stop
    write(root/'results/ready.json',dict(process=A.process_identity(),uid=os.geteuid(),monotonic=time.monotonic()))
    wait(root/'go')
    client=C.Client(root/'endpoint',operation)
    if config.get('releaseCallbacks'):
        configured=client.request('release-config');restored=client.request('restore-workers')
        assert configured['operationId']==restored['operationId']==operation
        assert restored['runtimePins']==config['pins'] and gate.verify() is False
        write(root/'results/callbacks.json',dict(configuration=configured,workers=restored,syntheticTaskEvidence=True))
        wait(root/'gate-open')
    case=config['case']
    def foreign(suffix):
        # A fork keeps the same UID but is not the unit's MainPID.
        pid=os.fork()
        if pid==0:
            try:C.Client.request(client,'prepare')
            except ValueError as e:
                write(root/('results/foreign-'+suffix+'.json'),dict(code=str(e),pid=os.getpid(),uid=os.getuid()))
                os._exit(0)
            os._exit(7)
        _,status=os.waitpid(pid,0);assert os.waitstatus_to_exitcode(status)==0
    if case=='foreign':foreign('before')
    original=client.request
    def requesting(action,payload=None):
        if action=='grant' and case=='lost':
            raw=B.canonical(dict(format=C.FORMAT,operationId=operation,action=action,payload=payload))
            with socket.socket(socket.AF_UNIX,socket.SOCK_SEQPACKET) as s:
                s.settimeout(30);s.connect(str(root/'endpoint/control.sock'));assert s.send(raw)==len(raw)
                wait(root/'endpoint/runtime-grant.json')
            raise ValueError('FIXTURE_GRANT_RESPONSE_LOST')
        result=original(action,payload)
        if action=='prepare' and case=='replay':original(action,payload)
        if action=='prepare' and case=='foreign':
            foreign('after');assert gate.verify() is True
        return result
    client.request=requesting
    result=None;failure=None
    try:
        result=client.handoff(owner)
        assert case in ('graceful','crash','owner-crash','lock-busy','hung','successor','prior-attempt'),result
        owner.check()
        # The running process actually feeds its own manager notification socket.
        target=os.environ['NOTIFY_SOCKET'];target='\0'+target[1:] if target.startswith('@') else target
        with socket.socket(socket.AF_UNIX,socket.SOCK_DGRAM) as s:s.connect(target);s.send(b'WATCHDOG=1')
        write(root/'results/granted.json',dict(result=result,grant=json.loads((root/'endpoint/runtime-grant.json').read_bytes()),
            manager=A.systemd_identity(),process=A.process_identity()))
        deadline=time.monotonic()+120
        while gate.verify():
            assert time.monotonic()<deadline
            time.sleep(.05)
        owner.stop()
    except A.ActivationFailure as e:
        assert case in ('lost','lease','property','replay'),dict(code=str(e),closed=e.admissionClosed,stopped=e.stopConfirmed)
        assert e.admissionClosed and e.stopConfirmed and gate.verify() is False
        failure=dict(code=str(e),admissionClosed=e.admissionClosed,stopConfirmed=e.stopConfirmed)
    write(root/'results/final.json',dict(result=result,failure=failure,gateClosed=gate.verify() is False,
        uid=os.geteuid(),businessOwnerSynthetic=True,realDatabaseServices=0))
finally:
    if client is not None:client.close()
    os.close(directory)
