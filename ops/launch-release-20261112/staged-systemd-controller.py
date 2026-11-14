"""Actual local WSL manager plus actual Desktop Linux database owner fixture."""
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
import zlib
import importlib.util

P=__payload__
RUN=str(uuid.UUID(P['runId']))
ROOT=Path('/run/ido-maintenance-local-'+RUN)
TREE=ROOT/'root'
PREFIX='ido-maintenance-local-'+RUN
CASE=P['case'];assert CASE in ('graceful','crash')
assert os.geteuid()==0 and Path('/proc/1/comm').read_text().strip()=='systemd'
def boot_identity():
    return dict(bootId=Path('/proc/sys/kernel/random/boot_id').read_text().strip(),
        initStartTime=Path('/proc/1/stat').read_text().split(') ',1)[1].split()[19])
boot_before=boot_identity()
assert not ROOT.exists() and not ROOT.is_symlink()
FIXED=('/usr/bin/docker','/var/lib/ido-mobile-candidate-v1','/run/credentials/ido-mobile-candidate-v1.service')
UID=65534
def meta(path):
    try:
        value=os.lstat(path);return (value.st_dev,value.st_ino,value.st_mode,value.st_uid,value.st_gid,value.st_nlink)
    except FileNotFoundError:return None
global_before={name:meta(name) for name in FIXED}
assert global_before['/usr/bin/docker'] is None
raw=Path(P['fixturePath']).read_bytes();assert hashlib.sha256(raw).hexdigest()==P['fixtureSha256']
C=json.loads(raw);assert C['fixtureOnly'] and not C['productionEvidence']
cli=Path(P['linuxCliPath']).read_bytes();assert hashlib.sha256(cli).hexdigest()==P['linuxCliSha256']
os.mkdir(ROOT,0o755)
dirs=[];files={};links={};owned={};bridge=None;errors=[];result={};owned_temporary={}
def mkdir(path,mode=0o755,uid=0):
    os.mkdir(path,mode);os.chown(path,uid,uid);os.chmod(path,mode);dirs.append((path,meta(path)[:5]))
def parents(path):
    pending=[]
    while not path.exists():pending.append(path);path=path.parent
    for part in reversed(pending):mkdir(part)
def file(path,raw,mode=0o444,secret=False):
    parents(path.parent)
    fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,mode)
    with os.fdopen(fd,'wb') as sink:sink.write(raw)
    files[path]=(meta(path),None if secret else hashlib.sha256(raw).hexdigest())
mkdir(TREE)
for relative in ('usr','usr/bin','usr/lib','usr/lib64','run','run/credentials','var','var/lib','test-code','dev','proc','etc','root','sys','tmp','var/tmp','run/host','run/systemd','run/systemd/inaccessible'):
    mkdir(TREE/relative,0o1777 if relative in ('tmp','var/tmp') else 0o755)
mkdir(TREE/'var/lib/ido-mobile-candidate-v1',0o700,UID)
mkdir(TREE/'results',0o700,UID)
for name,target in (('lib','usr/lib'),('lib64','usr/lib64'),('bin','usr/bin')):
    os.symlink(target,TREE/name);links[TREE/name]=(meta(TREE/name),target)
os.symlink('../run',TREE/'var/run');links[TREE/'var/run']=(meta(TREE/'var/run'),'../run')
file(TREE/'usr/bin/python3.14',b'',0o555)
file(TREE/'usr/bin/docker',cli,0o555);del cli
file(TREE/'run/docker.sock',b'',0o600)
file(TREE/'run/host/os-release',b'')
file(TREE/'run/systemd/notify',b'',0o600)
file(TREE/'run/systemd/inaccessible/reg',b'',0o000)
for name,encoded in P['files'].items():
    assert name in ('docker-stdio-bridge.py','staged-systemd-entry.py','stopped-template-handoff.py')
    data=base64.b64decode(encoded,validate=True)
    assert hashlib.sha256(data).hexdigest()==P['pins'][name]['sha256'] and len(data)==P['pins'][name]['bytes']
    file(TREE/'test-code'/name,data)
file(TREE/'fixture.json',raw)
for source,key in ((C['old']['root'],'oldFiles'),(C['root'],'newFiles')):
    assert source.startswith(('/srv/handoff-baseline','/opt/ido-staged-test-'))
    base=TREE/source[1:];parents(base)
    for name,encoded in C[key].items():
        assert not name.startswith('/') and '\\' not in name and all(part not in ('','.','..') for part in name.split('/'))
        data=zlib.decompress(base64.b64decode(encoded,validate=True));assert len(data)<8_000_000
        file(base/name,data)
    mkdir(base/'admission')
main=PREFIX+'-main.service';recovery=PREFIX+'-recovery.service';handoff=PREFIX+'-handoff.service'
for name in (main,recovery,handoff,'ido-mobile-candidate-v1.service'):mkdir(TREE/'run/credentials'/name)
credential=dict(format='ido-linux-runtime-credentials-v1',executionId=C['executionId'],
    secrets={key:secrets.token_hex(32) for key in ('CANDIDATE_APP_DB_PASSWORD','CANDIDATE_IDENTITY_DB_PASSWORD','CANDIDATE_A_PASSWORD','CANDIDATE_B_PASSWORD')})
for name,value in (('runtime',json.dumps(credential).encode()),('tls',secrets.token_bytes(64)),('ai',secrets.token_bytes(64))):
    file(ROOT/('synthetic-'+name),value,0o400,secret=True)
credential=None
bus=dbus.SystemBus();obj=bus.get_object('org.freedesktop.systemd1','/org/freedesktop/systemd1')
manager=dbus.Interface(obj,'org.freedesktop.systemd1.Manager')
def argv(role):return ['/usr/bin/python3.14','-I','-B','/test-code/staged-systemd-entry.py',role]
def ex(value):return dbus.Array([dbus.Struct((value[0],dbus.Array(value,signature='s'),False),signature='sasb')],signature='(sasb)')
def props(value):return dbus.Array([dbus.Struct((key,item),signature='sv') for key,item in value],signature='(sv)')
def state(name):
    try:path=manager.GetUnit(name)
    except dbus.DBusException as error:
        if error.get_dbus_name()=='org.freedesktop.systemd1.NoSuchUnit':return None
        raise
    prop=dbus.Interface(bus.get_object('org.freedesktop.systemd1',path),'org.freedesktop.DBus.Properties')
    u=prop.GetAll('org.freedesktop.systemd1.Unit');s=prop.GetAll('org.freedesktop.systemd1.Service')
    assert bool(u['Transient']) and str(u['Id'])==name and str(s['RootDirectory'])==str(TREE)
    assert list(map(str,s['ExecStart'][0][1]))==owned[name]
    return dict(active=str(u['ActiveState']),sub=str(u['SubState']),result=str(s['Result']),mainPid=int(s['MainPID']),
        type=str(s['Type']),restarts=int(s['NRestarts']),watchdogUsec=int(s['WatchdogUSec']),
        watchdogTimestamp=int(s['WatchdogTimestampMonotonic']),execMainStatus=int(s['ExecMainStatus']),
        execMainCode=int(s['ExecMainCode']),user=str(s['User']))
def wait(fn,seconds=180):
    deadline=time.monotonic()+seconds
    while time.monotonic()<deadline:
        answer=fn()
        if answer:return answer
        time.sleep(.1)
    raise RuntimeError('LOCAL_SYSTEMD_DB_TIMEOUT')
def read(name):return json.loads((TREE/'results'/name).read_bytes())
def events():
    path=TREE/'results/events.jsonl'
    return [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []
def common(role,credential_unit=None):
    bindings=[('/usr/bin/python3.14','/usr/bin/python3.14'),('/usr/lib','/usr/lib'),('/usr/lib64','/usr/lib64'),
        (str(ROOT/'docker.sock'),'/run/docker.sock')]
    if credential_unit:bindings.append(('/run/credentials/'+credential_unit,'/run/credentials/ido-mobile-candidate-v1.service'))
    rows=[('RootDirectory',dbus.String(str(TREE))),('User',dbus.String('nobody')),('Group',dbus.String('nogroup')),
        ('Restart',dbus.String('no')),('NoNewPrivileges',dbus.Boolean(True)),('UMask',dbus.UInt32(0o077)),
        ('MountAPIVFS',dbus.Boolean(True)),('PrivateDevices',dbus.Boolean(True)),
        ('LimitCORE',dbus.UInt64(0)),('LimitCORESoft',dbus.UInt64(0)),('KillMode',dbus.String('mixed')),
        ('TimeoutStopUSec',dbus.UInt64(240000000)),('StandardOutput',dbus.String('null')),('StandardError',dbus.String('null')),
        ('BindReadOnlyPaths',dbus.Array([dbus.Struct((source,target,False,dbus.UInt64(16384)),signature='ssbt') for source,target in bindings],signature='(ssbt)')),
        ('ExecStart',ex(argv(role)))]
    if credential_unit:rows.append(('LoadCredential',dbus.Array([dbus.Struct((name,str(ROOT/('synthetic-'+name))),signature='ss') for name in ('runtime','tls','ai')],signature='(ss)')))
    return rows
empty=dbus.Array([],signature='(sa(sv))')
try:
    spec=importlib.util.spec_from_file_location('test_bridge',TREE/'test-code/docker-stdio-bridge.py')
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    bridge=module.Bridge(ROOT/'docker.sock');os.chown(ROOT/'docker.sock',UID,UID)
    for name,role in ((handoff,'handoff'),(main,'main'),(recovery,'failure')):
        try:manager.GetUnit(name)
        except dbus.DBusException as error:assert error.get_dbus_name()=='org.freedesktop.systemd1.NoSuchUnit'
        else:raise AssertionError('UNIT_ALREADY_EXISTS')
        owned[name]=argv(role)
    manager.StartTransientUnit(handoff,'fail',props(common('handoff')+[
        ('Type',dbus.String('oneshot')),('RemainAfterExit',dbus.Boolean(True))]),empty)
    wait(lambda:(TREE/'results/handoff-result.json').exists() or (state(handoff) and state(handoff)['active']=='failed'),30)
    assert (TREE/'results/handoff-result.json').exists(),state(handoff)
    handoff_result=read('handoff-result.json');assert handoff_result['status']=='handoff-applied'
    primary=common('main',main)+[('Type',dbus.String('exec')),('NotifyAccess',dbus.String('main')),
        ('WatchdogUSec',dbus.UInt64(300000000)),('RuntimeMaxUSec',dbus.UInt64(1800000000)),
        ('ExecStopPost',ex(argv('post'))),('OnFailure',dbus.Array([recovery],signature='s'))]
    secondary=props(common('failure')+[('Type',dbus.String('oneshot')),('RemainAfterExit',dbus.Boolean(True))])
    aux=dbus.Array([dbus.Struct((recovery,secondary),signature='sa(sv)')],signature='(sa(sv))')
    manager.StartTransientUnit(main,'fail',props(primary),aux)
    active=wait(lambda:(lambda s:s if s and s['active']=='active' else None)(state(main)),10)
    before_ready=not any(row['event']=='notify-WATCHDOG=1' for row in events())
    assert before_ready and active['type']=='exec' and active['mainPid']>0
    wait(lambda:any(row['event']=='notify-WATCHDOG=1' for row in events()) or (state(main) and state(main)['active']=='failed'),200)
    event_rows=events();healthy=next((row for row in event_rows if row['event']=='notify-WATCHDOG=1'),None)
    assert healthy is not None,(state(main),read('main-result.json') if (TREE/'results/main-result.json').exists() else None)
    current=state(main)
    assert current['active']=='active' and current['mainPid']==healthy['pid'] and current['watchdogTimestamp']>0
    assert set(healthy['databaseIds'])=={'app-db','identity-db'} and len(set(healthy['databaseIds'].values()))==2
    # Original Attachment owns two private, empty Docker CLI config directories.
    # Capture their exact identities before SIGKILL, not a later deletion glob.
    for path in (TREE/'tmp').iterdir():
        if path.name.startswith('ido-attach-'):
            info=path.lstat()
            assert stat.S_ISDIR(info.st_mode) and info.st_uid==UID and stat.S_IMODE(info.st_mode)==0o700 and not any(path.iterdir())
            owned_temporary[str(path.relative_to(ROOT))]=meta(path)
    assert len(owned_temporary)==2
    if CASE=='graceful':
        manager.StopUnit(main,'replace')
        wait(lambda:(TREE/'results/post-result.json').exists(),120)
        main_result=read('main-result.json');assert main_result['report']['status']=='staged-runner-stopped'
        assert not (TREE/'results/failure-result.json').exists()
    else:
        manager.KillUnit(main,'main',9)
        wait(lambda:(TREE/'results/failure-result.json').exists(),120)
        main_result=None
        final=state(main);assert final and final['active']=='failed' and final['result']=='signal' and final['restarts']==0
        assert read('failure-result.json')['status']=='staged-recovery-stopped'
    post=read('post-result.json');assert post['status']=='staged-recovery-stopped' and not post['startDispatched'] and not post['credentialsRead']
    final_state=json.loads((TREE/'var/lib/ido-mobile-candidate-v1/state.json').read_bytes())
    assert final_state['status']=='stopped' and not final_state['resources']['container'] and not final_state['resources']['network']
    assert final_state['resources']['volume']==handoff_result['after']['resources']['volume']
    event_rows=events()
    assert sum(row['role']=='main' and row['event']=='entry' for row in event_rows)==1
    assert not any(row['event']=='notify-READY=1' for row in event_rows)
    assert not any(row['event']=='credential-file-open' and row['name'] in ('tls','ai') for row in event_rows)
    result=dict(case=CASE,managerMain=state(main),activeBeforeDbHealthy=before_ready,healthyManager=current,
        handoff=handoff_result,main=main_result,post=post,failure=read('failure-result.json') if CASE=='crash' else None,
        finalState=final_state,events=event_rows,realDatabaseIds=healthy['databaseIds'])
except BaseException as error:
    errors.append(dict(code='LOCAL_SYSTEMD_DB_FAILED',type=type(error).__name__))
    # Fixed public projections only; no exception body/credential material.
    result['failureUnits']={name:state(name) for name in owned}
    result['events']=events()
    for name in ('handoff-result.json','main-result.json','post-result.json','failure-result.json'):
        if (TREE/'results'/name).exists():result[name]=read(name)
finally:
    units_removed=False
    try:
        for name in (main,recovery,handoff):
            if name in owned and state(name) is not None:manager.StopUnit(name,'replace')
        for name in (main,recovery,handoff):
            if name not in owned:continue
            wait(lambda:state(name) is None or state(name)['active'] in ('inactive','failed'),60)
            if state(name) is not None:manager.ResetFailedUnit(name)
            wait(lambda:state(name) is None,15)
        units_removed=True
    except BaseException as error:errors.append(dict(code='OWNED_UNIT_CLEANUP_FAILED',type=type(error).__name__))
    bridge_result=None
    if bridge is not None:
        try:bridge_result=bridge.close()
        except BaseException as error:errors.append(dict(code='OWNED_BRIDGE_CLEANUP_FAILED',type=type(error).__name__))
    unchanged=global_before=={name:meta(name) for name in FIXED}
    if not unchanged:errors.append(dict(code='GLOBAL_PATH_CHANGED'))
    boot_after=boot_identity()
    if boot_after!=boot_before:errors.append(dict(code='BOOT_OR_MANAGER_CHANGED'))
    for path,(expected,digest) in files.items():
        assert meta(path)==expected
        if digest is not None:assert hashlib.sha256(path.read_bytes()).hexdigest()==digest
    for path,(expected,target) in links.items():assert meta(path)==expected and os.readlink(path)==target
    expected={str(path.relative_to(ROOT)) for path in files}|{str(path.relative_to(ROOT)) for path in links}|{str(path.relative_to(ROOT)) for path,_ in dirs}
    actual={str(path.relative_to(ROOT)) for path in ROOT.rglob('*')}
    extras=actual-expected
    phase='launch0149-phase-'+json.loads(zlib.decompress(base64.b64decode(C['newFiles']['runtime/staged-plan.json'])))['operationId']+'.json'
    allowed={'root/results/'+name for name in ('events.jsonl','handoff-result.json','main-result.json','post-result.json','failure-result.json')}
    allowed.update({'root/var/lib/ido-mobile-candidate-v1/'+name for name in ('owner.lock','state.json',phase)})
    allowed.update({'root/run/credentials/'+main+'/'+name for name in ('runtime','tls','ai')})
    allowed.update(owned_temporary)
    if not extras<=allowed:errors.append(dict(code='UNEXPECTED_OWNED_PATHS',paths=sorted(extras-allowed)))
    proof=dict(format='ido-real-systemd-two-db-local-fixture-v1',status='passed' if not errors else 'failed',runId=RUN,
        case=CASE,result=result,errors=errors,sourcePins=P['pins'],managerVersion=str(dbus.Interface(obj,'org.freedesktop.DBus.Properties').Get('org.freedesktop.systemd1.Manager','Version')),
        bridge=bridge_result,unitsRemoved=units_removed,ownedUnitCount=len(owned),globalPathsUnchanged=unchanged,
        bootBefore=boot_before,bootAfter=boot_after,bootStable=boot_after==boot_before,
        fixtureDirectory=str(ROOT),fixtureDirectoryRemoved=False,
        realManager=True,realDatabaseServices=len(result.get('realDatabaseIds',{})),
        realTemplateHandoff='handoff' in result or result.get('handoff-result.json',{}).get('status')=='handoff-applied',
        originalRuntimeCore=True,originalJournalLock=True,
        actualCredentialParser=True,syntheticCredential=True,encryptedCredentialDecryptionVerified=False,
        fixtureUser='nobody',fixtureUid=UID,productionUidVerified=False,old110FullStackRun=False,
        realRootDeploymentLease=False,writerQuiescenceVerified=False,productionUnitAuthentication=False,
        namespaceMirrorSynthetic=True,watchdogIntervalSubstitution=False,fullProductionSystemdIntegrationVerified=False,
        ownedEmptyAttachmentDirectories=list(owned_temporary),attachmentDirectoriesRemainingAfterOwnerStop=[name for name in owned_temporary if (ROOT/name).exists()],
        productionEvidence=False,deploymentReady=False)
    if not errors and units_removed:
        for relative in sorted(extras,key=lambda value:(value.count('/'),value),reverse=True):
            path=ROOT/relative;info=path.lstat()
            if relative in owned_temporary:
                assert meta(path)==owned_temporary[relative] and stat.S_ISDIR(info.st_mode) and not any(path.iterdir())
                path.rmdir()
            else:
                assert stat.S_ISREG(info.st_mode) and info.st_uid in (0,UID) and info.st_nlink==1
                path.unlink()
        for path in files:path.unlink()
        for path in links:path.unlink()
        for path,expected in reversed(dirs):assert meta(path)[:5]==expected;path.rmdir()
        ROOT.rmdir();proof['fixtureDirectoryRemoved']=True
    else:proof['failedFixturePreserved']=True
    print(json.dumps(proof,sort_keys=True))
