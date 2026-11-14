"""Isolated test entry; real original runtime, Journal, credentials and runner."""
import importlib.util
import json
import os
from pathlib import Path
import signal
import stat
import sys
import threading
import time

C=json.loads(Path('/fixture.json').read_bytes())
ROLE=sys.argv[1]
assert ROLE in ('handoff','main','post','failure') and C['fixtureOnly'] and not C['productionEvidence']
RESULTS=Path('/results')


def load(name,path):
    spec=importlib.util.spec_from_file_location(name,path)
    value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value);return value


def event(kind,**public):
    raw=(json.dumps(dict(event=kind,role=ROLE,pid=os.getpid(),monotonic=time.monotonic(),**public),sort_keys=True)+'\n').encode()
    fd=os.open(RESULTS/'events.jsonl',os.O_WRONLY|os.O_CREAT|os.O_APPEND|os.O_NOFOLLOW,0o600)
    try:
        import fcntl
        fcntl.flock(fd,fcntl.LOCK_EX);os.write(fd,raw);os.fsync(fd)
    finally:os.close(fd)


def output(value):
    name=RESULTS/(ROLE+'-result.json')
    fd=os.open(name,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'w') as stream:
        json.dump(value,stream,sort_keys=True);stream.flush();os.fsync(stream.fileno())


O=load('staged_owner',Path(C['root'])/'runtime/staged-owner.py')
R=load('staged_runner',Path(C['root'])/'runtime/staged-runner.py')
H=load('stopped_handoff','/test-code/stopped-template-handoff.py')
new=O.RuntimeInputs(C['root'],C['manifestSha256'],C['templateSha256'])
plan=json.loads(new.files['runtime/staged-plan.json'])
event('entry')


def guard(action,state):
    # This fixture exercises the real manager/DB chain. Root maintenance source
    # authority and complete writer enumeration remain explicitly unimplemented.
    assert action in ('run','stop') and (ROLE=='main' or action=='stop')
    assert state['executionId']==C['executionId'] and state['authoritySha256']==C['authority']
    assert state['runtimeTemplateSha256']==new.pins['template']
    event('external-guard-'+action)
    return True


if ROLE=='handoff':
    try:
        systems={path:dict(exists=Path(path).exists(),mode=oct(Path(path).stat().st_mode & 0o7777) if Path(path).exists() else None,
            writable=os.access(path,os.W_OK)) for path in ('/tmp','/var/tmp','/dev/null','/usr/bin/docker','/var/run/docker.sock')}
        event('system-path-probe',uid=os.geteuid(),paths=systems)
        assert systems['/tmp']['mode']=='0o1777' and systems['/tmp']['writable']
        assert stat.S_ISCHR(Path('/dev/null').stat().st_mode)
        daemon=new.modules['linux-docker'].bounded_command(['info','--format','{{.ID}}']).decode().strip()
        assert daemon==C['daemonId']
        event('native-docker-probe-passed',daemonId=daemon)
    except Exception as error:
        filename=getattr(error,'filename',None)
        event('native-docker-probe-failed',errorType=type(error).__name__,errno=getattr(error,'errno',None),
            systemPath=filename if filename in ('/dev/null','/tmp','/var/tmp','/usr/bin/docker','/var/run/docker.sock') else None)
        raise
    old=O.RuntimeInputs(C['old']['root'],C['old']['manifestSha256'],C['old']['templateSha256'])
    S=old.modules['linux-state'];N=new.modules['linux-state']
    j=S.Journal(C['executionId'],C['authority'])
    try:
        # Synthetic stopped precondition, constructed only by this test entry.
        assert j.snapshot is None;j.prepare()
        for role in O.ROLES:
            j.begin('volume',role);j.acknowledge('volume',role,S.name(C['executionId'],role))
        j.status('stopped');before=j.snapshot
        intent=H.make_intent(old,new,j)
        report=H.apply(old,new,j,intent,guard=lambda *_:True)
        assert report['status']=='handoff-applied'
    finally:j.close()
    j=N.Journal(C['executionId'],C['authority'])
    try:
        after=j.snapshot
        assert after['revision']==before['revision']+1 and after['runtimeTemplateSha256']==new.pins['template']
    finally:j.close()
    output(dict(status='handoff-applied',before=before,after=after,report=report,
        originalJournal=True,oldFullStackStarted=False,rootAuthorityGuardSynthetic=True))
elif ROLE=='main':
    reads=[]
    def audit(kind,args):
        if kind=='open' and args[0] in ('runtime','tls','ai'):
            reads.append(str(args[0]));event('credential-file-open',name=str(args[0]))
    sys.addaudithook(audit)
    class Notify(R.Notifier):
        def send(self,value):
            super().send(value)
            public={}
            if value=='WATCHDOG=1':
                state=json.loads(Path('/var/lib/ido-mobile-candidate-v1/state.json').read_bytes())
                public['databaseIds']=state['resources']['container']
            event('notify-'+value,**public)
    stop=threading.Event()
    for number in (signal.SIGTERM,signal.SIGINT):signal.signal(number,lambda *_:stop.set())
    report=R.run_owned(O,new,plan,stop,external_guard=guard,notifier_factory=Notify)
    output(dict(report=report,credentialReadNames=reads))
    assert 'tls' not in reads and 'ai' not in reads
    if report['status']=='staged-runner-stopped':assert 'runtime' in reads
    event('entry-complete')
    sys.exit(0 if report['status']=='staged-runner-stopped' else 1)
else:
    report=R.recover_owned(O,new,plan,external_guard=guard)
    output(report);event('entry-complete')
    sys.exit(0 if report['status']=='staged-recovery-stopped' else 1)
