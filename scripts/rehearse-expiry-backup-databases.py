"""Actual pg_dump/AES-GCM/pg_restore with local synthetic, immutable databases.

Windows driver: adapts private receipt creation and snapshot query transport.
Does not validate Linux MVCC transport, systemd-creds, live volumes or schema0123.
"""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import uuid

ROOT = Path(__file__).resolve().parents[1]
PG = 'sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94'


def main():
    if sys.argv[1:] != ['--local-synthetic']:
        raise ValueError('LOCAL_SYNTHETIC_ONLY')
    spec = importlib.util.spec_from_file_location('backup', ROOT / 'ops/management/backup-rehearsal.py')
    b = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(b)
    b.DOCKER = ['docker']
    b.ENV = os.environ.copy()
    b.SOURCES = {role: (role + '-db', 'postgres', 'fixture', PG) for role in ('app', 'identity')}
    run = uuid.uuid4().hex
    folder = ROOT / '.tmp' / ('expiry-backup-db-' + run)
    folder.mkdir(parents=True)
    owned = []
    report = {'run': run, 'databases': {}, 'syntheticData': True, 'liveDatabaseAccess': False,
              'schema0123Acceptance': False, 'linuxKeyProtectionTested': False}

    def private_file(path, data):
        # Only synthetic restore intent metadata is written on Windows.
        if path.parent != folder or path.suffix != '.json':
            raise ValueError('FIXTURE_RECEIPT_PATH')
        with path.open('xb') as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())

    b.private_file = private_file

    class ImmutableFixtureSnapshot:
        def __init__(self, container, user, database):
            self.container, self.user, self.database = container, user, database

        def __enter__(self):
            return self

        def __exit__(self, *_):
            pass

        def query(self, query):
            return b.command(['docker', 'exec', '-i', self.container, 'psql', '-X', '--no-password',
                              '-U', self.user, '-d', self.database, '-qAt', '-v', 'ON_ERROR_STOP=1'],
                             query.encode()).decode().strip()

    b.Snapshot = ImmutableFixtureSnapshot
    try:
        for role in ('app', 'identity'):
            name = 'ido-expiry-backup-source-' + run + '-' + role
            cid = b.command(['docker', 'create', '--pull=never', '--name', name,
                '--label', b.LABEL + '=' + run, '--network', 'none', '--restart', 'no',
                '--log-driver', 'none', '--memory', '768m', '--pids-limit', '128',
                '--security-opt', 'no-new-privileges',
                '--tmpfs', '/var/lib/postgresql/data:rw,nosuid,nodev,size=512m',
                '--tmpfs', '/var/run/postgresql:rw,nosuid,nodev,size=16m',
                '--tmpfs', '/tmp:rw,nosuid,nodev,size=32m',
                '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-e', 'POSTGRES_USER=postgres',
                '-e', 'POSTGRES_DB=fixture', '-e', 'PGDATA=/var/lib/postgresql/data/pgdata',
                PG, 'postgres', '-c', 'listen_addresses=']).decode().strip()
            owned.append((cid, name))
            b.verify_fixture(b.inspect_container(cid), name, run, PG)
            b.command(['docker', 'start', cid])
            for _ in range(80):
                ready = subprocess.run(['docker', 'exec', cid, 'pg_isready', '-U', 'postgres'],
                                       capture_output=True, timeout=5)
                settled = subprocess.run(['docker', 'exec', cid, 'sh', '-c',
                                          'test "$(cat /proc/1/comm)" = postgres'], capture_output=True, timeout=5)
                if ready.returncode == settled.returncode == 0:
                    break
                time.sleep(.5)
            else:
                raise ValueError('FIXTURE_DATABASE_NOT_READY')
            sql = ("CREATE TABLE orders(id bigint PRIMARY KEY,status text,payment_status text,amount numeric);"
                   "INSERT INTO orders VALUES(1,'cancelled','unpaid',10),(2,'paid','paid',20);"
                   "CREATE TABLE payment_facts(id bigint PRIMARY KEY,order_id bigint REFERENCES orders(id),fact jsonb);"
                   "INSERT INTO payment_facts VALUES(1,2,'{\"verified\":true}');") if role == 'app' else (
                   "CREATE TABLE accounts(id bigint PRIMARY KEY,subject text);"
                   "INSERT INTO accounts VALUES(1,'synthetic-only');"
                   "CREATE TABLE sessions(id bigint PRIMARY KEY,account_id bigint REFERENCES accounts(id));"
                   "INSERT INTO sessions VALUES(1,1);")
            source = b.Snapshot(cid, 'postgres', 'fixture')
            source.query(sql + 'SELECT 1;')
            # No application, worker, network or further writes exist in this fixture.
            before = b.fingerprint(source)
            plain = b.command(['docker', 'exec', cid, 'pg_dump', '--no-password', '-U', 'postgres',
                               '-d', 'fixture', '--format=custom'])
            key = os.urandom(32)
            aad = b.canonical({'format': 'ido-expiry-local-backup-test-v1', 'run': run, 'role': role})
            sealed = b.encrypt(plain, key, aad)
            del plain
            for wrong_key, wrong_aad, changed in ((os.urandom(32), aad, sealed),
                                                  (key, aad + b'x', sealed), (key, aad, sealed[:-1])):
                try:
                    b.decrypt(changed, wrong_key, wrong_aad)
                except Exception:
                    pass
                else:
                    raise ValueError('BACKUP_AUTHENTICATION_NOT_ENFORCED')
            restored = b.restore(sealed, key, aad, role, run, folder)
            if before != restored or before != b.fingerprint(source):
                raise ValueError('RESTORED_DATA_MISMATCH')
            report['databases'][role] = {'fingerprint': before, 'encryptedBytes': len(sealed),
                                         'restoreMatched': True, 'authenticationFailuresRejected': 3}
            del key, sealed
    finally:
        for cid, name in reversed(owned):
            b.verify_fixture(b.inspect_container(cid), name, run, PG)
            b.command(['docker', 'rm', '-f', cid])
        remaining = b.command(['docker', 'ps', '-aq', '--filter', 'label=' + b.LABEL + '=' + run])
        if remaining.strip():
            raise ValueError('OWNED_FIXTURE_CLEANUP_INCOMPLETE')
    report['ownedContainersRemoved'] = True
    report['status'] = 'synthetic-dual-database-backup-restored'
    (folder / 'report.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
    print(json.dumps(report))


if __name__ == '__main__':
    main()
