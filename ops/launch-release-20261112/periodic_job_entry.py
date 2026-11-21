"""Sealed periodic job entry. No deployment, automatic replay or cold start."""
import fcntl,hashlib,importlib.util,json,os,re,signal,socket,stat,subprocess,sys,uuid
from pathlib import Path

ID='34bcd68236c945dcaa6c181b1d505867'
def require(ok,code):
    if ok is not True:raise ValueError('PERIODIC_'+code)
def canonical(v):return json.dumps(v,sort_keys=True,separators=(',',':'),allow_nan=False).encode()
def sha(b):return hashlib.sha256(b).hexdigest()
def read(path,limit=8*1024*1024,uid=0):
    path=Path(path);require(path.is_absolute() and '..' not in path.parts,'PATH')
    for p in reversed(path.parents):
        s=p.lstat();require(stat.S_ISDIR(s.st_mode) and s.st_uid in (0,uid) and not s.st_mode&0o022,'PARENT')
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
    try:
        a=os.fstat(fd);require(stat.S_ISREG(a.st_mode) and a.st_uid==uid and a.st_nlink==1 and not a.st_mode&0o022 and 0<a.st_size<=limit,'FILE')
        with os.fdopen(fd,'rb',closefd=False) as f:b=f.read(limit+1)
        fields=lambda s:(s.st_dev,s.st_ino,s.st_uid,s.st_gid,s.st_mode,s.st_nlink,s.st_size,s.st_mtime_ns,s.st_ctime_ns)
        require(len(b)==a.st_size and fields(a)==fields(os.fstat(fd))==fields(path.lstat()),'FILE_CHANGED');return b
    finally:os.close(fd)
def write(path,raw):
    fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o400)
    try:
        with os.fdopen(fd,'wb',closefd=False) as f:f.write(raw);f.flush();os.fsync(fd)
    finally:os.close(fd)
    fd=os.open(Path(path).parent,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:os.fsync(fd)
    finally:os.close(fd)
def command(argv,data=None,*,timeout=30,limit=131072):
    try:r=subprocess.run(argv,input=data,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=timeout,env={'PATH':'/usr/sbin:/usr/bin:/sbin:/bin','LC_ALL':'C'})
    except subprocess.TimeoutExpired:raise ValueError('PERIODIC_COMMAND_TIMEOUT') from None
    require(r.returncode==0 and len(r.stdout)<=limit,'COMMAND_UNCONFIRMED');return r.stdout
def manager(name):
    raw=command(['/usr/bin/systemctl','show','--property=MainPID,InvocationID,ActiveState,User,RuntimeMaxUSec,Restart,NRestarts','--',name])
    return dict(x.split('=',1) for x in raw.decode().splitlines())
def process(pid,uid):
    body=Path('/proc/'+str(pid)+'/stat').read_text();rest=body[body.rindex(')')+2:].split()
    status=Path('/proc/'+str(pid)+'/status').read_text().splitlines()
    values={r.split(':')[0]:r.split(':')[1].split() for r in status if ':' in r}
    require(values['Uid']==[str(uid)]*4 and values['Gid']==[str(uid)]*4,'PROCESS_OWNER')
    return dict(pid=pid,uid=uid,startTicks=int(rest[19]),bootId=Path('/proc/sys/kernel/random/boot_id').read_text().strip())

class Package:
    def __init__(self,path,digest):
        self.path=Path(path);self.digest=digest
        require(re.fullmatch('[a-f0-9]{64}',digest) is not None,'DIGEST')
        self.raw=read(self.path);require(sha(self.raw)==digest,'CAPSULE')
        self.value=json.loads(self.raw);self.cfg=self.value['configuration']
        require(canonical(self.value)==self.raw and set(self.value)=={'format','configuration','sources'} and self.value['format']=='ido-launch0149-periodic-package-v1','FORMAT')
        require(set(self.value['sources'])=={'periodic_job_entry.py','periodic_job_actions.py','daily-engine.py','backup-engine.py','recovery_recipient.py','recipient-public.json','journal-control.mjs'},'MEMBERS')
        require(str(uuid.UUID(self.cfg['operationId']))==self.cfg['operationId'] and self.cfg['executionId']==ID,'OPERATION')
        self.files={n:read(self.path.parent/n) for n in self.value['sources']};self.recheck()
    def recheck(self):
        require(read(self.path)==self.raw and set(os.listdir(self.path.parent))==set(self.files)|{self.path.name},'PACKAGE_CHANGED')
        for n,b in self.files.items():require(read(self.path.parent/n)==b and self.value['sources'][n]==dict(bytes=len(b),sha256=sha(b)),'SOURCE_CHANGED')
        return True
    def load(self,name,filename):
        self.recheck();spec=importlib.util.spec_from_file_location(name,self.path.parent/filename);m=importlib.util.module_from_spec(spec)
        exec(compile(self.files[filename],str(self.path.parent/filename),'exec'),m.__dict__);return m

class Job:
    def __init__(self,package,action):
        require(action in ('backup','prune','certbot'),'ACTION');self.package,self.cfg,self.action=package,package.cfg,action
        self.lock=None;self.grant=None;self.folder=None;self.pid=os.getpid()
    def acquire(self):
        c=self.cfg;self.package.recheck()
        # Local Linux flock can take an exclusive lock on a read-only file
        # descriptor. Backup and retention mount the existing lease read-only.
        fd=os.open(c['lockPath'],os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC)
        try:
            s=os.fstat(fd);require(stat.S_ISREG(s.st_mode) and s.st_uid==s.st_gid==0 and stat.S_IMODE(s.st_mode)==0o600 and s.st_nlink==1,'LOCK')
            require([s.st_dev,s.st_ino]==c['lockIdentity'],'LOCK_CHANGED');fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BaseException:os.close(fd);raise
        self.lock=fd
    def guard(self):
        c=self.cfg;require(self.pid==os.getpid() and self.lock is not None,'NO_LOCK');self.package.recheck()
        s=os.stat(c['lockPath'],follow_symlinks=False);require([s.st_dev,s.st_ino]==c['lockIdentity']==[os.fstat(self.lock).st_dev,os.fstat(self.lock).st_ino],'LOCK_CHANGED')
        require(read(Path(c['admissionDirectory'])/'open.json')==bytes.fromhex(c['admissionRecordHex']),'ADMISSION')
        raw=read(c['grantPath']);g=json.loads(raw)
        require(raw==canonical(g) and g['format']=='ido-launch0149-runtime-grant-v1' and g['executionId']==ID and g['operationId']==c['operationId']
            and g['runtimePins']==c['runtimePins'] and g['process']==c['ownerProcess'] and g['scope']=='same-process-until-stop' and g['coldStartAuthorized'] is False,'GRANT')
        if self.grant is None:self.grant=raw
        require(self.grant==raw,'GRANT_CHANGED')
        for role,expected in (('owner',c['ownerProcess']),('guardian',c['guardianProcess'])):
            m=manager(c[role+'Unit']);require(m['MainPID']==str(expected['pid']) and m['InvocationID']==expected['invocationId'] and m['ActiveState']=='active'
                and m['Restart']=='no' and m['NRestarts']=='0' and process(expected['pid'],expected['uid'])=={k:v for k,v in expected.items() if k!='invocationId'},'LIVE_PROCESS')
        require(manager(c['ownerUnit'])['RuntimeMaxUSec']=='infinity','MAINTENANCE_WINDOW')
        accepted=json.loads(read(Path(c['guardianRecord'])/'runtime-accepted.json'))
        require(accepted['grantSha256']==sha(raw) and json.loads(read(Path(c['guardianRecord'])/'lease-released.json'))['status']=='released-after-accepted-handoff','ACCEPTANCE')
        for name,digest in c['runtimeFiles'].items():require(sha(read(Path(c['runtimeDirectory'])/name))==digest,'RUNTIME_CHANGED')
        state=json.loads(read(Path(c['ownerDirectory'])/'state.json',uid=1000))
        require(state['runtimeTemplateSha256']==c['runtimePins']['template'] and state['pending'] is None and state['resources']['container']==c['containerIds'],'RESOURCE_CHANGED')
        require(sha(read(c['renewalHook']))==c['renewalHookSha256'],'RENEWAL_HOOK')
        return True
    def run_command(self,*a,**k):
        self.guard();result=command(*a,**k);self.guard();return result
    def execute(self):
        self.acquire()
        try:
            self.guard();root=Path(self.cfg['dataDirectory']);s=root.lstat()
            require(stat.S_ISDIR(s.st_mode) and s.st_uid==s.st_gid==0 and stat.S_IMODE(s.st_mode)==0o700,'DATA_DIRECTORY')
            require(not os.path.lexists(root/('blocked-'+self.action+'.json')),'PREVIOUS_FAILURE_REQUIRES_REVIEW')
            # An interrupted intent is never retried automatically, including SIGKILL.
            for prior in root.iterdir():
                if prior.name.startswith(self.action+'-'):
                    require(prior.is_dir() and not prior.is_symlink() and (prior/'complete.json').is_file(),'INCOMPLETE_PREVIOUS_JOB')
            self.folder=root/(self.action+'-'+uuid.uuid4().hex);self.folder.mkdir(mode=0o700)
            write(self.folder/'intent.json',canonical(dict(action=self.action,operationId=self.cfg['operationId'],grantSha256=sha(self.grant))))
            try:
                actions=self.package.load('periodic_actions','periodic_job_actions.py');result=actions.run(self)
                self.guard();write(self.folder/'complete.json',canonical(result));return result
            except BaseException as error:
                value=dict(status='periodic-job-failed',action=self.action,code=error_code(error),automaticRetry=False)
                write(self.folder/'failure.json',canonical(value));write(root/('blocked-'+self.action+'.json'),canonical(dict(value,record=str(self.folder))))
                raise
        finally:os.close(self.lock);self.lock=None

def error_code(error):
    value=str(error);return value if re.fullmatch('[A-Z0-9_]{1,120}',value) else type(error).__name__
def main():
    require(os.getuid()==os.geteuid()==os.getgid()==os.getegid()==0 and socket.gethostname().split('.')[0]=='ido-staging-app-01','HOST')
    require(len(sys.argv)==4,'ARGUMENTS');p=Package(sys.argv[1],sys.argv[2]);action=sys.argv[3]
    def stop(*_):raise ValueError('PERIODIC_STOP_REQUESTED')
    signal.signal(signal.SIGTERM,stop);signal.signal(signal.SIGINT,stop)
    try:result=Job(p,action).execute()
    except BlockingIOError:result=dict(status='periodic-skipped-deployment-busy',action=action,executed=False)
    print(json.dumps(result,sort_keys=True))
if __name__=='__main__':
    try:main()
    except BaseException as e:print(json.dumps(dict(status='periodic-refused',code=error_code(e))));raise SystemExit(1)
