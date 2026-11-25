"""Live root-maintenance authorization for the selected systemd owner only."""
import base64
from contextlib import nullcontext
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import stat
import struct
import subprocess
import time

LIMIT=16384
CUSTODY_LIMIT=131072
FORMAT='ido-launch0149-maintenance-owner-channel-v1'
DATABASE_VERIFICATION_MARKER = 'db-verification-started'


def require(ok,code):
    if ok is not True:raise ValueError('OWNER_CHANNEL_'+code)


def canonical(value):return json.dumps(value,sort_keys=True,separators=(',',':'),allow_nan=False).encode('ascii')
def sha(raw):return hashlib.sha256(raw).hexdigest()


def receive(channel,limit=LIMIT):
    raw,anc,flags,_=channel.recvmsg(limit+1,0)
    require(raw and len(raw)<=limit and not anc and not flags&(socket.MSG_TRUNC|socket.MSG_CTRUNC),'FRAME')
    value=json.loads(raw);require(canonical(value)==raw,'CANONICAL');return raw,value


def process(pid):
    require(type(pid) is int and pid>1,'PID')
    root=Path('/proc')/str(pid)
    status=(root/'status').read_text()
    uids=list(map(int,next(x for x in status.splitlines() if x.startswith('Uid:')).split()[1:]))
    gids=list(map(int,next(x for x in status.splitlines() if x.startswith('Gid:')).split()[1:]))
    return dict(pid=pid,startTicks=int((root/'stat').read_text().rsplit(')',1)[1].split()[19]),
        bootId=Path('/proc/sys/kernel/random/boot_id').read_text().strip(),uids=uids,gids=gids)


def runtime_identity(identity):
    """Compare the root runtime channel with the same maintenance process."""
    require(type(identity) is dict and set(identity)=={'pid','startTicks','bootId','uids','gids','invocationId'}
        and identity['uids']==identity['gids']==[1000]*4,'RUNTIME_PROCESS_IDENTITY')
    return dict(pid=identity['pid'],uid=1000,startTicks=identity['startTicks'],bootId=identity['bootId'],invocationId=identity['invocationId'])


def manager(unit):
    require(re.fullmatch('[a-zA-Z0-9@_.:-]+\\.service',unit) is not None,'UNIT')
    fields=('Id','MainPID','ControlPID','InvocationID','ActiveState','NRestarts')
    r=subprocess.run(['/usr/bin/systemctl','--no-pager','show','--property='+','.join(fields),'--',unit],
        stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=10,
        env={'PATH':'/usr/bin:/bin','LC_ALL':'C','SYSTEMD_PAGER':'cat'})
    require(r.returncode==0 and len(r.stdout)<8192,'MANAGER')
    value=dict(line.split('=',1) for line in r.stdout.decode().splitlines())
    require(set(value)==set(fields) and value['Id']==unit and value['MainPID'].isdigit()
        and value['ControlPID'].isdigit(),'MANAGER_IDENTITY')
    # A never-started sibling legitimately has no invocation. It cannot own
    # this caller; the selected live unit must still match PID + invocation.
    inactive_empty=(value['InvocationID']=='' and value['MainPID']==value['ControlPID']=='0'
        and value['ActiveState'] in ('inactive','failed'))
    require(inactive_empty or re.fullmatch('[a-f0-9]{32}',value['InvocationID']) is not None,'MANAGER_IDENTITY')
    return value


# Recovery-file operations read and persist multiple independently verified
# receipts. Keep connect/send and ordinary authorization calls at 20 seconds.
RECOVERY_REPLY_MODES = frozenset(('recovery-export', 'recovery-verify', 'recovery-status', 'recovery-check'))
RECOVERY_REPLY_SECONDS = 45


class Client:
    def __init__(self,selection,recheck):self.s=selection;self.recheck=recheck
    def authorize_database_start(self, state, startup_seconds, cancelled):
        """Identify the owner, wait for root to journal the start, then get a fresh grant."""
        deadline = time.monotonic() + startup_seconds
        require(not cancelled(), 'START_CANCELLED')
        self.request('run', state)
        marker = Path(self.s['endpoint']).with_name(DATABASE_VERIFICATION_MARKER)
        root = self.s['rootProcess']
        while True:
            require(not cancelled(), 'START_CANCELLED')
            require(time.monotonic() < deadline, 'START_WINDOW_EXPIRED')
            require(process(root['pid']) == root, 'ROOT_PEER')
            try:
                info = marker.lstat()
            except FileNotFoundError:
                time.sleep(min(.25, max(0, deadline - time.monotonic())))
                continue
            require(stat.S_ISDIR(info.st_mode) and info.st_uid == info.st_gid == 0
                    and stat.S_IMODE(info.st_mode) == 0o700, 'START_MARKER')
            break
        require(not cancelled() and time.monotonic() < deadline, 'START_WINDOW_CLOSED')
        decision = self.request('run', state)
        require(not cancelled() and time.monotonic() < deadline, 'START_WINDOW_CLOSED')
        return decision

    def wait_for_guardian(self, endpoint, expires_at, check_owner):
        """Wait locally before sending a single continuation request.

        The runtime socket appears after root has accounted for database readiness
        and armed the guardian. Its presence is only a scheduling signal. The
        maintenance socket still authenticates both peers and authorizes the request.
        """
        deadline = time.monotonic() + (expires_at - time.time())
        while True:
            check_owner()
            require(time.time() < expires_at and time.monotonic() < deadline, 'WINDOW_EXPIRED')
            root = self.s['rootProcess']
            require(process(root['pid']) == root, 'ROOT_PEER')
            try:
                info = (endpoint / 'control.sock').lstat()
            except FileNotFoundError:
                time.sleep(min(.25, max(0, deadline - time.monotonic())))
                continue
            directory = endpoint.lstat()
            require(stat.S_ISDIR(directory.st_mode) and directory.st_uid == 0
                    and stat.S_IMODE(directory.st_mode) == 0o755, 'SOCKET_PARENT')
            require(stat.S_ISSOCK(info.st_mode) and info.st_uid == 0, 'SOCKET')
            return

    def stop_guard(self,state):
        self.recheck();s=self.s
        require(state['executionId']==s['executionId'] and state['authoritySha256']==s['authoritySha256']
            and state['runtimeTemplateSha256']==s['runtimePins']['template'],'STOP_SCOPE')
        invocation=os.environ.get('INVOCATION_ID','')
        require(re.fullmatch('[a-f0-9]{32}',invocation) is not None,'STOP_INVOCATION')
        for unit in (s['main'],s['recovery']):
            value=manager(unit)
            if value['InvocationID']==invocation and str(os.getpid()) in (value['MainPID'],value['ControlPID']):return True
        raise ValueError('OWNER_CHANNEL_STOP_PROCESS')
    def _exchange(self,action,state,payload=None,*,expires_at=None):
        self.recheck();s=self.s
        require(action in ('run','ready','continue','completed','backup-custody') and os.geteuid()==s['uid'] and os.getegid()==s['gid'],'CLIENT_IDENTITY')
        path=Path(s['endpoint']);info=path.lstat()
        require(stat.S_ISSOCK(info.st_mode) and info.st_uid==0 and info.st_gid==s['gid']
            and stat.S_IMODE(info.st_mode)==0o660,'SOCKET')
        for parent in path.parents:
            info=parent.lstat();require(stat.S_ISDIR(info.st_mode) and info.st_uid==0 and not info.st_mode&0o022,'SOCKET_PARENT')
        value=dict(format=FORMAT,operationId=s['operationId'],action=action,stateSha256=sha(canonical(state)))
        if action=='backup-custody':value['payload']=payload
        else:require(payload is None,'PAYLOAD')
        reply_deadline = None
        if expires_at is not None:
            recovery = action == 'backup-custody' and payload['mode'] in RECOVERY_REPLY_MODES
            require((recovery or action == 'completed') and type(expires_at) in (int, float), 'REPLY_WINDOW')
            reply_seconds = RECOVERY_REPLY_SECONDS if recovery else 180
            started = time.monotonic()
            lease_remaining = expires_at - time.time()
            remaining = min(reply_seconds, lease_remaining)
            require(remaining > 0, 'WINDOW_EXPIRED')
            reply_deadline = started + remaining
            lease_deadline = started + lease_remaining
        raw=canonical(value);require(len(raw)<=(CUSTODY_LIMIT if payload is not None else LIMIT),'SIZE')
        with socket.socket(socket.AF_UNIX,socket.SOCK_SEQPACKET) as channel:
            channel.settimeout(20);channel.connect(str(path))
            pid,uid,gid=struct.unpack('3i',channel.getsockopt(socket.SOL_SOCKET,socket.SO_PEERCRED,12))
            require(uid==gid==0 and process(pid)==s['rootProcess'],'ROOT_PEER')
            if reply_deadline is not None:
                require(time.monotonic() < reply_deadline and time.time() < expires_at, 'WINDOW_EXPIRED')
            require(channel.send(raw)==len(raw),'SEND')
            if reply_deadline is not None:
                remaining = min(reply_deadline - time.monotonic(), expires_at - time.time())
                require(remaining > 0, 'WINDOW_EXPIRED')
                channel.settimeout(remaining)
            _,reply=receive(channel,CUSTODY_LIMIT if payload is not None else LIMIT)
            expected=dict(requestSha256=sha(raw),allowed=True)
            if action=='backup-custody':
                require(type(reply) is dict and type(reply.get('data')) is str,'REPLY')
                expected['data']=reply['data']
            require(reply==expected,'REFUSED')
            validation_deadline = reply_deadline
            if reply_deadline is not None and action == 'backup-custody' and payload['mode'] == 'recovery-status':
                # The 45-second transport budget ends at the validated reply.
                # Bound the independent source recheck by one such budget and
                # the original lease, including if the wall clock moves back.
                received = time.monotonic()
                require(received < reply_deadline and time.time() < expires_at, 'WINDOW_EXPIRED')
                validation_deadline = min(received + RECOVERY_REPLY_SECONDS, lease_deadline)
        self.recheck()
        if validation_deadline is not None:
            require(time.monotonic() < validation_deadline and time.time() < expires_at, 'WINDOW_EXPIRED')
        return reply
    def request(self,action,state,*,expires_at=None):
        require(action in ('run','ready','continue','completed'),'ACTION')
        self._exchange(action,state,expires_at=expires_at);return True
    def custody(self,mode,raw,state,*,expires_at=None):
        require(mode in ('seal','unseal','export','verify','check','journal-read','recovery-export','recovery-verify','recovery-check','recovery-status') and type(raw) is bytes and 0<len(raw)<=65536,'CUSTODY_INPUT')
        reply=self._exchange('backup-custody',state,dict(mode=mode,data=base64.b64encode(raw).decode()),expires_at=expires_at)
        result=base64.b64decode(reply['data'],validate=True)
        require(base64.b64encode(result).decode()==reply['data'] and 0<len(result)<=65536,'CUSTODY_REPLY')
        return result
    def guard(self,action,state):
        return self.stop_guard(state) if action=='stop' else self.request(action,state)


PUBLIC_FAILURE_CODES=frozenset(('OWNER_CHANNEL_ACTION', 'OWNER_CHANNEL_ADAPTERS', 'OWNER_CHANNEL_AUTHENTICATION', 'OWNER_CHANNEL_CANONICAL', 'OWNER_CHANNEL_CLIENT_IDENTITY', 'OWNER_CHANNEL_COMPLETION_ADAPTER', 'OWNER_CHANNEL_COMPLETION_ORDER', 'OWNER_CHANNEL_COMPLETION_UNVERIFIED', 'OWNER_CHANNEL_CONTINUATION_NOT_AUTHORIZED', 'OWNER_CHANNEL_CUSTODY_ADAPTER', 'OWNER_CHANNEL_CUSTODY_DATABASE_CHANGED', 'OWNER_CHANNEL_CUSTODY_INPUT', 'OWNER_CHANNEL_CUSTODY_ORDER', 'OWNER_CHANNEL_CUSTODY_REPLY', 'OWNER_CHANNEL_CUSTODY_RESULT', 'OWNER_CHANNEL_DB_NOT_VERIFIED', 'OWNER_CHANNEL_DISK_STATE', 'OWNER_CHANNEL_ENDPOINT', 'OWNER_CHANNEL_ENDPOINT_PARENT', 'OWNER_CHANNEL_FRAME', 'OWNER_CHANNEL_MAIN_PROCESS', 'OWNER_CHANNEL_WINDOW_EXPIRED', 'OWNER_CHANNEL_MANAGER', 'OWNER_CHANNEL_MANAGER_IDENTITY', 'OWNER_CHANNEL_NOT_ENABLED', 'OWNER_CHANNEL_PAYLOAD', 'OWNER_CHANNEL_PEER_UID', 'OWNER_CHANNEL_PID', 'OWNER_CHANNEL_PROCESS_CHANGED', 'OWNER_CHANNEL_READY_CHANGED', 'OWNER_CHANNEL_REFUSED', 'OWNER_CHANNEL_REPLY', 'OWNER_CHANNEL_REPLY_SIZE', 'OWNER_CHANNEL_REQUEST', 'OWNER_CHANNEL_ROOT_BINDING', 'OWNER_CHANNEL_ROOT_JOURNAL', 'OWNER_CHANNEL_ROOT_PEER', 'OWNER_CHANNEL_RUNTIME_PROCESS_IDENTITY', 'OWNER_CHANNEL_SEND', 'OWNER_CHANNEL_SIZE', 'OWNER_CHANNEL_SOCKET', 'OWNER_CHANNEL_SOCKET_PARENT', 'OWNER_CHANNEL_STOP_INVOCATION', 'OWNER_CHANNEL_STOP_SCOPE', 'OWNER_CHANNEL_UNIT'))

def failure_location(error):
    types=(TimeoutError,ValueError,TypeError,KeyError,AssertionError,RuntimeError,
           PermissionError,FileNotFoundError,BrokenPipeError,ConnectionResetError,OSError)
    category=next((kind.__name__ for kind in types if type(error) is kind),'Exception')
    value=error.args[0] if type(error) is ValueError and len(error.args)==1 else None
    code=value if type(value) is str and value in PUBLIC_FAILURE_CODES else None
    files={'maintenance_owner_channel.py','maintenance_journal.py','deployment_lease.py',
           'owner_unit_start.py','production_owner_start.py','production_release_context.py',
           'production_runtime_guardian.py','host_execution_controller.py','old_runtime_resources.py'}
    frames=[];trace=error.__traceback__
    while trace is not None:
        name=Path(trace.tb_frame.f_code.co_filename).name
        if name in files:frames.append(dict(module=name,line=trace.tb_lineno))
        trace=trace.tb_next
    return dict(type=category,code=code,frames=frames[-8:],exceptionTextReturned=False)


class RootControl:
    """Root stays alive and services this channel for the whole DB phase.

    authenticate includes selected unit/source, closed ingress and all other
    writers. verify_ready must inspect actual DBs; IPC alone is not readiness.
    Stop-only recovery is independently scoped by the sealed service entry.
    """
    def __init__(self,journal,selection,*,authenticate,read_state,verify_ready,verify_completed=None,custody=None):
        import maintenance_journal as M
        require(type(journal) is M.MaintenanceJournal and os.geteuid()==0 and os.getegid()==0,'ROOT_JOURNAL')
        require(all(callable(x) for x in (authenticate,read_state,verify_ready)),'ADAPTERS')
        self.journal,self.s,self.authenticate,self.read_state,self.verify_ready=journal,selection,authenticate,read_state,verify_ready
        require(selection['rootProcess']==process(os.getpid()) and selection['operationId']==journal.plan['operationId']
            and selection['runtimePins']==dict(manifest=journal.plan['toManifestSha256'],template=journal.plan['toTemplateSha256']),'ROOT_BINDING')
        self.process=None;self.ready=None;self.enabled=False;self.failed=False;self.requests=0
        require(verify_completed is None or callable(verify_completed),'COMPLETION_ADAPTER')
        self.verify_completed=verify_completed;self.continuation=False;self.completed=None
        require(custody is None or callable(getattr(custody,'handle',None)),'CUSTODY_ADAPTER')
        self.custody=custody
        path=Path(selection['endpoint']);require(not path.exists() and len(str(path).encode())<108,'ENDPOINT')
        for parent in path.parents:
            info=parent.lstat();require(stat.S_ISDIR(info.st_mode) and info.st_uid==0 and not info.st_mode&0o022,'ENDPOINT_PARENT')
        self.listener=socket.socket(socket.AF_UNIX,socket.SOCK_SEQPACKET)
        self.listener.bind(str(path));os.chown(path,0,selection['gid']);os.chmod(path,0o660)
        self.socket_identity=path.lstat();self.listener.listen(4);self.listener.settimeout(.1)
    def guard(self):
        with self.journal.lease.readonly_sources():
            require(not self.failed and self.enabled and self.s['rootProcess']==process(os.getpid()),'NOT_ENABLED')
            self.journal._check();self.journal._run_allowed('verify-maintenance-db')
            require(self.authenticate() is True,'AUTHENTICATION')
            self.journal._run_allowed('verify-maintenance-db')
    def serve_one(self, *, advance_pending_receipt=None):
        try:channel,_=self.listener.accept()
        except socket.timeout:return False
        authorized=False;raw=b'';started=time.monotonic()
        self.last_timing=dict(action=None,acknowledged=False,stagesMs={})
        def mark(name):self.last_timing['stagesMs'][name]=round((time.monotonic()-started)*1000)
        with channel:
            channel.settimeout(10)
            try:
                pid,uid,gid=struct.unpack('3i',channel.getsockopt(socket.SOL_SOCKET,socket.SO_PEERCRED,12))
                require(uid==self.s['uid'] and gid==self.s['gid'],'PEER_UID')
                observed=manager(self.s['main']);identity=process(pid)
                require(observed['MainPID']==str(pid) and observed['NRestarts']=='0'
                    and identity['uids']==[uid]*4 and identity['gids']==[gid]*4,'MAIN_PROCESS')
                identity['invocationId']=observed['InvocationID']
                require(self.process is None or identity==self.process,'PROCESS_CHANGED')
                authorized=True;mark('peer')
                raw,value=receive(channel,CUSTODY_LIMIT)
                custody=type(value) is dict and value.get('action')=='backup-custody'
                require(custody or len(raw)<=LIMIT,'FRAME')
                require(type(value) is dict and set(value)==({'format','operationId','action','stateSha256','payload'} if custody else {'format','operationId','action','stateSha256'})
                    and value['format']==FORMAT and value['operationId']==self.s['operationId']
                    and value['action'] in ('run','ready','continue','completed','backup-custody'),'REQUEST')
                self.last_timing['action']=value['action'];mark('frame')
                scope_factory = nullcontext
                header_scope = nullcontext
                if value['action'] == 'run':
                    scope_factory = getattr(self, 'run_request_scope', self.journal.lease.readonly_sources)
                elif custody and (value['payload'] == {'mode': 'journal-read', 'data': 'UkVBRA=='} or
                        isinstance(value['payload'], dict) and value['payload'].get('mode') == 'recovery-status'):
                    # Both lookups are read-only. The signed receipt step below
                    # runs only after this request's closing source scan.
                    scope_factory = getattr(self, 'journal_read_scope', nullcontext)
                elif custody:
                    # Only state/DB authentication enters this scope. It must exit
                    # successfully before custody can persist an intent or a key.
                    header_scope = getattr(self, 'custody_header_scope', nullcontext)
                scope = scope_factory()
                with scope:
                    with header_scope():
                        self.guard();mark('pre-auth')
                        state=self.read_state();mark('state-read')
                        require(sha(canonical(state))==value['stateSha256'],'DISK_STATE')
                        self.process=identity;custody_result=None
                        if custody:
                            require(self.custody is not None and self.continuation and self.ready is not None and self.completed is None,'CUSTODY_ORDER')
                            require(self.verify_ready(state)==self.ready,'CUSTODY_DATABASE_CHANGED')
                            mark('database-readback')
                    if custody:
                        custody_result=self.custody.handle(value['payload'],self.ready['databaseIds'])
                        require(type(custody_result) is str,'CUSTODY_RESULT')
                        mark('custody-returned')
                    elif value['action']=='ready':
                        result=self.verify_ready(state)
                        require(type(result) is dict and result.get('databaseReady') is True,'DB_NOT_VERIFIED')
                        if self.ready is None:
                            import host_unit_control as H
                            H.new_file(self.journal.lease.private/'launch0149-maintenance'/'database-ready.json',canonical(result),0o400)
                            self.ready=result
                        else:require(result==self.ready,'READY_CHANGED')
                    elif value['action']=='continue':
                        require(self.verify_completed is not None and self.ready is not None and not self.continuation
                            and self.journal.snapshot()['revision']==14
                            and self.journal.snapshot()['lastPhase']=='confirmed','CONTINUATION_NOT_AUTHORIZED')
                        import host_unit_control as H
                        H.new_file(self.journal.lease.private/'launch0149-maintenance'/'continuation-dispatch.json',
                            canonical(dict(operationId=self.s['operationId'],process=self.process,
                                databaseReadySha256=sha(canonical(self.ready)))),0o400)
                        self.continuation=True
                    elif value['action']=='completed':
                        require(self.continuation and self.completed is None,'COMPLETION_ORDER')
                        result=self.verify_completed(state)
                        require(type(result) is dict and result.get('maintenanceVerified') is True,'COMPLETION_UNVERIFIED')
                        import host_unit_control as H
                        H.new_file(self.journal.lease.private/'launch0149-maintenance'/'continuation-verified.json',canonical(result),0o400)
                        self.completed=result
                    self.guard();mark('post-auth')
                mark('scope-checked')
                require(time.time()<self.journal.plan['expiresAt'],'WINDOW_EXPIRED')
                if (advance_pending_receipt is not None and custody and
                        value['payload']['mode'] == 'recovery-status' and
                        custody_result == base64.b64encode(b'PENDING').decode('ascii')):
                    # The owner waits on the recovery deadline for this request.
                    # Return the status already read. A later custody read must
                    # independently observe the proof before it can say VERIFIED.
                    advance_pending_receipt()
                    mark('receipt-step')
                    self.guard()
                    require(time.time()<self.journal.plan['expiresAt'],'WINDOW_EXPIRED')
                self.requests+=1
                result=dict(requestSha256=sha(raw),allowed=True)
                if custody:result['data']=custody_result
                reply=canonical(result);require(len(reply)<=(CUSTODY_LIMIT if custody else LIMIT),'REPLY_SIZE')
                require(channel.send(reply)==len(reply),'SEND')
                self.last_timing['acknowledged']=True;mark('sent')
            except Exception as error:
                mark('failed')
                if authorized:self.failed=True
                self.last_failure=failure_location(error)
                self.last_error=str(error) if re.fullmatch('[A-Z0-9_]{1,100}',str(error)) else type(error).__name__
                # EOF causes the owner to use its stop-only path; never retry a
                # startup or acknowledge a failed authenticated request.
        return True
    def close(self):self.listener.close()


if __name__=='__main__':raise SystemExit('LAUNCH0149_SEALED_CONTROLLER_REQUIRED')
