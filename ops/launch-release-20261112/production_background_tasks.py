"""Install one release's real periodic units while retaining every old fence."""
import copy,json,os,re,uuid
from pathlib import Path
import maintenance_backup as B
import host_unit_control as H
import cooperative_unit_control as U
import production_release_context as X
import production_release_finish as F
import maintenance_owner_channel as K
import runtime_guardian as G
import core_control_sources as host_controls

PACKAGE_PARENT=Path('/srv/ido-mobile-candidate-v1')
HOOK='/etc/nginx/ido-production-api/renew-api-certificate.sh'
HOOK_SHA='d527f80d19006a454ad9401d5c2e20a609057b7393d77e38f0ab7857f425a542'
ACTIONS={'backup':('03:40:00 Asia/Shanghai',300),'prune':('04:20:00 Asia/Shanghai',600),'certbot':('00,12:00:00',43200)}
SOURCES={'periodic_job_entry.py':'periodic_job_entry.py','periodic_job_actions.py':'periodic_job_actions.py',
 'daily-engine.py':'control-source-inputs/maintenance-daily-engine.py','backup-engine.py':'control-source-inputs/maintenance-backup-engine.py',
 'recovery_recipient.py':'recovery_recipient.py','recipient-public.json':'release-prepare-inputs/recipient-public.json'}
def require(ok,code):B.require(ok,'BACKGROUND_'+code)

def render(configuration,sources,package):
    c=configuration;operation=str(uuid.UUID(c['operationId']));token=uuid.UUID(operation).hex
    require(set(sources)==set(SOURCES)|{'journal-control.mjs'},'SOURCES')
    capsule=B.canonical(dict(format='ido-launch0149-periodic-package-v1',configuration=c,sources={n:dict(bytes=len(b),sha256=B.sha(b)) for n,b in sources.items()}))
    files={};commands={};guardian=c['guardianUnit']
    require(re.fullmatch(r'ido-launch0149-guardian-[a-f0-9]{32}\.service',guardian) is not None,'GUARDIAN')
    for action,(clock,random) in ACTIONS.items():
        name='ido-launch0149-'+token+'-'+action
        argv=['/usr/bin/python3','-I','-B',str(package/'periodic_job_entry.py'),str(package/'capsule.json'),B.sha(capsule),action]
        commands[name+'.service']=argv
        common='[Unit]\nDescription=IDO 0149 '+action+'\nRequires='+guardian+'\nBindsTo='+guardian+'\nPartOf='+guardian+'\nAfter='+guardian+' docker.service\n'
        writable=c['dataDirectory']
        sandbox='PrivateTmp=true\n' if action=='certbot' else 'ProtectSystem=strict\nProtectHome=yes\nReadWritePaths='+writable+'\n'
        files[name+'.service']=(common+'[Service]\nType=oneshot\nUser=root\nGroup=root\nRestart=no\nUMask=0077\nNoNewPrivileges=yes\n'+sandbox+'KillMode=control-group\nTimeoutStartSec=1800\nTimeoutStopSec=60\nExecStart='+' '.join(argv)+'\nStandardOutput=journal\nStandardError=journal\n').encode()
        files[name+'.timer']=(common+'[Timer]\nOnCalendar=*-*-* '+clock+'\nRandomizedDelaySec='+str(random)+'\nAccuracySec=60\nPersistent=true\nUnit='+name+'.service\n').encode()
    return dict(capsule=capsule,files=files,commands=commands)

class BackgroundTasks:
    def __init__(self,context):
        require(type(context) is X.ReleaseContext,'CONTEXT');self.context=context;self.pid=os.getpid()
        self.operation=context.journal.plan['operationId'];self.guardian='ido-launch0149-guardian-'+uuid.UUID(self.operation).hex+'.service'
        self.sources={n:H.read(Path(__file__).parent/p) for n,p in SOURCES.items()}
        self.sources['journal-control.mjs']=context.newer.files['operations/deletion-journal-control.mjs']
        self.bundle=self.install=self.log=self.configuration=self.receipt=None
        self.created=set();self.started=set();self.attempted=False;self.failed=False;self.loaded=False
        self.root=context.lease.private/('tasks-'+self.operation)
        self.authenticate()
    def authenticate(self):
        require(self.pid==os.getpid() and os.getuid()==os.geteuid()==os.getgid()==os.getegid()==0,'PROCESS')
        c=self.context;require(c.journal.lease is c.lease and c.journal.plan['operationId']==self.operation,'CONTEXT_CHANGED')
        c.verify()
        for name,path in SOURCES.items():require(H.read(Path(__file__).parent/path)==self.sources[name],'SOURCE_CHANGED')
        require(c.newer.files['operations/deletion-journal-control.mjs']==self.sources['journal-control.mjs'] and B.sha(H.read(HOOK))==HOOK_SHA,'RUNTIME_OR_HOOK')
        if self.install is not None:self.install.verify()
        if self.log is not None:self.log.check()
        return True
    def record(self,name,value):
        self.authenticate();self.log.write(name,B.canonical(value));self.authenticate()
    def _configuration(self,process):
        c=self.context;o=c.owner_start;completed=o.server.completed
        require(completed is not None and completed['independentRecoveryVerified'] is True and completed['maintenanceVerified'] is True
            and completed['actualLedgerRows']==137 and process==K.runtime_identity(o.server.process),'BUSINESS_REQUIRED')
        state=o.resources.read_state(c.newer);require(state['pending'] is None and state['resources']['container']==completed['containerIds'],'RESOURCES')
        observed=K.process(os.getpid());require(observed['uids']==observed['gids']==[0]*4,'ROOT_IDENTITY')
        p={n:observed[n] for n in ('pid','startTicks','bootId')};p['uid']=0;p['invocationId']=G.self_unit({'guardianUnit':self.guardian},'serve')['InvocationID']
        plan=c.newer.modules['linux-docker'].RUNTIME.render_template(o.s['executionId'],o.s['authoritySha256'])
        databases={role:dict(image=plan['compose']['services'][role]['image'],user=plan['compose']['services'][role]['environment']['POSTGRES_USER'],database=plan['compose']['services'][role]['environment']['POSTGRES_DB']) for role in ('app-db','identity-db')}
        databases['app-db']['retentionSystemIdentifier'] = host_controls.RETENTION_DATABASE_SYSTEM_IDENTIFIER
        manifest=json.loads(c.newer.files['ai-deployment-manifest.json']);lock=os.fstat(c.lease.fd)
        # The same deployment lock inode is used later; jobs never construct a
        # new maintenance lease or use the expired deployment journal as authority.
        return dict(operationId=self.operation,executionId=o.s['executionId'],sourceCommit=manifest['apiSourceCommit'],runtimeDirectory=str(c.newer.root),runtimePins=c.newer.pins,
            runtimeFiles={n:B.sha(b) for n,b in c.newer.files.items()},containerIds=completed['containerIds'],databases=databases,
            ownerUnit=o.s['main'],ownerProcess=process,ownerDirectory=str(o.resources.root),guardianUnit=self.guardian,guardianProcess=p,
            guardianRecord=str(c.lease.private/('guardian-'+self.operation)),grantPath=str(F.endpoint(self.operation)/'runtime-grant.json'),
            admissionDirectory=str(c.newer.root/'admission'),admissionRecordHex=c.newer.modules['linux-admission'].RECORD.hex(),
            lockPath=str(c.lease.private/'lock'),lockIdentity=[lock.st_dev,lock.st_ino],dataDirectory=str(self.root/'runs'),
            journalDirectory='/var/lib/ido-account-deletion/'+o.s['executionId']+'/journal',journalKeyPath='/etc/ido-account-deletion/'+o.s['executionId']+'/key',
            journalCoverage=c.journal_recovery.expected['coverage'],renewalHook=HOOK,renewalHookSha256=HOOK_SHA)
    def _unit(self,name):
        raw=self.bundle['files'][name];require(H.read(H.SYSTEMD/name)==raw,'UNIT_BYTES')
        c=H.configuration(name);guardian=self.guardian
        require(c['FragmentPath']==str(H.SYSTEMD/name) and c['DropInPaths']==[] and c['RefuseManualStart'] is False and c['RefuseManualStop'] is False
            and c['Conditions']==c['Asserts']==c['OnFailure']==c['OnSuccess']==[] and c['BindsTo']==c['PartOf']==[guardian]
            and set(c['Requires'])-{'-.mount'}=={'sysinit.target',guardian}|({'system.slice'} if name.endswith('.service') else set())
            and c['Wants']==(['tmp.mount'] if name.endswith('-certbot.service') else []) and c['FailureAction']==c['SuccessAction']=='none' and c['StopWhenUnneeded'] is False,'UNIT_CONFIGURATION')
        if name.endswith('.service'):
            s=c['service'];argv=self.bundle['commands'][name]
            require(s['Type']=='oneshot' and s['User']==s['Group']=='root' and s['Restart']=='no' and s['KillMode']=='control-group' and s['WatchdogUSec']==0
                and s['ExecStart']==[[argv[0],argv,False]] and all(s[n]==[] for n in ('ExecStartPre','ExecStartPost','ExecStop','ExecStopPost','ExecReload')),'SERVICE_COMMAND')
        else:
            action=name.rsplit('-',1)[1][:-6];clock,random=ACTIONS[action];t=c['timer']
            require(t['Unit']==name[:-6]+'.service' and t['TimersMonotonic']==[] and t['TimersCalendar']==[['OnCalendar','*-*-* '+clock]]
                and t['RandomizedDelayUSec']==random*1000000 and t['Persistent'] is True and t['WakeSystem'] is False,'TIMER')
        s=U.observe(name)
        if name in self.started:require(s['activeState']=='active' and s['subState']=='waiting' and not s['jobId'],'TIMER_NOT_WAITING')
        else:require(U.drained(s),'UNEXPECTED_RUNNING_JOB')
        return dict(configurationSha256=B.sha(B.canonical(c)),state=s)
    def verify_transition(self,transition,runtime_dropin):
        require(transition is self.context.owner_start.transition,'TRANSITION_IDENTITY')
        # None of the old fences is removed. The original checks remain intact.
        transition.verify(runtime_dropin=runtime_dropin);self.authenticate()
        if self.loaded:
            for name in self.bundle['files']:self._unit(name)
        else:
            for name in self.created:require(H.read(H.SYSTEMD/name)==self.bundle['files'][name],'PARTIAL_UNIT_CHANGED')
        return True
    def restore(self,process):
        require(not self.attempted and not self.failed,'ALREADY_ATTEMPTED');self.authenticate()
        require(self.context.newer.modules['linux-admission'].verify() is False,'GATE_OPEN')
        self.context.owner_start.transition.verify();self.configuration=self._configuration(copy.deepcopy(process))
        package=PACKAGE_PARENT/('launch0149-tasks-'+uuid.UUID(self.operation).hex)
        self.bundle=render(self.configuration,self.sources,package)
        require(not os.path.lexists(self.root) and not os.path.lexists(package) and all(not os.path.lexists(H.SYSTEMD/n) for n in self.bundle['files']),'PREVIOUS_ATTEMPT')
        self.attempted=True
        try:
            self.root.mkdir(mode=0o700);self.log=B.Directory(self.root);self.record('intent.json',dict(operationId=self.operation,runtimePins=self.context.newer.pins))
            (self.root/'runs').mkdir(mode=0o700)
            self.install=X.FreshRuntime(package,dict(self.sources,**{'capsule.json':self.bundle['capsule']}),self.context.verify,admission=False)
            for index,(name,raw) in enumerate(sorted(self.bundle['files'].items())):
                self.record(str(index)+'-install-attempt.json',dict(name=name,sha256=B.sha(raw)))
                H.new_file(H.SYSTEMD/name,raw,0o644);self.created.add(name);G.notify()
            self.record('load-attempt.json',dict(action='daemon-reload'));H.command(['/usr/bin/systemctl','daemon-reload']);self.loaded=True
            self.verify_transition(self.context.owner_start.transition,None)
            for name in sorted(n for n in self.bundle['files'] if n.endswith('.timer')):
                self.record(name+'.start-attempt.json',dict(unit=name));G.notify()
                H.command(['/usr/bin/systemctl','start','--',name]);self.started.add(name);self._unit(name)
            self.verify_transition(self.context.owner_start.transition,None)
            evidence=dict(operationId=self.operation,runtimePins=self.context.newer.pins,units={n:self._unit(n) for n in self.bundle['files']},
                capsuleSha256=B.sha(self.bundle['capsule']),oldFencesRetained=True,scheduledBusinessJobsExecuted=False)
            self.record('verified.json',evidence)
            self.receipt=F.workers(dict(status='release-workers-restored',operationId=self.operation,runtimePins=self.context.newer.pins,
                evidenceSha256=B.sha(B.canonical(evidence)),actualUnitsVerified=True,legacyRetentionSuppressed=True),self.operation,self.context.newer.pins)
            return copy.deepcopy(self.receipt)
        except BaseException:
            self.failed=True;raise
    def verify(self,receipt):
        require(not self.failed and self.receipt is not None and receipt==self.receipt,'RECEIPT')
        self.authenticate();require(B.sha(self.log.read('verified.json',131072))==receipt['evidenceSha256'],'EVIDENCE_CHANGED')
        for name in self.bundle['files']:self._unit(name)
        return True

if __name__=='__main__':raise SystemExit('LAUNCH0149_COMPLETE_SEALED_CONTROLLER_REQUIRED')
