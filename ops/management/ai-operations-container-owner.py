"""One durable activation DB worker, supervised through private inherited pipes.

Uses existing strict container inspection/termination, never the old migration
completion protocol. Caller retains the actual host lock until reconciliation.
"""
import copy
import hashlib
import json
from pathlib import Path
import re
import tempfile
import time

IMAGE='sha256:8191bb8a487a04271878e3fe59b374c2c5c3b206f9e5a4a013f269e619d27976'
def require(value):
    if value is not True: raise ValueError('AI_ACTIVATION_CONTAINER_REFUSED')
def canonical(value): return json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()
def digest(value): return hashlib.sha256(canonical(value)).hexdigest()
def plan_sha(plan):
    db=plan['database']
    db_sha=hashlib.sha256(json.dumps([db[k] for k in ('executionId','databaseIdentity','deliverySha256','image','backupSha256')],separators=(',',':')).encode()).hexdigest()
    return digest([db_sha,plan['activation'],plan['policyVersion'],plan['databaseTarget']])


class Owner:
    def __init__(self,common,primitives,channel,folder,plan,source,mounts,*,lease,guard,cleanup_guard,verify_sources):
        self.C,self.W,self.channel=common,primitives,channel
        self.folder,self.plan=folder,copy.deepcopy(plan)
        self.sha=plan_sha(self.plan)
        self.lease,self.guard,self.cleanup_guard,self.verify_sources=lease,guard,cleanup_guard,verify_sources
        require(plan['database']['executionId']==common.ID and plan['database']['image']==IMAGE)
        require(plan['databaseTarget']=={k:source[k] for k in ('user','database')})
        require(re.fullmatch('[a-f0-9]{64}',source['containerId']) is not None)
        require(isinstance(mounts,dict) and '/app/ops/management' in mounts and '/candidate/ai-digital-model-v1.png' in mounts)
        for target,path in mounts.items():
            require(target.startswith(('/app/ops/','/app/server/candidates/','/candidate/')) and '..' not in target.split('/'))
            require(isinstance(path,Path) and path.is_absolute() and ',' not in str(path))
        self.check()
        image=common.inspect('image',IMAGE);require(image['Id']==IMAGE)
        labels=dict(image['Config'].get('Labels') or {})
        labels.update({'io.ido.ai-maintenance-execution':common.ID,'io.ido.ai-maintenance-role':'activation-db-worker',
                       'io.ido.ai-maintenance-plan':self.sha})
        self.spec=dict(image=IMAGE,name='ido-ai-activation-'+common.ID,labels=labels,
            environment=list(image['Config'].get('Env') or []),databaseContainerId=source['containerId'],
            command=['/app/ops/management/ai-operations-activation-entry.ts',canonical(self.plan).decode(),self.sha],
            mounts={target:dict(source=str(path),type='bind',rw=False) for target,path in mounts.items()})
        self.binding=None

    def check(self,cleanup=False):
        require(self.lease() is True and (self.cleanup_guard() if cleanup else self.guard()) is True and self.verify_sources() is True)
        self.C.directory(self.folder)

    def path(self,name): return self.folder/('activation-worker-'+name+'.json')
    def read(self,name): return json.loads(self.C.read(self.path(name),mode=0o400))
    def record(self,name,value,cleanup=False):
        self.check(cleanup)
        self.C.write_new(self.path(name),canonical(value),0o400)
        require(self.read(name)==value)

    def ensure(self):
        self.check()
        rows=self.C.docker(['container','ls','-aq','--no-trunc','--filter','name=^/'+self.spec['name']+'$']).decode().split()
        require(len(rows)<=1 and all(re.fullmatch('[a-f0-9]{64}',v) is not None for v in rows))
        require(not rows or self.path('create').exists())
        self.record('create',self.spec)
        if self.path('binding').exists():
            require(len(rows)==1); self.binding={**self.spec,'containerId':rows[0]};require(self.read('binding')==self.binding)
        else:
            require(not self.path('dispatch').exists())
            if rows: cid=rows[0]
            else:
                args=['container','create','--interactive','--name',self.spec['name'],'--network','container:'+self.spec['databaseContainerId'],
                    '--user','1000:1000','--read-only','--cap-drop','ALL','--security-opt','no-new-privileges','--restart','no',
                    '--log-driver','none','--memory','384m','--pids-limit','64']
                for key,value in self.spec['labels'].items(): args+=['--label',key+'='+value]
                for target,value in self.spec['mounts'].items(): args+=['--mount','type=bind,source='+value['source']+',target='+target+',readonly']
                cid=self.C.docker([*args,'--entrypoint','node',IMAGE,*self.spec['command']]).decode().strip()
                require(re.fullmatch('[a-f0-9]{64}',cid) is not None)
            self.binding={**self.spec,'containerId':cid}
            require(self.W.container_state(self.C,self.binding)['Status']=='created')
            self.record('binding',self.binding)
        self.check()
        return self.W.container_state(self.C,self.binding)

    def run(self,credentials,review,verify_complete):
        state=self.ensure()
        # A persisted dispatch, even with no response, is never another start.
        require(not self.path('dispatch').exists() and state['Status']=='created' and state['Running'] is False)
        self.record('dispatch',dict(planSha256=self.sha,binding=self.binding))
        secret=None;process=None;ended=False;clean=False
        deadline=time.monotonic()+120
        try:
            secret=credentials(); require(secret.execution_id==self.C.ID)
            with tempfile.TemporaryDirectory(prefix='ido-ai-worker-',dir='/run') as config:
                self.check()
                process=self.W.attach_container(self.binding['containerId'],config)
                pipe=self.W.Pipe(process.stdout.fileno(),process.stdin.fileno(),deadline)
                password=secret.frame('app-db');frame=bytearray()
                try:
                    require(isinstance(password,bytearray) and re.fullmatch(b'[a-f0-9]{64}\n',password) is not None)
                    frame.extend(('ido-designer-private-input-v1 '+self.sha+'\n').encode());frame.extend(password)
                    self.check();pipe.write_bytes(frame)
                finally:
                    if isinstance(password,bytearray): password[:]=b'\0'*len(password)
                    frame[:]=b'\0'*len(frame)
                ended=self.channel.serve(pipe,pipe,self.sha,assert_lease=self.lease,inspect=self.guard,review=review,verify_complete=verify_complete)
                require(ended is True and process.wait(timeout=max(.01,deadline-time.monotonic()))==0)
                require(not pipe.pending and pipe.readline(8193)=='')
                state=self.W.container_state(self.C,self.binding)
                require(state['Status']=='exited' and state['Running'] is False and state['ExitCode']==0 and state['OOMKilled'] is False and state['Error']=='')
                clean=True
        finally:
            if secret is not None: secret.close()
            try:
                self.check(cleanup=True)
                self.W.stop_verified_container(self.C,self.binding)
            finally:
                if process is not None:
                    if process.poll() is None: process.kill()
                    process.wait(timeout=3);process.stdin.close();process.stdout.close()
        self.check()
        require(clean and ended and verify_complete() is True)
        self.record('complete',dict(planSha256=self.sha,containerId=self.binding['containerId'],activationVerified=True))
        return True

    def recover(self,verify_complete):
        self.check(cleanup=True)
        require(self.read('create')==self.spec)
        self.binding=self.read('binding');require({k:self.binding[k] for k in self.spec}==self.spec)
        require(self.read('dispatch')==dict(planSha256=self.sha,binding=self.binding))
        self.W.stop_verified_container(self.C,self.binding)
        self.check(cleanup=True)
        # No mutation or paid retry. The host decides whether the original window
        # still permits the verified committed result to proceed to service start.
        return verify_complete() is True

    def remove_stopped(self):
        self.check(cleanup=True)
        require(self.binding is not None and self.read('binding')==self.binding)
        record=dict(planSha256=self.sha,containerId=self.binding['containerId'])
        rows=self.C.docker(['container','ls','-aq','--no-trunc','--filter','id='+self.binding['containerId']]).decode().split()
        require(rows in ([],[self.binding['containerId']]))
        if not rows:
            require(self.read('remove')==record)
            return
        state=self.W.container_state(self.C,self.binding)
        require(state['Status']=='exited' and state['Running'] is False)
        self.record('remove',record,cleanup=True)
        self.C.docker(['container','rm',self.binding['containerId']])
        require(not self.C.docker(['container','ls','-aq','--no-trunc','--filter','id='+self.binding['containerId']]).strip())

    def quiesce(self):
        """Reconcile only an owned create; never create, dispatch or repeat work."""
        self.check(cleanup=True)
        rows=self.C.docker(['container','ls','-aq','--no-trunc','--filter','name=^/'+self.spec['name']+'$']).decode().split()
        require(len(rows)<=1)
        if self.path('binding').exists():
            bound=self.read('binding');require({k:bound[k] for k in self.spec}==self.spec)
            by_id=self.C.docker(['container','ls','-aq','--no-trunc','--filter','id='+bound['containerId']]).decode().split()
            require(by_id==rows and by_id in ([],[bound['containerId']]))
        if not rows:return True
        require(self.read('create')==self.spec)
        self.binding={**self.spec,'containerId':rows[0]}
        if self.path('binding').exists():require(self.read('binding')==self.binding)
        # Lost create reply is safe to stop only after exact daemon-side binding.
        self.W.stop_verified_container(self.C,self.binding)
        return True
