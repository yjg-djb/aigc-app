"""Actual pg_dump/AES-GCM/pg_restore with local synthetic, immutable databases.

Windows driver: adapts private receipt creation and snapshot query transport.
Does not validate Linux MVCC transport, systemd-creds or live volumes.
--full-app-schema seeds and verifies schema0123 using the actual candidate image.
--full-identity-schema imports a complete Keycloak schema using its pinned image.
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
API = 'sha256:7a8117250553f56a24ece39aa3cfb72f1303a72f2317392cffa7173681947e3e'
KC = 'sha256:26939e1318d6f008fc2ee6e10cec1cf8f1ba8a21846c1bc81b91ed0506bc2a7a'


def main():
    if sys.argv[1:] not in (['--local-synthetic'], ['--local-synthetic', '--full-app-schema'],
                            ['--local-synthetic', '--full-identity-schema']):
        raise ValueError('LOCAL_SYNTHETIC_ONLY')
    full_schema = '--full-app-schema' in sys.argv
    full_identity = '--full-identity-schema' in sys.argv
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
    def identity_schema(source):
        result = json.loads(source.query("SELECT json_build_object('tables',"
            "(SELECT count(*) FROM pg_tables WHERE schemaname='public'),'users',"
            "(SELECT count(*) FROM user_entity WHERE username='expiry-fixture'),'credentials',"
            "(SELECT count(*) FROM credential c JOIN user_entity u ON u.id=c.user_id "
            "WHERE u.username='expiry-fixture' AND c.type='password'),'roles',"
            "(SELECT count(*) FROM user_role_mapping m JOIN user_entity u ON u.id=m.user_id "
            "JOIN keycloak_role r ON r.id=m.role_id WHERE u.username='expiry-fixture' AND r.name='fixture-reader'));"))
        if result['tables'] < 80 or any(result[k] != 1 for k in ('users', 'credentials', 'roles')):
            raise ValueError('FULL_IDENTITY_SCHEMA_MISSING')
        return result

    def seed_identity(container):
        target = b.inspect_container(container)
        b.verify_fixture(target, target['Name'].lstrip('/'), run, PG)
        fixture = folder / 'identity-realm.json'
        fixture.write_text(json.dumps({'realm': 'expiry-local-fixture', 'enabled': True,
            'roles': {'realm': [{'name': 'fixture-reader'}]},
            'users': [{'username': 'expiry-fixture', 'enabled': True, 'realmRoles': ['fixture-reader'],
                       'credentials': [{'type': 'password', 'value': 'local-synthetic-only', 'temporary': False}]}]}), encoding='utf-8')
        helper = b.command(['docker', 'create', '--pull=never', '--label', b.LABEL + '=' + run,
            '--network', 'container:' + target['Id'], '--cap-drop=ALL', '--security-opt=no-new-privileges',
            '--log-driver=none', '--memory=1g', '--pids-limit=256',
            '-e', 'KC_DB=postgres', '-e', 'KC_DB_URL=jdbc:postgresql://127.0.0.1:5432/fixture',
            '-e', 'KC_DB_USERNAME=postgres', KC, 'import', '--file=/tmp/fixture.json', '--override=false']).decode().strip()
        try:
            b.command(['docker', 'cp', str(fixture), helper + ':/tmp/fixture.json'])
            b.command(['docker', 'start', '-a', helper], timeout=180)
            info = b.inspect_container(helper)
            if info['State']['Running'] or info['State']['ExitCode'] != 0:
                raise ValueError('IDENTITY_IMPORT_FAILED')
        finally:
            info = b.inspect_container(helper)
            if info['Id'] != helper or info['Image'] != KC or info['Config']['Labels'].get(b.LABEL) != run or info['Mounts']:
                raise ValueError('IDENTITY_HELPER_CLEANUP_OWNER')
            b.command(['docker', 'rm', '-f', helper])
    if full_schema:
        schema_spec = importlib.util.spec_from_file_location('expiry_schema', ROOT / 'ops/mobile-candidate/order-expiry-database.py')
        schema_probe = importlib.util.module_from_spec(schema_spec)
        schema_spec.loader.exec_module(schema_probe)

    def candidate_probe(container, seed):
        target = b.inspect_container(container)
        b.verify_fixture(target, target['Name'].lstrip('/'), run, PG)
        script = 'probe-expiry-api-image.mjs' if seed else 'probe-expiry-restored-schema.mjs'
        helper = b.command(['docker', 'create', '--pull=never', '--label', b.LABEL + '=' + run,
            '--network', 'container:' + target['Id'], '--cap-drop=ALL', '--security-opt=no-new-privileges',
            '--log-driver=none', '--memory=512m', '--pids-limit=128',
            '-e', 'IDO_LOCAL_SYNTHETIC=yes', '-e', 'IDO_LOCAL_BACKUP_FIXTURE=yes',
            '-e', 'NODE_ENV=test', '-e', 'APP_RUNTIME_MODE=development',
            API, 'node', '/app/scripts/' + script]).decode().strip()
        try:
            copies = [(ROOT / 'scripts' / script, '/app/scripts/' + script)]
            if seed:
                copies += [(ROOT / 'tests/fixtures', '/app/tests/fixtures'),
                           (ROOT / 'ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql',
                            '/app/scripts/fixture-task-store.sql')]
            for source_path, destination in copies:
                b.command(['docker', 'cp', str(source_path), helper + ':' + destination])
            result = json.loads(b.command(['docker', 'start', '-a', helper], timeout=120))
            expected = 'image-0123-expiry-accepted' if seed else 'restored-0123-expiry-verified'
            if result.get('status') != expected:
                raise ValueError('CANDIDATE_SCHEMA_PROBE_FAILED')
            return result
        finally:
            info = b.inspect_container(helper)
            if info['Id'] != helper or info['Image'] != API or info['Config']['Labels'].get(b.LABEL) != run or info['Mounts']:
                raise ValueError('HELPER_CLEANUP_OWNER')
            b.command(['docker', 'rm', '-f', helper])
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
                PG, 'postgres', '-c', 'listen_addresses=' + ('127.0.0.1' if (full_schema and role == 'app') or (full_identity and role == 'identity') else '')]).decode().strip()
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
            if full_schema and role == 'app':
                report['sourceBusinessChecks'] = candidate_probe(cid, True)
                schema_probe.validate_schema(json.loads(source.query(schema_probe.SCHEMA_SQL)))
                report['sourceFixedSchemaProbe'] = True
            elif full_identity and role == 'identity':
                seed_identity(cid)
                report['sourceIdentitySchema'] = identity_schema(source)
            else:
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
            def verify_schema(container, user, database, fingerprint):
                report['restoredBusinessChecks'] = candidate_probe(container, False)
                restored_source = b.Snapshot(container, user, database)
                schema_probe.validate_schema(json.loads(restored_source.query(schema_probe.SCHEMA_SQL)))
                report['restoredFixedSchemaProbe'] = True
                return fingerprint
            verifier = None
            if full_schema and role == 'app':
                verifier = verify_schema
            restored = b.restore(sealed, key, aad, role, run, folder,
                                 verify_upgrade=verifier)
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
    report['schema0123Acceptance'] = full_schema
    report['identitySchemaSynthetic'] = True
    report['fullKeycloakSchemaAcceptance'] = full_identity
    report['identityImage'] = KC if full_identity else None
    report['status'] = 'synthetic-dual-database-backup-restored'
    (folder / 'report.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
    print(json.dumps(report))


if __name__ == '__main__':
    main()
