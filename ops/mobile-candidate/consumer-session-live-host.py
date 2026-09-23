"""Same-runtime identity policy maintenance. No database restore or image/build changes."""
import hashlib
import json
from pathlib import Path
import queue
import secrets
import subprocess
import threading
import time
from types import SimpleNamespace

TEMPLATE = '3be4417fb01440a5ff120688b22369f10055dba5a1a3c1525259b7027f8074d8'
MANIFEST = '632db549147ffbe0842cde43bc1cf243c89d05d33051749e92feaca1b3ac1a44'
SCOPE = dict(operation='consumer-session-policy-20260923-v2', windowSeconds=1800,
    realm='ido-candidate-34bcd68236c945dcaa6c181b1d505867', before=[300,600], after=[2592000,7776000],
    runtimeTemplateSha256=TEMPLATE, runtimeManifestSha256=MANIFEST,
    reopenAfterHealth=True, restoreDatabases=False, mobileBuilds=0, paidCalls=0)


def require(value):
    if value is not True: raise ValueError('SESSION_LIVE_MAINTENANCE_REFUSED')


class SessionHost:
    def __init__(self, bound, delivery, load, binding_module, delivery_sha):
        self.bound, self.delivery, self.load = bound, Path(delivery), load
        self.binding_module, self.delivery_sha = binding_module, delivery_sha
        self.folder = bound.C.PRIVATE/'consumer-session-policy-20260923-v2'
        self.C = SimpleNamespace(**{**vars(bound.C), 'PRIVATE':self.folder})
        template = bound.runtimes['after']['template']
        self.inspector = SimpleNamespace(ID=self.C.ID,
            POSTGRES=template['compose']['services']['identity-db']['image'],
            KEYCLOAK=template['compose']['services']['identity']['image'])
        self.audit = load('identity-database-audit.py')
        self.policy_audit = load('consumer-session-live-audit.py')
        self.resource_module = load('identity-private-resources.py')
        self.resources = self.secret = None
        self.record = None; self.revision = 0; self.cleanup_mode = False
        if self.folder.exists():
            entries = sorted(self.folder.glob('state-*.json'))
            require(bool(entries))
            for index, path in enumerate(entries, 1):
                require(path.name == 'state-%04d.json' % index)
                value = json.loads(self.C.read(path,mode=0o400))
                require(value['revision'] == index and value['deliverySha256'] == delivery_sha and value['scope'] == SCOPE)
                if self.record: require(value['run'] == self.record['run'] and value['startedAt'] == self.record['startedAt'])
                self.record, self.revision = value, index
            self.resources = self.resource_module.PrivateResources(self, self.audit)

    def assert_owned_lease(self):
        self.bound.lease()
        require(self.bound.selected() == 'after' and self.bound.binding.verify_effective_units('after') is True)
        require(self.bound.reader.read()['runtimeTemplateSha256'] == TEMPLATE)
        if self.record and self.revision > 0:
            require(json.loads(self.C.read(self.folder/('state-%04d.json' % self.revision),mode=0o400)) == self.record)
        return True

    def guard(self, reserve=0):
        self.assert_owned_lease()
        require(self.record is not None)
        if not self.cleanup_mode:
            require(self.bound.clock.elapsed(self.record['startClock'],self.bound.clock.clock())+reserve < 1800)
            require(self.record['startedAt'] <= time.time() < self.record['startedAt']+1800-reserve)
        return True

    def mutate(self, stage, **fields):
        self.guard()
        value = {**self.record, **fields, 'stage':stage, 'revision':self.revision+1}
        self.C.write_new(self.folder/('state-%04d.json' % value['revision']),self.C.canonical(value),0o400)
        self.record, self.revision = value, value['revision']

    def check(self):
        require(self.record is None and not self.folder.exists())
        require({'backup','administrator','policy-baseline'} <= self.resource_module.SEALED_NAMES)
        result = self.binding_module.preflight(self.bound)
        require(result['runtimeSha256'] == TEMPLATE and result['manifestSha256'] == MANIFEST)
        return {**result, 'scope':SCOPE, 'deliverySha256':self.delivery_sha}

    def verify_all_stopped(self):
        self.guard()
        require(self.bound.health.verify_all_stopped() is True and self.bound.admission() is False)
        return True

    def verify_identity_volume(self):
        self.verify_all_stopped()
        spec = self.bound.runtimes['after']['template']['volumes']['identity-db']
        require(spec['name'] == self.record['identityVolume'])
        path = self.binding_module.RUNTIME/'runtime/linux-docker.py'
        verifier = self.bound.entry.module('session_volume',self.C.read(path),path)
        verifier.verify_volume(self.C.inspect('volume',spec['name']),spec)

    def db_frame(self):
        self.guard()
        if self.secret is None: self.secret = self.C.credentials()
        return self.secret.frame('identity-db')

    def run_attached(self, identifier, frame, timeout):
        self.guard(reserve=timeout)
        return subprocess.run(['/usr/bin/docker','--host','unix:///var/run/docker.sock','container','start','-a','-i',identifier],
            input=frame,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=timeout,env=self.C.ENV)

    def admin_count(self):
        return self.resources.query('primary',"SELECT count(*) FROM client WHERE client_id='session-maintenance-"+self.record['run']+"' AND realm_id=(SELECT id FROM realm WHERE name='master');").strip()

    def manager(self, mode, secret, key):
        p = self.resources; self.guard(reserve=240)
        directory = p.private/'policy'
        if not directory.exists():
            self.mutate('policy-directory'); directory.mkdir(mode=0o700); self.C.fsync_directory(p.private)
        namespace = 'container:'+p.verify('primary')['Id']
        p.create('manager',self.resource_module.NODE,namespace,'node',
            ['/candidate/ops/mobile-candidate/consumer-session-live-command.mjs'],user='0:0',
            mounts={'/candidate':dict(type='bind',source=str(self.delivery),rw=False),
                    '/session-policy':dict(type='bind',source=str(directory),rw=True)})
        value = dict(mode=mode,runId=self.record['run'],secret=secret.decode(),key=key.decode(),
            binding=dict(runtimeSha256=TEMPLATE,manifestSha256=MANIFEST,identityVolume=self.record['identityVolume']),
            deadline=(time.time()+230 if self.cleanup_mode else min(time.time()+230,self.record['startedAt']+1800))*1000)
        payload = bytearray(self.C.canonical(value)+b'\n'); value.clear()
        self.mutate('manager-dispatch',policyAttempted=self.record.get('policyAttempted',False) or mode=='apply')
        process = subprocess.Popen(['/usr/bin/docker','--host','unix:///var/run/docker.sock','start','-ai',p.verify('manager')['Id']],
            stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,env=self.C.ENV)
        replies = queue.Queue(); report = None
        def read():
            while True:
                line = process.stdout.readline(8193)
                replies.put(line)
                if not line: return
        threading.Thread(target=read,daemon=True).start()
        deadline = time.monotonic()+240
        try:
            process.stdin.write(payload); process.stdin.flush()
            while True:
                self.guard()
                raw = replies.get(timeout=max(1,deadline-time.monotonic()))
                if not raw: break
                require(len(raw)<=8192); message=json.loads(raw)
                if message.get('method') == 'adminAbsent':
                    require(set(message)=={'method','name'} and message['name']=='session-maintenance-'+self.record['run'])
                    process.stdin.write(self.C.canonical(dict(absent=self.admin_count()=='0'))+b'\n');process.stdin.flush()
                else:
                    require(message.get('method')=='complete' and report is None); report=message['report']
            code=process.wait(timeout=10)
            require(code==0 and isinstance(report,dict) and report['adminRevoked'] is True and report['handoffRequired'] is False)
            require(self.admin_count()=='0')
            self.mutate('manager-complete',management=report)
        finally:
            payload[:]=b'\0'*len(payload)
            if process.poll() is None: process.kill(); process.wait(timeout=10)
            process.stdin.close(); process.stdout.close()

    def manage(self, cleanup=False):
        self.verify_all_stopped(); p=self.resources
        require(self.record.get('backupVerified') is True)
        for role in ('manager','probe','private-server','bootstrap'):
            if role in self.record.get('resources',{}): p.remove(role)
        count=self.admin_count(); require(count in ('0','1'))
        if cleanup and count=='0': return
        require(cleanup or count=='0')
        secret=p.sealed('administrator'); key=bytearray()
        namespace='container:'+p.verify('primary')['Id']
        env=dict(KC_DB='postgres',KC_DB_URL='jdbc:postgresql://127.0.0.1:5432/keycloak',KC_DB_USERNAME='keycloak')
        try:
            key=p.sealed('policy-baseline')
            if count=='0':
                p.create('bootstrap',self.inspector.KEYCLOAK,namespace,'/bin/bash',['/bootstrap.sh','session-maintenance-'+self.record['run']],
                    env=env,mounts=p.public_mount('ops/mobile-candidate/consumer-session-bootstrap.sh','/bootstrap.sh'),readonly=False)
                self.mutate('bootstrap-intent',adminAttempted=True)
                frame=bytearray(self.db_frame()+secret+b'\n')
                try: require(p.run('bootstrap',frame)[0]==0)
                finally: frame[:]=b'\0'*len(frame)
            p.create('private-server',self.inspector.KEYCLOAK,namespace,'/bin/bash',['/private-server.sh'],env=env,
                mounts=p.public_mount('ops/mobile-candidate/keycloak-private-server-start.sh','/private-server.sh'),readonly=False)
            p.start_stream('private-server',self.db_frame())
            probe="const end=Date.now()+150000;while(true){try{if((await fetch('http://127.0.0.1:8080/realms/master/.well-known/openid-configuration',{redirect:'error',signal:AbortSignal.timeout(2000)})).status===200)break;}catch{}if(Date.now()>end)process.exit(1);await new Promise(r=>setTimeout(r,500));}"
            p.create('probe',self.resource_module.NODE,namespace,'node',['--input-type=module','-e',probe])
            require(p.run('probe',timeout=165)[0]==0)
            self.manager('cleanup' if cleanup else 'apply',secret,key)
        finally: secret[:]=b'\0'*len(secret); key[:]=b'\0'*len(key)

    def audit_and_retire(self):
        self.verify_all_stopped(); p=self.resources
        for role in ('manager','probe','private-server','bootstrap'):
            if role in self.record.get('resources',{}): p.remove(role)
        require(self.admin_count()=='0' and self.record.get('backupVerified') is True)
        if not p.verify('restore'): p.restore_fixture()
        before=self.policy_audit.snapshot(self.audit,lambda sql:p.query('restore',sql))
        after=self.policy_audit.snapshot(self.audit,lambda sql:p.query('primary',sql))
        policy=self.policy_audit.verify(self.audit,before,after,lambda sql:p.query('primary',sql))
        require(self.audit.digest(self.audit.snapshot(lambda sql:p.query('restore',sql)))==self.record['baselineSha256'])
        self.mutate('identity-preserved',policyState=policy,identityPreserved=True,adminRevoked=True)
        p.cleanup()
        require(not self.C.docker(['container','ls','-aq','--filter','label='+self.resource_module.LABEL+'='+self.record['run']]).strip())
        require(not self.C.docker(['container','ls','-aq','--filter','volume='+self.record['identityVolume']]).strip())

    def restore(self):
        self.guard(reserve=630)
        require(self.record.get('identityPreserved') is True and self.record.get('adminRevoked') is True)
        if not self.record.get('startClaimed'):
            self.verify_all_stopped(); self.bound.verify_release_inputs()
            require(not self.C.docker(['container','ls','-aq','--filter','label='+self.resource_module.LABEL+'='+self.record['run']]).strip())
            require(not self.C.docker(['container','ls','-aq','--filter','volume='+self.record['identityVolume']]).strip())
            for unit in self.bound.units.UNITS:
                if self.bound.systemctl('show',unit,'--property=ActiveState','--value').strip()==b'failed':
                    self.mutate('reset-failed'); self.bound.systemctl('reset-failed',unit)
            self.mutate('start-intent',startClaimed=True)
            self.bound.systemctl('start',self.bound.units.MAIN,timeout=630)
        require(self.bound.health.verify_ready('after',False) is True)
        gate=self.bound.gates['after']
        if self.record['originalAdmissionOpen']:
            self.mutate('open-intent',gateOwned=True)
            self.C.write_new(gate.DIRECTORY/'open.json',gate.RECORD,0o444)
        require(self.bound.health.verify_ready('after',self.record['originalAdmissionOpen']) is True)
        self.mutate('complete',runtimeRestored=True,admissionRestored=True)
        return dict(status='session-policy-'+self.record['policyState'],idleDays=30 if self.record['policyState']=='applied' else None,
            maximumDays=90 if self.record['policyState']=='applied' else None,runtimeRestored=True,admissionRestored=True,
            adminRevoked=True,identityPreserved=True,mobileBuilds=0)

    def apply(self, consent):
        require(consent==self.delivery_sha); before=self.check()
        self.folder.mkdir(mode=0o700); self.C.fsync_directory(self.folder.parent)
        self.record=dict(revision=0,scope=SCOPE,deliverySha256=self.delivery_sha,run=secrets.token_hex(12),startedAt=time.time(),startClock=self.bound.clock.clock(),
            originalAdmissionOpen=before['admissionOpen'],identityVolume=before['identityVolume'],resources={})
        self.mutate('prepared');self.resources=self.resource_module.PrivateResources(self,self.audit)
        try:
            self.guard(reserve=1300); self.bound.verify_release_inputs()
            self.mutate('close-intent',gateOwned=True);self.bound.close_gates()
            require(self.bound.db.verify_idle(self.bound.reader.read()) is True)
            self.mutate('stop-intent',stopClaimed=True)
            self.bound.systemctl('stop',*self.bound.units.UNITS,timeout=520)
            self.verify_all_stopped()
            p=self.resources
            self.mutate('private-directory');p.private.mkdir(mode=0o700);self.C.fsync_directory(self.folder)
            p.start_database();p.backup();self.manage();self.audit_and_retire()
            return self.restore()
        except BaseException as error:
            # Keep the gate closed; automatic recovery may only reconcile the
            # owned administrator and prove exact durable preservation.
            self.cleanup_mode=True
            failure=dict(stage=self.record['stage'],type=type(error).__name__)
            try: return {**self.cleanup(consent),'interruption':failure}
            except BaseException:
                self.bound.close_gates();self.mutate('handoff-required',handoffRequired=True)
                raise

    def cleanup(self, consent):
        require(consent==self.delivery_sha and self.record is not None);self.cleanup_mode=True;self.guard()
        self.bound.close_gates()
        if not self.record.get('stopClaimed'):
            require(self.bound.health.verify_ready('after',False) is True)
            if self.record['originalAdmissionOpen']:
                gate=self.bound.gates['after'];self.C.write_new(gate.DIRECTORY/'open.json',gate.RECORD,0o444)
            require(self.bound.health.verify_ready('after',self.record['originalAdmissionOpen']) is True)
            self.mutate('aborted-before-stop',runtimeRestored=True,admissionRestored=True)
            return dict(status='session-policy-unchanged',runtimeRestored=True,admissionRestored=True)
        if self.record.get('startClaimed'):
            return self.restore()  # Observe an ambiguous start, never issue another.
        self.verify_all_stopped()
        if self.record.get('identityPreserved') is True and self.record.get('adminRevoked') is True:
            self.resources.cleanup(); return self.restore()
        require(self.resources.verify('primary') is not None and self.record.get('backupVerified') is True)
        self.manage(cleanup=True);self.audit_and_retire();return self.restore()

    def close(self):
        if self.secret: self.secret.close()
        self.bound.close()
