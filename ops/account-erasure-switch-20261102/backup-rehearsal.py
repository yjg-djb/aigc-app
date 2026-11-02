"""Online, encrypted staging snapshots and isolated restore verification.

Not a cutover backup: the two databases remain live and are sampled separately.
No restore path accepts a production container or existing volume.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import selectors
import socket
import stat
import subprocess
import threading
import time
import uuid

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

ID = '34bcd68236c945dcaa6c181b1d505867'
ENV = {'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C', 'LC_ALL': 'C'}
DOCKER = ['docker', '--host', 'unix:///var/run/docker.sock']
LIMIT = 128 * 1024 * 1024
LABEL = 'io.ido.management-backup-rehearsal'
SOURCES = {
    'app': ('app-db', 'postgres', 'ido_mobile_candidate_' + ID,
            'sha256:77cd1f6423f3d87f6e237aaaef44684bca94fa95c71f000aac945cb64dec6d0b'),
    'identity': ('identity-db', 'keycloak', 'keycloak',
                 'sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94'),
}


def require(value, code):
    if not value:
        raise ValueError(code)


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()


def digest(value):
    return hashlib.sha256(value).hexdigest()


def binding(run, role):
    require(re.fullmatch('[a-f0-9]{32}', run) and role in SOURCES, 'BACKUP_SCOPE_INVALID')
    return canonical({'format': 'ido-management-online-backup-v1', 'deployment': ID,
                      'run': run, 'role': role, 'sourceSchema': '0121_display_try_on_v2_candidate'})


def encrypt(plain, key, aad):
    require(isinstance(key, bytes) and len(key) == 32, 'BACKUP_KEY_INVALID')
    require(64 <= len(plain) <= LIMIT and plain[:5] == b'PGDMP', 'BACKUP_DUMP_INVALID')
    nonce = os.urandom(12)
    return nonce + AESGCM(key).encrypt(nonce, plain, aad)


def decrypt(sealed, key, aad):
    require(isinstance(key, bytes) and len(key) == 32, 'BACKUP_KEY_INVALID')
    require(92 <= len(sealed) <= LIMIT + 28, 'BACKUP_ENVELOPE_INVALID')
    plain = AESGCM(key).decrypt(sealed[:12], sealed[12:], aad)
    require(plain[:5] == b'PGDMP', 'BACKUP_DUMP_INVALID')
    return plain


def command(args, data=None, timeout=90, limit=LIMIT + 4096):
    # Never echo stderr (records/SQL). Bound output while reading, and kill a
    # stalled command even if its stdin pipe is blocked. Do not limit Docker's
    # virtual address space: the Go runtime reserves more than its resident RAM.
    process = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                               stderr=subprocess.DEVNULL, env=ENV)
    chunks, failures = [], []
    def read():
        total = 0
        try:
            while True:
                chunk = process.stdout.read(65536)
                if not chunk:
                    break
                total += len(chunk)
                if total > limit:
                    failures.append('limit')
                    process.kill()
                    break
                chunks.append(chunk)
        except OSError:
            failures.append('read')
    def expired():
        failures.append('timeout')
        process.kill()
    reader = threading.Thread(target=read, daemon=True)
    timer = threading.Timer(timeout, expired)
    reader.start()
    timer.start()
    try:
        if data is not None:
            process.stdin.write(data)
        process.stdin.close()
        process.wait(timeout=timeout + 5)
        reader.join(timeout=5)
        require(process.returncode == 0 and not failures and not reader.is_alive(), 'BACKUP_COMMAND_FAILED')
        return b''.join(chunks)
    finally:
        timer.cancel()
        if process.poll() is None:
            process.kill()
            process.wait(timeout=5)
        reader.join(timeout=5)
        process.stdout.close()
        if not process.stdin.closed:
            process.stdin.close()


def private_file(path, data):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o400)
    with os.fdopen(fd, 'wb') as stream:
        stream.write(data)
        stream.flush()
        os.fsync(stream.fileno())


class Snapshot:
    """Keep one exported MVCC snapshot open for pg_dump and all row hashes."""
    def __init__(self, container, user, database):
        self.args = DOCKER + ['exec', '-i', container, 'psql', '-X', '--no-password',
                             '-U', user, '-d', database, '-qAt', '-v', 'ON_ERROR_STOP=1']
        self.process = None
        self.buffer = b''

    def __enter__(self):
        self.process = subprocess.Popen(self.args, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                        stderr=subprocess.DEVNULL, env=ENV, bufsize=0)
        self.selector = selectors.DefaultSelector()
        self.selector.register(self.process.stdout, selectors.EVENT_READ)
        try:
            self.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;"
                       "SET LOCAL statement_timeout='45s';"
                       "SET LOCAL idle_in_transaction_session_timeout='180s';SELECT 1;")
        except BaseException:
            self.__exit__()
            raise
        return self

    def query(self, query):
        self.process.stdin.write((query + '\n').encode())
        deadline = time.monotonic() + 60
        while b'\n' not in self.buffer:
            remaining = deadline - time.monotonic()
            require(remaining > 0 and self.selector.select(remaining), 'BACKUP_SQL_TIMEOUT')
            chunk = os.read(self.process.stdout.fileno(), 65536)
            require(chunk, 'BACKUP_SQL_FAILED')
            self.buffer += chunk
            require(len(self.buffer) < 2 * 1024 * 1024, 'BACKUP_SQL_OUTPUT_LIMIT')
        line, self.buffer = self.buffer.split(b'\n', 1)
        return line.decode().strip()

    def __exit__(self, *_):
        self.selector.close()
        self.process.stdin.close()  # EOF rolls back the read-only transaction.
        try:
            self.process.wait(timeout=8)
        except subprocess.TimeoutExpired:
            self.process.kill()
            self.process.wait(timeout=8)
        self.process.stdout.close()


def fingerprint(snapshot):
    tables = json.loads(snapshot.query("SELECT coalesce(json_agg(tablename ORDER BY tablename),'[]') "
                                       "FROM pg_tables WHERE schemaname='public';"))
    require(0 < len(tables) <= 500 and all(re.fullmatch('[a-z_][a-z0-9_]*', t) for t in tables),
            'BACKUP_TABLE_SET_INVALID')
    # Only row counts and aggregate hashes leave PostgreSQL. No source values.
    parts = ["SELECT '" + t + "' name,count(*) n,encode(sha256(convert_to("
             "coalesce(string_agg(h,'' ORDER BY h),''),'UTF8')),'hex') h FROM "
             "(SELECT encode(sha256(convert_to(row_to_json(r)::text,'UTF8')),'hex') h "
             'FROM public."' + t + '" r) rows' for t in tables]
    rows = json.loads(snapshot.query("SELECT replace(json_agg(t ORDER BY name)::text,chr(10),'') FROM (" + ' UNION ALL '.join(parts) + ') t;'))
    return {'tables': len(rows), 'rows': sum(r['n'] for r in rows), 'sha256': digest(canonical(rows))}


def verify_fixture(info, name, run, image):
    host = info['HostConfig']
    require(info['Name'] == '/' + name and info['Image'] == image
            and info['Config']['Labels'].get(LABEL) == run
            and host['NetworkMode'] == 'none' and not host['PortBindings']
            and not host.get('Binds') and not host['Privileged']
            and host['RestartPolicy']['Name'] == 'no'
            and host['LogConfig']['Type'] == 'none'
            and host['Memory'] == 768 * 1024 * 1024
            and host['PidsLimit'] == 128
            and host.get('SecurityOpt') == ['no-new-privileges']
            and set(host['Tmpfs']) == {'/var/lib/postgresql/data', '/var/run/postgresql', '/tmp'}
            and all(m['Type'] == 'tmpfs' for m in info['Mounts']), 'BACKUP_FIXTURE_OWNERSHIP_MISMATCH')


def inspect_container(name):
    result = json.loads(command(DOCKER + ['inspect', name], limit=128 * 1024))
    require(len(result) == 1, 'BACKUP_CONTAINER_INVALID')
    return result[0]


PREPARE_RESTORE = None  # Sealed operator callback; creates password-free NOLOGIN roles only in the clone.

def restore(sealed, key, aad, role, run, receipt_dir, *, verify_upgrade=None):
    require(re.fullmatch('[a-f0-9]{32}', run) and role in SOURCES, 'BACKUP_SCOPE_INVALID')
    require(verify_upgrade is None or (role == 'app' and callable(verify_upgrade)), 'BACKUP_UPGRADE_SCOPE_INVALID')
    _, user, database, image = SOURCES[role]
    name = 'ido-management-restore-' + run + '-' + role
    plain = decrypt(sealed, key, aad)  # Authenticate before creating a restore target.
    private_file(receipt_dir / (role + '-restore-intent.json'), canonical({'name': name, 'image': image, 'label': run}))
    created = False
    try:
        command(DOCKER + ['create', '--name', name, '--label', LABEL + '=' + run,
            '--network', 'none', '--restart', 'no', '--log-driver', 'none',
            '--memory', '768m', '--pids-limit', '128', '--security-opt', 'no-new-privileges',
            '--tmpfs', '/var/lib/postgresql/data:rw,nosuid,nodev,size=512m',
            '--tmpfs', '/var/run/postgresql:rw,nosuid,nodev,size=16m',
            '--tmpfs', '/tmp:rw,nosuid,nodev,size=32m',
            '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-e', 'POSTGRES_USER=' + user,
            '-e', 'POSTGRES_DB=' + database, '-e', 'PGDATA=/var/lib/postgresql/data/pgdata',
            image, 'postgres', '-c', 'listen_addresses=' + ('127.0.0.1' if verify_upgrade else '')], limit=4096)
        created = True
        verify_fixture(inspect_container(name), name, run, image)
        command(DOCKER + ['start', name], limit=4096)
        deadline = time.monotonic() + 40
        while True:
            probe = subprocess.run(DOCKER + ['exec', name, 'pg_isready', '-U', user, '-d', database],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5, env=ENV)
            settled = subprocess.run(DOCKER + ['exec', name, '/bin/sh', '-c',
                'test "$(cat /proc/1/comm)" = postgres'], stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL, timeout=5, env=ENV)
            if probe.returncode == 0 and settled.returncode == 0:
                break
            require(time.monotonic() < deadline, 'BACKUP_RESTORE_START_TIMEOUT')
            time.sleep(0.5)
        if role == 'app' and PREPARE_RESTORE is not None:
            verify_fixture(inspect_container(name), name, run, image)
            PREPARE_RESTORE(name, user, database)
        command(DOCKER + ['exec', '-i', name, 'pg_restore', '--no-password', '--exit-on-error',
                         '--single-transaction', '-U', user, '-d', database], plain)
        del plain
        with Snapshot(name, user, database) as snapshot:
            restored = fingerprint(snapshot)
        # The callback receives only a verified disposable fixture. Its loopback
        # remains inside Docker's network=none namespace, with no published port.
        if verify_upgrade:
            verify_fixture(inspect_container(name), name, run, image)
            return verify_upgrade(name, user, database, restored)
        return restored
    finally:
        if created:
            verify_fixture(inspect_container(name), name, run, image)
            command(DOCKER + ['rm', '-f', name], limit=4096)


def run(preflight):
    import fcntl
    import resource
    require(os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'BACKUP_WRONG_TARGET')
    os.umask(0o077)
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    lock_path = '/var/lib/ido-ai-deployment-' + ID + '/lock'
    lock = os.open(lock_path, os.O_RDWR | os.O_NOFOLLOW)
    try:
        st = os.fstat(lock)
        require(stat.S_ISREG(st.st_mode) and st.st_uid == 0 and stat.S_IMODE(st.st_mode) == 0o600, 'BACKUP_LOCK_INVALID')
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        before = preflight()
        require(before['progressRevision'] == 197 and before['progressPhase'] == 'opened'
                and before['runtimeStatus'] == 'ready', 'BACKUP_RUNTIME_CHANGED')
        base = Path('/var/lib/ido-management-backups')
        if not base.exists():
            base.mkdir(mode=0o700)
        st = base.lstat()
        require(stat.S_ISDIR(st.st_mode) and st.st_uid == 0 and stat.S_IMODE(st.st_mode) == 0o700, 'BACKUP_DIRECTORY_INVALID')
        run_id = uuid.uuid4().hex
        directory = base / run_id
        directory.mkdir(mode=0o700)
        receipt = {'format': 'ido-management-online-rehearsal-v1', 'run': run_id,
                   'cutoverBackup': False, 'crossDatabaseAtomic': False,
                   'sourceRuntime': 'alipay-ai-flow-20260913-v3', 'status': 'started', 'databases': {}}
        private_file(directory / 'intent.json', canonical(receipt))
        key = os.urandom(32)
        sealed_key = command(['systemd-creds', 'encrypt', '--with-key=host', '--name=management-backup-key', '-', '-'], key, limit=16384)
        private_file(directory / 'key.credential', sealed_key)
        recovered = command(['systemd-creds', 'decrypt', '--name=management-backup-key', '-', '-'], sealed_key, limit=64)
        require(recovered == key, 'BACKUP_KEY_RECOVERY_FAILED')
        for role, (suffix, user, database, image) in SOURCES.items():
            source = 'ido-mobile-candidate-v1-' + ID + '-' + suffix
            info = inspect_container(source)
            require(info['Image'] == image and info['State']['Running'], 'BACKUP_SOURCE_CHANGED')
            with Snapshot(source, user, database) as snapshot:
                size = int(snapshot.query('SELECT pg_database_size(current_database());'))
                require(0 < size <= LIMIT, 'BACKUP_DATABASE_TOO_LARGE')
                exported = snapshot.query('SELECT pg_export_snapshot();')
                require(re.fullmatch('[0-9A-F]+-[0-9A-F]+-[0-9]+', exported), 'BACKUP_SNAPSHOT_INVALID')
                original = fingerprint(snapshot)
                dump = command(DOCKER + ['exec', source, 'pg_dump', '--no-password', '-U', user,
                    '-d', database, '--format=custom', '--snapshot=' + exported])
            aad = binding(run_id, role)
            sealed = encrypt(dump, key, aad)
            del dump
            backup = directory / (role + '.dump.aesgcm')
            private_file(backup, sealed)
            # Read both backup and host-sealed key back from disk before restoring.
            recovered = command(['systemd-creds', 'decrypt', '--name=management-backup-key', '-', '-'],
                                (directory / 'key.credential').read_bytes(), limit=64)
            restored = restore(backup.read_bytes(), recovered, aad, role, run_id, directory)
            require(original == restored, 'BACKUP_RESTORE_FINGERPRINT_MISMATCH')
            result = {'backupBytes': len(sealed), 'backupSha256': digest(sealed),
                      'source': original, 'restored': restored, 'verified': True}
            receipt['databases'][role] = result
            private_file(directory / (role + '-verified.json'), canonical(result))
        after = preflight()
        require(before['progressRevision'] == after['progressRevision'] and after['runtimeStatus'] == 'ready'
                and before['sourceLedgerSha256'] == after['sourceLedgerSha256'], 'BACKUP_RUNTIME_CHANGED')
        receipt.update(status='verified', databaseSnapshotsTakenSeparately=True,
                       preflight=after, directory=str(directory), restoreContainersRemoved=True)
        private_file(directory / 'receipt.json', canonical(receipt))
        return receipt
    finally:
        os.close(lock)
