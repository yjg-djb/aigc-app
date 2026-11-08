"""Explicit incident recovery: an unstarted schema helper blocked the verified 0138 runtime.
No migration, database restore, automatic retry, or historical intent rewrite.
"""
import hashlib,inspect,json,os,re,stat,sys,time,types
from pathlib import Path
ORIGINAL=Path('/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867/ido-unified-switch-1e13db80d8ea/run.py')
ORIGINAL_SHA='f9c2b97ef6e727350e13b6c234552b9ca4dadefda1d932b181f00464b3d23273'
SCHEMA_SOURCE=None
SCHEMA_SHA=None

def require(ok,code='UNIFIED_INCIDENT_RECOVERY_REFUSED'):
    if ok is not True:raise ValueError(code)
def sha(b):return hashlib.sha256(b).hexdigest()
def secure_original():
    for path in reversed(ORIGINAL.parents):
        s=path.lstat();require(stat.S_ISDIR(s.st_mode) and s.st_uid==0 and not s.st_mode&0o022,'RECOVERY_PARENT_UNSAFE')
    fd=os.open(ORIGINAL,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
    try:
        s=os.fstat(fd);require(stat.S_ISREG(s.st_mode) and s.st_uid==0 and s.st_nlink==1 and stat.S_IMODE(s.st_mode)==0o400 and s.st_size<4_000_000,'RECOVERY_ENTRY_UNSAFE')
        with os.fdopen(fd,'rb',closefd=False) as stream:raw=stream.read(4_000_001)
        require(sha(raw)==ORIGINAL_SHA,'RECOVERY_ENTRY_CHANGED');return raw
    finally:os.close(fd)
def load(name,raw,path):
    m=types.ModuleType(name);m.__file__=str(path);exec(compile(raw,str(path),'exec'),m.__dict__);return m

def prove_never_started(value):
    s=value['State']
    require(s['Status']=='created' and s['Running'] is False and s['Paused'] is False and s['Restarting'] is False
        and s['OOMKilled'] is False and s['Dead'] is False and s['Pid']==0 and s['ExitCode']==0 and s['Error']==''
        and s['StartedAt']=='0001-01-01T00:00:00Z' and s['FinishedAt']=='0001-01-01T00:00:00Z'
        and value['RestartCount']==0,'RECOVERY_HELPER_MAY_HAVE_STARTED')

def read_only_baseline(host,S):
    """Use the exact isolated volume to verify every old migration; never execute install SQL."""
    C=host.C;S.NAME+='-read-only-recovery'
    require(not C.docker(['container','ls','-aq','--filter','name=^/'+S.NAME+'$']).strip(),'RECOVERY_PROBE_EXISTS')
    host.stopped();host.record('incident-ledger-probe-claim',dict(name=S.NAME,volume=S.VOLUME,image=S.DB_IMAGE,readOnly=True))
    created=False
    try:
        created=True
        C.docker(['create','--pull=never','--name',S.NAME,'--label',S.LABEL+'='+S.ID,'--network=none','--restart=no','--log-driver=none',
            '--memory=512m','--pids-limit=128','--security-opt=no-new-privileges',
            '--mount','type=volume,source='+S.VOLUME+',target=/var/lib/postgresql/data',
            '--tmpfs','/var/run/postgresql:rw,nosuid,nodev,size=16m','--tmpfs','/tmp:rw,nosuid,nodev,size=32m',
            '--entrypoint=/usr/local/bin/docker-entrypoint.sh',S.DB_IMAGE,'postgres','-c','listen_addresses=',
            '-c','default_transaction_read_only=on'],limit=4096)
        S.helper(C,readonly=True);C.docker(['start',S.NAME],limit=4096)
        deadline=time.monotonic()+45
        while True:
            v=S.helper(C,readonly=True);require(v['State']['Running'] is True,'RECOVERY_DATABASE_START_FAILED')
            try:
                raw=S.execute(C,S.NAME,S.IDENTITY_SQL.encode(),timeout=8);break
            except C.DeployError:
                require(time.monotonic()<deadline,'RECOVERY_DATABASE_START_TIMEOUT');time.sleep(.5)
        require(S.decode(raw)==S.IDENTITY,'RECOVERY_DATABASE_IDENTITY_CHANGED')
        require(S.execute(C,S.NAME,b'SHOW default_transaction_read_only;').strip()==b'on','RECOVERY_DATABASE_NOT_READ_ONLY')
        require(S.ledger(C,S.NAME)==S.INPUTS['before'],'RECOVERY_LEGACY_LEDGER_CHANGED')
        host.record('incident-ledger-verified',dict(schema='0138_designer_order_intents',fullLedgerVerified=True,readOnly=True))
    finally:
        if created and C.docker(['container','ls','-aq','--filter','name=^/'+S.NAME+'$']).strip():
            v=S.helper(C,readonly=True)
            if v['State']['Running']:C.docker(['stop','--time','60',v['Id']],timeout=75,limit=4096)
            stopped=S.helper(C,readonly=True)
            require(stopped['Id']==v['Id'] and stopped['State']['Running'] is False,'RECOVERY_PROBE_STOP_UNCONFIRMED')
            C.docker(['rm',v['Id']],limit=4096)
        host.stopped()

def recover(host,S,retention,D,controller_sha):
    C=host.C;host.intent=json.loads(C.read(host.folder/'intent.json',mode=0o400))
    original_guard=type(host).guard
    plan=inspect.getclosurevars(original_guard).nonlocals['plan']
    require(host.intent['scope']==plan and host.intent['progressSha256']==sha(host.initial_raw),'RECOVERY_ORIGINAL_INTENT_CHANGED')
    failure=dict(phase='migrate-closed-database',code='UNIFIED_SCHEMA_HELPER_CHANGED',automaticRetry=False)
    require(json.loads(C.read(host.folder/'failure.json',mode=0o400))==failure,'RECOVERY_FAILURE_CHANGED')
    forbidden=('schema-installed','schema-transaction-rolled-back','new-selected','old-selected','after-start-claim','before-start-claim',
        'complete','recovered-old','incident-recovery-intent','incident-recovery-complete','incident-recovery-failed')
    require(all(not (host.folder/(n+'.json')).exists() and not (host.folder/(n+'.json')).is_symlink() for n in forbidden),'RECOVERY_ALREADY_STARTED_OR_MIGRATED')
    require(json.loads(C.read(host.folder/'schema-install-claim.json',mode=0o400))==dict(name=S.NAME,volume=S.VOLUME,image=S.DB_IMAGE,sqlSha256=sha(S.INSTALL),automaticRestore=False),'RECOVERY_SCHEMA_CLAIM_CHANGED')
    host.verify_previous_recovery();host.verify_release_inputs();host.verify_startup_tls()
    require(host.selected()=='before' and host.binding.verify_effective_units('before') is True,'RECOVERY_ORIGINAL_RUNTIME_NOT_SELECTED')
    require(all(g.verify() is False for g in host.gates.values()) and host.health.verify_all_stopped() is True,'RECOVERY_RUNTIME_NOT_CLOSED')
    require(host.reader.read()['resources']['volume']['app-db']==S.VOLUME,'RECOVERY_VOLUME_BINDING_CHANGED')
    helper=S.helper(C);prove_never_started(helper)
    original_intent=C.read(host.folder/'intent.json',mode=0o400)
    evidence=dict(format='unified-created-helper-recovery-v1',originalIntentSha256=sha(original_intent),controllerSha256=controller_sha,
        started=host.window.clock(),windowSeconds=900,startLimit=1,onlyRuntime='before',helperId=helper['Id'],migrationAllowed=False,databaseRestore=False)
    host.record('incident-recovery-intent',evidence)
    def recovery_guard(self,action='select'):
        self.lease()
        require(C.read(self.folder/'intent.json',mode=0o400)==original_intent,'RECOVERY_ORIGINAL_INTENT_CHANGED')
        require(json.loads(C.read(self.folder/'incident-recovery-intent.json',mode=0o400))==evidence,'RECOVERY_INTENT_CHANGED')
        if self.cleanup_mode:
            require(action!='start','RECOVERY_CLEANUP_CANNOT_START');return True
        require(self.window.elapsed(evidence['started'],self.window.clock())<(600 if action=='start' else 900),'RECOVERY_WINDOW_EXPIRED')
        require(self.selected()=='before','RECOVERY_FORWARD_START_FORBIDDEN')
        return True
    host.guard=types.MethodType(recovery_guard,host)
    try:
        host.guard();again=S.helper(C);prove_never_started(again)
        require(again['Id']==helper['Id'],'RECOVERY_HELPER_CHANGED')
        C.docker(['rm',helper['Id']],limit=4096)  # No -f or -v: never deletes the business volume.
        host.record('incident-helper-removed',dict(container=helper['Id'],started=False,volumeRemoved=False))
        host.stopped();read_only_baseline(host,S)
        host.restore_old()
        host.record('incident-recovery-complete',dict(runtime='before',servicesHealthy=True,admissionOpen=True,
            schema='0138_designer_order_intents',fullLedgerVerified=True,migrationsExecuted=0,databasesRestored=False))
        return dict(status='unified-original-service-restored',servicesHealthy=True,admissionOpen=True,schema='0138_designer_order_intents',migrationsExecuted=0,mobileBuilds=0)
    except BaseException as error:
        code=str(error);safe=code if re.fullmatch('[A-Z0-9_]{1,100}',code) else type(error).__name__
        host.record('incident-recovery-failed',dict(code=safe,automaticRetry=False))
        host.safe_stop();raise

def main():
    os.umask(0o077);raw=secure_original();P=load('original_unified_entry',raw,ORIGINAL)
    value,files=P.payload();D,E,value=P.prepare(value,files)
    C=P.load('recovery_common',files['deployment-common.py'],Path(D.BEFORE)/'operations/deployment-common.py');C.target()
    web={n.removeprefix('web/'):b for n,b in files.items() if n.startswith('web/')}
    expected=D.derive(lambda n:C.read(Path(D.BEFORE)/n),web.__getitem__)
    require(sha(SCHEMA_SOURCE)==SCHEMA_SHA,'RECOVERY_SCHEMA_SOURCE_CHANGED')
    S=load('corrected_helper_schema',SCHEMA_SOURCE,'/sealed-recovery/schema.py')
    S.INSTALL=files['install.sql'];S.VERIFY=files['verify.sql'];S.INPUTS=json.loads(files['migration-inputs.json']);S.inputs()
    captured={};loader=E.load
    def capture(name,raw,path):
        result=loader(name,raw,path);captured[name]=result;return result
    E.load=capture
    host=E.compose(C,D,expected,web,value,files)
    try:print(json.dumps(recover(host,S,captured['mainline_retention'],D,sha(Path(__file__).read_bytes()))),flush=True)
    finally:host.close()

if __name__=='__main__':
    try:main()
    except Exception as error:
        code=str(error);safe=code if re.fullmatch('[A-Z0-9_]{1,100}',code) else type(error).__name__
        print(json.dumps(dict(status='unified-incident-recovery-refused',code=safe,automaticRetry=False,mobileBuilds=0)),flush=True);sys.exit(1)
