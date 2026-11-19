"""Root/nonroot runtime handoff adapter, for an authenticated in-process loader.

No host CLI. The caller owns original root lease/source authentication, runtime
selection and the guardian service lifetime. This adapter supplies real peer
credentials, systemd property mutation/readback, durable once-only dispatch and
root admission/grant writes. It does not infer authorization from request JSON.
"""
import copy
import importlib.util
import json
import os
from pathlib import Path
import re
import socket
import stat
import struct
import subprocess
import time
import uuid

import deployment_lease as L
import release_activation as A
import maintenance_backup as B

spec=importlib.util.spec_from_file_location('root_channel_protocol',Path(__file__).with_name('staged-protocol.py'))
P=importlib.util.module_from_spec(spec);spec.loader.exec_module(P)
require=B.require
LIMIT=16384
FORMAT='ido-launch0149-root-control-v1'
MAINTENANCE_RUNTIME='30min'
DROPIN_NAME='zzzz-0149-runtime-handoff.conf'
DROPIN_RAW=b'[Service]\nRuntimeMaxSec=infinity\n'


def decode(raw):
    def pairs(items):
        value={}
        for key,item in items:
            require(key not in value,'ROOT_CONTROL_DUPLICATE_JSON');value[key]=item
        return value
    require(type(raw) is bytes and 0<len(raw)<=LIMIT,'ROOT_CONTROL_FRAME_SIZE')
    value=json.loads(raw,object_pairs_hook=pairs)
    require(B.canonical(value)==raw,'ROOT_CONTROL_CANONICAL_JSON')
    return value


def receive(channel):
    raw,ancillary,flags,_=channel.recvmsg(LIMIT+1,0)
    require(not ancillary and not flags&socket.MSG_TRUNC,'ROOT_CONTROL_FRAME_TRUNCATED')
    return raw,decode(raw)


def metadata(s):
    return (s.st_dev,s.st_ino,s.st_mode,s.st_uid,s.st_gid,s.st_nlink,s.st_size,s.st_mtime_ns,s.st_ctime_ns)


def directory(path,uid,mode,*,path_only=False):
    path=Path(path)
    require(path.is_absolute() and '..' not in path.parts,'ROOT_CONTROL_DIRECTORY_PATH')
    for parent in (path.parent,*path.parent.parents):
        s=parent.lstat()
        require(stat.S_ISDIR(s.st_mode) and s.st_uid==s.st_gid==0 and not s.st_mode&0o022,'ROOT_CONTROL_ANCESTOR')
    fd=os.open(path,(os.O_PATH if path_only else os.O_RDONLY)|os.O_DIRECTORY|os.O_NOFOLLOW|os.O_CLOEXEC)
    try:
        s=os.fstat(fd)
        require(stat.S_ISDIR(s.st_mode) and s.st_uid==uid and stat.S_IMODE(s.st_mode)==mode,'ROOT_CONTROL_DIRECTORY')
        return fd,(s.st_dev,s.st_ino,s.st_mode,s.st_uid,s.st_gid)
    except BaseException:os.close(fd);raise


def read_at(parent,name,uid,mode,limit=LIMIT):
    require('/' not in name and name not in ('.','..'),'ROOT_CONTROL_FILE_NAME')
    fd=os.open(name,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC,dir_fd=parent)
    try:
        before=os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_uid==uid and before.st_nlink==1
            and stat.S_IMODE(before.st_mode)==mode and 0<before.st_size<=limit,'ROOT_CONTROL_FILE_METADATA')
        raw=os.read(fd,limit+1)
        require(len(raw)==before.st_size and metadata(before)==metadata(os.fstat(fd))
            ==metadata(os.stat(name,dir_fd=parent,follow_symlinks=False)),'ROOT_CONTROL_FILE_CHANGED')
        return raw
    finally:os.close(fd)


def peer_process(pid,uid,invocation):
    require(type(pid) is int and pid>1 and uid==1000,'ROOT_CONTROL_PEER_UID')
    root=Path('/proc')/str(pid);status=(root/'status').read_text()
    row=next(line for line in status.splitlines() if line.startswith('Uid:'))
    require(list(map(int,row.split()[1:]))==[uid]*4,'ROOT_CONTROL_PEER_UID')
    fields=(root/'stat').read_text().rsplit(')',1)[1].split()
    return dict(pid=pid,uid=uid,startTicks=int(fields[19]),
        bootId=Path('/proc/sys/kernel/random/boot_id').read_text().strip(),invocationId=invocation)


def runtime_dropin():
    require(re.fullmatch(r'[a-z0-9-]+\.service',A.MAIN) is not None,'ROOT_CONTROL_UNIT_NAME')
    return Path('/run/systemd/system')/(A.MAIN+'.d')/DROPIN_NAME


def set_unlimited():
    # RuntimeMaxUSec is not a mutable D-Bus property on an active installed
    # service. A fresh root-owned runtime drop-in and daemon-reload preserve
    # the current process while rearming the manager's runtime timer.
    path=runtime_dropin();parent,identity=directory(path.parent.parent,0,0o755)
    try:
        os.mkdir(path.parent.name,0o755,dir_fd=parent)
        created=os.open(path.parent.name,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW|os.O_CLOEXEC,dir_fd=parent)
        try:os.fchmod(created,0o755);os.fsync(created)
        finally:os.close(created)
        os.fsync(parent)
        fd,expected=directory(path.parent,0,0o755)
        try:
            out=os.open(DROPIN_NAME,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,0o444,dir_fd=fd)
            os.fchmod(out,0o444)
            with os.fdopen(out,'wb') as f:f.write(DROPIN_RAW);f.flush();os.fsync(f.fileno())
            os.fsync(fd)
            require(read_at(fd,DROPIN_NAME,0,0o444)==DROPIN_RAW,'ROOT_CONTROL_DROPIN_READBACK')
        finally:os.close(fd)
        result=subprocess.run(['/usr/bin/systemctl','--no-pager','daemon-reload'],
            stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=30,
            env={'PATH':'/usr/bin:/bin','LC_ALL':'C','SYSTEMD_PAGER':''})
        require(result.returncode==0 and len(result.stdout)<=4096,'ROOT_CONTROL_PROPERTY_UNCONFIRMED')
    finally:os.close(parent)


def verify_dropin(before,after):
    path=runtime_dropin();fd,_=directory(path.parent,0,0o755)
    try:require(read_at(fd,DROPIN_NAME,0,0o444)==DROPIN_RAW,'ROOT_CONTROL_DROPIN_READBACK')
    finally:os.close(fd)
    old=before['DropInPaths'].split();new=after['DropInPaths'].split()
    require(str(path) not in old and sorted(new)==sorted([*old,str(path)]),'ROOT_CONTROL_DROPIN_SET')


class RootRuntimeControl:
    """Selection and authentication come from the sealed root loader, never IPC.

    authenticate must recheck the selected source/unit and all parent release
    gates. The original lease is held through prepare/grant. A guardian must
    keep this endpoint available for close until the owner has stopped, and
    close admission/revoke the grant on its own abrupt death (not provided by
    this library). close remains usable after release authority/window loss.
    """
    def __init__(self,lease,selection,*,authenticate,gate,authorize_open=None,release_configuration=None,restore_workers=None):
        require(os.geteuid()==0 and type(lease) is L._Lease,'ROOT_CONTROL_ORIGINAL_ROOT_LEASE')
        require(callable(authenticate) and callable(gate.verify),'ROOT_CONTROL_AUTHENTICATOR')
        require(type(selection) is dict and set(selection)=={'executionId','operationId','authoritySha256','runtimePins',
            'ownerDirectory','admissionDirectory','endpointDirectory','initialUnitFilesSha256'},'ROOT_CONTROL_SELECTION')
        require(selection['executionId']==lease.execution and str(uuid.UUID(selection['operationId']))==selection['operationId'],
            'ROOT_CONTROL_SCOPE')
        require(set(selection['runtimePins'])=={'manifest','template'} and all(P.hash_value(x) for x in
            [*selection['runtimePins'].values(),selection['authoritySha256'],selection['initialUnitFilesSha256']]),'ROOT_CONTROL_PINS')
        self.lease,self.selection,self.authenticate,self.gate=lease,copy.deepcopy(selection),authenticate,gate
        require(authorize_open is None or callable(authorize_open),'ROOT_CONTROL_OPEN_AUTHORIZER')
        self.authorize_open=authorize_open
        require((release_configuration is None and restore_workers is None) or
            (callable(release_configuration) and callable(restore_workers)), 'ROOT_CONTROL_RELEASE_ADAPTERS')
        self.release_configuration,self.restore_workers=release_configuration,restore_workers
        self.release_config=None;self.workers=None
        self.pid=os.getpid();self.process=None;self.prepared=None;self.granted=False;self.poisoned=False
        self.used=set();self.listener=None;self.public=None;self.owner=None;self.admission=None;self.log=None
        self.endpoint=Path(selection['endpointDirectory']);self.grant_path=self.endpoint/'runtime-grant.json'
        self.socket_path=self.endpoint/'control.sock';self.closed=False
        require(len(str(self.socket_path).encode())<108,'ROOT_CONTROL_SOCKET_PATH')
        try:
            self.guard()
            private=lease.private/('runtime-control-'+selection['operationId'])
            private.mkdir(mode=0o700,exist_ok=False);self.log=B.Directory(private)
            os.fsync(lease.directories[-1][0])
            self.log.write('selection.json',B.canonical(self.selection))
            self.owner,self.owner_meta=directory(selection['ownerDirectory'],1000,0o700)
            self.admission,self.admission_meta=directory(selection['admissionDirectory'],0,0o755)
            # Root-controlled endpoint is fresh and cannot be unlinked by UID 1000.
            self.endpoint.mkdir(mode=0o755,exist_ok=False)
            os.chmod(self.endpoint,0o755,follow_symlinks=False)
            self.public,self.public_meta=directory(self.endpoint,0,0o755)
            self.listener=socket.socket(socket.AF_UNIX,socket.SOCK_SEQPACKET)
            self.listener.bind(str(self.socket_path));os.chown(self.socket_path,0,1000);os.chmod(self.socket_path,0o660)
            self.socket_meta=metadata(self.socket_path.lstat());self.listener.listen(4);self.listener.settimeout(.2)
            os.fsync(self.public)
        except BaseException:
            self.close_handles();raise

    def guard_state(self):
        """Local revocation and lease checks; never source authentication alone."""
        require(os.getpid()==self.pid and not self.poisoned,'ROOT_CONTROL_REVOKED')
        self.lease.assert_held()

    def guard(self):
        self.guard_state()
        require(self.authenticate(copy.deepcopy(self.selection)) is True,'ROOT_CONTROL_SELECTION_AUTHENTICATION')

    def recheck_paths(self):
        for path,fd,expected in ((self.endpoint,self.public,self.public_meta),
            (Path(self.selection['ownerDirectory']),self.owner,self.owner_meta),
            (Path(self.selection['admissionDirectory']),self.admission,self.admission_meta)):
            s=path.lstat();observed=(s.st_dev,s.st_ino,s.st_mode,s.st_uid,s.st_gid)
            require(observed==expected and (lambda s:(s.st_dev,s.st_ino,s.st_mode,s.st_uid,s.st_gid))(os.fstat(fd))==expected,
                'ROOT_CONTROL_DIRECTORY_CHANGED')
        require(metadata(self.socket_path.lstat())==self.socket_meta,'ROOT_CONTROL_SOCKET_CHANGED')

    def evidence(self):
        self.guard();self.recheck_paths()
        state_raw=read_at(self.owner,'state.json',1000,0o600);state=json.loads(state_raw)
        phase_raw=read_at(self.owner,'launch0149-phase-'+self.selection['operationId']+'.json',1000,0o600);phase=json.loads(phase_raw)
        P.correlate(phase,state)
        # The original sealed linux-state.Journal writes exactly one final LF.
        # The grant binds the canonical state value, as handoff_runtime does.
        # Do not accept arbitrary whitespace or hash the serialization newline.
        state_canonical=B.canonical(state)
        require(state_raw==state_canonical+b'\n' and phase_raw==B.canonical(phase)
            and state['format']=='ido-linux-supervisor-state-v1' and state['executionId']==self.selection['executionId']
            and state['authoritySha256']==self.selection['authoritySha256'] and state['status']=='ready'
            and state['pending'] is None and state['runtimeTemplateSha256']==self.selection['runtimePins']['template']
            and phase['operationId']==self.selection['operationId'] and phase['phase']=='services-ready'
            and time.time()<phase['expiresAt'],'ROOT_CONTROL_OWNER_EVIDENCE')
        name='launch0149-activation-'+self.selection['operationId']
        fd=os.open(name,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW|os.O_CLOEXEC,dir_fd=self.owner)
        try:
            s=os.fstat(fd);require(s.st_uid==1000 and stat.S_IMODE(s.st_mode)==0o700,'ROOT_CONTROL_ACTIVATION_DIRECTORY')
            raw=read_at(fd,'verified.json',1000,0o400,131072);value=json.loads(raw)
            require(raw==B.canonical(value) and value['format']=='ido-launch0149-policy-admission-v1'
                and value['status']=='policy-and-admission-verified' and value['operationId']==self.selection['operationId']
                and value['databaseIds']==phase['promotion']['databaseIds'] and value['admissionOpened'] is True
                and value['routes']['status']=='all-required-routes-verified','ROOT_CONTROL_ACCEPTANCE')
            require(self.gate.verify() is True,'ROOT_CONTROL_ADMISSION_NOT_OPEN')
            return dict(phaseSha256=B.sha(phase_raw),stateSha256=B.sha(state_canonical),acceptanceSha256=B.sha(raw)),fd
        except BaseException:os.close(fd);raise

    def peer(self,channel,*,closing=False):
        pid,uid,gid=struct.unpack('3i',channel.getsockopt(socket.SOL_SOCKET,socket.SO_PEERCRED,12))
        require(uid==gid==1000,'ROOT_CONTROL_PEER_UID')
        if closing and self.process is not None:
            observed=peer_process(pid,uid,self.process['invocationId'])
            require(observed==self.process,'ROOT_CONTROL_PEER_CHANGED');return observed,None
        manager=A.systemd_identity()
        require(manager['MainPID']==str(pid) and re.fullmatch('[a-f0-9]{32}',manager['InvocationID']) is not None,
            'ROOT_CONTROL_NOT_MAIN_PID')
        observed=peer_process(pid,uid,manager['InvocationID'])
        if self.process is not None:require(observed==self.process,'ROOT_CONTROL_PEER_CHANGED')
        return observed,manager

    def dispatch(self,channel,request):
        require(type(request) is dict and set(request)=={'format','operationId','action','payload'}
            and request['format']==FORMAT and request['operationId']==self.selection['operationId']
            and request['action'] in ('release-config','restore-workers','open','prepare','grant','close'),'ROOT_CONTROL_REQUEST_SCOPE')
        action=request['action'];process,manager=self.peer(channel,closing=action=='close')
        self.request_authorized=True
        if action=='close':
            require(request['payload'] is None,'ROOT_CONTROL_CLOSE_PAYLOAD')
            self.close_admission();return dict(status='admission-closed')
        self.guard();require(action not in self.used,'ROOT_CONTROL_NO_REPLAY')
        # Claim before any side effect; root record creation is O_EXCL+fsync.
        self.log.write(action+'-attempt.json',B.canonical(dict(request=request,process=process)))
        self.used.add(action);self.process=process
        if action=='release-config':
            require(request['payload'] is None and self.release_configuration is not None
                and self.prepared is None and not self.granted and self.gate.verify() is False,
                'ROOT_CONTROL_RELEASE_PHASE')
            from production_release_finish import configuration
            value=configuration(self.release_configuration(copy.deepcopy(process)),self.selection['operationId'])
            self.guard();self.log.write('release-configuration.json',B.canonical(value));self.release_config=value
            return value
        if action=='restore-workers':
            require(request['payload'] is None and self.release_config is not None and self.workers is None
                and self.restore_workers is not None and self.gate.verify() is False,
                'ROOT_CONTROL_WORKERS_PHASE')
            from production_release_finish import workers
            value=workers(self.restore_workers(copy.deepcopy(process)),self.selection['operationId'],self.selection['runtimePins'])
            self.guard();self.log.write('workers-restored.json',B.canonical(value));self.workers=value
            return value
        if action=='open':
            if self.release_configuration is not None:
                require(self.release_config is not None and self.workers is not None,'ROOT_CONTROL_WORKERS_REQUIRED')
            require(request['payload'] is None and self.authorize_open is not None
                and self.prepared is None and not self.granted,'ROOT_CONTROL_OPEN_PHASE')
            self.recheck_paths();require(self.gate.verify() is False,'ROOT_CONTROL_ALREADY_OPEN')
            require(self.authorize_open(copy.deepcopy(process)) is True,'ROOT_CONTROL_OPEN_UNAUTHORIZED')
            self.guard();self.recheck_paths()
            fd=os.open('open.json',os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,0o444,dir_fd=self.admission)
            os.fchmod(fd,0o444)
            with os.fdopen(fd,'wb') as stream:stream.write(self.gate.RECORD);stream.flush();os.fsync(stream.fileno())
            os.fsync(self.admission)
            self.guard();require(self.gate.verify() is True,'ROOT_CONTROL_OPEN_UNCONFIRMED')
            self.log.write('open-confirmed.json',B.canonical(dict(process=process,recordSha256=B.sha(self.gate.RECORD))))
            return dict(status='admission-opened')
        evidence,activation=self.evidence()
        try:
            if action=='prepare':
                require(request['payload'] is None and self.prepared is None and not self.granted,'ROOT_CONTROL_PREPARE_PHASE')
                require(manager['RuntimeMaxUSec']==MAINTENANCE_RUNTIME and manager['unitFilesSha256']==self.selection['initialUnitFilesSha256'],
                    'ROOT_CONTROL_INITIAL_MANAGER')
                check=dict(manager,RuntimeMaxUSec='infinity');A.manager_binding(check,process)
                self.log.write('property-before.json',B.canonical(dict(manager=manager,evidence=evidence)))
                self.guard();set_unlimited();self.guard()
                after=A.manager_binding(A.systemd_identity(),process)
                verify_dropin(manager,after)
                changed={'RuntimeMaxUSec','DropInPaths','unitFilesSha256'}
                require({k:v for k,v in manager.items() if k not in changed}=={k:v for k,v in after.items() if k not in changed},
                    'ROOT_CONTROL_MANAGER_CHANGED')
                self.log.write('property-after.json',B.canonical(after));self.prepared=after
                return dict(status='runtime-limit-released',managerSha256=B.sha(B.canonical(after)))
            require(self.prepared is not None and not self.granted and manager==self.prepared,'ROOT_CONTROL_GRANT_PHASE')
            A.manager_binding(manager,process)
            expected=dict(format='ido-launch0149-runtime-grant-v1',executionId=self.selection['executionId'],
                operationId=self.selection['operationId'],process=process,manager=manager,runtimePins=self.selection['runtimePins'],
                **evidence,scope='same-process-until-stop',coldStartAuthorized=False)
            raw=B.canonical(expected)
            require(request['payload']==expected and read_at(activation,'handoff-intent.json',1000,0o400)==raw,
                'ROOT_CONTROL_GRANT_BINDING')
            self.guard();self.recheck_paths()
            fd=os.open('runtime-grant.json',os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,0o444,dir_fd=self.public)
            os.fchmod(fd,0o444)
            with os.fdopen(fd,'wb') as f:f.write(raw);f.flush();os.fsync(f.fileno())
            os.fsync(self.public)
            require(A.root_grant(self.grant_path)[0]==raw,'ROOT_CONTROL_GRANT_READBACK')
            self.guard();require(A.systemd_identity()==self.prepared,'ROOT_CONTROL_MANAGER_CHANGED')
            self.log.write('grant-confirmed.json',B.canonical(dict(sha256=B.sha(raw))))
            self.granted=True;return dict(status='runtime-grant-written',sha256=B.sha(raw))
        finally:os.close(activation)

    def close_admission(self):
        # Root-owned gate close remains available after lease/auth/window loss.
        s=Path(self.selection['admissionDirectory']).lstat()
        require((s.st_dev,s.st_ino,s.st_mode,s.st_uid,s.st_gid)==self.admission_meta,'ROOT_CONTROL_ADMISSION_DIRECTORY_CHANGED')
        if self.gate.verify() is False:return
        raw=read_at(self.admission,'open.json',0,0o444)
        require(raw==self.gate.RECORD,'ROOT_CONTROL_ADMISSION_RECORD')
        os.unlink('open.json',dir_fd=self.admission);os.fsync(self.admission)
        require(self.gate.verify() is False,'ROOT_CONTROL_CLOSE_UNCONFIRMED')

    def serve_one(self):
        try:channel,_=self.listener.accept()
        except socket.timeout:return False
        with channel:
            channel.settimeout(30);raw=b'';self.request_authorized=False
            try:
                raw,request=receive(channel);value=self.dispatch(channel,request)
            except Exception as error:
                code=str(error) if re.fullmatch('[A-Z0-9_]{1,100}',str(error)) else 'ROOT_CONTROL_REFUSED'
                value=dict(status='refused',code=code)
                # Unauthenticated requests cannot force an outage. Once the
                # authenticated MainPID claims a mutation, an error is terminal.
                if self.request_authorized and self.used:
                    self.poisoned=True;self.close_admission()
            response=B.canonical(dict(requestSha256=B.sha(raw),result=value))
            try:require(channel.send(response)==len(response),'ROOT_CONTROL_SEND_FAILED')
            except (OSError,ValueError):
                if self.request_authorized and self.used:self.poisoned=True;self.close_admission()
        return True

    def close_handles(self):
        if self.listener is not None:self.listener.close();self.listener=None
        for name in ('public','owner','admission'):
            fd=getattr(self,name,None)
            if fd is not None:os.close(fd);setattr(self,name,None)
        if self.log is not None:self.log.close();self.log=None


class Client:
    def __init__(self,endpoint,operation,*,expires_at=None):
        self.endpoint=Path(endpoint);self.operation=str(uuid.UUID(operation))
        require(expires_at is None or type(expires_at) is int,'ROOT_CONTROL_CLIENT_EXPIRY')
        self.expires_at=expires_at
        self.fd,self.identity=directory(self.endpoint,0,0o755,path_only=True)
    def close(self):
        if self.fd is not None:os.close(self.fd);self.fd=None
    def request(self,action,payload=None):
        s=self.endpoint.lstat()
        require((s.st_dev,s.st_ino,s.st_mode,s.st_uid,s.st_gid)==self.identity,'ROOT_CONTROL_CLIENT_DIRECTORY_CHANGED')
        path=self.endpoint/'control.sock';s=path.lstat()
        require(stat.S_ISSOCK(s.st_mode) and s.st_uid==0 and s.st_gid==1000 and stat.S_IMODE(s.st_mode)==0o660,
            'ROOT_CONTROL_CLIENT_SOCKET')
        raw=B.canonical(dict(format=FORMAT,operationId=self.operation,action=action,payload=payload))
        require(len(raw)<=LIMIT,'ROOT_CONTROL_FRAME_SIZE')
        # These replies include restoration or verification of the background
        # units. Charge both the 180s response budget and the maintenance lease.
        bounded=self.expires_at is not None and action in ('restore-workers','open','prepare','grant')
        if bounded:
            deadline=time.monotonic()+min(180,self.expires_at-time.time())
        def remaining():
            left=min(deadline-time.monotonic(),self.expires_at-time.time())
            require(left>0,'ROOT_CONTROL_REPLY_DEADLINE')
            return left
        with socket.socket(socket.AF_UNIX,socket.SOCK_SEQPACKET) as channel:
            channel.settimeout(min(30,remaining()) if bounded else 30);channel.connect(str(path))
            _,uid,_=struct.unpack('3i',channel.getsockopt(socket.SOL_SOCKET,socket.SO_PEERCRED,12))
            require(uid==0,'ROOT_CONTROL_CLIENT_ROOT_PEER')
            if bounded:channel.settimeout(min(30,remaining()))
            require(channel.send(raw)==len(raw),'ROOT_CONTROL_CLIENT_SEND')
            if bounded:channel.settimeout(remaining())
            try:_,reply=receive(channel)
            except TimeoutError:
                raise ValueError('ROOT_CONTROL_REPLY_TIMEOUT') from None
            if bounded:remaining()
            require(reply.get('requestSha256')==B.sha(raw) and type(reply.get('result')) is dict,'ROOT_CONTROL_CLIENT_RESPONSE')
            value=reply['result']
            require(value.get('status')=={'release-config':'release-configuration','restore-workers':'release-workers-restored','open':'admission-opened','prepare':'runtime-limit-released','grant':'runtime-grant-written','close':'admission-closed'}[action],
                value.get('code','ROOT_CONTROL_CLIENT_REFUSED'))
            return value
    def close_admission(self,gate):
        if gate.verify() is False:return
        self.request('close');require(gate.verify() is False,'ROOT_CONTROL_CLIENT_CLOSE_UNCONFIRMED')
    def handoff(self,owner):
        try:
            owner.check();self.request('prepare');owner.check()
            return A.handoff_runtime(owner,grant_path=self.endpoint/'runtime-grant.json',
                request_grant=lambda value:self.request('grant',value))
        except BaseException as error:
            closed=False;stopped=False
            try:self.close_admission(owner.gate);closed=True
            except BaseException:pass
            try:stopped=owner.stop()['databaseStopConfirmed'] is True
            except BaseException:pass
            if isinstance(error,A.ActivationFailure):raise
            code=str(error) if re.fullmatch('[A-Z0-9_]{1,100}',str(error)) else 'ROOT_CONTROL_CLIENT_FAILED'
            raise A.ActivationFailure(code,stopped=stopped,closed=closed,record=str(self.endpoint),
                failure_record_confirmed=False) from None


if __name__=='__main__':
    print(json.dumps(dict(status='refused',code='ROOT_CONTROL_SEALED_LOADER_REQUIRED',deploymentReady=False)))
    raise SystemExit(1)
