"""Explicit local integration of the maintenance prefix, never a host command.

Windows --local loads reviewed bytes into a random root-owned WSL directory.
Manager, root flock and parent/child records are real; old owner, resource
registry, admission and other-trigger authentication are synthetic fixtures.
"""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import uuid


def pin(raw):
    return dict(bytes=len(raw), sha256=hashlib.sha256(raw).hexdigest())


def windows_main():
    parser = argparse.ArgumentParser()
    choice = parser.add_mutually_exclusive_group(required=True)
    choice.add_argument('--prepare-only', action='store_true')
    choice.add_argument('--local', action='store_true')
    parser.add_argument('--module-directory', type=Path)
    parser.add_argument('--artifacts', type=Path)
    args = parser.parse_args()
    here = Path(__file__).resolve().parent
    dependencies = (args.module_directory or here).resolve(strict=True)
    sources = {name: here / name for name in ('maintenance_flow.py', 'test_maintenance_flow.py')}
    sources.update({name: dependencies / name for name in ('deployment_lease.py', 'maintenance_journal.py', 'cooperative_unit_control.py')})
    raw = {name: path.read_bytes() for name, path in sources.items()}
    for name, data in raw.items():
        assert b'\r' not in data and not sources[name].is_symlink()
        compile(data, name, 'exec')
    pins = {name: pin(data) for name, data in raw.items()}
    if args.prepare_only:
        print(json.dumps(dict(status='prepared-read-only', sourcePins=pins, systemdInvoked=False)))
        return
    artifacts = (args.artifacts or here.parents[1] / '.tmp').resolve(strict=True)
    assert '.tmp' in artifacts.parts and artifacts.is_dir()
    out = artifacts / ('mainline-stop-validation-' + uuid.uuid4().hex)
    out.mkdir()
    root = '/run/ido-mainline-stop-' + str(uuid.uuid4())
    payload = dict(root=root, files={name: base64.b64encode(data).decode() for name, data in raw.items()}, pins=pins)
    bootstrap = '''import base64,hashlib,json,os,pathlib,sys
p=json.loads(base64.b64decode(PAYLOAD));root=pathlib.Path(p['root'])
assert os.geteuid()==0 and root.parent==pathlib.Path('/run') and not root.exists()
root.mkdir(mode=0o700)
for name,encoded in p['files'].items():
 data=base64.b64decode(encoded,validate=True);assert hashlib.sha256(data).hexdigest()==p['pins'][name]['sha256']
 with (root/name).open('xb') as stream:stream.write(data)
 (root/name).chmod(0o444)
sys.path.insert(0,str(root))
exec(compile((root/'test_maintenance_flow.py').read_bytes(),str(root/'test_maintenance_flow.py'),'exec'),
 {'__name__':'__main__','__fixture_root__':str(root),'__source_pins__':p['pins']})
'''
    script = 'PAYLOAD=' + repr(base64.b64encode(json.dumps(payload).encode()).decode()) + '\n' + bootstrap
    process = subprocess.run(['C:/Windows/System32/wsl.exe', '-d', 'Ubuntu', '-u', 'root', '--exec',
        '/usr/bin/python3', '-I', '-B', '-'], input=script.encode(), capture_output=True, timeout=180)
    (out/'stdout.bin').write_bytes(process.stdout)
    (out/'stderr.bin').write_bytes(process.stderr)
    assert all(path.read_bytes() == raw[name] for name, path in sources.items())
    reports = [json.loads(line) for line in process.stdout.splitlines() if line.startswith(b'{')]
    assert len(reports) == 1, 'Inspect retained local stdout/stderr'
    report = reports[0]
    report.update(exitCode=process.returncode, sourcePins=pins,
                  stdout=pin(process.stdout), stderr=pin(process.stderr), sourcePinsStable=True)
    (out/'proof.json').write_text(json.dumps(report, ensure_ascii=False, indent=2)+'\n', encoding='utf8', newline='\n')
    print(json.dumps(dict(status=report['status'], evidence=str(out/'proof.json'), cases=len(report['cases']),
        cleanupConfirmed=report['cleanupConfirmed'], exitCode=process.returncode)))
    assert process.returncode == 0 and report['status'] == 'passed' and report['cleanupConfirmed']


def linux_main(root, source_pins):
    import copy
    import dbus
    import shutil
    import signal
    import stat
    import time
    import deployment_lease as L
    import maintenance_journal as M
    import cooperative_unit_control as C
    import maintenance_flow as F
    assert os.geteuid() == 0 and Path('/proc/1/comm').read_text().strip() == 'systemd'
    root = Path(root)
    assert root.parent == Path('/run') and root.name.startswith('ido-mainline-stop-')
    identity = (root.stat().st_dev, root.stat().st_ino)
    bus = dbus.SystemBus()
    manager = dbus.Interface(bus.get_object('org.freedesktop.systemd1', '/org/freedesktop/systemd1'),
                             'org.freedesktop.systemd1.Manager')
    def wait(fn):
        deadline = time.monotonic()+8
        while time.monotonic() < deadline:
            if fn(): return
            time.sleep(.03)
        raise RuntimeError('LOCAL_WAIT_TIMEOUT')
    def source_ok():
        return all(pin((root/name).read_bytes()) == value for name,value in source_pins.items())
    cases=[]; all_units_removed=True
    for scenario in ('success', 'missing-other-control', 'owner-stop-response-lost', 'resources-not-proven'):
        row=dict(case=scenario,status='running',realSystemd=True,originalOwnerSynthetic=True)
        base=root/scenario;base.mkdir(mode=0o700)
        private=base/'deployment';private.mkdir(mode=0o700)
        gate=base/'admission-open';gate.write_bytes(b'open')
        owner=base/'owner.json'
        units=[]; refs=[]; pending=[]; journal=None; lease=None
        prefix='ido-mainline-'+uuid.uuid4().hex
        main=prefix+'-main.service';recovery=prefix+'-recovery.service'
        worker=prefix+'-backup.service';timer=prefix+'-backup.timer'
        F.MAIN,F.RECOVERY,F.UNITS=main,recovery,(main,recovery)
        try:
            progress=M.canonical(dict(format='ido-ai-deployment-progress-v1',executionId=L.EXECUTION,
                manifestSha256=L.MANIFEST,revision=289,phase='opened',fixtureOnly=True))
            for name,data in (('lock',b''),('progress.json',progress)):
                with (private/name).open('xb') as stream:stream.write(data)
                (private/name).chmod(0o600)
            lease=L._Lease(private,L.EXECUTION,L.MANIFEST,M.sha(progress),source_ok,lambda raw:raw==progress)
            selected=dict(format='ido-cooperating-unit-inventory-v1',domains=[dict(role='backup',timer=timer,
                service=worker,sourceEvidenceSha256=M.sha(b'synthetic-source'),lockProtocol='original-root-lease-before-and-throughout')])
            full=M.canonical(dict(format='ido-maintenance-trigger-inventory-v1',domains=[*selected['domains'],
                dict(role='old-owner',control='stop-old-owner',main=main,recovery=recovery),
                dict(role='certbot',control='fixture-not-running'),dict(role='signer',control='fixture-no-writes')]))
            plan=dict(format='ido-launch0149-maintenance-plan-v1',executionId=L.EXECUTION,
                operationId=str(uuid.uuid4()),sourceCommit=M.SOURCE,progressRevision=289,
                expiresAt=int(time.time())+600,recoveryMode='stop-only-no-replay',
                **{key:M.sha(key.encode()) for key in M.HASH_FIELDS})
            plan.update(progressSha256=M.sha(progress),triggerInventorySha256=M.sha(full))
            journal=M.MaintenanceJournal.create(lease,plan,lambda v:v==plan,lambda *_:source_ok())
            initial=dict(format='ido-linux-supervisor-state-v1',executionId=L.EXECUTION,
                authoritySha256=plan['authoritySha256'],runtimeTemplateSha256=plan['fromTemplateSha256'],
                revision=10,status='ready',pending=None,resources={
                    kind:{role:('ido-mobile-candidate-v1-'+L.EXECUTION+'-'+role if kind=='volume'
                               else M.sha((kind+role).encode())) for role in roles} for kind,roles in F.ROLES.items()})
            owner.write_bytes(M.canonical(initial));owner.chmod(0o600)
            def ex(argv):
                return dbus.Array([dbus.Struct((argv[0],dbus.Array(argv,signature='s'),False),signature='sasb')],signature='(sasb)')
            def start(name, properties):
                pending.append(name)
                manager.StartTransientUnit(name,'fail',dbus.Array([dbus.Struct((key,value),signature='sv')
                    for key,value in properties],signature='(sv)'),dbus.Array([],signature='(sa(sv))'))
                units.append(name);pending.remove(name)
                manager.RefUnit(name);refs.append(name)
                wait(lambda:C.observe(name)['activeState']=='active')
            common=[('Type',dbus.String('exec')),('Restart',dbus.String('no')),
                ('StandardOutput',dbus.String('null')),('StandardError',dbus.String('null')),
                ('TimeoutStopUSec',dbus.UInt64(3000000))]
            # Real manager stops a synthetic owner, whose stop-post changes only
            # this fixture registry. No production runner or Docker is implied.
            post="""import json,os,pathlib,sys
p=pathlib.Path(sys.argv[1]);v=json.loads(p.read_bytes());v['revision']+=1
v['status']='stopped';v['resources']['container']={};v['resources']['network']={}
t=p.with_suffix('.pending');f=t.open('x');json.dump(v,f);f.flush();os.fsync(f.fileno());f.close()
os.chmod(t,0o600);os.replace(t,p);fd=os.open(p.parent,os.O_DIRECTORY);os.fsync(fd);os.close(fd)
"""
            start(main,common+[('ExecStart',ex(['/usr/bin/sleep','120'])),
                ('ExecStopPost',ex(['/usr/bin/python3','-I','-B','-c',post,str(owner)]))])
            start(recovery,common+[('RemainAfterExit',dbus.Boolean(True)),('ExecStart',ex(['/usr/bin/true']))])
            start(worker,common+[('ExecStart',ex(['/usr/bin/sleep','120']))])
            start(timer,[('RemainAfterElapse',dbus.Boolean(True)),('TimersMonotonic',dbus.Array([
                dbus.Struct(('OnActiveSec',dbus.UInt64(600000000)),signature='st')],signature='(st)'))])
            original_stop=F.stop_owner_command;dispatch=[]
            def execute():
                dispatch.append('stop-main-and-recovery');original_stop()
                if scenario=='owner-stop-response-lost':raise TimeoutError('injected response loss')
            def others(raw):
                assert raw==full
                if scenario=='missing-other-control':return {'certbot':dict(state='suppressed',evidenceSha256=M.sha(b'fixture'))}
                return {role:dict(state='verified-no-writes',evidenceSha256=M.sha((role+'-fixture').encode())) for role in ('certbot','signer')}
            def close_gate():
                gate.unlink();fd=os.open(base,os.O_DIRECTORY);os.fsync(fd);os.close(fd)
            def unit_auth():
                for name in units:
                    path=manager.GetUnit(name)
                    properties=dbus.Interface(bus.get_object('org.freedesktop.systemd1',path),'org.freedesktop.DBus.Properties')
                    if not properties.Get('org.freedesktop.systemd1.Unit','Transient'):return False
                return source_ok()
            flow=F.MaintenanceFlow(journal,full,selected,
                authenticate_inventory=lambda raw,value:raw==full and value==selected and source_ok(),
                authenticate_other_controls=others,close_admission=close_gate,
                verify_admission_closed=lambda:not gate.exists(),verify_owner_units=unit_auth,
                read_owner_state=lambda:json.loads(owner.read_bytes()),
                verify_resources_stopped=lambda before,after:scenario!='resources-not-proven'
                    and before==initial and after['resources']['volume']==initial['resources']['volume'],
                execute_stop=execute,stop_timeout=8)
            result=flow.run_until_owner_stopped();snapshot=journal.snapshot()
            if scenario=='success':
                assert result['status']=='old-owner-stopped-awaiting-quiescence-and-handoff',result
                assert result['completedStages']==['close-admission','suppress-writers','stop-old-owner']
                assert snapshot['revision']==6 and snapshot['lastPhase']=='confirmed'
                assert len(dispatch)==1 and not gate.exists()
            elif scenario=='missing-other-control':
                assert result['status']=='refused' and result['stage']=='preflight' and gate.exists()
                assert snapshot['revision']==0 and not dispatch
            else:
                assert result['status']=='unknown' and result['stage']=='stop-old-owner',result
                assert snapshot['revision']==5 and snapshot['lastPhase']=='attempted' and len(dispatch)==1
                assert not gate.exists()
            try:flow.run_until_owner_stopped()
            except ValueError as error:assert str(error)=='FLOW_ALREADY_ATTEMPTED'
            else:raise AssertionError('UNEXPECTED_REPLAY')
            assert len(dispatch)==(0 if scenario=='missing-other-control' else 1)
            row.update(status='passed',result=result,parent=snapshot,ownerStopDispatches=len(dispatch),
                repeatedRunRefused=True,actualUnitCreationAcknowledgements=len(units))
        except BaseException as error:
            row.update(status='failed',errorType=type(error).__name__,errorText=str(error)[:600])
        finally:
            try:
                assert not pending,'UNKNOWN_UNIT_CREATION_RETAINED'
                for name in reversed(units):
                    manager.StopUnit(name,'replace');wait(lambda:C.drained(C.observe(name)))
                for name in reversed(refs):manager.UnrefUnit(name)
                for name in units:
                    def gone():
                        try:manager.GetUnit(name);return False
                        except dbus.DBusException as error:
                            if error.get_dbus_name()=='org.freedesktop.systemd1.NoSuchUnit':return True
                            raise
                    wait(gone)
                row['ownUnitsRemoved']=True
            except BaseException as error:
                all_units_removed=False;row.update(status='failed',cleanupErrorType=type(error).__name__)
            if journal:journal.close()
            if lease:lease.close()
            cases.append(row)
    cleanup=False
    if all_units_removed:
        assert (root.stat().st_dev,root.stat().st_ino)==identity and root.resolve()==root
        for path in root.rglob('*'):
            info=path.lstat()
            assert info.st_uid==0 and not stat.S_ISLNK(info.st_mode)
            assert stat.S_ISDIR(info.st_mode) or (stat.S_ISREG(info.st_mode) and info.st_nlink==1)
        shutil.rmtree(root);cleanup=not root.exists()
    report=dict(format='ido-maintenance-flow-local-integration-v1',status='passed' if all(row['status']=='passed' for row in cases) and cleanup else 'failed',
        cases=cases,actualManagerCasesCompleted=sum('result' in row for row in cases),cleanupConfirmed=cleanup,
        realRootLeaseAndParentChildJournals=True,realSystemctlStop=True,originalOwnerSynthetic=True,
        resourceRegistrySynthetic=True,productionInventoryAuthenticated=False,fullServerFlowVerified=False,
        dockerOperations=0,databaseWrites=0,serverActions=0,deploymentReady=False)
    print(json.dumps(report,sort_keys=True),flush=True)
    if report['status']!='passed':raise SystemExit(1)


if __name__ == '__main__':
    if sys.platform == 'win32':windows_main()
    else:
        if '__fixture_root__' not in globals():raise SystemExit('EXPLICIT_LOCAL_FIXTURE_REQUIRED')
        linux_main(__fixture_root__, __source_pins__)
