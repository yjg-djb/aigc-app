"""Run the pinned candidate's real migration CLI on an encrypted backup copy.

The live databases are read only. No live volume, runtime config, identity realm,
payment channel, or service is mutated. Docker image loading is the only durable
runtime operation. Disposable data stays in the server's networkless tmpfs DB.
"""
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import stat
import uuid

SOURCE = 'a510a52c08cd51b2e69dc367523cf200d86aea96'
TAG = 'ido-management-api:a510a52c08cd'
IMAGE = 'sha256:addae3c782c690b80f7a1cb4468e750e58733593f9a966bfa588803ce1e19563'
CONFIG = 'sha256:7ee056f23e8321391b2d7cc8312ee244c33396a08f264458683699626aa3e1ba'
ARCHIVE = Path('/home/ecs-user/ido-management-candidate-20260913-a510a52/management-api-a510a52.tar.gz')
ARCHIVE_SHA = '19dac10c7badd4320b08b0b365ed420c5f999ccc926de311941fdd060daeabf8'
MANIFEST_SHA = '5b12ff80ad5345bfc49022410f599f7695e258ebb031ae88edb442a09c0b4579'
PLAN_SHA = '9fba03c7e97083b4ab479584dbe458139df237bd1b60e2471f0a9e4e1a0940cf'
BACKUP_RUN = '901df73a6f874215be2659fb93153cd8'
BACKUP = Path('/var/lib/ido-management-backups') / BACKUP_RUN
BACKUP_SHA = '467fa03a74c64b418cfd3122df9483b16cfa9907b2e1da42ec3feea845ff3d73'
FINGERPRINT = {'tables': 176, 'rows': 502,
               'sha256': 'd894c243ca3d3b87c07956556a850b6d5d7b9907fddfaab90a8ebfdf1696d87d'}
LABEL = 'io.ido.management-upgrade-rehearsal'


def require(value, code):
    if not value:
        raise ValueError(code)


def read_regular(path, maximum, *, root_private=False):
    require(path.resolve() == path, 'UPGRADE_PATH_INVALID')
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    with os.fdopen(fd, 'rb') as stream:
        st = os.fstat(stream.fileno())
        require(stat.S_ISREG(st.st_mode) and st.st_nlink == 1 and 0 < st.st_size <= maximum,
                'UPGRADE_FILE_INVALID')
        if root_private:
            require(st.st_uid == 0 and stat.S_IMODE(st.st_mode) == 0o400, 'UPGRADE_BACKUP_PERMISSIONS')
        return stream.read(maximum + 1)


def verify_helper(info, name, run, image, network):
    host = info['HostConfig']
    require(info['Name'] == '/' + name and info['Image'] == image
            and info['Config']['Labels'].get(LABEL) == run
            and host['NetworkMode'] == network and not host['PortBindings']
            and not info['Mounts'] and not host.get('Binds') and not host['Privileged']
            and host['ReadonlyRootfs'] and host['RestartPolicy']['Name'] == 'no'
            and host['LogConfig']['Type'] == 'none' and host['Memory'] == 384 * 1024 * 1024
            and host['PidsLimit'] == 64 and host['CapDrop'] == ['ALL']
            and host['SecurityOpt'] == ['no-new-privileges'], 'UPGRADE_HELPER_OWNERSHIP_MISMATCH')


def helper(b, image, run, arguments, fixture=None):
    name = 'ido-management-upgrade-' + run + '-' + uuid.uuid4().hex[:8]
    network = 'none'
    env = ['NODE_ENV=test', 'APP_RUNTIME_MODE=development', 'SKIP_LOCAL_ENV_FILE=true']
    if fixture:
        database_name = 'ido_mobile_candidate_' + b.ID
        db = b.inspect_container(fixture)
        b.verify_fixture(db, fixture, run, b.SOURCES['app'][3])
        require(db['Config']['Cmd'] == ['postgres', '-c', 'listen_addresses=127.0.0.1'], 'UPGRADE_DB_LISTENER_INVALID')
        network = 'container:' + db['Id']
        # A synthetic, networkless restore uses trust auth. This isn't a live password.
        env = ['APP_RUNTIME_MODE=staging', 'SKIP_LOCAL_ENV_FILE=true',
               'MANAGEMENT_UPGRADE_WRITERS_STOPPED=true', 'MANAGEMENT_UPGRADE_EXPECTED_HOST=127.0.0.1',
               'DATABASE_URL=postgres://postgres:isolated-restore@127.0.0.1:5432/' + database_name]
    args = b.DOCKER + ['create', '--name', name, '--label', LABEL + '=' + run,
        '--network', network, '--restart', 'no', '--log-driver', 'none', '--read-only',
        '--memory', '384m', '--pids-limit', '64', '--cap-drop', 'ALL',
        '--security-opt', 'no-new-privileges', '--entrypoint', 'node']
    for entry in env:
        args += ['-e', entry]
    created = False
    try:
        b.command(args + [image] + arguments, limit=4096)
        created = True
        verify_helper(b.inspect_container(name), name, run, image, network)
        raw = b.command(b.DOCKER + ['start', '--attach', name], timeout=150, limit=262144)
        info = b.inspect_container(name)
        verify_helper(info, name, run, image, network)
        require(not info['State']['Running'] and info['State']['ExitCode'] == 0
                and not info['State']['OOMKilled'], 'UPGRADE_HELPER_FAILED')
        return json.loads(raw)
    finally:
        if created:
            verify_helper(b.inspect_container(name), name, run, image, network)
            b.command(b.DOCKER + ['rm', '-f', name], limit=4096)


def old_columns(snapshot):
    result = json.loads(snapshot.query("SELECT replace(json_agg(t ORDER BY table_name)::text,chr(10),'') FROM ("
        "SELECT table_name,json_agg(column_name ORDER BY ordinal_position) columns FROM information_schema.columns "
        "WHERE table_schema='public' AND table_name IN(SELECT tablename FROM pg_tables WHERE schemaname='public') "
        "AND table_name<>'app_schema_migrations' GROUP BY table_name) t;"))
    require(len(result) == 175 and all(re.fullmatch('[a-z_][a-z0-9_]*', item['table_name'])
            and all(re.fullmatch('[a-z_][a-z0-9_]*', c) for c in item['columns']) for item in result),
            'UPGRADE_ORIGINAL_COLUMNS_INVALID')
    return result


def project_fingerprint(b, snapshot, columns):
    # Compare original columns only, so the added consumer domain default doesn't
    # obscure whether any original value was changed. Only aggregate hashes exit DB.
    parts = []
    for table in columns:
        name = table['table_name']
        selection = ','.join('"' + c + '"' for c in table['columns'])
        parts.append("SELECT '" + name + "' name,count(*) n,encode(sha256(convert_to("
            "coalesce(string_agg(h,'' ORDER BY h),''),'UTF8')),'hex') h FROM "
            "(SELECT encode(sha256(convert_to(row_to_json(r)::text,'UTF8')),'hex') h FROM "
            '(SELECT ' + selection + ' FROM public."' + name + '") r) rows')
    rows = json.loads(snapshot.query("SELECT replace(json_agg(t ORDER BY name)::text,chr(10),'') FROM ("
                                   + ' UNION ALL '.join(parts) + ') t;'))
    return {'tables': len(rows), 'rows': sum(r['n'] for r in rows), 'sha256': b.digest(b.canonical(rows))}


def rehearse(b, image, run, fixture, user, database, restored):
    require(restored == FINGERPRINT, 'UPGRADE_RESTORED_BACKUP_MISMATCH')
    with b.Snapshot(fixture, user, database) as snapshot:
        columns = old_columns(snapshot)
        original = project_fingerprint(b, snapshot, columns)
    cli = ['/app/scripts/management-app-upgrade.mjs']
    rollback = helper(b, image, run, cli + ['--rehearse', '--expected-plan', PLAN_SHA], fixture)
    require(rollback['state'] == 'rehearsed_and_rolled_back' and rollback['planSha256'] == PLAN_SHA,
            'UPGRADE_ROLLBACK_RESULT_INVALID')
    with b.Snapshot(fixture, user, database) as snapshot:
        require(b.fingerprint(snapshot) == restored, 'UPGRADE_ROLLBACK_CHANGED_BACKUP')
    applied = helper(b, image, run, cli + ['--apply', '--expected-plan', PLAN_SHA], fixture)
    require(applied['state'] == 'applied' and applied['planSha256'] == PLAN_SHA, 'UPGRADE_APPLY_RESULT_INVALID')
    with b.Snapshot(fixture, user, database) as snapshot:
        after = project_fingerprint(b, snapshot, columns)
        require(after == original, 'UPGRADE_ORIGINAL_DATA_CHANGED')
        domain = json.loads(snapshot.query("SELECT json_build_object('managementAccounts',"
            "(SELECT count(*) FROM management_accounts),'nonConsumerProfiles',"
            "(SELECT count(*) FROM profiles WHERE account_domain<>'consumer'));"))
        require(domain == {'managementAccounts': 0, 'nonConsumerProfiles': 0}, 'UPGRADE_IDENTITY_CONVERTED')
        migrated = b.fingerprint(snapshot)
    repeated = helper(b, image, run, cli + ['--apply', '--expected-plan', PLAN_SHA], fixture)
    require(repeated['state'] == 'already_current' and repeated['applied'] == [], 'UPGRADE_REPEAT_INVALID')
    with b.Snapshot(fixture, user, database) as snapshot:
        require(b.fingerprint(snapshot) == migrated, 'UPGRADE_REPEAT_CHANGED_DATA')
    return {'rollback': rollback, 'apply': applied, 'repeat': repeated,
            'restored': restored, 'originalDataPreserved': after, 'identityDomains': domain,
            'migrated': migrated, 'usedCandidateMigrationCli': True}


def run(b, preflight):
    import fcntl
    import resource
    require(os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'UPGRADE_WRONG_HOST')
    os.umask(0o077)
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    lock = os.open('/var/lib/ido-ai-deployment-' + b.ID + '/lock', os.O_RDWR | os.O_NOFOLLOW)
    try:
        st = os.fstat(lock)
        require(stat.S_ISREG(st.st_mode) and st.st_uid == 0 and stat.S_IMODE(st.st_mode) == 0o600, 'UPGRADE_LOCK_INVALID')
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        before = preflight()
        require(before['progressRevision'] == 197 and before['progressPhase'] == 'opened'
                and before['runtimeStatus'] == 'ready', 'UPGRADE_LIVE_BASELINE_CHANGED')
        run_id = uuid.uuid4().hex
        directory = Path('/var/lib/ido-management-backups') / run_id
        require(directory.parent.resolve() == directory.parent, 'UPGRADE_RECEIPT_PATH_INVALID')
        parent_st = directory.parent.lstat()
        require(stat.S_ISDIR(parent_st.st_mode) and parent_st.st_uid == 0
                and stat.S_IMODE(parent_st.st_mode) == 0o700, 'UPGRADE_RECEIPT_DIRECTORY_INVALID')
        directory.mkdir(mode=0o700)
        b.private_file(directory / 'intent.json', b.canonical({'format': 'ido-management-restored-upgrade-v1',
            'run': run_id, 'sourceCommit': SOURCE, 'liveDatabaseWrites': 0, 'cutover': False}))
        archive = read_regular(ARCHIVE, 100 * 1024 * 1024)
        require(len(archive) == 83542762 and hashlib.sha256(archive).hexdigest() == ARCHIVE_SHA, 'UPGRADE_ARCHIVE_MISMATCH')
        b.command(b.DOCKER + ['load'], archive, timeout=180, limit=16384)
        del archive
        infos = json.loads(b.command(b.DOCKER + ['image', 'inspect', TAG], limit=262144))
        require(len(infos) == 1, 'UPGRADE_IMAGE_INVALID')
        info = infos[0]
        image = info['Id']
        labels = info['Config']['Labels']
        # Classic Docker reports the config digest, containerd reports the OCI
        # manifest digest. Both are bound by the same verified export archive.
        require(image in (IMAGE, CONFIG) and info['Os'] == 'linux' and info['Architecture'] == 'amd64'
                and labels['org.opencontainers.image.revision'] == SOURCE
                and labels['io.ido.management.source-manifest'] == MANIFEST_SHA, 'UPGRADE_IMAGE_MISMATCH')
        verified = helper(b, image, run_id, ['/app/verify-management-image.mjs'])
        require(verified['sourceCommit'] == SOURCE and verified['sourceFilesVerified'] == 429
                and verified['planSha256'] == PLAN_SHA, 'UPGRADE_SOURCE_VERIFICATION_FAILED')
        b.private_file(directory / 'image-verified.json', b.canonical({'image': image, 'verification': verified}))
        sealed = read_regular(BACKUP / 'app.dump.aesgcm', b.LIMIT + 28, root_private=True)
        require(hashlib.sha256(sealed).hexdigest() == BACKUP_SHA, 'UPGRADE_BACKUP_HASH_MISMATCH')
        key = b.command(['systemd-creds', 'decrypt', '--name=management-backup-key', '-', '-'],
                        read_regular(BACKUP / 'key.credential', 16384, root_private=True), limit=64)
        result = b.restore(sealed, key, b.binding(BACKUP_RUN, 'app'), 'app', run_id, directory,
                           verify_upgrade=lambda *args: rehearse(b, image, run_id, *args))
        del key
        for label in (b.LABEL, LABEL):
            remaining = b.command(b.DOCKER + ['ps', '-aq', '--filter', 'label=' + label + '=' + run_id], limit=4096)
            require(not remaining.strip(), 'UPGRADE_FIXTURE_REMAINS')
        after = preflight()
        require(before['progressRevision'] == after['progressRevision'] and after['runtimeStatus'] == 'ready'
                and before['sourceLedgerSha256'] == after['sourceLedgerSha256']
                and before['identity'] == after['identity'], 'UPGRADE_LIVE_BASELINE_CHANGED')
        receipt = {'format': 'ido-management-restored-upgrade-v1', 'run': run_id, 'status': 'verified',
            'observedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'directory': str(directory),
            'backupRun': BACKUP_RUN, 'image': image, 'verification': verified, 'upgrade': result,
            'fixturesRemoved': True, 'liveDatabaseWrites': 0, 'serviceSwitches': 0,
            'realAccountCreated': False, 'preflight': after}
        b.private_file(directory / 'receipt.json', b.canonical(receipt))
        return receipt
    finally:
        os.close(lock)
