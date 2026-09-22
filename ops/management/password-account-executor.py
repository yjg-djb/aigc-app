"""Assemble current 0138 account maintenance, using the installed v3 loader.

No standalone CLI, package build, migration, role grant, or production restore.
Caller supplies a verified installed source bundle and explicit scoped consent.
The original Progress object holds its lock for this entire call.
"""
import copy
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import stat
import subprocess
from types import SimpleNamespace

FIELD = 'passwordAccountMaintenance'
NODE = 'sha256:ff75f81e9eef0002bbe3f50580e47e1d37a2d11f7ef044f0909afeef23bfdc97'
FILES = (
    'ops/management/password-account-executor.py',
    'ops/management/password-account-lifecycle.py',
    'ops/management/password-account-database-audit.py',
    'ops/management/password-account-plan.mjs',
    'ops/management/private-password-accounts.mjs',
    'ops/management/password-account-io.mjs',
    'ops/management/password-account-command.mjs',
    'ops/mobile-candidate/identity-private-resources.py',
    'ops/mobile-candidate/identity-database-audit.py',
    'ops/mobile-candidate/identity-backup-cipher.mjs',
    'ops/mobile-candidate/identity-postgres-start.sh',
    'ops/mobile-candidate/keycloak-maintenance-start.sh',
    'ops/mobile-candidate/keycloak-private-server-start.sh',
)


def require(value):
    if value is not True:
        raise ValueError('PASSWORD_ACCOUNT_EXECUTOR_REFUSED')


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def parent(value):
    return {k:v for k,v in value.items() if k not in (FIELD, 'revision')}


def account_targets(value):
    """Reject malformed private input before any service stop or admin bootstrap."""
    require(isinstance(value,dict) and set(value) == {'consumer','store','platform','platformDisplayName'})
    name = value['platformDisplayName']
    require(isinstance(name,str) and name == name.strip() and 0 < len(name) <= 40 and not any(c in name for c in '\r\n\t'))
    targets = []
    for domain in ('consumer','store','platform'):
        login = value[domain]
        require(isinstance(login,str) and login == login.strip() and 0 < len(login) <= 128)
        if re.fullmatch(r'(?:\+86)?1[3-9]\d{9}',login,flags=re.ASCII):
            login = login if login.startswith('+86') else '+86'+login
        else:
            require(re.fullmatch(r"[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,}",login) is not None)
            login = login.lower()
        targets.append({'domain':domain,'realm':'ido-candidate-34bcd68236c945dcaa6c181b1d505867' if domain=='consumer' else 'ido-'+domain,
            'username':login,'displayName':name if domain=='platform' else 'Acceptance '+domain})
    return targets


class Host:
    def __init__(self, entry, verifier, manifest, delivery, delivery_sha, input_value):
        self.entry, self.verifier, self.manifest = entry, verifier, manifest
        self.context, self.loaded, self.original_sources = entry.context(verifier, manifest)
        self.C, self.F = self.context['common'], self.loaded['flow']
        self.C.target()
        self.delivery, self.delivery_sha = Path(delivery), delivery_sha
        require(self.delivery == Path('/srv/ido-mobile-candidate-v1/password-account-maintenance-20260922-v1'))
        self.sources = self.verify_delivery()
        self.input = copy.deepcopy(input_value)
        self.targets = account_targets(self.input)
        initial = json.loads(self.C.read(self.C.PRIVATE / 'progress.json', mode=0o600))
        self.progress = self.C.Progress(initial['manifestSha256'])
        self.secret = self.resources = self.flow = None
        try:
            require(self.progress.value == initial)
            self.parent = copy.deepcopy(parent(initial))
            self.lease = self.F.S.RuntimeStopGuard(self.context, self.progress).assert_lease
            transition = self.loaded['transition-worker']
            self.reader = transition.state_reader({name:self.C.read(path) for name,(path,_) in transition.PINS.items()})
            self.binding = self.loaded['runtime-binding'].RuntimeBinding(self.C)
            self.runtime = self.binding.candidate()
            self.runtime['state'] = self.reader.states['after']
            self.gate = self.entry.module('password_account_gate',self.C.read(Path(self.F.U.AFTER)/'runtime/linux-admission.py'),Path(self.F.U.AFTER)/'runtime/linux-admission.py')
            self.health = self.context['modules']['health'].RuntimeHealth(self.C,self.binding,{'after':self.runtime},self.reader.read,self.gate.verify)
            self.audit = self.load('ops/mobile-candidate/identity-database-audit.py')
            self.account_audit = self.load('ops/management/password-account-database-audit.py')
            template = self.runtime['template']
            self.inspector = SimpleNamespace(ID=self.C.ID,
                POSTGRES=template['compose']['services']['identity-db']['image'],
                KEYCLOAK=template['compose']['services']['identity']['image'])
            require(self.assert_binding() is True)
        except BaseException:
            self.progress.close()
            raise

    def verify_delivery(self):
        raw = self.C.read(self.delivery/'delivery.json')
        require(hashlib.sha256(raw).hexdigest() == self.delivery_sha)
        descriptor = json.loads(raw)
        require(set(descriptor) == {'format','files'} and descriptor['format'] == 'ido-password-account-maintenance-v1')
        require(set(descriptor['files']) == set(FILES))
        sources = {}
        for name in FILES:
            content = self.C.read(self.delivery/name)
            require(descriptor['files'][name] == {'bytes':len(content),'sha256':hashlib.sha256(content).hexdigest()})
            sources[name] = content
        entries = list(self.delivery.rglob('*'))
        require(not any(p.is_symlink() for p in entries))
        require({p.relative_to(self.delivery).as_posix() for p in entries if p.is_file()} == set(FILES)|{'delivery.json'})
        return sources

    def load(self, name):
        return self.entry.module('account_'+Path(name).stem.replace('-','_'),self.sources[name],self.delivery/name)

    @property
    def record(self): return self.flow.record

    def assert_owned_lease(self): return self.assert_binding()

    def assert_lease_and_binding(self):
        self.assert_binding()
        return self.reader.read()

    def assert_binding(self):
        require(self.lease() is True and parent(self.progress.value) == self.parent)
        record = self.progress.value.get(FIELD)
        if record and 'parentSha256' in record:
            require(record['parentSha256'] == digest(self.parent))
        require(self.binding.verify_image_delivery(self.F.U.AFTER,self.F.U.MANIFEST,self.F.U.IMAGE) is True)
        require(self.binding.verify_effective_units('after') is True)
        require(self.reader.read()['runtimeTemplateSha256'] == self.loaded['runtime-binding'].TEMPLATE)
        require(all(g.verify() is False for g in self.context['gates'].values()))
        require(self.verifier.verify(self.manifest) == self.original_sources and self.verify_delivery() == self.sources)
        return True

    def mutate(self, stage, **values):
        self.flow.guard(cleanup=self.cleaning)
        self.flow.mark(stage, **values)

    def admission(self): return self.gate.verify()

    def close_admission(self):
        self.assert_binding()
        if self.gate.verify():
            (self.gate.DIRECTORY/'open.json').unlink()
            self.C.fsync_directory(self.gate.DIRECTORY)
        require(self.gate.verify() is False)

    def open_admission(self):
        self.flow.guard()
        require(self.record['originalAdmissionOpen'] is True and self.gate.verify() is False)
        self.C.write_new(self.gate.DIRECTORY/'open.json',self.gate.RECORD,0o444)
        require(self.gate.verify() is True)

    def verify_ready(self, opened):
        self.assert_binding()
        return self.health.verify_ready('after',opened)

    def verify_stopped(self):
        self.assert_binding()
        return self.health.verify_all_stopped()

    def verify_all_stopped(self): return self.verify_stopped()

    def verify_idle(self):
        self.assert_binding()
        db = self.binding.successor_database(SimpleNamespace(C=self.C,reader=self.reader,state=self.reader.read),
            self.assert_binding,self.entry.IDENTITIES['databaseIdentity'])
        require(db.readback()['state'] == 'target')
        db.allowed[db.verify_idle.__globals__['IDLE_SQL']] = 'json'
        return db.verify_idle(self.reader.read())

    def verify_identity_volume(self):
        require(self.verify_stopped() is True)
        spec = self.runtime['template']['volumes']['identity-db']
        require(spec['name'] == self.record['identityVolume'])
        name = 'runtime/linux-docker.py'
        verifier = self.entry.module('account_volume_verifier',self.C.read(Path(self.F.U.AFTER)/name),Path(self.F.U.AFTER)/name)
        verifier.verify_volume(self.C.inspect('volume',spec['name']),spec)

    def db_frame(self):
        self.flow.guard()
        if self.secret is None:
            raw = bytearray(self.C.systemd_secret('runtime','decrypt',self.C.read(Path('/etc/ido-mobile-candidate-v1/runtime.cred'),16384,mode=0o400)))
            try:
                name = 'runtime/linux-credentials.py'
                module = self.entry.module('account_runtime_credentials',self.C.read(Path(self.F.U.AFTER)/name),Path(self.F.U.AFTER)/name)
                self.secret = module.parse_credentials(raw,self.C.ID)
            finally: raw[:] = b'\0'*len(raw)
        return self.secret.frame('identity-db')

    def prepare_private(self):
        p = self.resources
        if not p.private.exists():
            self.mutate('account-private-directory')
            p.private.mkdir(mode=0o700)
            self.C.fsync_directory(self.C.PRIVATE)
        self.C.directory(p.private)
        require(stat.S_IMODE(p.private.lstat().st_mode) == 0o700)

    def run_attached(self, identifier, frame, timeout):
        self.flow.guard(reserve=timeout)
        require(re.fullmatch('[a-f0-9]{64}',identifier) is not None)
        return subprocess.run(['/usr/bin/docker','--host','unix:///var/run/docker.sock','container','start','-a','-i',identifier],
            input=frame,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=timeout,env=self.C.ENV)

    def password_frame(self, reconcile):
        """Retain initial passwords only in host-encrypted root-only storage."""
        self.flow.guard()
        value = {'input':self.input,'adminName':'alipay-recovery-'+self.record['run']}
        if not reconcile:
            path = self.resources.private/'passwords.cred'
            name = 'ido-password-accounts'
            if not path.exists():
                self.mutate('seal-account-passwords')
                raw = bytearray(self.C.canonical({key:'Aa1!'+secrets.token_hex(28) for key in ('consumer','store','platform')}))
                try:
                    sealed = self.C.command(['/usr/bin/systemd-creds','encrypt','--with-key=host','--name='+name,'-','-'],raw)
                    self.C.write_new(path,sealed,0o400)
                finally: raw[:] = b'\0'*len(raw)
            raw = bytearray(self.C.command(['/usr/bin/systemd-creds','decrypt','--newline=no','--name='+name,'-','-'],self.C.read(path,16384,mode=0o400)))
            try: value['passwords'] = json.loads(raw)
            finally: raw[:] = b'\0'*len(raw)
        return value

    def manage(self, reconcile=False):
        p = self.resources
        require(self.verify_stopped() is True and self.record.get('backupVerified') is True)
        for role in ('manager','probe','private-server','bootstrap'):
            if role in self.record.get('resources',{}): p.remove(role)
        namespace = 'container:'+p.verify('primary')['Id']
        admin = 'alipay-recovery-'+self.record['run']
        count = p.query('primary',"SELECT count(*) FROM client WHERE client_id='"+admin+"' AND realm_id=(SELECT id FROM realm WHERE name='master');").strip()
        require(count in ('0','1') and (reconcile or count == '0'))
        env = {'KC_DB':'postgres','KC_DB_URL':'jdbc:postgresql://127.0.0.1:5432/keycloak','KC_DB_USERNAME':'keycloak'}
        secret = p.sealed('administrator')
        try:
            if count == '0':
                p.create('bootstrap',self.inspector.KEYCLOAK,namespace,'/bin/bash',['/bootstrap.sh',admin],env=env,
                    mounts=p.public_mount('ops/mobile-candidate/keycloak-maintenance-start.sh','/bootstrap.sh'),readonly=False)
                self.mutate('account-administrator-bootstrap',adminAttempted=True)
                frame = bytearray(self.db_frame()+secret+b'\n')
                try: require(p.run('bootstrap',frame)[0] == 0)
                finally: frame[:] = b'\0'*len(frame)
            p.create('private-server',self.inspector.KEYCLOAK,namespace,'/bin/bash',['/private-server.sh'],env=env,
                mounts=p.public_mount('ops/mobile-candidate/keycloak-private-server-start.sh','/private-server.sh'),readonly=False)
            frame = self.db_frame()
            try: p.start_stream('private-server',frame)
            finally: frame[:] = b'\0'*len(frame)
            probe = "const end=Date.now()+150000;while(true){try{if((await fetch('http://127.0.0.1:8080/realms/master/.well-known/openid-configuration',{redirect:'error',signal:AbortSignal.timeout(2000)})).status===200)break;}catch{}if(Date.now()>end)process.exit(1);await new Promise(r=>setTimeout(r,500));}"
            p.create('probe',NODE,namespace,'node',['--input-type=module','-e',probe])
            require(p.run('probe',timeout=165)[0] == 0)
            directory = p.private/'account-journal'
            if not directory.exists():
                self.mutate('account-journal-directory')
                directory.mkdir(mode=0o700)
                self.C.fsync_directory(p.private)
            self.C.directory(directory)
            require(stat.S_IMODE(directory.lstat().st_mode) == 0o700)
            require(reconcile or not (directory/'run.json').exists())
            abort = reconcile and not (directory/'run.json').exists()
            before_receipts = {item.name for item in directory.glob('*receipt.json')}
            operation = '--private-account-abort-before-create' if abort else '--private-account-reconcile' if reconcile else '--private-account-provision'
            p.create('manager',NODE,namespace,'node',
                ['/candidate/ops/management/password-account-command.mjs',operation],
                mounts={'/candidate':{'type':'bind','source':str(self.delivery),'rw':False},
                    '/account-maintenance':{'type':'bind','source':str(directory),'rw':True}},user='0:0')
            value = self.password_frame(reconcile)
            value['secret'] = secret.decode()
            frame = bytearray(self.C.canonical(value))
            value.clear()
            self.mutate('account-command-intent',accountAttempted=True)
            try: code, raw = p.run('manager',frame,timeout=240)
            finally: frame[:] = b'\0'*len(frame)
            report = json.loads(raw)
            new_receipts = {item.name for item in directory.glob('*receipt.json')} - before_receipts
            require(len(new_receipts) == 1)
            self.mutate('account-command-returned',management=report,accountReceipt=next(iter(new_receipts)))
            require(code == 0 and report['adminRevoked'] is True)
            require(p.query('primary',"SELECT count(*) FROM client WHERE client_id='"+admin+"' AND realm_id=(SELECT id FROM realm WHERE name='master');").strip() == '0')
            p.remove('private-server')
            return report
        finally: secret[:] = b'\0'*len(secret)

    def audit_accounts(self, reconcile=False):
        p = self.resources
        for role in ('manager','probe','private-server','bootstrap'):
            if role in self.record.get('resources',{}): p.remove(role)
        require(self.record.get('backupVerified') is True)
        if not p.verify('restore'): p.restore_fixture()
        before = self.audit.snapshot(lambda sql:p.query('restore',sql))
        require(self.audit.digest(before) == self.record['baselineSha256'])
        journal = p.private/'account-journal'
        def read(name): return json.loads(self.C.read(journal/name,1048576,mode=0o600))
        run = read('run.json')
        require(run == {'format':'ido-password-accounts-v1','adminName':'alipay-recovery-'+self.record['run'],'targets':self.targets})
        receipt_name = self.record['accountReceipt']
        require(receipt_name == 'receipt.json' or re.fullmatch('recovery-[a-f0-9-]{36}-receipt\\.json',receipt_name) is not None)
        receipt = read(receipt_name)
        intent = read('consumer-profile-intent.json') if (journal/'consumer-profile-intent.json').exists() else None
        claims = {key:read(key+'-create-intent.json') if (journal/(key+'-create-intent.json')).exists() else None for key in ('consumer','store','platform')}
        after = self.audit.snapshot(lambda sql:p.query('primary',sql))
        result = self.account_audit.verify(lambda sql:p.query('primary',sql),before,after,run['targets'],receipt,intent,self.audit.VOLATILE,claims=claims)
        path = p.private/('audit-'+secrets.token_hex(12)+'.json')
        raw = self.C.canonical({'result':result,'baselineSha256':self.record['baselineSha256'],
            'afterSha256':self.audit.digest(after),'receiptSha256':digest(receipt),'inputSha256':digest(self.input)})
        self.C.write_new(path,raw,0o400)
        self.mutate('account-database-audited',accountAudit={'name':path.name,'sha256':hashlib.sha256(raw).hexdigest()})
        return result

    def verify_accounts_and_retirement(self):
        self.assert_binding()
        p = self.resources
        audit = self.record.get('accountAudit')
        require(isinstance(audit,dict) and re.fullmatch('audit-[a-f0-9]{24}\\.json',audit['name']) is not None)
        raw = self.C.read(p.private/audit['name'],1048576,mode=0o400)
        require(hashlib.sha256(raw).hexdigest() == audit['sha256'])
        value = json.loads(raw)
        require(value['inputSha256'] == digest(self.input) and value['baselineSha256'] == self.record['baselineSha256'])
        require(hashlib.sha256(self.C.read(p.private/'identity.dump.aesgcm',128*1024*1024+1024,mode=0o400)).hexdigest() == self.record['backupSha256'])
        require(value['result']['accountSetupComplete'] is True and value['result']['onlyDeclaredAdditions'] is True)
        require(self.record.get('management',{}).get('adminRevoked') is True)
        require(not self.C.docker(['container','ls','-aq','--filter','label=io.ido.identity-maintenance='+self.record['run']]).strip())
        # Before service start, no container may hold the identity volume.
        # After start the verified six-service runtime is its sole owner.
        holders = self.C.docker(['container','ls','-aq','--no-trunc','--filter','volume='+self.record['identityVolume']]).decode().split()
        expected = [] if not self.record['startClaimed'] else list(self.reader.read()['resources']['container'].values())
        require(set(holders) <= set(expected))
        return True

    def close(self):
        if self.secret is not None: self.secret.close()
        if self.resources is not None:
            for attachment in self.resources.attachments: attachment.close()
        self.progress.close()


def execute(entry, verifier, manifest, *, delivery, delivery_sha, input_value, authorize, mode='apply'):
    require(mode in ('apply','recover','cleanup'))
    host = Host(entry,verifier,manifest,delivery,delivery_sha,input_value)
    try:
        lifecycle = host.load('ops/management/password-account-lifecycle.py')
        host.cleaning = False
        host.flow = lifecycle.Lifecycle(host,{'deliverySha256':delivery_sha,'inputSha256':digest(input_value),
            'runtimeManifestSha256':host.F.U.MANIFEST},authorize)
        if 'run' not in host.record:
            require(mode == 'apply')
            host.mutate('account-maintenance-bound',run=secrets.token_hex(12),parentSha256=digest(host.parent),
                identityVolume=host.reader.read()['resources']['volume']['identity-db'],resources={})
        host.resources = host.load('ops/mobile-candidate/identity-private-resources.py').PrivateResources(host,host.audit)
        if mode == 'cleanup':
            host.cleaning = True
            result = host.flow.cleanup()
            host.resources.cleanup()
            return result
        if host.record['stage'] == 'complete':
            host.flow.finish()
            return {'status':'accounts-created-runtime-restored','passwordsDelivered':False,'businessRolesGranted':False}
        if host.record['startClaimed']:
            host.flow.start(); host.flow.finish()
        else:
            host.flow.stop()
            p = host.resources
            host.prepare_private()
            if p.verify('primary') is None: p.start_database()
            actual = json.loads(p.query('primary',"SELECT json_build_array('ido-designer-maintenance-database-v1',c.system_identifier::text,d.oid::text,d.datname) FROM pg_control_system() c CROSS JOIN pg_database d WHERE d.datname=current_database();"))
            require(hashlib.sha256(json.dumps(actual,separators=(',',':')).encode()).hexdigest() == entry.IDENTITIES['identityDatabaseIdentity'])
            master = json.loads(p.query('primary',"SELECT json_build_object('users',(SELECT count(*) FROM user_entity WHERE realm_id=(SELECT id FROM realm WHERE name='master') AND service_account_client_link IS NULL),'otherAdmins',(SELECT count(*) FROM client WHERE realm_id=(SELECT id FROM realm WHERE name='master') AND enabled AND service_accounts_enabled AND client_id<>'alipay-recovery-"+host.record['run']+"'));"))
            require(master == {'users':0,'otherAdmins':0})
            if not host.record.get('backupVerified'): p.backup()
            reconcile = host.record.get('adminAttempted',False)
            require(not reconcile or mode == 'recover')
            host.manage(reconcile)
            result = host.audit_accounts(reconcile)
            require(result['accountSetupComplete'] is True)
            p.cleanup()
            host.flow.start(); host.flow.finish()
        return {'status':'accounts-created-runtime-restored','passwordsDelivered':False,'businessRolesGranted':False}
    except Exception:
        if host.flow is not None:
            if host.resources is not None and host.record.get('adminAttempted') and not host.record.get('management',{}).get('adminRevoked'):
                try:
                    host.flow.guard(reserve=420)
                    host.manage(reconcile=True)
                    host.audit_accounts(reconcile=True)
                except Exception:
                    # Never restart on failed/unknown revocation or audit. The
                    # outer failure remains raised after owned-resource cleanup.
                    pass
            host.cleaning = True
            try:
                host.flow.cleanup()
            finally:
                if host.resources is not None: host.resources.cleanup()
        raise
    finally: host.close()
