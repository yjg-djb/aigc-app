"""Systemd root-channel lifetime and stop-only cleanup, after sealed selection.

This is the runtime boundary, not an installer or a complete release controller.
The sealed adapter must authenticate the release and supply the original lease.
"""
import fcntl
import json
import os
from pathlib import Path
import re
import signal
import socket
import subprocess
import time

import deployment_lease as L
import maintenance_backup as B
import release_activation as A
import root_runtime_control as C

require=B.require


def render_unit(config,entry,capsule,digest):
    """New root guardian unit, installed only by a separately authorized loader."""
    paths=[entry,capsule,config['leaseDirectory'],str(Path(config['selection']['endpointDirectory']).parent),
        config['selection']['admissionDirectory']]
    require(all(re.fullmatch(r'/[A-Za-z0-9_./-]+',str(p)) and '..' not in Path(p).parts for p in paths)
        and re.fullmatch('[a-f0-9]{64}',digest) is not None,'GUARDIAN_UNIT_PATHS')
    require(Path(config['recordDirectory']).parent==Path(config['leaseDirectory']),'GUARDIAN_RECORD_LOCATION')
    args=str(entry)+' {role} '+str(capsule)+' '+digest
    return ('[Unit]\nDescription=IDO 0149 root runtime guardian\n[Service]\nType=exec\nUser=root\nGroup=root\n'
        'ExecStart=/usr/bin/python3 -I -B '+args.format(role='serve')+'\n'
        'ExecStopPost=/usr/bin/python3 -I -B '+args.format(role='stop')+'\n'
        'Restart=no\nNotifyAccess=main\nWatchdogSec=60\nWatchdogSignal=SIGKILL\n'
        'TimeoutStartSec=60\nTimeoutStopSec=330\nKillMode=control-group\nUMask=0077\n'
        'NoNewPrivileges=yes\nPrivateTmp=yes\nProtectSystem=strict\nProtectHome=yes\nLimitCORE=0\n'
        'ReadWritePaths='+' '.join(sorted(set(map(str,paths[2:]))|{'/run/systemd/system'}))+'\n').encode()


def systemctl(*args):
    p=subprocess.run(['/usr/bin/systemctl','--no-pager',*args],stdin=subprocess.DEVNULL,
        capture_output=True,timeout=15,env={'PATH':'/usr/bin:/bin','LC_ALL':'C','SYSTEMD_PAGER':''})
    require(p.returncode==0 and len(p.stdout)<=131072,'GUARDIAN_SYSTEMCTL_UNCONFIRMED')
    return p.stdout


def unit(name):
    require(re.fullmatch(r'[a-z0-9-]+\.service',name) is not None,'GUARDIAN_UNIT_NAME')
    raw=systemctl('show','--property=Id,MainPID,ControlPID,InvocationID,ActiveState,SubState,Restart,NRestarts,User,WatchdogUSec,NotifyAccess,NeedDaemonReload,Job','--',name)
    result=dict(line.split('=',1) for line in raw.decode().splitlines())
    require(result['Id']==name,'GUARDIAN_UNIT_ALIAS')
    return result


def directory_identity(path,mode):
    fd,value=C.directory(path,0,mode)
    os.close(fd);return list(value)


def self_unit(config,role):
    observed=unit(config['guardianUnit'])
    require(observed['User']=='root' and observed['Restart']=='no' and observed['NRestarts']=='0'
        and observed['NeedDaemonReload']=='no' and observed['NotifyAccess']=='main'
        and observed['WatchdogUSec']=='1min','GUARDIAN_SELF_CONFIG')
    require(observed['MainPID' if role=='serve' else 'ControlPID']==str(os.getpid())
        and observed['InvocationID']==os.environ.get('INVOCATION_ID')
        and re.fullmatch('[a-f0-9]{32}',observed['InvocationID']) is not None,'GUARDIAN_SELF_PROCESS')
    return observed


def notify():
    require(os.environ.get('WATCHDOG_USEC')=='60000000'
        and os.environ.get('WATCHDOG_PID',str(os.getpid()))==str(os.getpid()),'GUARDIAN_WATCHDOG_SCOPE')
    target=os.environ['NOTIFY_SOCKET'];target='\0'+target[1:] if target.startswith('@') else target
    with socket.socket(socket.AF_UNIX,socket.SOCK_DGRAM) as channel:
        channel.settimeout(1);require(channel.sendto(b'WATCHDOG=1',target)==10,'GUARDIAN_WATCHDOG_SEND')


def accepted(control):
    if not control.granted:return None
    fd=os.open('launch0149-activation-'+control.selection['operationId'],
        os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW|os.O_CLOEXEC,dir_fd=control.owner)
    try:
        try:raw=C.read_at(fd,'handoff-accepted.json',1000,0o400)
        except FileNotFoundError:return None
    finally:os.close(fd)
    grant=A.root_grant(control.grant_path)[0];value=json.loads(grant)
    expected=dict(format='ido-launch0149-runtime-handoff-v1',grantSha256=B.sha(grant),
        acceptanceSha256=value['acceptanceSha256'],operationId=control.selection['operationId'],
        scope='same-process-until-stop',coldStartAuthorized=False,deploymentReady=False)
    require(raw==B.canonical(expected),'GUARDIAN_ACCEPTED_BINDING')
    require(A.manager_binding(A.systemd_identity(),control.process)==control.prepared,'GUARDIAN_OWNER_CHANGED')
    control.guard();control.recheck_paths()
    require(control.gate.verify() is True,'GUARDIAN_GATE_CLOSED')
    return dict(grantSha256=B.sha(grant),acceptedSha256=B.sha(raw))


def check_maintenance_authority(adapter,control):
    """One fresh authentication per loop, or the request's stricter two checks.

    Only the sealed adapter can supply this callback. It must authenticate idle
    or unauthenticated traffic as well, and retain request pre/post checks.
    A legacy polling callback never qualifies as proof of authentication.
    """
    poll=getattr(adapter,'poll_maintenance_and_authenticate',None)
    if poll is None:
        control.guard();return False
    control.guard_state()
    require(callable(poll) and poll() is True,'GUARDIAN_MAINTENANCE_AUTHENTICATION')
    return True


def serve(config,package,adapter):
    """Exactly one original lease acquisition; never resume an old arm/attempt."""
    own=self_unit(config,'serve');package.recheck()
    lease,selection,authenticate,gate=adapter.prepare(config,package)
    require(type(lease) is L._Lease and selection==config['selection']
        and lease.private==Path(config['leaseDirectory'])
        and Path(config['recordDirectory']).parent==lease.private,'GUARDIAN_RELEASE_ADAPTER')
    path=Path(config['recordDirectory']);record=None;control=None
    stop=False;released=False;grant_raw=None;grant_identity=None;opened=False;started=time.monotonic()
    def stopping(*_):
        nonlocal stop
        stop=True
    for number in (signal.SIGTERM,signal.SIGINT):signal.signal(number,stopping)
    try:
        lease.assert_held();require(authenticate(selection) is True,'GUARDIAN_SOURCE_AUTHENTICATION')
        require(gate.verify() is False,'GUARDIAN_MUST_ARM_BEFORE_OPEN')
        manager=A.systemd_identity();process=C.peer_process(int(manager['MainPID']),1000,manager['InvocationID'])
        require(manager['unitFilesSha256']==selection['initialUnitFilesSha256'],'GUARDIAN_OWNER_UNIT_PIN')
        require(manager['User']==A.SERVICE_USER and manager['Restart']=='no','GUARDIAN_OWNER_UNIT')
        path.mkdir(mode=0o700,exist_ok=False);record=B.Directory(path)
        parent=os.open(path.parent,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
        try:os.fsync(parent)
        finally:os.close(parent)
        arm=dict(format='ido-launch0149-guardian-arm-v1',capsuleSha256=package.digest,
            guardianInvocationId=own['InvocationID'],guardianUnitSha256=B.sha(systemctl('cat','--',config['guardianUnit'])),
            ownerProcess=process,ownerUnit=config['ownerUnit'],operationId=selection['operationId'],
            bootId=process['bootId'],admissionDirectoryIdentity=directory_identity(selection['admissionDirectory'],0o755),
            lockPath=str(lease.private/'lock'),lockIdentity=list(lease.lock_identity))
        record.write('arm.json',B.canonical(arm))
        control=C.RootRuntimeControl(lease,selection,authenticate=authenticate,gate=gate,
            authorize_open=getattr(adapter,'authorize_open',None),
            release_configuration=getattr(adapter,'release_configuration',None),
            restore_workers=getattr(adapter,'restore_workers',None))
        selected=getattr(adapter,'control_selected',None)
        if selected is not None:
            require(callable(selected),'GUARDIAN_SELECTION_CALLBACK');selected(control)
        record.write('ready.json',B.canonical(dict(status='control-listening',process=process)))
        # No startup/readiness claim for the business application is emitted.
        while not stop:
            package.recheck();self_unit(config,'serve')
            gate_open=control.gate.verify()
            if gate_open is False and opened:break
            if gate_open is True:opened=True
            if not released:
                require(time.monotonic()-started<config['handoffTimeoutSeconds'],'GUARDIAN_HANDOFF_TIMEOUT')
            manager=A.systemd_identity()
            require(C.peer_process(int(manager['MainPID']),1000,manager['InvocationID'])==process,'GUARDIAN_OWNER_CHANGED')
            if released:
                require(A.root_grant(control.grant_path)==(grant_raw,grant_identity),'GUARDIAN_GRANT_CHANGED')
                require(A.manager_binding(manager,process)==control.prepared,'GUARDIAN_MANAGER_CHANGED')
            else:
                maintenance_polled=check_maintenance_authority(adapter,control)
                value=accepted(control)
                readiness=getattr(adapter,'acceptance_ready',None)
                if value is not None and readiness is not None:
                    require(callable(readiness),'GUARDIAN_ACCEPTANCE_READINESS_CALLBACK')
                    ready=readiness(control,value)
                    require(type(ready) is bool,'GUARDIAN_ACCEPTANCE_READINESS_RESULT')
                    if not ready:value=None
                if value is not None:
                    verify=getattr(adapter,'verify_acceptance',None)
                    if verify is not None:require(callable(verify) and verify(control,value) is True,'GUARDIAN_ACCEPTANCE_ADAPTER')
                    # The lease must not block scheduled backups forever. Store
                    # acceptance first; no further prepare/grant is authorized.
                    grant_raw,grant_identity=A.root_grant(control.grant_path)
                    record.write('runtime-accepted.json',B.canonical(value))
                    lease.close();released=True
                    record.write('lease-released.json',B.canonical(dict(status='released-after-accepted-handoff')))
            notify()
            poll=getattr(adapter,'poll_maintenance',None)
            if not released and not maintenance_polled and poll is not None:
                require(callable(poll) and poll() is True,'GUARDIAN_MAINTENANCE_CHANNEL')
            control.serve_one()
        return dict(status='guardian-stopping',leaseReleased=released)
    finally:
        # ExecStopPost owns gate close/revocation/unit stopping even on SIGKILL.
        if control is not None:control.close_handles()
        if record is not None:record.close()
        lease.close()


def read_optional(fd,name):
    try:return C.read_at(fd,name,0,0o400,131072)
    except FileNotFoundError:return None


def stop(config,package):
    """Independent ExecStopPost: never needs a live or unexpired release lease."""
    own=self_unit(config,'stop');package.recheck()
    record=B.Directory(config['recordDirectory'],fresh=False)
    fd=None;endpoint=None;lock=None
    result=dict(format='ido-launch0149-guardian-stop-v1',admissionClosed=False,grantRevoked=False,
        ownerStopDispatched=False,ownerUnitStopped=False,applicationResourcesVerified=False,automaticReplay=False)
    try:
        arm=json.loads(record.read('arm.json',16384));selection=config['selection']
        require(arm['capsuleSha256']==package.digest and arm['guardianInvocationId']==own['InvocationID']
            and arm['guardianUnitSha256']==B.sha(systemctl('cat','--',config['guardianUnit']))
            and arm['ownerUnit']==config['ownerUnit'] and arm['operationId']==selection['operationId']
            and arm['bootId']==Path('/proc/sys/kernel/random/boot_id').read_text().strip(),'GUARDIAN_STOP_SCOPE')
        fd,identity=C.directory(selection['admissionDirectory'],0,0o755)
        require(list(identity)==arm['admissionDirectoryIdentity'],'GUARDIAN_ADMISSION_CHANGED')
        try:raw=C.read_at(fd,'open.json',0,0o444)
        except FileNotFoundError:raw=None
        if raw is not None:
            require(raw==bytes.fromhex(config['admissionRecordHex']),'GUARDIAN_ADMISSION_RECORD')
            os.unlink('open.json',dir_fd=fd);os.fsync(fd)
        require('open.json' not in os.listdir(fd),'GUARDIAN_CLOSE_UNCONFIRMED');result['admissionClosed']=True
        # Renaming retains the exact grant as evidence while invalidating the
        # owner's runtime checks. Only this operation's process may be revoked.
        try:endpoint,_=C.directory(selection['endpointDirectory'],0,0o755)
        except FileNotFoundError:endpoint=None
        if endpoint is not None:
            try:raw=C.read_at(endpoint,'runtime-grant.json',0,0o444)
            except FileNotFoundError:raw=None
            if raw is not None:
                grant=json.loads(raw)
                require(grant['operationId']==arm['operationId'] and grant['process']==arm['ownerProcess'],
                    'GUARDIAN_REVOKE_SCOPE')
                require('runtime-grant.revoked.json' not in os.listdir(endpoint),'GUARDIAN_REVOKE_ALREADY_EXISTS')
                os.rename('runtime-grant.json','runtime-grant.revoked.json',src_dir_fd=endpoint,dst_dir_fd=endpoint)
                os.fsync(endpoint)
            require('runtime-grant.json' not in os.listdir(endpoint),'GUARDIAN_REVOKE_UNCONFIRMED')
        result['grantRevoked']=True
        # Serialize owner stop with a future deployment. Close/revoke above do
        # not wait for this lock. Busy/changed lock is an explicit unknown stop.
        lock=os.open(arm['lockPath'],os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC)
        require(list(L._metadata(os.fstat(lock)))==arm['lockIdentity'],'GUARDIAN_LOCK_CHANGED')
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        observed=unit(config['ownerUnit']);expected=arm['ownerProcess']
        previous=read_optional(record.fd,'stop-attempt.json')
        if previous is not None:
            require(previous==B.canonical(dict(process=expected,unit=config['ownerUnit'])),'GUARDIAN_STOP_ATTEMPT_SCOPE')
        if observed['MainPID']!='0':
            require(observed['MainPID']==str(expected['pid']) and observed['InvocationID']==expected['invocationId'],
                'GUARDIAN_STOP_OWNER_CHANGED')
            try:
                require(C.peer_process(expected['pid'],1000,observed['InvocationID'])==expected,'GUARDIAN_STOP_OWNER_CHANGED')
                alive=True
            except FileNotFoundError:
                # Natural exit can race the manager snapshot. Never mistake a
                # replacement process for the vanished owner or dispatch to it.
                observed=unit(config['ownerUnit'])
                require(observed['MainPID']=='0' and observed['InvocationID']==expected['invocationId'],'GUARDIAN_STOP_OWNER_CHANGED')
                alive=False
            if alive and previous is None:
                record.write('stop-attempt.json',B.canonical(dict(process=expected,unit=config['ownerUnit'])))
                result['ownerStopDispatched']=True
                systemctl('stop','--no-block','--',config['ownerUnit'])
            # If an earlier attempt exists, only observe. Never dispatch again.
        deadline=time.monotonic()+config['stopTimeoutSeconds']
        while True:
            observed=unit(config['ownerUnit'])
            if observed['MainPID']=='0' and observed['ControlPID']=='0' and not observed['Job'] \
                and observed['ActiveState'] in ('inactive','failed'):
                result['ownerUnitStopped']=True;break
            require(observed['InvocationID']==expected['invocationId'],'GUARDIAN_STOP_OWNER_CHANGED')
            require(time.monotonic()<deadline,'GUARDIAN_STOP_TIMEOUT');time.sleep(.1)
        result['status']='closed-revoked-owner-unit-stopped'
    except Exception as error:
        result.update(status='stop-unconfirmed',code=str(error) if re.fullmatch('[A-Z0-9_]{1,100}',str(error)) else type(error).__name__)
    finally:
        # First result is retained; repeated post execution cannot erase unknown.
        if read_optional(record.fd,'stop-result.json') is None:record.write('stop-result.json',B.canonical(result))
        for handle in (fd,endpoint,lock):
            if handle is not None:os.close(handle)
        record.close()
    return result
