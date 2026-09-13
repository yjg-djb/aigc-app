"""Stopped-runtime maintenance, final encrypted dual backup and explicit upgrade."""
import json
from pathlib import Path
import re
import time
import uuid

LABEL = 'io.ido.management-cutover'
PLAN = '9fba03c7e97083b4ab479584dbe458139df237bd1b60e2471f0a9e4e1a0940cf'
PRIVATE = Path('/var/lib/ido-management-cutover-v1')


def require(value, code='MANAGEMENT_DATABASE_MAINTENANCE_REFUSED'):
    if not value:
        raise ValueError(code)


class Maintenance:
    def __init__(self, op, backup, projection):
        self.op, self.C, self.b, self.projection = op, op.n.C, backup, projection
        self.template = json.loads(self.C.read(op.before / 'runtime/linux-runtime-template.json'))
        self.image_labels = {}
        for role in ('app-db', 'identity-db'):
            expected = self.template['compose']['services'][role]['image']
            image = self.C.inspect('image', expected)
            require(image['Id'] == expected)
            self.image_labels[role] = image['Config'].get('Labels') or {}
        self.secret = self.C.credentials()
        self.attachments = {}

    def stopped(self):
        self.op.assert_lease()
        self.op.R.stopped(self.op.state()[0])
        self.op.parent.ctx.A.active_units_stopped(self.op.old, self.op.d)

    def name(self, role):
        require(role in ('app-db', 'identity-db'))
        return 'ido-management-cutover-' + self.C.ID + '-' + role

    def exists(self, role):
        return bool(self.C.docker(['container', 'ls', '-aq', '--filter', 'name=^/' + self.name(role) + '$']).strip())

    def verify(self, role):
        self.stopped()
        spec = self.template['compose']['services'][role]
        volume = self.template['volumes'][role]
        self.C.module(self.op.before / 'runtime/linux-docker.py').verify_volume(self.C.inspect('volume', volume['name']), volume)
        value = self.C.inspect('container', self.name(role))
        host = value['HostConfig']
        require(value['Name'] == '/' + self.name(role) and value['Image'] == spec['image']
                and value['Config']['Labels'] == {**self.image_labels[role], LABEL: self.C.ID, LABEL + '.role': role, LABEL + '.plan': PLAN}
                and value['Config']['Entrypoint'] == ['/bin/bash']
                and value['Config']['Cmd'] == ['/candidate-start.sh', role]
                and host['NetworkMode'] == 'none' and not host['PortBindings'] and not host['Privileged']
                and not host['PublishAllPorts'] and host['SecurityOpt'] in (['no-new-privileges'], ['no-new-privileges=true'])
                and host['RestartPolicy']['Name'] == 'no' and host['LogConfig']['Type'] == 'none'
                and host['Memory'] == 512 * 1024 * 1024 and host['PidsLimit'] == 128,
                'MANAGEMENT_DATABASE_OWNER_CHANGED')
        mounts = {m['Destination']: m for m in value['Mounts']}
        require(set(mounts) == {'/candidate-start.sh', '/var/lib/postgresql/data'})
        launcher, data = mounts['/candidate-start.sh'], mounts['/var/lib/postgresql/data']
        require(launcher['Type'] == 'bind' and launcher['Source'] == str(self.op.before / 'release' / self.C.ID / 'service-start.sh')
                and launcher['RW'] is False and data['Type'] == 'volume' and data['Name'] == volume['name'] and data['RW'] is True)
        peers = self.C.docker(['container', 'ls', '-aq', '--no-trunc', '--filter', 'volume=' + volume['name']]).decode().split()
        require(peers == [value['Id']], 'MANAGEMENT_DATABASE_VOLUME_OTHER_WRITER')
        return value

    def start(self, role):
        self.stopped()
        if not self.exists(role):
            volume = self.template['volumes'][role]
            self.C.module(self.op.before / 'runtime/linux-docker.py').verify_volume(self.C.inspect('volume', volume['name']), volume)
            require(not self.C.docker(['container', 'ls', '-aq', '--filter', 'volume=' + volume['name']]).strip(),
                    'MANAGEMENT_DATABASE_VOLUME_IN_USE')
            spec = self.template['compose']['services'][role]
            env = spec['environment']
            args = ['container', 'create', '--name', self.name(role), '--interactive', '--network', 'none',
                '--restart', 'no', '--log-driver', 'none', '--memory', '512m', '--pids-limit', '128',
                '--security-opt', 'no-new-privileges', '--label', LABEL + '=' + self.C.ID,
                '--label', LABEL + '.role=' + role, '--label', LABEL + '.plan=' + PLAN,
                '-e', 'POSTGRES_DB=' + env['POSTGRES_DB'], '-e', 'POSTGRES_USER=' + env['POSTGRES_USER'],
                '--mount', 'type=volume,source=' + volume['name'] + ',target=/var/lib/postgresql/data',
                '--mount', 'type=bind,source=' + str(self.op.before / 'release' / self.C.ID / 'service-start.sh') + ',target=/candidate-start.sh,readonly',
                '--entrypoint', '/bin/bash', spec['image'], '/candidate-start.sh', role]
            self.C.docker(args)
        value = self.verify(role)
        if not value['State']['Running']:
            attachment = self.C.module(self.op.before / 'runtime/linux-start.py').Attachment(value['Id'])
            self.attachments[role] = attachment
            attachment.send(self.secret.frame(role), role, self.C.ID)
        deadline = time.monotonic() + 45
        while True:
            state = self.verify(role)['State']
            require(state['Status'] not in ('exited', 'dead'), 'MANAGEMENT_DATABASE_START_EXITED')
            if not state['Running']:
                require(time.monotonic() < deadline, 'MANAGEMENT_DATABASE_START_TIMEOUT')
                time.sleep(0.5)
                continue
            try:
                self.sql(role, 'SELECT 1;')
                ready = self.C.docker(['exec', value['Id'], 'pg_isready', '-h', '127.0.0.1'], timeout=5)
                require(b'accepting connections' in ready)
                return
            except self.C.DeployError:
                require(time.monotonic() < deadline, 'MANAGEMENT_DATABASE_START_TIMEOUT')
                time.sleep(0.5)

    def sql(self, role, text):
        current = self.verify(role)
        require(current['State']['Running'])
        env = self.template['compose']['services'][role]['environment']
        return self.C.docker(['exec', '-i', current['Id'], 'psql', '-X', '--no-password', '-U', env['POSTGRES_USER'],
            '-d', env['POSTGRES_DB'], '-qAt', '-v', 'ON_ERROR_STOP=1'], text.encode(), timeout=20)

    def snapshot(self, role, columns=None):
        current = self.verify(role)
        env = self.template['compose']['services'][role]['environment']
        with self.b.Snapshot(current['Id'], env['POSTGRES_USER'], env['POSTGRES_DB']) as snapshot:
            if columns is not None:
                return self.projection.project_fingerprint(self.b, snapshot, columns)
            return self.b.fingerprint(snapshot)

    def columns(self):
        env = self.template['compose']['services']['app-db']['environment']
        with self.b.Snapshot(self.verify('app-db')['Id'], env['POSTGRES_USER'], env['POSTGRES_DB']) as snapshot:
            return self.projection.old_columns(snapshot)

    def migrate(self, mode):
        require(mode in ('inspect', 'rehearse', 'apply'))
        current = self.verify('app-db')
        script = '''
import {createPostgresDatabase} from '/app/server/storage/postgres/database.ts';
import {inspectManagementAppUpgrade,runManagementAppUpgrade} from '/app/server/candidates/management-app-upgrade.ts';
import {managementUpgradeDatabaseConfiguration} from '/app/scripts/management-app-upgrade.mjs';
let db;try { let raw='';for await(const b of process.stdin){raw+=b;if(raw.length>128)throw Error();}
if(!/^[a-f0-9]{64}\\n$/.test(raw))throw Error();
const mode=process.env.UPGRADE_MODE;
const env={APP_RUNTIME_MODE:'staging',SKIP_LOCAL_ENV_FILE:'true',MANAGEMENT_UPGRADE_WRITERS_STOPPED:'true',
MANAGEMENT_UPGRADE_EXPECTED_HOST:'127.0.0.1',DATABASE_URL:'postgres://postgres:'+raw.trim()+'@127.0.0.1:5432/ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867'};
db=createPostgresDatabase(managementUpgradeDatabaseConfiguration(env,mode));
console.log(JSON.stringify(mode==='inspect'?await inspectManagementAppUpgrade(db):await runManagementAppUpgrade(db,{mode,expectedPlanSha256:process.env.UPGRADE_PLAN})));
}catch{console.log(JSON.stringify({state:'failed'}));process.exitCode=1;}finally{if(db)await db.close().catch(()=>{process.exitCode=1;});}
'''
        image = self.op.following['images']['api-image.tar.gz']['image']
        args = ['run', '--rm', '-i', '--network', 'container:' + current['Id'], '--read-only', '--cap-drop', 'ALL',
            '--security-opt', 'no-new-privileges', '--memory', '384m', '--pids-limit', '64', '--log-driver', 'none',
            '--label', 'io.ido.ai-maintenance-execution=' + self.C.ID, '--label', 'io.ido.ai-maintenance-role=management-schema',
            '-e', 'UPGRADE_MODE=' + mode, '-e', 'UPGRADE_PLAN=' + PLAN, '--entrypoint', 'node', image, '--input-type=module', '--eval', script]
        frame = self.secret.frame('app-db')
        try:
            result = json.loads(self.C.transient(args, image, frame, timeout=150))
        finally:
            frame[:] = b'\0' * len(frame)
        require(result['planSha256'] == PLAN)
        return result

    def backup(self):
        self.stopped()
        if not PRIVATE.exists():
            PRIVATE.mkdir(mode=0o700)
        self.C.directory(PRIVATE)
        run = uuid.uuid4().hex
        folder = PRIVATE / run
        folder.mkdir(mode=0o700)
        key = __import__('os').urandom(32)
        sealed_key = self.b.command(['systemd-creds', 'encrypt', '--with-key=host', '--name=management-backup-key', '-', '-'], key, limit=16384)
        self.b.private_file(folder / 'key.credential', sealed_key)
        recovered = self.b.command(['systemd-creds', 'decrypt', '--name=management-backup-key', '-', '-'], sealed_key, limit=64)
        require(recovered == key)
        receipt = {'run': run, 'directory': str(folder), 'planSha256': PLAN, 'writersStopped': True, 'databases': {}}
        for role, short in [('app-db', 'app'), ('identity-db', 'identity')]:
            source = self.snapshot(role)
            env = self.template['compose']['services'][role]['environment']
            dump = self.b.command(self.b.DOCKER + ['exec', self.verify(role)['Id'], 'pg_dump', '--no-password',
                '-U', env['POSTGRES_USER'], '-d', env['POSTGRES_DB'], '--format=custom'])
            aad = self.b.canonical({'format': 'ido-management-final-backup-v1', 'run': run, 'role': role, 'plan': PLAN})
            sealed = self.b.encrypt(dump, key, aad)
            del dump
            self.b.private_file(folder / (short + '.dump.aesgcm'), sealed)
            restored = self.b.restore((folder / (short + '.dump.aesgcm')).read_bytes(), recovered, aad, short, run, folder)
            require(source == restored == self.snapshot(role), 'MANAGEMENT_FINAL_BACKUP_MISMATCH')
            receipt['databases'][role] = {'sha256': self.b.digest(sealed), 'bytes': len(sealed), 'fingerprint': source, 'restored': True}
        columns = self.columns()
        self.b.private_file(folder / 'columns.json', self.b.canonical(columns))
        receipt['columnsSha256'] = self.b.digest(self.b.canonical(columns))
        receipt['originalProjection'] = self.snapshot('app-db', columns)
        self.b.private_file(folder / 'receipt.json', self.b.canonical(receipt))
        return receipt

    def verify_backup(self, receipt):
        require(receipt['planSha256'] == PLAN and receipt['writersStopped'] is True
                and re.fullmatch('[a-f0-9]{32}', receipt['run']))
        folder = PRIVATE / receipt['run']
        require(str(folder) == receipt['directory'] and json.loads(self.C.read(folder / 'receipt.json', mode=0o400)) == receipt)
        for role, short in [('app-db', 'app'), ('identity-db', 'identity')]:
            spec = receipt['databases'][role]
            raw = self.C.read(folder / (short + '.dump.aesgcm'), self.b.LIMIT + 28, mode=0o400)
            require(spec['restored'] is True and len(raw) == spec['bytes'] and self.b.digest(raw) == spec['sha256'])
        columns_raw = self.C.read(folder / 'columns.json', mode=0o400)
        require(self.b.digest(columns_raw) == receipt['columnsSha256'])
        return json.loads(columns_raw)

    def close(self):
        try:
            for role in ('app-db', 'identity-db'):
                if self.exists(role):
                    value = self.verify(role)
                    if value['State']['Running']:
                        self.C.docker(['container', 'stop', '--time', '30', value['Id']], timeout=40)
                    require(not self.verify(role)['State']['Running'])
                    self.C.docker(['container', 'rm', value['Id']])
                if role in self.attachments:
                    self.attachments.pop(role).close()
        finally:
            self.secret.close()
