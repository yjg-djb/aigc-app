"""Inside local WSL: only UUID-owned transient units and an exclusive /run tree."""
import base64
import hashlib
import json
import os
from pathlib import Path
import stat
import time
import uuid
import dbus

P = __payload__
RUN = str(uuid.UUID(P['runId']))
ROOT = Path('/run/ido-staged-manager-test-'+RUN)
UNIT_PREFIX = 'ido-staged-manager-test-'+RUN
assert os.geteuid() == 0 and Path('/proc/1/comm').read_text().strip() == 'systemd'
assert not ROOT.exists() and not ROOT.is_symlink()
os.mkdir(ROOT, 0o700)
marker = RUN.encode()
files = {}
for name, encoded in P['files'].items():
    assert name in ('manager-fixture.py', 'staged-runner.py', 'staged-owner.py', 'staged-protocol.py')
    raw = base64.b64decode(encoded, validate=True)
    assert hashlib.sha256(raw).hexdigest() == P['pins'][name]['sha256'] and len(raw) == P['pins'][name]['bytes']
    files[name] = raw
files['owner-marker'] = marker
for name, raw in files.items():
    fd = os.open(ROOT/name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o400)
    with os.fdopen(fd, 'wb') as sink:
        sink.write(raw)
bus = dbus.SystemBus()
manager = dbus.Interface(bus.get_object('org.freedesktop.systemd1', '/org/freedesktop/systemd1'), 'org.freedesktop.systemd1.Manager')
owned = {}
records = []
errors = []


def unit_state(name):
    try:
        path = manager.GetUnit(name)
    except dbus.DBusException as error:
        if error.get_dbus_name() == 'org.freedesktop.systemd1.NoSuchUnit':
            return None
        raise
    obj = bus.get_object('org.freedesktop.systemd1', path)
    properties = dbus.Interface(obj, 'org.freedesktop.DBus.Properties')
    unit = properties.GetAll('org.freedesktop.systemd1.Unit')
    service = properties.GetAll('org.freedesktop.systemd1.Service')
    args = service['ExecStart'][0][1] if service['ExecStart'] else []
    expected = owned[name]
    assert bool(unit['Transient']) and str(unit['Id']) == name and list(map(str, args)) == expected
    return dict(active=str(unit['ActiveState']), sub=str(unit['SubState']), result=str(service['Result']),
        mainPid=int(service['MainPID']), restarts=int(service['NRestarts']), type=str(service['Type']),
        watchdogUsec=int(service['WatchdogUSec']), fragmentPath=str(unit['FragmentPath']))


def exec_property(argv):
    return dbus.Array([dbus.Struct((dbus.String(argv[0]), dbus.Array(argv, signature='s'), dbus.Boolean(False)), signature='sasb')], signature='(sasb)')


def properties(values):
    return dbus.Array([dbus.Struct((dbus.String(k), v), signature='sv') for k,v in values], signature='(sv)')


def argv(case, role):
    return ['/usr/bin/python3', '-I', '-B', str(ROOT/'manager-fixture.py'), str(ROOT), case, role]


def read_events(case):
    path = ROOT/case/'events.jsonl'
    return [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []


def wait_for(fn, timeout=15):
    deadline = time.monotonic()+timeout
    while time.monotonic() < deadline:
        result = fn()
        if result:
            return result
        time.sleep(.05)
    raise RuntimeError('FIXTURE_CONDITION_TIMEOUT')


def cleanup_units():
    for name in reversed(list(owned)):
        value = unit_state(name)
        if value is not None:
            manager.StopUnit(name, 'replace')
    for name in reversed(list(owned)):
        wait_for(lambda: (unit_state(name) is None or unit_state(name)['active'] in ('inactive', 'failed')), 10)
        if unit_state(name) is not None:
            manager.ResetFailedUnit(name)
    for name in owned:
        wait_for(lambda: unit_state(name) is None, 10)


try:
    for case in ('graceful', 'watchdog', 'exit'):
        folder = ROOT/case
        os.mkdir(folder, 0o700)
        state = dict(status='stopped', runtimeTemplateSha256='b'*64, pending=None,
            resources=dict(container={},network={},volume={role:'ido-mobile-candidate-v1-34bcd68236c945dcaa6c181b1d505867-'+role for role in ('app-db','identity-db')}))
        for name, value in (('state.json', state), ('phase.json', None)):
            fd = os.open(folder/name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
            with os.fdopen(fd,'w') as sink: json.dump(value,sink)
        main = UNIT_PREFIX+'-'+case+'.service'
        recovery = UNIT_PREFIX+'-'+case+'-recovery.service'
        for name, role in ((main,'main'),(recovery,'failure')):
            try:
                manager.GetUnit(name)
            except dbus.DBusException as error:
                assert error.get_dbus_name() == 'org.freedesktop.systemd1.NoSuchUnit'
            else:
                raise RuntimeError('OWNED_NAME_ALREADY_EXISTS')
            owned[name] = argv(case,role)
        common = [('Restart',dbus.String('no')),('User',dbus.String('root')),
            ('NoNewPrivileges',dbus.Boolean(True)),('LimitCORE',dbus.UInt64(0)),('LimitCORESoft',dbus.UInt64(0)),
            ('TimeoutStopUSec',dbus.UInt64(5000000)),('KillMode',dbus.String('mixed')),
            ('StandardOutput',dbus.String('null')),('StandardError',dbus.String('null'))]
        primary = properties(common+[
            ('Description',dbus.String('Owned local staged runner manager fixture '+RUN)),
            ('Type',dbus.String('exec')),('NotifyAccess',dbus.String('main')),
            ('WatchdogUSec',dbus.UInt64(2000000)),('RuntimeMaxUSec',dbus.UInt64(20000000)),
            ('ExecStart',exec_property(argv(case,'main'))),('ExecStopPost',exec_property(argv(case,'post'))),
            ('OnFailure',dbus.Array([recovery],signature='s'))])
        secondary = properties(common+[
            ('Description',dbus.String('Owned local stop-only recovery fixture '+RUN)),
            ('Type',dbus.String('oneshot')),('RemainAfterExit',dbus.Boolean(True)),
            ('ExecStart',exec_property(argv(case,'failure')))])
        auxiliary = dbus.Array([dbus.Struct((dbus.String(recovery),secondary),signature='sa(sv)')],signature='(sa(sv))')
        manager.StartTransientUnit(main,'fail',primary,auxiliary)
        active = wait_for(lambda: (lambda s: s if s and s['active']=='active' else None)(unit_state(main)),5)
        before_ready = not any(row['event']=='synthetic-db-ready' for row in read_events(case))
        assert before_ready and active['type']=='exec' and active['mainPid']>0 and active['watchdogUsec']==2000000
        wait_for(lambda: sum(row['event']=='notify-WATCHDOG=1' for row in read_events(case))>=2,5)
        if case=='graceful':
            manager.StopUnit(main,'replace')
            wait_for(lambda: (folder/'post-result.json').exists(),8)
        else:
            failed = wait_for(lambda: (lambda s:s if s and s['active']=='failed' else None)(unit_state(main)),10)
            assert failed['result']==('watchdog' if case=='watchdog' else 'exit-code') and failed['restarts']==0
            wait_for(lambda:(folder/'failure-result.json').exists(),8)
        events = read_events(case)
        assert sum(row['event']=='synthetic-start-dispatched' for row in events)==1
        assert not any(row['event']=='notify-READY=1' for row in events)
        for index,row in enumerate(events):
            if row['event']=='notify-WATCHDOG=1':
                assert any(prior['event']=='synthetic-health-check-passed' for prior in events[:index])
        post = json.loads((folder/'post-result.json').read_bytes())
        assert post['status']=='staged-recovery-stopped' and post['credentialsRead'] is False and post['startDispatched'] is False
        results = {'post':post}
        if case=='graceful':
            assert not (folder/'failure-result.json').exists()
            results['main']=json.loads((folder/'main-result.json').read_bytes())
            assert results['main']['status']=='staged-runner-stopped'
        else:
            recovery_result=json.loads((folder/'failure-result.json').read_bytes())
            assert recovery_result['status']=='staged-recovery-stopped' and recovery_result['startDispatched'] is False
            results['failure']=recovery_result
            post_stop = next(i for i,row in enumerate(events) if row['role']=='post' and row['event'].startswith('stop-only'))
            failure_stop = next(i for i,row in enumerate(events) if row['role']=='failure' and row['event'].startswith('stop-only'))
            assert post_stop < failure_stop
        records.append(dict(case=case,typeExecActiveBeforeSyntheticDbReady=before_ready,
            managerFinal=unit_state(main),events=events,results=results))
except Exception as error:
    errors.append(dict(code='LOCAL_MANAGER_FIXTURE_FAILED',type=type(error).__name__))
finally:
    cleanup_error = None
    try: cleanup_units()
    except Exception as error: cleanup_error = type(error).__name__
    proof = dict(format='ido-local-staged-manager-fixture-v1',status='passed' if not errors and cleanup_error is None else 'failed',
        runId=RUN,records=records,errors=errors,cleanupError=cleanup_error,
        sourcePins=P['pins'],realManagerVersion=str(dbus.Interface(bus.get_object('org.freedesktop.systemd1','/org/freedesktop/systemd1'),'org.freedesktop.DBus.Properties').Get('org.freedesktop.systemd1.Manager','Version')),
        managerBehaviorVerified=not errors and cleanup_error is None,fullStagedSystemdIntegrationVerified=False,
        realDatabases=False,realCredentialRead=False,realDeploymentLease=False,realTemplateHandoff=False,
        intervalSubstitution=dict(testWatchdogSeconds=2,productionWatchdogSeconds=300,testCheckSeconds=.2,productionCheckSeconds=10),
        existingUnitsChanged=False,globalConfigurationChanged=False,serverChanged=False,
        unitsRemoved=cleanup_error is None,fixtureDirectory=str(ROOT),fixtureDirectoryRemoved=False)
    for name, raw in files.items():
        assert (ROOT/name).read_bytes()==raw
    evidence_files = {}
    allowed = {'state.json','phase.json','events.jsonl','owner.lock','main-result.json','post-result.json','failure-result.json'}
    for folder in (ROOT/name for name in ('graceful','watchdog','exit')):
        if not folder.exists(): continue
        assert not folder.is_symlink() and folder.parent==ROOT
        for item in folder.iterdir():
            info=item.lstat(); assert stat.S_ISREG(info.st_mode) and info.st_uid==0 and info.st_nlink==1 and item.name in allowed
            raw=item.read_bytes(); evidence_files[str(item.relative_to(ROOT))]=base64.b64encode(raw).decode()
    proof['fixtureEvidenceBase64']=evidence_files
    if not errors and cleanup_error is None:
        for folder in (ROOT/name for name in ('graceful','watchdog','exit')):
            for item in folder.iterdir(): item.unlink()
            folder.rmdir()
        assert set(p.name for p in ROOT.iterdir())==set(files)
        for name in files: (ROOT/name).unlink()
        ROOT.rmdir()
        proof['fixtureDirectoryRemoved']=True
    else:
        proof['failedFixturePreserved']=True
    print(json.dumps(proof,sort_keys=True))
