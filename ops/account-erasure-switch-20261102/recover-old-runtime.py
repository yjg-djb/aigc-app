"""Restore service after the v3 account-erasure switch failed at start-new (2026-11-02).

What happened: the v3 production install committed, then both the new and the old API refused to start
(exit 64) because the erasure install rebinds guard triggers (e.g. agent_app_failure_guard,
output_review_recovery_immutable) to wrapper functions, while both APIs' startup verifiers require the
original trigger functions. The switch recovery then stopped everything (recovery-required, admission closed).

This restores the application database to the encrypted v3 pre-install backup, taken minutes before the
install and verified exact on all 215 tables, then starts the already selected previous runtime and opens
admission. Order, each step fail-closed:

 1. Verify the v3 journal, stopped runtime, closed admission, backup envelope digest.
 2. Start a network-less maintenance PostgreSQL on the stopped app-db volume (same image).
 3. Confirm it is the expected database with the erasure schema installed and closed (no jobs).
 4. Keep an encrypted dump of the current (failed) state in this recovery's folder.
 5. Restore the backup into a disposable clone; every original table must equal the current data
    except the three asset-cleanup columns (database.py VOLATILE). Otherwise stop, nothing changed.
 6. Recreate the database with the same OID 16384 and restore the backup; drop the NOLOGIN roles the
    install created (the pre-install database had none). Verify exact equality with the clone.
 7. Stop the maintenance container, start the previous runtime (already selected), probe readiness,
    open admission, probe a business route.

The identity database, login configuration and runtime files are not touched. No account is deleted.
"""
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import socket
import ssl
import stat
import subprocess
import sys
import time
import uuid

ID = '34bcd68236c945dcaa6c181b1d505867'
DB = 'ido_mobile_candidate_' + ID
SYSTEM_ID = '7683155203019587622'
VOLUME = 'ido-mobile-candidate-v1-' + ID + '-app-db'
DB_IMAGE = 'sha256:77cd1f6423f3d87f6e237aaaef44684bca94fa95c71f000aac945cb64dec6d0b'
PRIVATE = Path('/var/lib/ido-ai-deployment-' + ID)
V3 = PRIVATE / 'account-erasure-switch-20261102-v3'
OUT = PRIVATE / 'account-erasure-recovery-20261102-v1'
STATE = Path('/var/lib/ido-mobile-candidate-v1/state.json')
OLD_TEMPLATE = '9c8ed6874118a83712286bc6e8128f7c697e72d0f4608f2b650f10b80f4b8c8c'
ADMISSION = Path('/srv/ido-mobile-candidate-v1/creation-review20-20261030-v1/admission')
RECORD = b'{"executionId":"34bcd68236c945dcaa6c181b1d505867","format":"ido-ai-admission-v1","open":true}\n'
MAIN = 'ido-mobile-candidate-v1.service'
HOST = 'staging.fcztcx.com'
DOCKER = ['docker', '--host', 'unix:///var/run/docker.sock']
ENV = {'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C', 'LC_ALL': 'C'}
LABEL = 'io.ido.erasure-recovery'
LIMIT = 128 * 1024 * 1024
NEW_SCHEMAS = {'account_erasure', 'material_storage'}
VOLATILE = {'public.ai_agent_company_assets': ('cleanup_after', 'cleanup_token', 'last_absence_at')}
SYSTEMD_CREDS = '/usr/bin/systemd-creds'
RUN = uuid.uuid4().hex
PRIVATE_FLAGS = getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_CLOEXEC', 0)  # Linux host; absent only on the Windows rehearsal.
DROPPED = 'production-dropped'


class Refused(Exception):
    pass


def need(ok, code):
    if ok is not True:
        raise Refused(code)


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()


def run(args, data=None, timeout=120, limit=LIMIT + 65536):
    try:
        result = subprocess.run(args, input=data, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=ENV, timeout=timeout)
    except subprocess.TimeoutExpired:
        raise Refused('COMMAND_TIMEOUT_' + Path(args[0]).name.upper()) from None
    if result.returncode:
        lines = [l for l in result.stderr.decode(errors='replace').splitlines() if 'error' in l.lower() or 'fatal' in l.lower()]
        detail = re.sub(r"'(?:[^']|'')*'", "'?'", lines[-1] if lines else '')[:200]
        print(json.dumps(dict(status='erasure-recovery-command-failed', command=Path(args[0]).name, detail=detail)), flush=True)
        raise Refused('COMMAND_FAILED_' + Path(args[0]).name.upper())
    need(len(result.stdout) <= limit, 'COMMAND_OUTPUT_LIMIT')
    return result.stdout


def progress(step, **extra):
    print(json.dumps(dict(status='erasure-recovery-progress', step=step, **extra)), flush=True)


def record(name, value):
    path = OUT / (name + '.json')
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | PRIVATE_FLAGS, 0o400)
    with os.fdopen(fd, 'wb') as stream:
        stream.write(canonical(value)); stream.flush(); os.fsync(stream.fileno())


def write_private(path, data):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | PRIVATE_FLAGS, 0o400)
    with os.fdopen(fd, 'wb') as stream:
        stream.write(data); stream.flush(); os.fsync(stream.fileno())


def read_json(path):
    return json.loads(path.read_bytes())


def aesgcm():
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    return AESGCM


def creds(action, name, data):
    args = [SYSTEMD_CREDS, action] + (['--with-key=host'] if action == 'encrypt' else []) + ['--name=' + name, '-', '-']
    return run(args, data, timeout=30, limit=16384)


def psql(container, sql, database=DB, timeout=300):
    return run(DOCKER + ['exec', '-i', '--user', 'postgres', container, 'psql', '-X', '--no-password', '-h', '/var/run/postgresql',
                         '-U', 'postgres', '-d', database, '-qAt', '-v', 'ON_ERROR_STOP=1'], sql.encode(), timeout=timeout).decode().strip()


class Reader:
    """Quiescent database (no application running): one psql per query is consistent."""
    def __init__(self, container): self.container = container
    def query(self, sql): return psql(self.container, sql)


def table_digests(reader):
    """Same function as database.py table_digests (v3), copied so this recovery is self-contained."""
    tables = json.loads(reader.query("SELECT coalesce(json_agg(json_build_array(schemaname,tablename) ORDER BY schemaname,tablename),'[]') FROM pg_tables WHERE schemaname NOT IN('pg_catalog','information_schema') AND schemaname NOT LIKE 'pg_toast%';"))
    need(0 < len(tables) <= 600 and all(len(t) == 2 and all(re.fullmatch('[a-z_][a-z0-9_]*', n) for n in t) for t in tables), 'TABLE_SET_INVALID')
    agg = "encode(sha256(convert_to(coalesce(string_agg({0},'' ORDER BY {0}),''),'UTF8')),'hex')"
    parts = []
    for schema, table in tables:
        name = schema + '.' + table
        stable = ("encode(sha256(convert_to((to_jsonb(r)-ARRAY[" + ','.join("'" + c + "'" for c in VOLATILE[name]) + "]::text[])::text,'UTF8')),'hex')"
                  if name in VOLATILE else "encode(sha256(convert_to(row_to_json(r)::text,'UTF8')),'hex')")
        parts.append("SELECT '" + name + "' name,count(*) n," + agg.format('h') + " h," + agg.format('s') + " s FROM (SELECT encode(sha256(convert_to(row_to_json(r)::text,'UTF8')),'hex') h," + stable + " s FROM " + schema + '."' + table + '" r) rows')
    rows = json.loads(reader.query("SELECT replace(json_agg(t ORDER BY name)::text,chr(10),'') FROM (" + ' UNION ALL '.join(parts) + ') t;'))
    return {r['name']: [r['n'], r['h'], r['s']] for r in rows}


def wait_ready(name):
    deadline = time.monotonic() + 90
    while True:
        probe = subprocess.run(DOCKER + ['exec', '--user', 'postgres', name, 'pg_isready', '-h', '/var/run/postgresql', '-U', 'postgres'],
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10, env=ENV)
        settled = subprocess.run(DOCKER + ['exec', name, '/bin/sh', '-c', 'test "$(cat /proc/1/comm)" = postgres'],
                                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10, env=ENV)
        if probe.returncode == 0 and settled.returncode == 0:
            return
        need(time.monotonic() < deadline, 'POSTGRES_START_TIMEOUT')
        time.sleep(0.5)


def owned(name):
    value = json.loads(run(DOCKER + ['inspect', name], limit=512 * 1024))
    need(len(value) == 1 and value[0]['Config']['Labels'].get(LABEL) == RUN and value[0]['Image'] == DB_IMAGE, 'CONTAINER_OWNERSHIP')
    return value[0]


def remove(name):
    owned(name)
    run(DOCKER + ['stop', '--time=30', name], limit=4096, timeout=90)
    run(DOCKER + ['rm', name], limit=4096)
    need(not run(DOCKER + ['container', 'ls', '-aq', '--filter', 'name=^/' + name + '$'], limit=4096).strip(), 'CONTAINER_NOT_REMOVED')


def volume_users():
    return run(DOCKER + ['container', 'ls', '-aq', '--filter', 'volume=' + VOLUME], limit=4096).strip()


def runtime_containers():
    return run(DOCKER + ['container', 'ls', '-aq', '--filter', 'label=io.ido.mobile-candidate-deployment=' + ID], limit=4096).strip()


def unit_state(unit):
    out = run(['/usr/bin/systemctl', 'show', unit, '--no-pager', '--property=ActiveState,SubState'], timeout=15, limit=4096).decode()
    return dict(line.split('=', 1) for line in out.strip().splitlines())


def https(path, timeout=10):
    """Through the host nginx on 127.0.0.1:443 with normal certificate verification for the public name."""
    raw = socket.create_connection(('127.0.0.1', 443), timeout=timeout)
    connection = http.client.HTTPSConnection(HOST, 443, timeout=timeout)
    connection.sock = ssl.create_default_context().wrap_socket(raw, server_hostname=HOST)
    try:
        connection.request('GET', path, headers={'Host': HOST, 'Connection': 'close', 'Accept-Encoding': 'identity'})
        response = connection.getresponse()
        response.read(65536)
        return response.status
    finally:
        connection.close()


def preconditions(resume):
    need(read_json(V3 / 'failure.json') == dict(automaticRetry=False, code='AI_DEPLOY_COMMAND_FAILED', phase='start-new'), 'V3_FAILURE_CHANGED')
    need((V3 / 'recovery-required.json').is_file() and (V3 / 'erasure-installed-closed.json').is_file()
         and (V3 / 'old-selected.json').is_file() and not (V3 / 'complete.json').exists(), 'V3_JOURNAL_CHANGED')
    need(read_json(V3 / 'old-selected.json')['state']['runtimeTemplateSha256'] == OLD_TEMPLATE, 'V3_OLD_SELECTION_CHANGED')
    state = read_json(STATE)
    need(state['runtimeTemplateSha256'] == OLD_TEMPLATE and state['status'] == 'stopped' and state['resources']['container'] == {}, 'RUNTIME_STATE_CHANGED')
    need(unit_state(MAIN)['ActiveState'] in ('failed', 'inactive'), 'RUNTIME_UNIT_ACTIVE')
    need(not runtime_containers() and not volume_users(), 'RUNTIME_CONTAINERS_PRESENT')
    need(not (ADMISSION / 'open.json').exists() and not (ADMISSION / 'open.json').is_symlink(), 'ADMISSION_ALREADY_OPEN')
    if resume:
        need((OUT / (DROPPED + '.json')).is_file() and not (OUT / 'production-restored.json').exists(), 'RESUME_NOT_APPLICABLE')
    else:
        need(not OUT.exists() and not OUT.is_symlink(), 'RECOVERY_ALREADY_CLAIMED')
        OUT.mkdir(mode=0o700)
    backup = read_json(V3 / 'database-backup.json')
    envelope = (V3 / 'backup' / 'app.dump.aesgcm').read_bytes()
    need(len(envelope) == backup['bytes'] and hashlib.sha256(envelope).hexdigest() == backup['sha256'], 'BACKUP_ENVELOPE_CHANGED')
    key = creds('decrypt', 'mainline-backup-key', (V3 / 'backup' / 'key.credential').read_bytes())
    need(len(key) == 32, 'BACKUP_KEY_INVALID')
    plain = aesgcm()(key).decrypt(envelope[:12], envelope[12:], (V3 / 'backup' / 'scope.json').read_bytes())
    need(plain[:5] == b'PGDMP', 'BACKUP_DUMP_INVALID')
    return plain, backup


def start_postgres(name, volume):
    mounts = ['-v', VOLUME + ':/var/lib/postgresql/data'] if volume else [
        '--tmpfs', '/var/lib/postgresql/data:rw,nosuid,nodev,size=512m', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust',
        '-e', 'POSTGRES_USER=postgres', '-e', 'POSTGRES_DB=' + DB]
    run(DOCKER + ['run', '-d', '--name', name, '--label', LABEL + '=' + RUN, '--network', 'none', '--restart', 'no',
                  '--log-driver', 'none', '--memory', '768m', '--pids-limit', '128', '--security-opt', 'no-new-privileges',
                  '--tmpfs', '/var/run/postgresql:rw,nosuid,nodev,size=16m', '--tmpfs', '/tmp:rw,nosuid,nodev,size=32m', *mounts,
                  '--entrypoint', '/usr/local/bin/docker-entrypoint.sh', DB_IMAGE, 'postgres', '-c', 'listen_addresses='], limit=4096)
    owned(name)
    wait_ready(name)


IDENTITY = ("select json_build_object('name',current_database(),'system',(select system_identifier::text from pg_control_system()),"
            "'oid',(select oid::text from pg_database where datname=current_database()),'schemaHead',(select max(id) from public.app_schema_migrations),"
            "'erasure',to_regnamespace('account_erasure') is not null,'material',to_regnamespace('material_storage') is not null);")
CUSTOM_ROLES = "select coalesce(json_agg(rolname order by rolname),'[]') from pg_roles where rolname<>'postgres' and left(rolname,3)<>'pg_';"


def main(resume=False):
    plain, backup = preconditions(resume)
    progress('preconditions-verified', resume=resume, backupBytes=backup['bytes'])
    maintenance, clone = 'ido-erasure-recovery-db-' + RUN, 'ido-erasure-recovery-clone-' + RUN
    containers = []
    try:
        start_postgres(maintenance, True); containers.append(maintenance)
        databases = json.loads(psql(maintenance, "select coalesce(json_agg(datname order by datname),'[]') from pg_database where not datistemplate;", database='postgres'))
        start_postgres(clone, False); containers.append(clone)
        run(DOCKER + ['exec', '-i', '--user', 'postgres', clone, 'pg_restore', '--no-password', '-h', '/var/run/postgresql', '--exit-on-error',
                      '--single-transaction', '-U', 'postgres', '-d', DB], plain, timeout=600)
        expected = table_digests(Reader(clone))
        need(len(expected) == 215, 'BACKUP_TABLE_COUNT_CHANGED')
        backup_identity = json.loads(psql(clone, IDENTITY))
        need(backup_identity['schemaHead'] == '0138_designer_order_intents' and backup_identity['erasure'] is False, 'BACKUP_IDENTITY')
        progress('backup-restored-into-clone', tables=len(expected))
        if not resume:
            need(DB in databases, 'DATABASE_MISSING')
            identity = json.loads(psql(maintenance, IDENTITY))
            need(identity == dict(name=DB, system=SYSTEM_ID, oid='16384', schemaHead='0138_designer_order_intents', erasure=True, material=True), 'DATABASE_IDENTITY_CHANGED')
            need(json.loads(psql(clone, CUSTOM_ROLES, database='postgres')) == [], 'BACKUP_HAS_CUSTOM_ROLES')
            closed = json.loads(psql(maintenance, "select json_build_object('jobs',(select count(*) from account_erasure.jobs),'open',(select count(*) from account_erasure.admission where enabled));"))
            need(closed == dict(jobs=0, open=0), 'ERASURE_NOT_CLOSED')
            roles = json.loads(psql(maintenance, CUSTOM_ROLES, database='postgres'))
            need(0 < len(roles) <= 32 and all(re.fullmatch('ido_account_[a-z_]{1,50}', r) for r in roles), 'UNEXPECTED_ROLES')
            # Keep the failed state, encrypted, before changing anything.
            failed = run(DOCKER + ['exec', '--user', 'postgres', maintenance, 'pg_dump', '--no-password', '-h', '/var/run/postgresql', '-U', 'postgres',
                                   '-d', DB, '--format=custom'], timeout=600)
            need(failed[:5] == b'PGDMP', 'FAILED_STATE_DUMP_INVALID')
            key = os.urandom(32); aad = canonical(dict(format='ido-erasure-recovery-failed-state-v1', run=RUN, deployment=ID))
            nonce = os.urandom(12)
            write_private(OUT / 'failed-state.dump.aesgcm', nonce + aesgcm()(key).encrypt(nonce, failed, aad))
            write_private(OUT / 'failed-state.scope.json', aad)
            write_private(OUT / 'failed-state.key.credential', creds('encrypt', 'erasure-recovery-key', key))
            need(creds('decrypt', 'erasure-recovery-key', (OUT / 'failed-state.key.credential').read_bytes()) == key, 'FAILED_STATE_KEY_UNCONFIRMED')
            del failed
            current = table_digests(Reader(maintenance))
            extra = sorted(set(current) - set(expected))
            missing = sorted(set(expected) - set(current))
            changed = sorted(n for n in expected if n in current and [current[n][0], current[n][2]] != [expected[n][0], expected[n][2]])
            tolerated = sorted(n for n in expected if n in current and n not in changed and current[n] != expected[n])
            comparison = dict(tables=len(expected), businessChangedTables=changed[:50], missingTables=missing[:50],
                              unexpectedExtraTables=[n for n in extra if n.split('.')[0] not in NEW_SCHEMAS][:50],
                              erasureTables=len(extra), toleratedVolatileTables=tolerated, roles=len(roles))
            record('comparison', comparison)
            need(not changed and not missing and not comparison['unexpectedExtraTables'], 'BUSINESS_DATA_DIFFERS_FROM_BACKUP')
            progress('business-data-equal-to-backup', erasureTables=len(extra), toleratedVolatileTables=tolerated)
            record(DROPPED, dict(database=DB, oid='16384', roles=roles))
            psql(maintenance, 'DROP DATABASE "' + DB + '";', database='postgres')
        else:
            need(DB not in databases, 'RESUME_DATABASE_PRESENT')
            roles = json.loads(psql(maintenance, CUSTOM_ROLES, database='postgres'))
            need(all(re.fullmatch('ido_account_[a-z_]{1,50}', r) for r in roles), 'UNEXPECTED_ROLES')
        progress('production-dropped')
        psql(maintenance, 'CREATE DATABASE "' + DB + '" WITH OID 16384 OWNER postgres;', database='postgres')
        run(DOCKER + ['exec', '-i', '--user', 'postgres', maintenance, 'pg_restore', '--no-password', '-h', '/var/run/postgresql', '--exit-on-error',
                      '--single-transaction', '-U', 'postgres', '-d', DB], plain, timeout=600)
        for role in roles:
            psql(maintenance, 'DROP ROLE "' + role + '";', database='postgres')
        identity = json.loads(psql(maintenance, IDENTITY))
        need(identity == dict(name=DB, system=SYSTEM_ID, oid='16384', schemaHead='0138_designer_order_intents', erasure=False,
                              material=backup_identity['material']), 'RESTORED_IDENTITY')
        need(json.loads(psql(maintenance, CUSTOM_ROLES, database='postgres')) == [], 'ROLES_REMAIN')
        restored = table_digests(Reader(maintenance))
        need(restored == expected, 'RESTORED_DATA_MISMATCH')
        record('production-restored', dict(tables=len(restored), identity=identity, rolesDropped=len(roles), backupSha256=backup['sha256']))
        progress('production-restored', tables=len(restored))
    finally:
        del plain
        for name in reversed(containers):
            remove(name)
    need(not volume_users() and not runtime_containers(), 'RUNTIME_CONTAINERS_PRESENT')
    run(['/usr/bin/systemctl', 'reset-failed', MAIN], timeout=30, limit=4096)
    progress('starting-previous-runtime')
    run(['/usr/bin/systemctl', 'start', MAIN], timeout=630, limit=16384)
    need(unit_state(MAIN)['ActiveState'] == 'active', 'RUNTIME_NOT_ACTIVE')
    need(read_json(STATE)['runtimeTemplateSha256'] == OLD_TEMPLATE, 'RUNTIME_SELECTION_CHANGED')
    need(https('/api/health/ready') == 200, 'READINESS_NOT_200')
    progress('previous-runtime-ready')
    fd = os.open(ADMISSION / 'open.json', os.O_WRONLY | os.O_CREAT | os.O_EXCL | PRIVATE_FLAGS, 0o444)
    with os.fdopen(fd, 'wb') as stream:
        stream.write(RECORD); stream.flush(); os.fsync(stream.fileno())
    os.chmod(ADMISSION / 'open.json', 0o444)
    if hasattr(os, 'O_DIRECTORY'):
        directory = os.open(ADMISSION, os.O_RDONLY | os.O_DIRECTORY)
        try: os.fsync(directory)
        finally: os.close(directory)
    deadline = time.monotonic() + 60
    while https('/api/mobile-auth/availability') != 200:
        need(time.monotonic() < deadline, 'ADMISSION_NOT_EFFECTIVE')
        time.sleep(2)
    need(https('/api/health/ready') == 200, 'READINESS_AFTER_OPEN')
    record('complete', dict(runtime='before', templateSha256=OLD_TEMPLATE, admissionOpen=True, databaseRestoredFromV3Backup=True,
                            erasureSchemaInstalled=False, accountsDeleted=0, identityDatabaseChanged=False))
    return dict(status='erasure-recovery-complete', runtime='creation-review20', admissionOpen=True, databaseRestoredFromV3Backup=True,
                erasureSchemaInstalled=False, failedStateKept=str(OUT / 'failed-state.dump.aesgcm'))


if __name__ == '__main__':
    need(os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'WRONG_HOST')
    mode = sys.argv[1] if len(sys.argv) > 1 else ''
    need(mode in ('recover', 'resume'), 'MODE')
    try:
        print(json.dumps(main(resume=(mode == 'resume'))), flush=True)
    except Refused as error:
        print(json.dumps(dict(status='erasure-recovery-stopped', code=str(error),
                              productionDropped=(OUT / (DROPPED + '.json')).exists(),
                              productionRestored=(OUT / 'production-restored.json').exists())), flush=True)
        raise SystemExit(2)
