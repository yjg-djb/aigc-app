"""Return the verified 0148 application to service on its original two volumes."""
import contextlib
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import stat
import subprocess
import sys
import time
import types

OP = '0934fc6d-5831-4ba9-a8a9-7f1d91f39b52'
WORK = Path('/var/lib/ido-launch0149-execution-'+OP.replace('-',''))
JOB = WORK/'reopen-0148'
UNIT = 'ido-reopen-0148-'+OP.replace('-','')+'.service'
SOURCES = {'handback-0148-0934fc6d.py':'25afb09ad9b227fb4fc238530d17a04ffbbe49537823ccc878415afc3e532fdb',
           'check-0148-cold-0934fc6d.py':'0105bc481b9f16e6a8683f9d016871ed3cf8a1fb5962009cc72e39c05c7dde10'}
UPLOAD = Path('/home/ecs-user/0149-package')
ENV = {'PATH':'/usr/sbin:/usr/bin:/sbin:/bin','LC_ALL':'C','SYSTEMD_PAGER':'cat'}
APP_ROLES = {'api','agent','app-db','identity','identity-db','edge'}
TLS_PORT = 443
TLS_OPTIONS = []


def need(ok,code):
    if not ok:
        raise ValueError(code)


def run(argv, code, seconds=30):
    p=subprocess.run(argv,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
                     env=ENV,timeout=seconds)
    need(p.returncode==0,code)
    return p.stdout


def ctl(*args):
    return run(['/usr/bin/systemctl',*args],'SYSTEMCTL_'+args[0].upper().replace('-','_'))


def sha(data):
    return hashlib.sha256(data).hexdigest()


def helper(name,raw):
    need(sha(raw)==SOURCES[name],'SUPPORT_DIGEST')
    m=types.ModuleType(name)
    exec(compile(raw,name,'exec'),m.__dict__)
    return m


def encoded(value):
    return json.dumps(value,sort_keys=True,separators=(',',':')).encode()+b'\n'


def reason(exc):
    return str(exc) if isinstance(exc,ValueError) and re.fullmatch('[A-Z0-9_]{1,120}',str(exc)) else type(exc).__name__


def private_parent(path):
    for part in (*reversed(path.parents),path):
        st=part.lstat()
        need(stat.S_ISDIR(st.st_mode) and st.st_uid==st.st_gid==0 and not st.st_mode&0o022,'ROOT_DIRECTORY')


def prepare_files(raw):
    private_parent(WORK)
    JOB.mkdir(mode=0o700,exist_ok=True)
    private_parent(JOB)
    need(stat.S_IMODE(JOB.stat().st_mode)==0o700,'JOB_MODE')
    sources={}
    for name,pin in SOURCES.items():
        sources[name]=run(['/usr/bin/setpriv','--reuid=1000','--regid=1000','--clear-groups',
            '/usr/bin/head','-c','32769','--',str(UPLOAD/name)],'UPLOADED_SUPPORT')
        need(sha(sources[name])==pin,'SUPPORT_DIGEST')
    tool=helper('handback-0148-0934fc6d.py',sources['handback-0148-0934fc6d.py'])
    # The unit is dispatched only after all three verified files are durable.
    fd=os.open(JOB,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:
        fcntl.flock(fd,fcntl.LOCK_EX)
        for name,data in {**sources,'start-verified-0148.py':raw}.items():
            tool.publish(JOB/name,data,0o400)
        tool.fsyncdir(WORK)
    finally:
        os.close(fd)
    return tool


def observe_service(t,name):
    if not os.path.lexists(JOB/name):
        return None
    return t.js(JOB/name)


def dispatch(raw):
    t=prepare_files(raw)
    lock=os.open(JOB,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:
        fcntl.flock(lock,fcntl.LOCK_EX)
        state=ctl('show',UNIT,'-p','ActiveState','--value').strip()
        if state not in (b'activating',b'active',b'deactivating'):
            for name in ('cleanup-error.json','cleanup.json','precheck-failed.json','ready.json','failed.json'):
                prior=observe_service(t,name)
                if prior:
                    return dict(prior,previouslyRecorded=True)
            need(not os.path.lexists(JOB/'intent.json') and not os.path.lexists(JOB/'precheck-failed.json'),'PREVIOUS_ATTEMPT_REQUIRES_REVIEW')
            entry=str(JOB/'start-verified-0148.py')
            run(['/usr/bin/systemd-run','--quiet','--no-block','--unit='+UNIT,'--property=Type=oneshot',
                '--property=Restart=no','--property=TimeoutStartSec=12min','--property=TimeoutStopSec=7min',
                '--property=UMask=0077','--property=LimitCORE=0',
                '--property=ExecStopPost=/usr/bin/python3 -I -B '+entry+' --after',
                '/usr/bin/python3','-I','-B',entry,'--run'],'DISPATCH')
    finally:
        os.close(lock)
    print('0148 recovery dispatched',flush=True)
    end=time.monotonic()+1200
    while time.monotonic()<end:
        state=ctl('show',UNIT,'-p','ActiveState','--value').decode().strip()
        if state not in ('activating','active','deactivating'):
            for name in ('cleanup-error.json','cleanup.json','precheck-failed.json','ready.json','failed.json'):
                receipt=observe_service(t,name)
                if receipt:
                    return receipt
            raise ValueError('UNIT_EXIT_WITHOUT_RECEIPT')
        print('0148 '+state,flush=True)
        time.sleep(10)
    raise ValueError('OBSERVER_TIMEOUT')


class ReturnToService:
    def __init__(self,t,c):
        self.t,self.c=t,c
        t.load_bundle()
        import production_release_context as X, host_unit_control as H, root_runtime_control as R
        import host_execution_controller as C, cooperative_unit_control as U
        self.H,self.C,self.U,self.R=H,C,U,R
        self.scope=t.js(WORK/t.SCOPE_FILE)
        need(t.WORK==WORK and t.OP==OP and self.scope['operationId']==OP and
             self.scope['bootId']==Path('/proc/sys/kernel/random/boot_id').read_text().strip() and
             self.scope['capsuleSha256']==t.CAPSULE_PIN==sha(t.file_bytes(WORK/'capsule.json')),'OP_SCOPE')
        from retained_0148 import Handoff
        self.previous=Handoff(t.file_bytes(t.SOURCE/'retained-0148-binding.json'))
        self.intent=t.js(t.INTENT)
        self.selected=t.js(t.MAINT/'owner-start/selection.json')['configurations']
        self.cold=t.js(WORK/c.REPORT)
        p=t.js(t.MAINT/'plan.json')
        need(p['operationId']==OP and p['fromTemplateSha256']==t.OLD_PIN and self.intent['sourceBundle']==t.BUNDLE,'RELEASE_SCOPE')
        self.old=X.O.RuntimeInputs(X.K.ROOT,p['fromManifestSha256'],t.OLD_PIN)
        self.new=X.O.RuntimeInputs(X.D.AFTER,p['toManifestSha256'],p['toTemplateSha256'])
        self.gate=self.old.root/'admission/open.json'
        self.record=self.old.modules['linux-admission'].RECORD
        self.marker=Path('/run')/('ido-0148-reopen-'+OP)
        self.bootguard=t.SYSTEMD/(t.MAIN+'.d')/('zzzz-reopen-0148-'+OP+'.conf')
        self.condition=('[Unit]\nConditionPathExists='+str(self.marker)+'\n').encode()
        self.holdraw=('[Unit]\nRefuseManualStart=yes\nConditionPathExists=!'+str(t.INTENT)+'\n').encode()
        self.holds={u:t.SYSTEMD/(u+'.d')/('zzzz-closed-0148-'+OP+'.conf') for u in (t.MAIN,t.REC)}
        self.volumes={role:'ido-mobile-candidate-v1-'+t.DEP+'-'+role for role in c.ROLES}
        self.template=json.loads(self.old.files['runtime/linux-runtime-template.json'])['compose']['services']
        self.sha_commit=json.loads(self.old.files['ai-deployment-manifest.json'])['apiSourceCommit']
        self.baseline=t.js(WORK/t.PREFIX_FILE)['maintenance']['resourceBaseline']

    def verify_claim(self):
        t=self.t
        self.previous.verify(OP)
        need(t.js(self.previous.claim)==dict(operationId=OP,stateDirectory=str(WORK),bundleSha256=t.BUNDLE),'CLAIM')

    def check_paused(self):
        t=self.t
        from retained_0148 import InheritedFences
        inherited=InheritedFences(self.previous,OP)
        t.inspect_fences()
        for timer in t.TIMERS:
            inherited.checked_configuration(self.H.configuration,timer)
            need(self.U.drained(self.U.observe(timer)),'BACKGROUND_TIMER_ACTIVE')

    def evidence(self):
        t=self.t
        self.verify_claim()
        need(self.previous.verify(OP)==self.intent['journalMetadata'],'PREDECESSOR_JOURNAL_BINDING')
        done=t.js(t.DONE)
        need(done['operationId']==OP and done['status']=='0148-template-restored-stopped'
             and done['stateRevision']==t.REV+1 and done['ownerUnitsHeld'] is True
             and done['admissionClosed'] is True and done['priorActiveTimers']==[]
             and done['timerStarts']==done['originalVolumeConsumers']==done['databaseWrites']==0,'CLOSED_HANDOFF')
        need(self.intent['operationId']==OP and self.intent['targetRevision']==t.REV+1 and
             self.intent['oldTemplate']==t.OLD_PIN and self.cold['status']=='0148-cold-databases-verified' and
             self.cold['operationId']==OP and self.cold['stateRevision']==t.REV+1 and
             self.cold['handoffReceiptSha256']==sha(t.file_bytes(t.DONE)) and self.cold['admissionClosed'] and
             self.cold['originalVolumeAttachments']==self.cold['writeQueries']==0 and self.cold['temporaryCopiesRemoved'],'COLD_RECEIPT')
        a=self.cold['databases']['app-db']
        need(a['ledgerRows']==136 and a['ledgerHead']=='0148_display_payload_erasure_candidate' and
             a['allChecksumsMatched'] is True and self.cold['databases']['identity-db']['realmAndChangelogReadable'] is True,'COLD_DATABASES')
        need(self.new.modules['linux-admission'].verify() is False and self.U.drained(self.U.observe(t.GUARDIAN)),'STAGED_ACTIVE')
        need(all(sha(t.file_bytes(Path(p)))==v for p,v in self.intent['originalUnitFiles'].items()),'UNIT_FILES')
        need(t.freeze_files()==self.intent['journalMetadata'],'JOURNAL_CHANGED')
        self.check_paused()

    def config(self,unit,hold,boot):
        t=self.t
        cfg=self.H.configuration(unit)
        stage=t.SYSTEMD/(unit+'.d')/'zz-0149-owner.conf'
        selected=self.selected[unit]
        paths=set(selected['DropInPaths'])-{str(stage)}
        if hold: paths.add(str(self.holds[unit]))
        if boot: paths.add(str(self.bootguard))
        need(cfg['FragmentPath']==selected['FragmentPath'] and set(cfg['DropInPaths'])==paths and
             cfg['RefuseManualStart'] is hold and
             (['ConditionPathExists',False,True,str(t.INTENT)] in cfg['Conditions'])==hold and
             (['ConditionPathExists',False,False,str(self.marker)] in cfg['Conditions'])==boot,'OWNER_CONFIGURATION')
        if unit==t.MAIN:
            need(self.C.projection(cfg)==self.scope['allowedServices'][0],'MAIN_EXEC_CHANGED')
        return cfg

    def state(self):
        with contextlib.ExitStack() as stack:
            directory,_=self.R.directory(self.t.OWNER,1000,0o700)
            stack.callback(os.close,directory)
            return self.R.read_at(directory,'state.json',1000,0o600)

    def preflight(self):
        t=self.t
        self.evidence()
        need(self.old.modules['linux-admission'].verify() is False and sha(self.state())==self.intent['targetStateSha256'],'STOPPED_PREIMAGE')
        need(not os.path.lexists(self.bootguard) and not os.path.lexists(self.marker),'TRANSITION_ALREADY_PRESENT')
        for unit,path in self.holds.items():
            need(t.file_bytes(path)==self.holdraw and not os.path.lexists(self.saved(path)) and
                 self.U.drained(self.U.observe(unit)),'HELD_PREIMAGE')
            self.config(unit,True,False)
        phasefd,_=self.R.directory(t.OWNER,1000,0o700)
        try:
            archived=self.R.read_at(phasefd,t.ARCHIVED,1000,0o600)
        finally:
            os.close(phasefd)
        need(not os.path.lexists(t.OWNER/t.PHASE) and sha(archived)==self.intent['phaseFileSha256'],'ARCHIVED_PHASE')
        t.absent_binding(t.historical_container(json.loads(archived)))
        t.storage(self.volumes,self.baseline)
        for role,name in self.volumes.items():
            need(self.c.stamp(self.c.tree(self.c.volume_source(name)))==self.cold['databases'][role]['sourceTreeSha256'],'COLD_VOLUME_CHANGED')
        self.old.recheck()
        self.new.recheck()

    def saved(self,p):
        return p.with_name(p.name+'.before-0148-reopen')

    def retire_hold(self,u):
        p=self.holds[u]
        need(self.t.file_bytes(p)==self.holdraw and not os.path.lexists(self.saved(p)),'HOLD_CHANGED')
        os.rename(p,self.saved(p))
        self.t.fsyncdir(p.parent)

    def unlink_owned(self,p,raw):
        if os.path.lexists(p):
            need(self.t.file_bytes(p)==raw,'OWNED_FILE_CHANGED')
            p.unlink()
            self.t.fsyncdir(p.parent)

    def begin(self):
        t=self.t
        self.preflight()
        t.publish(JOB/'intent.json',encoded(dict(operationId=OP,fromRevision=t.REV+1,
                   coldReceiptSha256=sha(t.file_bytes(WORK/self.c.REPORT)))),0o400)
        t.publish(self.bootguard,self.condition,0o644)
        ctl('daemon-reload')
        self.config(t.MAIN,True,True)
        t.publish(self.marker,encoded({'operationId':OP}),0o400)
        self.retire_hold(t.MAIN)
        ctl('daemon-reload')
        self.config(t.MAIN,False,True)
        self.config(t.REC,True,False)
        need(self.U.drained(self.U.observe(t.MAIN)) and sha(self.state())==self.intent['targetStateSha256'],'BEFORE_OPEN')
        t.publish(self.gate,self.record,0o444)
        need(self.old.modules['linux-admission'].verify() is True,'OLD_GATE')

    def start(self):
        t=self.t
        # The old runner needs its own lock. Only the root deployment lease is
        # held here. The boot condition keeps a partial attempt closed on reboot.
        ctl('start','--no-block','--',t.MAIN)
        end=time.monotonic()+445
        while time.monotonic()<end:
            unit=self.U.observe(t.MAIN)
            if unit['activeState']=='active' and unit['mainPid']>1 and not unit['jobId']:
                break
            need(unit['activeState'] in ('active','activating') or bool(unit['jobId']),'OLD_START_STOPPED')
            time.sleep(2)
        else: raise ValueError('START_TIMEOUT')

    def verify_service(self):
        t=self.t
        raw=self.state()
        state=json.loads(raw)
        need(state['executionId']==t.DEP and state['runtimeTemplateSha256']==t.OLD_PIN and state['pending'] is None and
             state['status']=='ready' and state['revision']>t.REV+1 and state['resources']['volume']==self.volumes and
             set(state['resources']['container'])==APP_ROLES,'READY_STATE')
        ids=state['resources']['container']
        need(all(re.fullmatch('[a-f0-9]{64}',x) for x in ids.values()) and len(set(ids.values()))==6,'CONTAINER_IDS')
        checked=json.loads(t.docker('container','inspect',*ids.values()))
        by_id={row['Id']:row for row in checked}
        need(set(by_id)==set(ids.values()),'CONTAINER_SET')
        for role,ident in ids.items():
            row=by_id[ident]
            spec=self.template[role]
            need(row['Name']=='/'+spec['container_name'] and row['Image']==spec['image'] and row['State']['Running'] and
                 all(row['Config']['Labels'].get(k)==v for k,v in spec['labels'].items()),'CONTAINER_BINDING')
            if role in self.volumes:
                mounts=[m for m in row['Mounts'] if m.get('Name')==self.volumes[role] and m['Type']=='volume'
                        and m['Destination']=='/var/lib/postgresql/data']
                need(len(mounts)==1 and row['State'].get('Health',{}).get('Status')=='healthy' and
                     t.docker('ps','-aq','--no-trunc','--filter','volume='+self.volumes[role]).decode().splitlines()==[ident],'DATABASE_BINDING')
        need(sha(t.docker('info','--format','{{.ID}}').strip())==self.baseline['engineIdSha256'],'ENGINE_CHANGED')
        meta=json.loads(t.docker('volume','inspect',*self.volumes.values()))
        rows={r['Name']:r for r in meta}
        keys=('Name','Driver','Scope','Labels','Options','Mountpoint','CreatedAt')
        need(sha(t.canonical({k:{f:rows[n].get(f) for f in keys} for k,n in self.volumes.items()}))==
             self.baseline['volumeMetadataSha256'],'VOLUME_IDENTITY')
        host='staging.fcztcx.com'
        argv=['/usr/bin/curl','--disable','--noproxy','*','--silent','--show-error','--max-time','8','--max-filesize','65536',
              '--connect-to',f'{host}:443:127.0.0.1:{TLS_PORT}',*TLS_OPTIONS,'--write-out','\n%{http_code}',
              f'https://{host}/mobile-candidate/app-api/api/health/ready']
        deadline=time.monotonic()+30
        while True:
            response=subprocess.run(argv,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,env=ENV,timeout=12)
            data=response.stdout
            if response.returncode==0 and data.rsplit(b'\n',1)[-1] not in (b'502',b'503',b'504'):
                break
            need(response.returncode in (0,7,28) and time.monotonic()<deadline,'READY_HTTP_CURL_'+str(response.returncode))
            time.sleep(2)
        body,code=data.rsplit(b'\n',1)
        need(code==b'200','READY_HTTP_STATUS_'+code.decode('ascii'))
        value=json.loads(body)
        need(value.get('status')=='ready' and value.get('ok') is True and value.get('releaseSha')==self.sha_commit,'READY_HTTP_RELEASE')
        u=self.U.observe(t.MAIN)
        now=json.loads(self.state())
        need(u['activeState']=='active' and u['mainPid']>1 and not u['jobId'] and now['status']=='ready' and
             now['pending'] is None and now['resources']==state['resources'] and now['runtimeTemplateSha256']==t.OLD_PIN,
             'READY_CHANGED')
        return dict(status='0148-services-restored',operationId=OP,release='0148',stateRevision=now['revision'],
                    runningServices=6,healthyDatabases=2,readinessHttp=200,apiReleaseMatched=True,
                    originalVolumesMatched=True,backgroundTimersRestarted=0,deployment0149Ready=False)

    def complete(self):
        t=self.t
        self.verify_service()
        self.retire_hold(t.REC)
        self.unlink_owned(self.bootguard,self.condition)
        ctl('daemon-reload')
        self.config(t.MAIN,False,False)
        self.config(t.REC,False,False)
        self.evidence()
        result=self.verify_service()
        need(self.old.modules['linux-admission'].verify() is True,'OLD_GATE_CLOSED')
        self.unlink_owned(self.marker,encoded({'operationId':OP}))
        t.publish(JOB/'ready.json',encoded(result),0o400)

    def close_failed(self):
        t=self.t
        self.verify_claim()
        need(t.js(JOB/'intent.json')['operationId']==OP and self.intent['oldTemplate']==t.OLD_PIN,'CLEANUP_SCOPE')
        self.unlink_owned(self.gate,self.record)
        for u,path in self.holds.items():
            if not os.path.lexists(path):
                need(t.file_bytes(self.saved(path))==self.holdraw,'HOLD_BACKUP')
                os.rename(self.saved(path),path)
                t.fsyncdir(path.parent)
            need(t.file_bytes(path)==self.holdraw,'HOLD_BACKUP')
        self.unlink_owned(self.bootguard,self.condition)
        self.unlink_owned(self.marker,encoded({'operationId':OP}))
        ctl('daemon-reload')
        for u in self.holds:
            self.config(u,True,False)
        ctl('stop','--no-block','--',t.MAIN,t.REC)
        end=time.monotonic()+310
        while not all(self.U.drained(self.U.observe(u)) for u in self.holds):
            need(time.monotonic()<end,'DRAIN_TIMEOUT')
            time.sleep(2)
        t.storage(self.volumes,self.baseline)
        need(self.old.modules['linux-admission'].verify() is False,'OLD_GATE_OPEN')
        self.check_paused()
        prior=observe_service(t,'failed.json') or {}
        t.publish(JOB/'cleanup.json',encoded(dict(status='0148-start-stopped',operationId=OP,
                  reason=prior.get('reason','CONTROLLER_INTERRUPTED'),admissionClosed=True,ownerStopped=True,
                  originalVolumesDetached=True,deployment0149Ready=False)),0o400)


def worker(mode):
    private_parent(JOB)
    def load(n):
        return helper(n,(JOB/n).read_bytes())
    t=load('handback-0148-0934fc6d.py')
    cold=load('check-0148-cold-0934fc6d.py')
    if mode=='--after' and (os.path.lexists(JOB/'ready.json') or not os.path.lexists(JOB/'intent.json')):
        return
    try:
        service=ReturnToService(t,cold)
        scope=service.scope
        fd=os.open(t.PRIVATE/'lock',os.O_NOFOLLOW|os.O_RDONLY)
        try:
            import deployment_lease as L
            need(scope['lockPath']==str(t.PRIVATE/'lock') and list(L._metadata(os.fstat(fd)))==scope['lockIdentity'],'DEPLOYMENT_LOCK')
            fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
            if mode=='--after':
                service.close_failed()
                return
            need(not os.path.lexists(JOB/'intent.json'),'NO_REPLAY')
            with contextlib.ExitStack() as stack:
                owner,_=service.R.directory(t.OWNER,1000,0o700)
                stack.callback(os.close,owner)
                lock=os.open('owner.lock',os.O_NOFOLLOW|os.O_RDONLY|os.O_NONBLOCK,dir_fd=owner)
                stack.callback(os.close,lock)
                s=os.fstat(lock)
                need(stat.S_ISREG(s.st_mode) and s.st_uid==s.st_gid==1000 and s.st_nlink==1 and stat.S_IMODE(s.st_mode)==0o600,'OWNER_LOCK')
                fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
                service.begin()
                need(os.path.samestat(s,os.stat('owner.lock',dir_fd=owner,follow_symlinks=False)),'OWNER_LOCK_REPLACED')
            service.start()
            service.complete()
        finally:
            os.close(fd)
    except Exception as exc:
        name='cleanup-error.json' if mode=='--after' else 'failed.json' if os.path.lexists(JOB/'intent.json') else 'precheck-failed.json'
        t.publish(JOB/name,encoded(dict(status='0148-start-unconfirmed',reason=reason(exc),operationId=OP,
                  stateNeedsReview=True,deployment0149Ready=False)),0o400)
        raise


if __name__=='__main__':
    try:
        need(sys.flags.isolated and sys.dont_write_bytecode and os.geteuid()==os.getuid()==0 and
             socket.gethostname().split('.')[0]=='ido-staging-app-01','FIXED_HOST')
        if sys.argv[1:] in (['--run'],['--after']):
            worker(sys.argv[1])
        else:
            need(not sys.argv[1:] and type(globals().get('verified_source')) is bytes,'VERIFIED_LAUNCHER_REQUIRED')
            outcome=dispatch(verified_source)
            print(json.dumps(outcome,separators=(',',':')),flush=True)
            sys.exit(0 if outcome.get('status')=='0148-services-restored' else 2)
    except Exception as error:
        print(json.dumps(dict(status='0148-start-unconfirmed',reason=reason(error),deployment0149Ready=False)),flush=True)
        sys.exit(2)
