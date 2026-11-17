"""Isolated WSL fixture composition. Never import as a production host adapter.

Original root flow and lease execute inside one actual root systemd process.
The parent owns the test Docker transport through ExecStopPost completion.
"""
import base64
import fcntl
import grp
import json
import os
from pathlib import Path
import pwd
import select as io_select
import signal
import stat
import subprocess
import sys
import time
import uuid

sys.path.insert(0,str(Path(__file__).parent))
from resource_fixture import canonical,sha,load,docker

def command(args):
    value=subprocess.run(args,capture_output=True,timeout=30)
    assert value.returncode==0,(args[:3],value.stderr[:180]);return value.stdout

def write(path,value,mode=0o400):
    raw=value if isinstance(value,bytes) else canonical(value)
    fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,mode)
    os.fchmod(fd,mode)
    with os.fdopen(fd,'wb') as out:out.write(raw);out.flush();os.fsync(out.fileno())

def account_create(root):
    for lookup in (pwd.getpwuid,grp.getgrgid):
        try:lookup(1000)
        except KeyError:pass
        else:raise ValueError('FIXTURE_ACCOUNT_ALREADY_EXISTS')
    name='ido-release-'+uuid.uuid4().hex[:12]
    command(['/usr/sbin/groupadd','--gid','1000',name])
    try:command(['/usr/sbin/useradd','--uid','1000','--gid',name,'--no-create-home','--no-log-init','--home-dir','/nonexistent','--shell','/usr/sbin/nologin',name])
    except BaseException:
        command(['/usr/sbin/groupdel',name]);raise
    return name

def account_remove(name):
    assert name.startswith('ido-release-') and pwd.getpwnam(name).pw_uid==1000 and grp.getgrnam(name).gr_gid==1000
    command(['/usr/sbin/userdel',name])
    try:group=grp.getgrnam(name)
    except KeyError:group=None
    if group is not None:
        assert group.gr_gid==1000;command(['/usr/sbin/groupdel',name])
    for lookup in (pwd.getpwuid,grp.getgrgid):
        try:lookup(1000)
        except KeyError:continue
        raise ValueError('RELEASE_ACCOUNT_CLEANUP_UNCONFIRMED')

def select(fixture,base,names,user,scenario):
    fixture['release']=dict(user=user,ownerUnit=names['main'],guardianUnit='ido-release-root-'+uuid.uuid4().hex+'.service',
        endpoint=str(base/'runtime-endpoint'),scenario=scenario)

def shared_gate(fixture,data,target):
    identifier=uuid.uuid4().hex
    parent=Path('/mnt/wsl')/('ido-release-'+identifier);parent.mkdir(mode=0o755)
    write(parent/'.owner',identifier.encode());(parent/'admission').mkdir(mode=0o755)
    source='/run/desktop/mnt/host/wsl/'+parent.name+'/admission'
    fixture['sharedGate']=dict(parent=parent,target=target/'admission',source=source,identifier=identifier,mounted=False)
    old_pin=sha(data['runtime/linux-runtime-template.json'])
    template=json.loads(data['runtime/linux-runtime-template.json']);found=0
    for service in template['compose']['services'].values():
        for mount in service.get('volumes',[]):
            if isinstance(mount,dict) and mount.get('source')==str(target/'admission'):
                mount['source']=source;found+=1
    assert found>0,'SHARED_GATE_MOUNT_NOT_FOUND'
    # Select the same dedicated admission branch in the original verifier;
    # its admission.verify() still walks the protected /opt bind alias.
    start=data['runtime/linux-start.py']
    old=('if mount["source"] == '+json.dumps(str(target/'admission'))+':').encode()
    new=('if mount["source"] == '+json.dumps(source)+':').encode()
    assert start.count(old)==1,'SHARED_GATE_START_MAPPING'
    data['runtime/linux-start.py']=start.replace(old,new)
    data['runtime/linux-runtime-template.json']=canonical(template)
    new_pin=sha(data['runtime/linux-runtime-template.json'])
    for name in data:
        if name.endswith('.py'):data[name]=data[name].replace(old_pin.encode(),new_pin.encode())
    fixture['pipelineConfig']['templateSha256']=new_pin
    return data

def mount_gate(fixture,target):
    value=fixture['sharedGate'];assert value['target']==target and not list(target.iterdir())
    command(['/usr/bin/mount','--bind',str(value['parent']/'admission'),str(target)])
    value['mounted']=True
    assert os.path.samefile(target,value['parent']/'admission')

def unmount_gate(fixture):
    value=fixture['sharedGate'];target=value['target'];parent=value['parent']
    assert target.is_absolute() and target.parent.parent.name.startswith('ido-owner-runtime-')
    assert parent.parent==Path('/mnt/wsl') and parent.name=='ido-release-'+value['identifier']
    assert (parent/'.owner').read_text()==value['identifier'] and not parent.is_symlink() and parent.stat().st_uid==0
    if value['mounted']:
        assert os.path.samefile(target,parent/'admission') and not list(target.iterdir())
        assert command(['/usr/bin/findmnt','-n','--mountpoint',str(target),'--output','TARGET']).decode().strip()==str(target)
        command(['/usr/bin/umount','--',str(target)]);value['mounted']=False
    (parent/'admission').rmdir();(parent/'.owner').unlink();parent.rmdir()

def encode(value):
    if isinstance(value,Path):return {'$path':str(value)}
    if isinstance(value,bytes):return {'$bytes':base64.b64encode(value).decode()}
    if type(value).__name__=='RuntimeInputs':return {'$runtime':dict(root=str(value.root),pins=value.pins)}
    if isinstance(value,dict):return {key:encode(v) for key,v in value.items() if key!='_bridge'}
    if isinstance(value,(tuple,list)):return [encode(v) for v in value]
    assert value is None or type(value) in (str,int,bool,float),type(value)
    return value

_runtime_modules={}
def decode(value,root):
    if isinstance(value,list):return [decode(v,root) for v in value]
    if not isinstance(value,dict):return value
    if set(value)=={'$path'}:return Path(value['$path'])
    if set(value)=={'$bytes'}:return base64.b64decode(value['$bytes'],validate=True)
    if set(value)=={'$runtime'}:
        if root not in _runtime_modules:_runtime_modules[root]=load(root/'staged-owner.py','release_runtime_inputs')
        O=_runtime_modules[root];v=value['$runtime']
        return O.RuntimeInputs(v['root'],v['pins']['manifest'],v['pins']['template'])
    return {k:decode(v,root) for k,v in value.items()}

class Package:
    def __init__(self,path,digest):
        from runtime_guardian_entry import read
        self.path=Path(path);self.digest=digest;self.raw=read(self.path,0o400,33554432)
        assert sha(self.raw)==digest
        self.payload=json.loads(self.raw);assert canonical(self.payload)==self.raw
        self.root=Path(self.payload['root'])
        from fixture_source_pins import FixtureSources
        self.sources=FixtureSources(self.root,self.payload['sourcePins']);self.sources.full()
        self.recheck()
    def recheck(self):
        from runtime_guardian_entry import read
        assert read(self.path,0o400,33554432)==self.raw;assert self.sources.check()

def continue_release(root,base,fixture,newer,names,journal,transition,server,source_ok,resources,answer):
    import runtime_guardian as G, root_runtime_control as C, release_activation as A
    import host_unit_control as H
    release=fixture['release'];A.MAIN=names['main'];A.SERVICE_USER=release['user']
    # Prelude alarm exists only in this fixture; the original handoff requires
    # a single thread. The actual guardian loop owns health notifications now.
    signal.setitimer(signal.ITIMER_REAL,0)
    gate=newer.modules['linux-admission'];selection=dict(executionId=fixture['executionId'],operationId=journal.plan['operationId'],
        authoritySha256=fixture['authority'],runtimePins=newer.pins,ownerDirectory=str(fixture['statePath'].parent),
        admissionDirectory=str(newer.root/'admission'),endpointDirectory=release['endpoint'],initialUnitFilesSha256=A.systemd_identity()['unitFilesSha256'])
    config=dict(selection=selection,leaseDirectory=str(journal.lease.private),recordDirectory=str(journal.lease.private/'guardian'),
        ownerUnit=names['main'],ownerUser=release['user'],guardianUnit=release['guardianUnit'],
        stopTimeoutSeconds=300,handoffTimeoutSeconds=1600,admissionRecordHex=gate.RECORD.hex())
    write(base/'release-guardian.json',config);write(base/'release-db-ready.json',answer)
    package=Package(base/'release-config.json',fixture['releaseConfigSha256'])
    class Adapter:
        control=None
        def authenticate(self,value):
            assert value==selection and source_ok()
            optional=None;path=C.runtime_dropin()
            if path.exists():
                assert self.control is not None and 'prepare' in self.control.used
                fd,_=C.directory(path.parent,0,0o755)
                try:assert C.read_at(fd,C.DROPIN_NAME,0,0o444)==C.DROPIN_RAW
                finally:os.close(fd)
                optional=(path,C.DROPIN_RAW)
            return transition.verify(runtime_dropin=optional)
        def prepare(self,c,p):return journal.lease,selection,self.authenticate,gate
        def control_selected(self,control):
            self.control=control
            # Both authenticated listeners share this single root process.
            # Do not spend the runtime listener's idle timeout on every queued
            # maintenance request; retain both handlers and all their guards.
            control.listener.settimeout(.001)
        def poll_maintenance(self):
            ready,_,_=io_select.select([server.listener,self.control.listener],[],[],.2)
            if server.listener in ready:server.serve_one()
            assert not server.failed,getattr(server,'last_error',None);return True
        def authorize_open(self,process):
            assert server.completed is not None and process['pid']==int(server.ready['mainPid'])
            assert server.completed['databaseIds']==server.ready['databaseIds']
            path=fixture['statePath'].parent/('launch0149-activation-'+journal.plan['operationId'])
            from owner_pipeline_fixture import read_private
            before=json.loads(read_private(path/'before-open.json',uid=1000));policy=before['policy']
            assert policy['currentPolicyVerified'] is True and policy['databaseWrites']==0
            assert policy['operationId']==selection['operationId'] and policy['schema']==A.SCHEMA
            assert policy['current']['policy']['daily']=={'total':30}
            assert policy['current']['policy']['reset']=={'hour':0,'timezone':'Asia/Shanghai'}
            dispatch=json.loads(read_private(path/'open-dispatch.json',uid=1000))
            assert dispatch==dict(operationId=selection['operationId'],databaseIds=server.ready['databaseIds'])
            assert gate.verify() is False
            write(base/'release-open-authorized.json',dict(process=process,beforeOpenSha256=sha(canonical(before)),databaseIds=server.ready['databaseIds']))
            return True
        def acceptance_ready(self,control,value):return (fixture['statePath'].parent/'release-result.json').exists()
        def verify_acceptance(self,control,value):
            from owner_pipeline_fixture import read_private
            report=json.loads(read_private(fixture['statePath'].parent/'release-result.json',uid=1000))
            assert report['runtime']['status']=='same-process-runtime-handoff-verified'
            assert report['activation']['databaseIds']==server.completed['databaseIds']
            assert len(report['activation']['routes']['originalGroups'])==12 and report['activation']['routes']['privateImagesChecked']==10
            write(base/'release-accepted.json',dict(report=report,rootMaintenance=server.completed,parent=journal.snapshot()))
            control.listener.settimeout(.2)
            return True
    adapter=Adapter();server.authenticate=lambda:adapter.authenticate(selection)
    return G.serve(config,package,adapter)

def execute(root,source_pins,base,fixture,newer,names,plan,contract_raw,full,selected,scenario):
    release=fixture['release'];unit=release['guardianUnit']
    payload=dict(root=str(root),sourcePins=source_pins,arguments=encode(dict(base=base,fixture=fixture,newer=newer,names=names,
        plan=plan,contract_raw=contract_raw,full=full,selected=selected,scenario=scenario)))
    raw=canonical(payload);config=base/'release-config.json';write(config,raw);fixture['releaseConfigSha256']=sha(raw)
    # Keep this test transport outside both owner and guardian cgroups.
    bridge_module=load(root/'docker-stdio-bridge.py','release_parent_bridge')
    bridge=bridge_module.Bridge(fixture['codeRuntime']['bridgeRoot']/'docker.sock');os.chown(bridge.path,1000,1000);fixture['_bridge']=bridge
    entry=str(root/'owner_release_fixture.py');argv=entry+' {role} '+str(config)+' '+sha(raw)
    unit_path=Path('/run/systemd/system')/unit
    write(unit_path,('[Unit]\nDescription=Local 0149 combined release fixture\n[Service]\nType=exec\nUser=root\nGroup=root\nRestart=no\n'
        'NotifyAccess=main\nWatchdogSec=60\nWatchdogSignal=SIGKILL\nKillMode=control-group\nTimeoutStopSec=330\n'
        'ExecStart=/usr/bin/python3 -I -B '+argv.format(role='serve')+'\nExecStopPost=/usr/bin/python3 -I -B '+argv.format(role='stop')+'\n'
        'StandardOutput=append:'+str(base/'release-root-results.jsonl')+'\nStandardError=append:'+str(base/'release-root-stderr.txt')+'\n').encode(),0o644)
    command(['/usr/bin/systemctl','daemon-reload']);command(['/usr/bin/systemctl','start','--no-block',unit])
    import runtime_guardian as G
    deadline=time.monotonic()+1900;accepted=base/'deployment/guardian/lease-released.json'
    while not accepted.exists():
        state=G.unit(unit)
        assert state['ActiveState'] in ('active','activating'),diagnostic(base,fixture)
        assert time.monotonic()<deadline,diagnostic(base,fixture)
        time.sleep(1)
    root_result=json.loads((base/'release-accepted.json').read_bytes())
    ready=json.loads((base/'release-db-ready.json').read_bytes());phase=json.loads((fixture['statePath'].parent/('launch0149-phase-'+plan['operationId']+'.json')).read_bytes())
    ids=root_result['rootMaintenance']['containerIds'];main_pid=ready['database']['mainPid']
    network_ids=json.loads(fixture['statePath'].read_bytes())['resources']['network']
    lock=os.open(base/'deployment/lock',os.O_RDONLY|os.O_NOFOLLOW)
    try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB);fcntl.flock(lock,fcntl.LOCK_UN)
    finally:os.close(lock)
    def check_running():
        actual=G.unit(names['main']);assert actual['MainPID']==main_pid and actual['ActiveState']=='active'
        assert newer.modules['linux-admission'].verify() is True
        for ident in ids.values():assert json.loads(docker(['container','inspect',ident]))[0]['State']['Running']
        return command(['/usr/bin/systemctl','show','--property=WatchdogTimestampMonotonic,RuntimeMaxUSec','--',names['main']]).decode()
    before=check_running();past_deadline=False
    if scenario=='release-success':
        while time.time()<=phase['expiresAt']+5:
            assert G.unit(unit)['ActiveState']=='active' and G.unit(names['main'])['MainPID']==main_pid
            time.sleep(2)
        after=check_running();assert 'RuntimeMaxUSec=infinity' in after and after!=before
        past_deadline=True
        write(base/'release-deadline-verified.json',dict(status='same-owner-running-past-maintenance-deadline',
            ownerPid=main_pid,expiresAt=phase['expiresAt'],observedAt=time.time(),before=before,after=after))
        command(['/usr/bin/systemctl','stop','--no-block',unit])
    else:command(['/usr/bin/systemctl','kill','--kill-whom=main','--signal=SIGKILL',unit])
    stop_deadline=time.monotonic()+360
    while G.unit(unit)['ActiveState'] not in ('inactive','failed'):
        assert time.monotonic()<stop_deadline,diagnostic(base,fixture);time.sleep(.5)
    stopped=json.loads((base/'deployment/guardian/stop-result.json').read_bytes())
    assert stopped['status']=='closed-revoked-owner-unit-stopped',stopped
    assert newer.modules['linux-admission'].verify() is False
    state=json.loads(fixture['statePath'].read_bytes())
    assert state['status']=='stopped' and not state['resources']['container'] and not state['resources']['network'],state
    assert state['resources']['volume']==fixture['initial']['resources']['volume']
    for ident in ids.values():assert not docker(['container','ls','-aq','--filter','id='+ident]).strip()
    present_networks=set(docker(['network','ls','--no-trunc','--format','{{.ID}}']).decode().splitlines())
    assert not set(network_ids.values())&present_networks,'RELEASE_NETWORKS_REMAIN'
    for name in state['resources']['volume'].values():docker(['volume','inspect',name])
    results=[json.loads(line) for line in (base/'service-results.jsonl').read_bytes().splitlines()]
    assert results and all(v.get('databaseStopConfirmed') and v.get('attachmentsClosed') for v in results),results
    return dict(status='passed',prelude=json.loads((base/'release-prelude.json').read_bytes()),database=ready,
        acceptance=root_result,guardianStop=stopped,serviceResults=results,originalLeaseReleased=True,
        actualMaintenanceDeadlinePassed=past_deadline,rootKilled=scenario=='release-root-loss',sameOwnerPid=main_pid,
        actualContainersAbsent=True,actualNetworksAbsent=True,originalVolumesRetained=True,finalState=state,fixtureOnly=True,deploymentReady=False)

def diagnostic(base,fixture):
    from owner_pipeline_fixture import diagnostics
    value=dict(pipeline=diagnostics(fixture))
    for name in ('release-root-results.jsonl','release-root-stderr.txt','service-results.jsonl'):
        path=base/name
        if path.exists():
            raw=path.read_text()
            assert len(raw)<=131072,'FIXTURE_DIAGNOSTIC_LIMIT'
            value[name]=raw
    path=fixture['statePath'].parent/'release-failure.json'
    if path.exists():value['releaseFailure']=json.loads(path.read_bytes())
    records={}
    for directory in [*fixture['statePath'].parent.glob('launch0149-activation-*'),
        * (base/'deployment').glob('runtime-control-*'),base/'deployment/guardian']:
        if not directory.exists():continue
        for path in directory.glob('*.json'):
            raw=path.read_bytes();assert len(raw)<=131072,'FIXTURE_RECEIPT_DIAGNOSTIC_LIMIT'
            records[str(path.relative_to(base))]=json.loads(raw)
    value['activationAndControlRecords']=records
    return value

def cleanup_control(fixture):
    release=fixture.get('release')
    if not release:return
    unit=release['guardianUnit'];base=fixture['base']
    subprocess.run(['/usr/bin/systemctl','stop','--no-block',unit,release['ownerUnit']],capture_output=True,timeout=20)
    import cooperative_unit_control as C
    deadline=time.monotonic()+360
    while not all(C.drained(C.observe(name)) for name in (unit,release['ownerUnit'])):
        assert time.monotonic()<deadline,'RELEASE_CLEANUP_STOP_TIMEOUT';time.sleep(.5)
    bridge=fixture.pop('_bridge',None)
    if bridge is not None:fixture['releaseBridge']=bridge.close()
    for name in (unit,release['ownerUnit']):
        parent=Path('/run/systemd/system')/(name+'.d')
        if parent.exists():
            owned={'70-release-watchdog.conf'} if name==unit else {'zzzz-0149-runtime-handoff.conf'}
            # The outer fixture owns the maintenance fence and owner-start
            # drop-in. Leave those for its stop/identity/cleanup checks.
            operation=str(uuid.UUID(unit.removeprefix('ido-launch0149-guardian-').removesuffix('.service'))) if name!=unit and unit.startswith('ido-launch0149-guardian-') else None
            retained={'zz-0149-owner.conf'} if name!=unit else set()
            if operation is not None:retained.add('zz-ido-maintenance-'+operation+'.conf')
            assert set(p.name for p in parent.iterdir())<=owned|retained
            for path in parent.iterdir():
                assert path.is_file() and not path.is_symlink() and path.stat().st_uid==0
                if path.name in owned:path.unlink()
            if not any(parent.iterdir()):parent.rmdir()
    path=Path('/run/systemd/system')/unit
    if path.exists():assert path.is_file() and path.stat().st_uid==0;path.unlink()
    command(['/usr/bin/systemctl','daemon-reload'])
    subprocess.run(['/usr/bin/systemctl','reset-failed',unit],capture_output=True,timeout=15)
    assert C.observe(unit)['loadState']=='not-found','RELEASE_ROOT_UNIT_NOT_REMOVED'
    endpoint=Path(release['endpoint']);sock=endpoint/'control.sock'
    if sock.exists():assert stat.S_ISSOCK(sock.lstat().st_mode) and sock.lstat().st_uid==0;sock.unlink()
    owner_sock=base/'owner.sock'
    if owner_sock.exists():assert stat.S_ISSOCK(owner_sock.lstat().st_mode) and owner_sock.lstat().st_uid==0;owner_sock.unlink()

def independent_stop_armed(base,fixture,operation):
    from runtime_guardian_entry import read
    try:raw=read(base/'deployment/guardian/arm.json',0o400,16384)
    except FileNotFoundError:return False
    arm=json.loads(raw);release=fixture['release']
    assert arm['format']=='ido-launch0149-guardian-arm-v1' and arm['capsuleSha256']==fixture['releaseConfigSha256']
    assert arm['operationId']==operation and arm['ownerUnit']==release['ownerUnit']
    return True


def stop_selected(package):
    # The independent stop path must close the gate before reconstructing any
    # runtime owner. RuntimeInputs deliberately requires a closed initial gate.
    # Only decode immutable selection metadata from the authenticated capsule.
    from runtime_guardian_entry import read
    import runtime_guardian as G
    package.recheck();values=package.payload['arguments']
    base=Path(values['base']['$path']);assert base.parent==package.root and base.name in ('release-success','release-root-loss')
    release=values['fixture']['release'];runtime=values['newer']['$runtime']
    raw=read(base/'release-guardian.json',0o400,131072);config=json.loads(raw)
    assert config['ownerUnit']==release['ownerUnit'] and config['guardianUnit']==release['guardianUnit']
    assert config['ownerUser']==release['user'] and config['selection']['endpointDirectory']==release['endpoint']
    assert config['selection']['runtimePins']==runtime['pins'] and config['selection']['operationId']==values['plan']['operationId']
    assert config['selection']['admissionDirectory']==str(Path(runtime['root'])/'admission')
    G.A.MAIN=config['ownerUnit'];G.A.SERVICE_USER=config['ownerUser']
    return G.stop(config,package)


def main():
    assert os.geteuid()==0 and len(sys.argv)==4 and sys.argv[1] in ('serve','stop')
    package=Package(sys.argv[2],sys.argv[3]);root=package.root
    if sys.argv[1]=='serve':
        values=decode(package.payload['arguments'],root);fixture=values['fixture'];fixture['releaseConfigSha256']=package.digest
        import resource_fixture as RF
        RF.select_local_transport(root/'docker-cli',fixture['codeRuntime']['bridgeRoot']/'docker.sock')
        import test_owner_start as T
        import runtime_guardian as G
        G.self_unit({'guardianUnit':fixture['release']['guardianUnit']},'serve');G.notify()
        signal.signal(signal.SIGALRM,lambda *_:G.notify());signal.setitimer(signal.ITIMER_REAL,10,10)
        try:value=T.controller(root,package.payload['sourcePins'],**values)
        finally:signal.setitimer(signal.ITIMER_REAL,0)
    else:value=stop_selected(package)
    print(json.dumps(value,sort_keys=True),flush=True)

if __name__=='__main__':
    try:
        sys.path.insert(0,str(Path(__file__).parent));main()
    except BaseException as error:
        import traceback
        print(json.dumps(dict(status='release-root-entry-failed',errorType=type(error).__name__,error=str(error)[:500],
            frames=[dict(file=Path(x.filename).name,line=x.lineno) for x in traceback.extract_tb(error.__traceback__)])),flush=True)
        raise SystemExit(1)
