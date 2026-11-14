"""Local WSL controller. Only owned /run root and UUID transient unit."""
import base64
import dbus
import hashlib
import json
import os
from pathlib import Path
import secrets
import stat
import time
import uuid

P=__payload__
RUN=str(uuid.UUID(P['runId']))
ROOT=Path('/run/ido-namespace-probe-'+RUN)
UNIT=ROOT.name+'.service'
TREE=ROOT/'root'
assert os.geteuid()==0 and Path('/proc/1/comm').read_text().strip()=='systemd'
assert not ROOT.exists() and not ROOT.is_symlink()
fixed=('/usr/bin/docker','/var/lib/ido-mobile-candidate-v1','/run/credentials/ido-mobile-candidate-v1.service')
def meta(path):
    try:
        st=os.lstat(path);return (st.st_dev,st.st_ino,st.st_mode,st.st_uid,st.st_gid,st.st_nlink)
    except FileNotFoundError:return None
before={p:meta(p) for p in fixed}
assert before['/usr/bin/docker'] is None
os.mkdir(ROOT,0o700)
dirs=[];files={};links={}
def mkdir(path,mode=0o755,uid=0):
    os.mkdir(path,mode);os.chown(path,uid,uid);dirs.append((path,meta(path)[:5]))
def file(path,raw,mode=0o400):
    fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,mode)
    with os.fdopen(fd,'wb') as stream:stream.write(raw)
    files[path]=(meta(path),raw)
mkdir(TREE)
for rel in ('usr','usr/bin','usr/lib','usr/lib64','run','run/credentials','run/credentials/'+UNIT,
            'run/credentials/ido-mobile-candidate-v1.service','var','var/lib','fixture','dev','proc','etc','root','sys'):
    mkdir(TREE/rel)
mkdir(TREE/'var/lib/ido-mobile-candidate-v1',0o700,65534)
for name,target in (('lib','usr/lib'),('lib64','usr/lib64'),('bin','usr/bin')):
    os.symlink(target,TREE/name);links[TREE/name]=(meta(TREE/name),target)
file(TREE/'usr/bin/python3.14',b'',0o555)
file(TREE/'usr/bin/docker',b'',0o444)
file(ROOT/'docker-marker',b'owned-placeholder-no-docker-execution\n',0o444)
source_files={}
for name,encoded in P['files'].items():
    assert name in ('namespace-probe.py','linux-credentials.py','staged-runner.py')
    raw=base64.b64decode(encoded,validate=True)
    assert hashlib.sha256(raw).hexdigest()==P['pins'][name]['sha256']
    file(TREE/'fixture'/name,raw,0o444);source_files[name]=raw
credential=dict(format='ido-linux-runtime-credentials-v1',executionId=RUN.replace('-',''),
    secrets={name:secrets.token_hex(32) for name in ('CANDIDATE_APP_DB_PASSWORD','CANDIDATE_IDENTITY_DB_PASSWORD','CANDIDATE_A_PASSWORD','CANDIDATE_B_PASSWORD')})
file(ROOT/'synthetic-credential',json.dumps(credential).encode())
credential=None
bus=dbus.SystemBus()
obj=bus.get_object('org.freedesktop.systemd1','/org/freedesktop/systemd1')
manager=dbus.Interface(obj,'org.freedesktop.systemd1.Manager')
argv=['/usr/bin/python3.14','-I','-B','/fixture/namespace-probe.py',RUN.replace('-','')]
def state():
    try:path=manager.GetUnit(UNIT)
    except dbus.DBusException as error:
        if error.get_dbus_name()=='org.freedesktop.systemd1.NoSuchUnit':return None
        raise
    prop=dbus.Interface(bus.get_object('org.freedesktop.systemd1',path),'org.freedesktop.DBus.Properties')
    u=prop.GetAll('org.freedesktop.systemd1.Unit');s=prop.GetAll('org.freedesktop.systemd1.Service')
    assert bool(u['Transient']) and str(u['Id'])==UNIT and list(map(str,s['ExecStart'][0][1]))==argv and str(s['RootDirectory'])==str(TREE)
    return dict(active=str(u['ActiveState']),result=str(s['Result']),mainPid=int(s['MainPID']),
        notifyAccess=str(s['NotifyAccess']),watchdogTimestamp=int(s['WatchdogTimestampMonotonic']),
        execMainStatus=int(s['ExecMainStatus']),execMainCode=int(s['ExecMainCode']))
def wait(fn,seconds=10):
    deadline=time.monotonic()+seconds
    while time.monotonic()<deadline:
        result=fn()
        if result:return result
        time.sleep(.05)
    raise RuntimeError('OWNED_PROBE_TIMEOUT')
assert state() is None
props=[('Description',dbus.String('Owned local namespace credential probe '+RUN)),
    ('RootDirectory',dbus.String(str(TREE))),('Type',dbus.String('exec')),('User',dbus.String('nobody')),('Group',dbus.String('nogroup')),
    ('Restart',dbus.String('no')),('NotifyAccess',dbus.String('main')),('WatchdogUSec',dbus.UInt64(2000000)),
    ('RuntimeMaxUSec',dbus.UInt64(20000000)),('TimeoutStopUSec',dbus.UInt64(3000000)),
    ('NoNewPrivileges',dbus.Boolean(True)),('LimitCORE',dbus.UInt64(0)),('LimitCORESoft',dbus.UInt64(0)),
    ('StandardOutput',dbus.String('null')),('StandardError',dbus.String('null')),
    ('LoadCredential',dbus.Array([dbus.Struct(('runtime',str(ROOT/'synthetic-credential')),signature='ss')],signature='(ss)')),
    ('BindReadOnlyPaths',dbus.Array([dbus.Struct((source,target,False,dbus.UInt64(16384)),signature='ssbt') for source,target in
        [('/usr/bin/python3.14','/usr/bin/python3.14'),('/usr/lib','/usr/lib'),('/usr/lib64','/usr/lib64'),
         (str(ROOT/'docker-marker'),'/usr/bin/docker'),('/run/credentials/'+UNIT,'/run/credentials/ido-mobile-candidate-v1.service')]],signature='(ssbt)')),
    ('ExecStart',dbus.Array([dbus.Struct((argv[0],dbus.Array(argv,signature='s'),False),signature='sasb')],signature='(sasb)'))]
errors=[];observed=None;report=None;removed=False;directory_removed=False
try:
    manager.StartTransientUnit(UNIT,'fail',dbus.Array([dbus.Struct((k,v),signature='sv') for k,v in props],signature='(sv)'),dbus.Array([],signature='(sa(sv))'))
    output=TREE/'var/lib/ido-mobile-candidate-v1/probe.json'
    wait(lambda:output.exists() or (state() and state()['active']=='failed'))
    observed=state()
    if output.exists():
        st=output.lstat();assert stat.S_ISREG(st.st_mode) and st.st_uid==65534 and st.st_nlink==1 and st.st_size<4096
        report=json.loads(output.read_bytes())
    assert report and report['status']=='passed'
    assert observed['active']=='active' and observed['mainPid']==report['mainPid'] and observed['notifyAccess']=='main'
    initial_watchdog=observed['watchdogTimestamp']
    wait(lambda:state() and state()['watchdogTimestamp']>initial_watchdog)
    observed=state()
except BaseException as error:
    errors.append(dict(code='LOCAL_NAMESPACE_FIXTURE_FAILED',errorType=type(error).__name__))
finally:
    try:
        current=state()
        if current is not None:
            manager.StopUnit(UNIT,'replace')
            wait(lambda:state() is None or state()['active'] in ('inactive','failed'))
            if state() is not None:manager.ResetFailedUnit(UNIT)
        wait(lambda:state() is None)
        removed=True
    except BaseException as error:errors.append(dict(code='OWNED_UNIT_CLEANUP_FAILED',errorType=type(error).__name__))
    globals_unchanged=before=={p:meta(p) for p in fixed}
    if not globals_unchanged:errors.append(dict(code='GLOBAL_PATH_CHANGED'))
    for path,(identity,raw) in files.items():assert meta(path)==identity and path.read_bytes()==raw
    for path,(identity,target) in links.items():assert meta(path)==identity and os.readlink(path)==target
    expected={str(p.relative_to(ROOT)) for p in files}|{str(p.relative_to(ROOT)) for p in links}|{str(p.relative_to(ROOT)) for p,_ in dirs}
    actual={str(p.relative_to(ROOT)) for p in ROOT.rglob('*')}
    allowed_created={'root/var/lib/ido-mobile-candidate-v1/probe.json','root/run/host','root/run/host/os-release',
        'root/run/systemd','root/run/systemd/notify','root/run/systemd/inaccessible','root/run/systemd/inaccessible/reg',
        'root/run/credentials/'+UNIT+'/runtime'}
    extra=actual-expected
    # systemd may create namespace mount-point placeholders inside the owned root.
    if not extra<=allowed_created:errors.append(dict(code='UNEXPECTED_OWNED_PATHS',paths=sorted(extra-allowed_created)))
    proof=dict(status='passed' if not errors else 'failed',runId=RUN,sourcePins=P['pins'],
        managerVersion=str(dbus.Interface(obj,'org.freedesktop.DBus.Properties').Get('org.freedesktop.systemd1.Manager','Version')),
        errors=errors,unitObservation=observed,probe=report,globalPathsUnchanged=globals_unchanged,
        unitRemoved=removed,fixtureDirectory=str(ROOT),fixtureDirectoryRemoved=False,
        managerNamespaceCredentialVerified=not errors,fullStagedSystemdIntegrationVerified=False,
        realDatabases=False,realDeploymentLease=False,realTemplateHandoff=False,
        encryptedCredentialDecryptionVerified=False,syntheticCredential=True,credentialContentsDisclosed=False,
        watchdogIntervalSubstitutionSeconds=2,dockerResourcesCreated=0,serverChanged=False,
        systemdCreatedOwnedPlaceholders=sorted(extra))
    if not errors and removed:
        for rel in sorted(extra,key=lambda s:(s.count('/'),s),reverse=True):
            path=ROOT/rel;st=path.lstat()
            assert st.st_uid in (0,65534) and not stat.S_ISLNK(st.st_mode)
            if stat.S_ISDIR(st.st_mode):path.rmdir()
            else:assert st.st_nlink==1;path.unlink()
        for path in files:path.unlink()
        for path in links:path.unlink()
        for path,identity in reversed(dirs):assert meta(path)[:5]==identity;path.rmdir()
        ROOT.rmdir();proof['fixtureDirectoryRemoved']=True
    else:proof['failedFixturePreserved']=True
    print(json.dumps(proof,sort_keys=True))
