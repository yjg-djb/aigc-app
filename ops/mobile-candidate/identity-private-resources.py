"""Private offline resources for the bound identity maintenance adapter.

No CLI. All mutation intents use the caller's existing locked deployment journal.
No container publishes a port. The only persistent DB mount is the verified identity
volume; restores always use a fresh tmpfs fixture. No production restore is exposed.
"""
import json
from pathlib import Path
import re
import secrets
import time

LABEL = 'io.ido.identity-maintenance'
ROLE = 'io.ido.identity-maintenance-role'
NODE = 'sha256:ff75f81e9eef0002bbe3f50580e47e1d37a2d11f7ef044f0909afeef23bfdc97'
LIMIT = 128 * 1024 * 1024
REALM = 'ido-candidate-34bcd68236c945dcaa6c181b1d505867'
SEALED_NAMES = frozenset(('backup', 'administrator', 'policy-baseline'))


class PrivateResources:
    def __init__(self, host, audit):
        self.h, self.C, self.audit = host, host.C, audit
        self.attachments = []
        self.prefix = 'ido-identity-' + host.record['run'] + '-'
        self.network = self.prefix + 'private'
        self.private = self.C.PRIVATE / ('identity-' + host.record['run'])

    def mark(self, stage, **values):
        self.h.mutate(stage, **values)

    def find(self, role):
        self.h.assert_owned_lease()
        value = self.C.docker(['container', 'ls', '-aq', '--no-trunc', '--filter', 'name=^/' + self.prefix + role + '$']).strip()
        if not value:
            return None
        self.C.require(re.fullmatch(b'[a-f0-9]{64}', value), 'IDENTITY_CONTAINER_NOT_UNIQUE')
        return self.C.inspect('container', value.decode())

    def verify(self, role):
        value = self.find(role)
        if value is None:
            return None
        spec = self.h.record.get('resources', {}).get(role)
        self.C.require(isinstance(spec, dict), 'IDENTITY_UNJOURNALED_RESOURCE')
        config, host = value['Config'], value['HostConfig']
        expected_env = dict(v.split('=', 1) for v in self.C.inspect('image', spec['image'])['Config'].get('Env', []))
        expected_env.update(spec['env'])
        mounts = {v['Destination']: v for v in value['Mounts']}
        self.C.require(value['Image'] == spec['image'] and value['Name'] == '/' + self.prefix + role
            and config['Labels'].get(LABEL) == self.h.record['run'] and config['Labels'].get(ROLE) == role
            and config['Entrypoint'] == [spec['entry']] and config['Cmd'] == spec['cmd']
            and dict(v.split('=', 1) for v in config['Env']) == expected_env
            and len(config['Env']) == len(expected_env)
            and config['User'] == spec['user'] and config['OpenStdin'] is True
            and host['NetworkMode'] == spec['network'] and not host['Privileged']
            and not host.get('PortBindings') and not host['PublishAllPorts']
            and host['RestartPolicy']['Name'] == 'no' and host['LogConfig']['Type'] == 'none'
            and host['ReadonlyRootfs'] == spec['readonly'] and host['Memory'] == spec['memory']
            and host['PidsLimit'] == 256 and host['SecurityOpt'] == ['no-new-privileges']
            and (host.get('CapDrop') or []) == (['ALL'] if spec['user'] else [])
            and not host.get('CapAdd') and not host.get('Devices')
            and (host.get('Tmpfs') or {}) == spec['tmpfs'] and set(mounts) == set(spec['mounts']),
            'IDENTITY_CONTAINER_SPEC_CHANGED')
        for destination, item in spec['mounts'].items():
            actual = mounts[destination]
            self.C.require(actual['Type'] == item['type'] and actual['RW'] == item['rw']
                and actual['Name' if item['type'] == 'volume' else 'Source'] == item['source'], 'IDENTITY_MOUNT_CHANGED')
        return value

    def create(self, role, image, network, entry, cmd, *, env=None, mounts=None, tmpfs=None, user='1000:1000', readonly=True):
        spec = {'image': image, 'network': network, 'entry': entry, 'cmd': cmd, 'env': env or {},
            'mounts': mounts or {}, 'tmpfs': tmpfs or {}, 'user': user, 'readonly': readonly, 'memory': 768 * 1024 * 1024}
        previous = self.h.record.get('resources', {}).get(role)
        self.C.require(previous is None or previous == spec or self.find(role) is None, 'IDENTITY_RESOURCE_INTENT_CHANGED')
        self.mark('resource-create-' + role, resources={**self.h.record.get('resources', {}), role: spec})
        value = self.verify(role)
        if value is None:
            args = ['container', 'create', '--name', self.prefix + role, '-i', '--restart=no', '--log-driver=none',
                '--label', LABEL + '=' + self.h.record['run'], '--label', ROLE + '=' + role,
                '--network', network, '--security-opt=no-new-privileges', '--memory=768m', '--pids-limit=256']
            if readonly: args += ['--read-only']
            if user: args += ['--user', user, '--cap-drop=ALL']
            for key, value in spec['env'].items(): args += ['--env', key + '=' + value]
            for destination, item in spec['mounts'].items():
                args += ['--mount', 'type=' + item['type'] + ',source=' + item['source'] + ',target=' + destination + (',readonly' if not item['rw'] else '')]
            for destination, options in spec['tmpfs'].items(): args += ['--tmpfs', destination + ':' + options]
            self.C.docker([*args, '--entrypoint', entry, image, *cmd])
        return self.verify(role)['Id']

    def public_mount(self, relative, destination):
        return {destination: {'type': 'bind', 'source': str(self.h.delivery / relative), 'rw': False}}

    def start_stream(self, role, frame):
        value = self.verify(role)
        self.C.require(value is not None and not value['State']['Running'], 'IDENTITY_ALREADY_RUNNING')
        self.mark('resource-start-' + role)
        attachment = self.C.module(self.C.OLD / 'runtime/linux-start.py').Attachment(value['Id'])
        self.attachments.append(attachment)
        attachment.send(frame, 'identity-db', self.h.inspector.ID)

    def run(self, role, frame=None, timeout=180, limit=262144):
        value = self.verify(role)
        self.C.require(value is not None and not value['State']['Running'], 'IDENTITY_OPERATOR_RUNNING')
        self.mark('resource-run-' + role)
        # Docker start --attach's exit can be nonzero. Read the receipt before
        # checking the container exit, so failed revocation cannot be discarded.
        completed = self.h.run_attached(value['Id'], frame, timeout)
        self.C.require(len(completed.stdout) <= limit, 'IDENTITY_OUTPUT_LIMIT')
        after = self.verify(role)
        self.C.require(not after['State']['Running'], 'IDENTITY_OPERATOR_NOT_EXITED')
        return after['State']['ExitCode'], completed.stdout

    def remove(self, role):
        value = self.verify(role)
        if value is None: return
        self.mark('resource-remove-' + role)
        if value['State']['Running']:
            self.C.docker(['container', 'stop', '--time=30', value['Id']], timeout=45)
        after = self.verify(role)
        self.C.require(after['Id'] == value['Id'] and not after['State']['Running'], 'IDENTITY_STOP_UNCONFIRMED')
        self.C.docker(['container', 'rm', value['Id']])
        self.C.require(self.find(role) is None, 'IDENTITY_REMOVE_UNCONFIRMED')

    def network_check(self):
        value = self.C.inspect('network', self.network)
        self.C.require(value['Name'] == self.network and value['Driver'] == 'bridge' and value['Internal']
            and value['Labels'] == {LABEL: self.h.record['run']}
            and all(v['Name'] in [self.prefix + r for r in self.h.record.get('resources', {})] for v in value['Containers'].values()),
            'IDENTITY_PRIVATE_NETWORK_CHANGED')
        return value

    def start_database(self, role='primary'):
        self.h.verify_all_stopped()
        if role == 'primary':
            self.mark('private-network-create')
            if not self.C.docker(['network', 'ls', '-q', '--filter', 'name=^' + self.network + '$']).strip():
                self.C.docker(['network', 'create', '--internal', '--label', LABEL + '=' + self.h.record['run'], self.network])
            self.network_check()
        mounts = self.public_mount('ops/mobile-candidate/identity-postgres-start.sh', '/identity-start.sh')
        tmpfs = {}
        if role == 'primary':
            self.h.verify_identity_volume()
            self.C.require(not self.C.docker(['container', 'ls', '-aq', '--filter', 'volume=' + self.h.record['identityVolume']]).strip(), 'IDENTITY_VOLUME_IN_USE')
            mounts['/var/lib/postgresql/data'] = {'type': 'volume', 'source': self.h.record['identityVolume'], 'rw': True}
        else:
            self.C.require(role == 'restore', 'IDENTITY_RESTORE_ROLE')
            tmpfs['/var/lib/postgresql/data'] = 'rw,nosuid,size=1g,mode=0700'
        self.create(role, self.h.inspector.POSTGRES, self.network if role == 'primary' else 'none', '/bin/bash',
            ['/identity-start.sh'], env={'POSTGRES_USER': 'keycloak', 'POSTGRES_DB': 'keycloak'},
            mounts=mounts, tmpfs=tmpfs, user='', readonly=False)
        self.start_stream(role, self.h.db_frame())
        deadline = time.monotonic() + 90
        while time.monotonic() < deadline:
            try:
                cid = self.verify(role)['Id']
                raw = self.C.docker(['exec', cid, 'pg_isready', '-h', '127.0.0.1', '-U', 'keycloak', '-d', 'keycloak'], timeout=5)
                if b'accepting connections' in raw and self.query(role, "SELECT current_setting('server_version_num');").strip() == '160015': return
            except self.C.DeployError:
                pass  # Bounded startup only; never retries a write or a registration.
            time.sleep(.5)
        raise ValueError('IDENTITY_DATABASE_START_TIMEOUT')

    def query(self, role, sql):
        value = self.verify(role)
        self.C.require(value is not None and value['State']['Running'], 'IDENTITY_DATABASE_REQUIRED')
        raw = ('BEGIN READ ONLY; SET LOCAL statement_timeout=\'8s\'; ' + sql + ' ROLLBACK;').encode()
        return self.C.docker(['exec', '-i', value['Id'], 'psql', '-X', '--no-password', '-U', 'keycloak', '-d', 'keycloak',
            '-qAt', '-v', 'ON_ERROR_STOP=1'], raw, timeout=15, limit=4 * 1024 * 1024).decode()

    def sealed(self, name):
        self.C.require(name in SEALED_NAMES, 'IDENTITY_SECRET_NAME')
        path = self.private / (name + '.cred')
        credential = 'ido-identity-' + name
        if not path.exists():
            self.mark('seal-' + name)
            raw = bytearray(secrets.token_hex(32).encode())
            try:
                sealed = self.C.command(['/usr/bin/systemd-creds', 'encrypt', '--with-key=host', '--name=' + credential, '-', '-'], raw)
                self.C.write_new(path, sealed, 0o400)
            finally: raw[:] = b'\0' * len(raw)
        raw = bytearray(self.C.command(['/usr/bin/systemd-creds', 'decrypt', '--newline=no', '--name=' + credential, '-', '-'], self.C.read(path, 16384, mode=0o400)))
        self.C.require(re.fullmatch(b'[a-f0-9]{64}', raw), 'IDENTITY_SEALED_INPUT_INVALID')
        return raw

    def cipher(self, operation, raw):
        self.C.require(operation in ('encrypt', 'decrypt'), 'IDENTITY_CIPHER_MODE')
        self.remove('cipher')
        self.create('cipher', NODE, 'none', 'node', ['/cipher.mjs', '--' + operation],
            mounts=self.public_mount('ops/mobile-candidate/identity-backup-cipher.mjs', '/cipher.mjs'))
        key = self.sealed('backup')
        frame = bytearray(key + b'\n' + raw)
        try:
            code, value = self.run('cipher', frame, limit=LIMIT + 1024)
            self.C.require(code == 0, 'IDENTITY_CIPHER_FAILED')
            return value
        finally:
            key[:] = b'\0' * len(key); frame[:] = b'\0' * len(frame)
            self.remove('cipher')

    def backup(self):
        before = self.audit.snapshot(lambda sql: self.query('primary', sql))
        path = self.private / 'identity.dump.aesgcm'
        self.C.require(not path.exists(), 'IDENTITY_BACKUP_ALREADY_EXISTS_USE_RECOVERY')
        self.mark('identity-backup')
        dump = bytearray(self.C.docker(['exec', self.verify('primary')['Id'], 'pg_dump', '-U', 'keycloak', '--no-password',
            '--format=custom', '--dbname=keycloak'], timeout=180, limit=LIMIT))
        try:
            self.C.write_new(path, self.cipher('encrypt', dump), 0o400)
        finally: dump[:] = b'\0' * len(dump)
        self.restore_fixture()
        restored = self.audit.snapshot(lambda sql: self.query('restore', sql))
        self.C.require(before == restored == self.audit.snapshot(lambda sql: self.query('primary', sql)), 'IDENTITY_BACKUP_RESTORE_MISMATCH')
        self.mark('identity-backup-verified', backupVerified=True, baselineSha256=self.audit.digest(before),
            backupSha256=self.C.sha(self.C.read(path, LIMIT + 1024, mode=0o400)))

    def restore_fixture(self):
        self.remove('restore')
        self.start_database('restore')
        encrypted = self.C.read(self.private / 'identity.dump.aesgcm', LIMIT + 1024, mode=0o400)
        if self.h.record.get('backupSha256'):
            self.C.require(self.C.sha(encrypted) == self.h.record['backupSha256'], 'IDENTITY_BACKUP_CHANGED')
        plain = bytearray(self.cipher('decrypt', encrypted))
        try:
            self.mark('restore-isolated-fixture')
            self.C.docker(['exec', '-i', self.verify('restore')['Id'], 'pg_restore', '--exit-on-error', '--single-transaction',
                '-U', 'keycloak', '-d', 'keycloak'], plain, timeout=180)
        finally: plain[:] = b'\0' * len(plain)

    def preserve(self):
        self.C.require(self.h.record.get('backupVerified') is True, 'IDENTITY_VERIFIED_BACKUP_REQUIRED')
        if not self.verify('restore'): self.restore_fixture()
        before = self.audit.snapshot(lambda sql: self.query('restore', sql))
        after = self.audit.snapshot(lambda sql: self.query('primary', sql))
        self.C.require(self.audit.digest(before) == self.h.record['baselineSha256'] and self.audit.preserved(before, after), 'IDENTITY_ORIGINAL_ROWS_CHANGED')
        self.mark('original-identity-preserved', identityPreserved=True)

    def manage(self, reconcile=False, resume_before_registration=False):
        self.h.verify_all_stopped()
        self.C.require(self.h.record.get('backupVerified') is True, 'IDENTITY_BACKUP_REQUIRED')
        # A timed-out attached CLI may have left the manager or bootstrap alive.
        # Stop all owned Keycloak writers before deciding whether bootstrap exists.
        for role in ('manager', 'probe', 'private-server', 'bootstrap'):
            if role in self.h.record.get('resources', {}): self.remove(role)
        admin_name = 'alipay-recovery-' + self.h.record['run']
        count = self.query('primary', "SELECT count(*) FROM client WHERE client_id='" + admin_name + "' AND realm_id=(SELECT id FROM realm WHERE name='master');").strip()
        resume_owned = (resume_before_registration is True and self.h.record.get('adminAttempted') is True
            and not self.h.record.get('registrationAttempted', False))
        self.C.require(count in ('0', '1') and (reconcile or resume_owned or count == '0'), 'IDENTITY_ADMIN_COLLISION')
        self.C.require(not resume_before_registration or resume_owned, 'IDENTITY_REGISTRATION_ALREADY_ATTEMPTED')
        env = {'KC_DB': 'postgres', 'KC_DB_URL': 'jdbc:postgresql://127.0.0.1:5432/keycloak', 'KC_DB_USERNAME': 'keycloak'}
        namespace = 'container:' + self.verify('primary')['Id']
        secret = self.sealed('administrator')
        try:
            self.remove('private-server')
            if count == '0':
                self.remove('bootstrap')
                self.create('bootstrap', self.h.inspector.KEYCLOAK, namespace, '/bin/bash', ['/bootstrap.sh', admin_name],
                    env=env, mounts=self.public_mount('ops/mobile-candidate/keycloak-maintenance-start.sh', '/bootstrap.sh'), readonly=False)
                self.mark('administrator-bootstrap', adminAttempted=True)
                frame = bytearray(self.h.db_frame() + secret + b'\n')
                try:
                    code, _ = self.run('bootstrap', frame)
                    self.C.require(code == 0, 'IDENTITY_BOOTSTRAP_FAILED')
                finally: frame[:] = b'\0' * len(frame)
            self.create('private-server', self.h.inspector.KEYCLOAK, namespace, '/bin/bash', ['/private-server.sh'],
                env=env, mounts=self.public_mount('ops/mobile-candidate/keycloak-private-server-start.sh', '/private-server.sh'), readonly=False)
            self.start_stream('private-server', self.h.db_frame())
            self.remove('probe')
            # Management authenticates in master. The business realm deliberately
            # rejects its public login endpoints over HTTP (sslRequired=all).
            # Do not weaken that realm or mistake its expected 403 for startup failure.
            probe = "const end=Date.now()+150000;while(true){try{if((await fetch('http://127.0.0.1:8080/realms/master/.well-known/openid-configuration',{redirect:'error',signal:AbortSignal.timeout(2000)})).status===200)break;}catch{}if(Date.now()>end)process.exit(1);await new Promise(r=>setTimeout(r,500));}"
            self.create('probe', NODE, namespace, 'node', ['--input-type=module', '-e', probe])
            self.C.require(self.run('probe', timeout=165)[0] == 0, 'IDENTITY_PRIVATE_SERVER_NOT_READY')
            self.remove('manager')
            self.create('manager', NODE, namespace, 'node', ['/candidate/ops/mobile-candidate/keycloak-private-registration.mjs',
                '--reconcile-and-revoke' if reconcile else '--run-private-management', REALM, admin_name],
                mounts={'/candidate': {'type': 'bind', 'source': str(self.h.delivery), 'rw': False}})
            self.mark('private-management-request', registrationAttempted=not reconcile or self.h.record.get('registrationAttempted', False))
            code, raw = self.run('manager', secret + b'\n', timeout=240)
            result = json.loads(raw)
            self.C.require(isinstance(result, dict) and isinstance(result.get('adminRevoked'), bool), 'IDENTITY_MANAGEMENT_RECEIPT_INVALID')
            self.mark('private-management-receipt', management=result)
            self.C.require(code == 0 and result.get('adminRevoked') is True and result.get('clientSafe') is True, 'IDENTITY_MANAGEMENT_UNCONFIRMED')
            self.C.require(self.query('primary', "SELECT count(*) FROM client WHERE client_id='" + admin_name + "' AND realm_id=(SELECT id FROM realm WHERE name='master');").strip() == '0', 'IDENTITY_ADMIN_NOT_REMOVED')
            self.remove('private-server')
            return result
        finally: secret[:] = b'\0' * len(secret)

    def cleanup(self):
        for role in ('manager', 'probe', 'private-server', 'bootstrap', 'cipher', 'restore', 'primary'):
            if role in self.h.record.get('resources', {}): self.remove(role)
        if self.C.docker(['network', 'ls', '-q', '--filter', 'name=^' + self.network + '$']).strip():
            self.C.require(not self.network_check()['Containers'], 'IDENTITY_NETWORK_HAS_PEERS')
            self.mark('private-network-remove')
            self.C.docker(['network', 'rm', self.network])
        for attachment in self.attachments: attachment.close()
        self.attachments.clear()
