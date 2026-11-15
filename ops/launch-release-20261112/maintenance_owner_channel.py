"""Live root-maintenance authorization for the selected systemd owner only."""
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
FORMAT='ido-launch0149-maintenance-owner-channel-v1'


def require(ok,code):
    if ok is not True:raise ValueError('OWNER_CHANNEL_'+code)


def canonical(value):return json.dumps(value,sort_keys=True,separators=(',',':'),allow_nan=False).encode('ascii')
def sha(raw):return hashlib.sha256(raw).hexdigest()


def receive(channel):
    raw,anc,flags,_=channel.recvmsg(LIMIT+1,0)
    require(raw and len(raw)<=LIMIT and not anc and not flags&(socket.MSG_TRUNC|socket.MSG_CTRUNC),'FRAME')
    value=json.loads(raw);require(canonical(value)==raw,'CANONICAL');return raw,value


def process(pid):
    require(type(pid) is int and pid>1,'PID')
    root=Path('/proc')/str(pid)
    status=(root/'status').read_text()
    uids=list(map(int,next(x for x in status.splitlines() if x.startswith('Uid:')).split()[1:]))
    gids=list(map(int,next(x for x in status.splitlines() if x.startswith('Gid:')).split()[1:]))
    return dict(pid=pid,startTicks=int((root/'stat').read_text().rsplit(')',1)[1].split()[19]),
        bootId=Path('/proc/sys/kernel/random/boot_id').read_text().strip(),uids=uids,gids=gids)


def manager(unit):
    require(re.fullmatch('[a-zA-Z0-9@_.:-]+\\.service',unit) is not None,'UNIT')
    fields=('Id','MainPID','ControlPID','InvocationID','ActiveState','NRestarts')
    r=subprocess.run(['/usr/bin/systemctl','--no-pager','show','--property='+','.join(fields),'--',unit],
        stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=10,
        env={'PATH':'/usr/bin:/bin','LC_ALL':'C','SYSTEMD_PAGER':'cat'})
    require(r.returncode==0 and len(r.stdout)<8192,'MANAGER')
    value=dict(line.split('=',1) for line in r.stdout.decode().splitlines())
    require(set(value)==set(fields) and value['Id']==unit and value['MainPID'].isdigit()
        and value['ControlPID'].isdigit() and re.fullmatch('[a-f0-9]{32}',value['InvocationID']) is not None,'MANAGER_IDENTITY')
    return value


class Client:
    def __init__(self,selection,recheck):self.s=selection;self.recheck=recheck
    def stop_guard(self,state):
        self.recheck();s=self.s
        require(state['executionId']==s['executionId'] and state['authoritySha256']==s['authoritySha256']
            and state['runtimeTemplateSha256']==s['runtimePins']['template'],'STOP_SCOPE')
        invocation=os.environ.get('INVOCATION_ID','')
        for unit in (s['main'],s['recovery']):
            value=manager(unit)
            if value['InvocationID']==invocation and str(os.getpid()) in (value['MainPID'],value['ControlPID']):return True
        raise ValueError('OWNER_CHANNEL_STOP_PROCESS')
    def request(self,action,state):
        self.recheck();s=self.s
        require(action in ('run','ready','continue','completed') and os.geteuid()==s['uid'] and os.getegid()==s['gid'],'CLIENT_IDENTITY')
        path=Path(s['endpoint']);info=path.lstat()
        require(stat.S_ISSOCK(info.st_mode) and info.st_uid==0 and info.st_gid==s['gid']
            and stat.S_IMODE(info.st_mode)==0o660,'SOCKET')
        for parent in path.parents:
            info=parent.lstat();require(stat.S_ISDIR(info.st_mode) and info.st_uid==0 and not info.st_mode&0o022,'SOCKET_PARENT')
        raw=canonical(dict(format=FORMAT,operationId=s['operationId'],action=action,stateSha256=sha(canonical(state))))
        with socket.socket(socket.AF_UNIX,socket.SOCK_SEQPACKET) as channel:
            channel.settimeout(20);channel.connect(str(path))
            pid,uid,gid=struct.unpack('3i',channel.getsockopt(socket.SOL_SOCKET,socket.SO_PEERCRED,12))
            require(uid==gid==0 and process(pid)==s['rootProcess'],'ROOT_PEER')
            require(channel.send(raw)==len(raw),'SEND')
            _,reply=receive(channel)
            require(reply==dict(requestSha256=sha(raw),allowed=True),'REFUSED')
        self.recheck();return True
    def guard(self,action,state):
        return self.stop_guard(state) if action=='stop' else self.request(action,state)


class RootControl:
    """Root stays alive and services this channel for the whole DB phase.

    authenticate includes selected unit/source, closed ingress and all other
    writers. verify_ready must inspect actual DBs; IPC alone is not readiness.
    Stop-only recovery is independently scoped by the sealed service entry.
    """
    def __init__(self,journal,selection,*,authenticate,read_state,verify_ready,verify_completed=None):
        import maintenance_journal as M
        require(type(journal) is M.MaintenanceJournal and os.geteuid()==0 and os.getegid()==0,'ROOT_JOURNAL')
        require(all(callable(x) for x in (authenticate,read_state,verify_ready)),'ADAPTERS')
        self.journal,self.s,self.authenticate,self.read_state,self.verify_ready=journal,selection,authenticate,read_state,verify_ready
        require(selection['rootProcess']==process(os.getpid()) and selection['operationId']==journal.plan['operationId']
            and selection['runtimePins']==dict(manifest=journal.plan['toManifestSha256'],template=journal.plan['toTemplateSha256']),'ROOT_BINDING')
        self.process=None;self.ready=None;self.enabled=False;self.failed=False;self.requests=0
        require(verify_completed is None or callable(verify_completed),'COMPLETION_ADAPTER')
        self.verify_completed=verify_completed;self.continuation=False;self.completed=None
        path=Path(selection['endpoint']);require(not path.exists() and len(str(path).encode())<108,'ENDPOINT')
        for parent in path.parents:
            info=parent.lstat();require(stat.S_ISDIR(info.st_mode) and info.st_uid==0 and not info.st_mode&0o022,'ENDPOINT_PARENT')
        self.listener=socket.socket(socket.AF_UNIX,socket.SOCK_SEQPACKET)
        self.listener.bind(str(path));os.chown(path,0,selection['gid']);os.chmod(path,0o660)
        self.socket_identity=path.lstat();self.listener.listen(4);self.listener.settimeout(.1)
    def guard(self):
        require(not self.failed and self.enabled and self.s['rootProcess']==process(os.getpid()),'NOT_ENABLED')
        self.journal._check();self.journal._run_allowed('verify-maintenance-db')
        require(self.authenticate() is True,'AUTHENTICATION')
        self.journal._run_allowed('verify-maintenance-db')
    def serve_one(self):
        try:channel,_=self.listener.accept()
        except socket.timeout:return False
        authorized=False;raw=b''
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
                authorized=True;self.guard()
                raw,value=receive(channel)
                require(type(value) is dict and set(value)=={'format','operationId','action','stateSha256'}
                    and value['format']==FORMAT and value['operationId']==self.s['operationId']
                    and value['action'] in ('run','ready','continue','completed'),'REQUEST')
                state=self.read_state()
                require(sha(canonical(state))==value['stateSha256'],'DISK_STATE')
                self.process=identity
                if value['action']=='ready':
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
                self.guard();self.requests+=1
                reply=canonical(dict(requestSha256=sha(raw),allowed=True))
                require(channel.send(reply)==len(reply),'SEND')
            except Exception as error:
                if authorized:self.failed=True
                self.last_error=str(error) if re.fullmatch('[A-Z0-9_]{1,100}',str(error)) else type(error).__name__
                # EOF causes the owner to use its stop-only path; never retry a
                # startup or acknowledge a failed authenticated request.
        return True
    def close(self):self.listener.close()


if __name__=='__main__':raise SystemExit('LAUNCH0149_SEALED_CONTROLLER_REQUIRED')
