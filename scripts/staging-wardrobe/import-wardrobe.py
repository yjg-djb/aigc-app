"""One fixed public wardrobe import. Existing accounts, credentials and runtime stay intact."""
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
import tempfile
import time

ID = '34bcd68236c945dcaa6c181b1d505867'
HOST = 'staging.fcztcx.com'
DB = 'ido_mobile_candidate_' + ID
SCHEMA = '0102_ai_private_storage_identity_candidate'
REALM = 'ido-candidate-' + ID
ISSUER = 'https://' + HOST + '/mobile-candidate/auth/realms/' + REALM
PUBLIC = 'https://' + HOST + '/mobile-candidate/static/wardrobe-v1/'
PACKAGE = Path(__file__).resolve().parent
ASSETS = Path('/srv/ido-mobile-candidate-v1/static/wardrobe-v1')
CONF = Path('/etc/nginx/ido-mobile-candidate/wardrobe-v1.conf')
STATIC_INCLUDE = CONF.parent / ('nginx-candidate.static.' + ID + '.logs-v4.conf')
LOG = Path('/var/lib/ido-mobile-candidate-nginx-logs-' + ID + '/access.log')
MAIN = Path('/etc/nginx/nginx.conf')
SITE = Path('/etc/nginx/sites-available/ido-staging')
ACTIVE_RECEIPT = Path('/var/backups/ido-mobile-candidate-nginx-' + ID + '/receipt.json')
BACKUP = Path('/var/backups/ido-wardrobe-v1-' + ID)
DOCKER_SOCKET = Path('/var/run/docker.sock')
PG_IMAGE = 'sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94'
ASSET_MANIFEST_SHA = '64d04c3435aa8d9211d568d1c8fe6c7878b8d3eb51fd6ecdb7ebb898f77adca2'
CATALOG_MANIFEST_SHA = '47d2d21e31043b5bed44c5133ec867f7d39ff4d2715f24b8d73d6949bd518278'
PUBLIC_MANIFEST_SHA = '54e61802834d042f52932e908f7f0eb0b329f233b9515f96bed8c0cac48e122e'
ENV = {'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C', 'LC_ALL': 'C'}
TABLE_KEYS = {name: 'id' for name in ('profiles', 'stores', 'product_categories', 'products', 'product_variants',
    'creation_projects', 'creation_assets', 'market_experience_versions', 'market_experience_items', 'ai_design_sessions')}
TABLE_KEYS['ai_design_session_create_receipts'] = 'idempotency_key'
TABLE_KEYS['ai_design_intent_receipts'] = 'idempotency_key'

def require(ok, code):
    if not ok: raise RuntimeError(code)

def sha(raw): return hashlib.sha256(raw).hexdigest()

def uuid(value):
    require(isinstance(value, str) and re.fullmatch('[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}', value), 'WARDROBE_UUID')
    return value

def directory(path):
    for p in [path, *path.parents]:
        s = p.lstat()
        if not (stat.S_ISDIR(s.st_mode) and s.st_uid == 0 and not s.st_mode & 0o022):
            error = RuntimeError('WARDROBE_DIRECTORY_OWNERSHIP'); error.directory = str(p); raise error

def read_file(path, limit, root=False):
    if root: directory(path.parent)
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and 0 < before.st_size <= limit, 'WARDROBE_FILE_TYPE_SIZE')
        if root: require(before.st_uid == 0 and not before.st_mode & 0o022, 'WARDROBE_FILE_OWNERSHIP')
        data = bytearray()
        while block := os.read(fd, min(65536, limit + 1 - len(data))):
            data.extend(block); require(len(data) <= limit, 'WARDROBE_FILE_LIMIT')
        identity = lambda s: (s.st_dev, s.st_ino, s.st_mode, s.st_uid, s.st_gid, s.st_nlink, s.st_size, s.st_mtime_ns, s.st_ctime_ns)
        require(identity(before) == identity(os.fstat(fd)) == identity(path.lstat()), 'WARDROBE_FILE_CHANGED')
        return bytes(data), {'uid': before.st_uid, 'gid': before.st_gid, 'mode': stat.S_IMODE(before.st_mode)}
    finally: os.close(fd)

def run(args, data=None, timeout=30):
    result = subprocess.run(args, input=data, stdin=subprocess.DEVNULL if data is None else None,
        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=ENV, timeout=timeout)
    require(result.returncode == 0 and len(result.stdout) <= 65536, 'WARDROBE_COMMAND_FAILED')
    return result.stdout

def load_package():
    require(re.fullmatch('[0-9a-f]{64}', CATALOG_MANIFEST_SHA), 'WARDROBE_CATALOG_NOT_PINNED')
    raw, _ = read_file(PACKAGE / 'assets-manifest.json', 32768)
    require(sha(raw) == ASSET_MANIFEST_SHA, 'WARDROBE_ASSET_MANIFEST_HASH'); assets = json.loads(raw)
    raw, _ = read_file(PACKAGE / 'catalog-manifest.json', 131072)
    require(sha(raw) == CATALOG_MANIFEST_SHA, 'WARDROBE_CATALOG_MANIFEST_HASH'); catalog = json.loads(raw)
    require(assets['format'] == 'ido-wardrobe-assets-v1' and assets['executionId'] == ID and assets['baseUrl'] == PUBLIC, 'WARDROBE_ASSET_BINDING')
    require(catalog['format'] == 'ido-wardrobe-catalog-v1' and catalog['executionId'] == ID and catalog['database'] == DB
        and catalog['schemaVersion'] == SCHEMA and catalog['issuer'] == ISSUER and catalog['baseUrl'] == PUBLIC
        and catalog['accountParameter'] == 'candidate_a_uuid', 'WARDROBE_CATALOG_BINDING')
    rows = assets['files']; require(len(rows) == 9 and len({r['name'] for r in rows}) == 9, 'WARDROBE_ASSET_SET')
    require(stat.S_ISDIR((PACKAGE / 'assets').lstat().st_mode), 'WARDROBE_ASSET_DIRECTORY')
    require({p.name for p in (PACKAGE / 'assets').iterdir()} == {r['name'] for r in rows}, 'WARDROBE_ASSET_SET')
    values = {}
    for row in rows:
        name = row['name']; require(re.fullmatch('[a-z0-9-]+[.]webp', name) and row['contentType'] == 'image/webp', 'WARDROBE_ASSET_NAME')
        value, _ = read_file(PACKAGE / 'assets' / name, 2 * 1024 * 1024)
        require(len(value) == row['bytes'] and sha(value) == row['sha256'] and value[:4] == b'RIFF' and value[8:12] == b'WEBP', 'WARDROBE_ASSET_HASH')
        values[name] = value
    require(sum(map(len, values.values())) <= 8 * 1024 * 1024, 'WARDROBE_ASSET_TOTAL')
    sql, _ = read_file(PACKAGE / 'catalog.sql', 131072)
    require(len(sql) == catalog['sql']['bytes'] and sha(sql) == catalog['sql']['sha256'], 'WARDROBE_SQL_HASH')
    require(set(catalog['rowIds']) == set(TABLE_KEYS), 'WARDROBE_ROW_TABLES')
    for ids in catalog['rowIds'].values():
        require(isinstance(ids, list) and ids and len(ids) == len(set(ids)), 'WARDROBE_ROW_IDS')
        for value in ids: uuid(value)
    return assets, catalog, values, sql

def target():
    require(sys.platform == 'linux' and os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'ido-staging-app-01'
        and sys.flags.isolated and sys.dont_write_bytecode, 'WARDROBE_TARGET')
    os.umask(0o077)
    require(stat.S_ISSOCK(DOCKER_SOCKET.stat().st_mode), 'WARDROBE_DOCKER_SOCKET')
    run(['/usr/bin/systemctl', 'is-active', '--quiet', 'nginx.service'])
    run(['/usr/bin/systemctl', 'is-active', '--quiet', 'ido-mobile-candidate-v1.service'])

def docker_prefix(config):
    require(not list(Path(config).iterdir()), 'WARDROBE_DOCKER_CONFIG_NOT_EMPTY')
    return ['/usr/bin/docker', '--host=unix:///var/run/docker.sock', '--config', str(config)]

def database_container(prefix, role):
    require(role in ('app-db', 'identity-db'), 'WARDROBE_DATABASE_ROLE')
    labels = {'io.ido.mobile-candidate-deployment': ID, 'io.ido.mobile-candidate-role': role, 'io.ido.mobile-candidate-runtime': 'linux-v1'}
    args = [*prefix, 'container', 'ls', '--no-trunc']
    for key, value in labels.items(): args += ['--filter', 'label=' + key + '=' + value]
    names = run([*args, '--format', '{{.ID}}']).decode('ascii').splitlines()
    require(len(names) == 1 and re.fullmatch('[0-9a-f]{64}', names[0]), 'WARDROBE_DATABASE_OWNER')
    value = json.loads(run([*prefix, 'container', 'inspect', '--format', '{"image":{{json .Image}},"labels":{{json .Config.Labels}}}', names[0]]))
    require(value['image'] == PG_IMAGE and all(value['labels'].get(k) == v for k, v in labels.items()), 'WARDROBE_DATABASE_IMAGE_LABELS')
    return names[0]

def psql(prefix, container, database, user, sql, account=None, transaction=False):
    require(database in (DB, 'keycloak') and user == ('postgres' if database == DB else 'keycloak'), 'WARDROBE_PSQL_TARGET')
    args = [*prefix, 'exec', '-i', container, 'psql', '--username=' + user, '--dbname=' + database,
            '--no-psqlrc', '--no-password', '--quiet', '--tuples-only', '--no-align', '--set=ON_ERROR_STOP=1']
    if account is not None: args.append('--set=candidate_a_uuid=' + uuid(account))
    if transaction: args += ['--single-transaction', '--file=-']
    return run(args, sql, timeout=90 if transaction else 30)

def database_preflight(prefix, catalog):
    app = database_container(prefix, 'app-db'); identity = database_container(prefix, 'identity-db')
    query = ("begin read only; select u.id from user_entity u join realm r on r.id=u.realm_id where r.name='" + REALM
             + "' and u.username='candidate-a' and u.enabled=true; rollback;").encode('ascii')
    ids = psql(prefix, identity, 'keycloak', 'keycloak', query).decode('ascii').splitlines()
    require(len(ids) == 1, 'WARDROBE_ACCOUNT_UNIQUE'); account = uuid(ids[0])
    require(all(account not in ids for ids in catalog['rowIds'].values()), 'WARDROBE_ACCOUNT_COLLISION')
    counts = ','.join("'" + table + "',(select count(*) from " + table + ' where ' + TABLE_KEYS[table]
        + '=any(array[' + ','.join("'" + uuid(value) + "'" for value in ids) + ']::uuid[]))' for table, ids in catalog['rowIds'].items())
    query = ("begin read only; select json_build_object('database',current_database(),'schema',(select max(id) from app_schema_migrations),"
        "'accountMismatch',exists(select 1 from profiles where id=:'candidate_a_uuid'::uuid and (identity_issuer is distinct from '" + ISSUER
        + "' or identity_subject is distinct from :'candidate_a_uuid' or account_status<>'active')) or exists(select 1 from profiles where identity_issuer='" + ISSUER
        + "' and identity_subject=:'candidate_a_uuid' and id<>:'candidate_a_uuid'::uuid),'counts',json_build_object(" + counts + ')); rollback;').encode('ascii')
    observed = json.loads(psql(prefix, app, DB, 'postgres', query, account))
    require(observed['database'] == DB and observed['schema'] == SCHEMA and observed['accountMismatch'] is False, 'WARDROBE_DATABASE_PREFLIGHT')
    require(set(observed['counts']) == set(TABLE_KEYS) and all(v == 0 for v in observed['counts'].values()), 'WARDROBE_ALREADY_PRESENT')
    return app, identity, account

def nginx_preflight():
    for p in (ASSETS.parent, CONF.parent, BACKUP.parent, LOG.parent): directory(p)
    for p in (ASSETS, CONF, BACKUP): require(not p.exists() and not p.is_symlink(), 'WARDROBE_DESTINATION_EXISTS')
    raw, _ = read_file(ACTIVE_RECEIPT, 131072, True); receipt = json.loads(raw)
    require(receipt['format'] == 'ido-nginx-activation-v1' and receipt['variant'] == 'private-logs-v4'
        and receipt['executionId'] == ID and receipt['status'] == 'active-loopback-https-verified'
        and receipt['sourceManifestSha256'] == PUBLIC_MANIFEST_SHA and receipt['candidateLog'] == str(LOG), 'WARDROBE_ACTIVE_RECEIPT')
    require(set(receipt['changed']) == {str(MAIN), str(SITE)}, 'WARDROBE_ACTIVE_GENERATION')
    old = {}
    for p in (MAIN, SITE):
        value, info = read_file(p, 65536, True); require(sha(value) == receipt['changed'][str(p)], 'WARDROBE_ACTIVE_GENERATION'); old[str(p)] = (value, info)
    value, _ = read_file(STATIC_INCLUDE, 65536, True)
    require(receipt['derivedFragments']['static']['path'] == str(STATIC_INCLUDE) and sha(value) == receipt['derivedFragments']['static']['sha256'], 'WARDROBE_STATIC_INCLUDE')
    anchor = ('    include ' + str(STATIC_INCLUDE) + ';').encode('ascii')
    require(old[str(SITE)][0].count(anchor) == 1 and b'wardrobe-v1' not in old[str(SITE)][0], 'WARDROBE_INCLUDE_ANCHOR')
    changed = old[str(SITE)][0].replace(anchor, anchor + ('\n    include ' + str(CONF) + ';').encode('ascii'))
    run(['/usr/sbin/nginx', '-t', '-c', str(MAIN)])
    return old, changed

def asset_config(rows):
    return ''.join('location = /mobile-candidate/static/wardrobe-v1/' + row['name'] + ' {\n'
        '    access_log ' + str(LOG) + ' ido_candidate_safe;\n    alias ' + str(ASSETS / row['name']) + ';\n'
        '    disable_symlinks on;\n    types { }\n    default_type image/webp;\n'
        '    add_header X-Content-Type-Options nosniff always;\n    add_header Cache-Control no-store always;\n'
        '    limit_except GET { deny all; }\n}\n' for row in rows).encode('ascii')

def write_new(path, raw, mode):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, mode)
    with os.fdopen(fd, 'wb') as stream:
        stream.write(raw); stream.flush(); os.fsync(stream.fileno()); os.fchmod(stream.fileno(), mode)

def replace(path, raw, info):
    temporary = path.with_name(path.name + '.wardrobe-v1.tmp'); owned = None
    try:
        fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600); owned = os.fstat(fd)
        with os.fdopen(fd, 'wb') as stream:
            stream.write(raw); stream.flush(); os.fsync(stream.fileno()); os.fchown(stream.fileno(), info['uid'], info['gid']); os.fchmod(stream.fileno(), info['mode'])
        s = temporary.lstat(); require((s.st_dev, s.st_ino) == (owned.st_dev, owned.st_ino), 'WARDROBE_TEMP_CHANGED')
        os.replace(temporary, path)
        fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
        try: os.fsync(fd)
        finally: os.close(fd)
    finally:
        if owned is not None:
            try:
                s = temporary.lstat()
                if (s.st_dev, s.st_ino) == (owned.st_dev, owned.st_ino): temporary.unlink()
            except FileNotFoundError: pass

def journal(record):
    raw = (json.dumps(record, sort_keys=True, separators=(',', ':')) + '\n').encode('ascii'); path = BACKUP / 'receipt.json'
    if path.exists(): replace(path, raw, {'uid': 0, 'gid': 0, 'mode': 0o600})
    else: write_new(path, raw, 0o600)

def verify_assets_once(rows, overall_deadline):
    context = ssl.create_default_context(); context.minimum_version = ssl.TLSVersion.TLSv1_2
    class Local(http.client.HTTPSConnection):
        def connect(self): self.sock = context.wrap_socket(socket.create_connection(('127.0.0.1', 443), timeout=5), server_hostname=HOST)
    for row in rows:
        connection = Local(HOST, timeout=5); deadline = min(overall_deadline, time.monotonic() + 10)
        try:
            connection.request('GET', '/mobile-candidate/static/wardrobe-v1/' + row['name'], headers={'Host': HOST})
            response = connection.getresponse()
            require(response.status != 404, 'WARDROBE_ASSET_RELOAD_PENDING')
            require(response.status == 200 and response.getheader('Content-Type', '').split(';')[0] == 'image/webp', 'WARDROBE_ASSET_HTTP')
            value = bytearray()
            while True:
                remaining = deadline - time.monotonic(); require(remaining > 0, 'WARDROBE_ASSET_DEADLINE')
                if connection.sock is not None: connection.sock.settimeout(remaining)
                block = response.read1(min(32768, row['bytes'] + 1 - len(value)))
                if not block: break
                value.extend(block); require(len(value) <= row['bytes'], 'WARDROBE_ASSET_HTTP_LIMIT')
            require(len(value) == row['bytes'] and sha(value) == row['sha256'], 'WARDROBE_ASSET_HTTP_HASH')
        finally: connection.close()

def verify_assets(rows):
    # A successful reload signal can precede old-worker retirement. Only that transient window is retried.
    deadline = time.monotonic() + 35
    while True:
        try: verify_assets_once(rows, deadline); return
        except (ConnectionRefusedError, ConnectionResetError, TimeoutError, http.client.RemoteDisconnected): pass
        except RuntimeError as error:
            if str(error) != 'WARDROBE_ASSET_RELOAD_PENDING': raise
        remaining = deadline - time.monotonic()
        require(remaining > 0, 'WARDROBE_ASSET_RELOAD_DEADLINE')
        time.sleep(min(0.3, remaining))

def execute(check_only=False):
    assets, catalog, values, sql = load_package(); target()
    if BACKUP.exists() and not BACKUP.is_symlink():
        raw, _ = read_file(BACKUP / 'receipt.json', 131072, True); previous = json.loads(raw)
        if (previous.get('format') == 'ido-wardrobe-import-v1' and previous.get('executionId') == ID
            and previous.get('status') == 'wardrobe-imported' and previous.get('databaseCommitConfirmed') is True
            and previous.get('assetsManifestSha256') == ASSET_MANIFEST_SHA and previous.get('catalogManifestSha256') == CATALOG_MANIFEST_SHA):
            return {'status': 'wardrobe-already-imported', 'executionId': ID, 'basis': 'existing-success-receipt',
                'receiptSha256': sha(raw), 'businessWrites': False, 'currentInventoryOrDraftsRevalidated': False}
    old, changed = nginx_preflight()
    with tempfile.TemporaryDirectory(prefix='ido-wardrobe-docker-', dir='/run') as config:
        os.chmod(config, 0o700); prefix = docker_prefix(config)
        app, identity, account = database_preflight(prefix, catalog)
        if check_only: return {'status': 'wardrobe-preflight-passed', 'executionId': ID, 'businessWrites': False}
        BACKUP.mkdir(mode=0o700)
        record = {'format': 'ido-wardrobe-import-v1', 'executionId': ID, 'status': 'preparing', 'phase': 'assets',
            'assetsManifestSha256': ASSET_MANIFEST_SHA, 'catalogManifestSha256': CATALOG_MANIFEST_SHA,
            'databaseCommitConfirmed': False, 'databaseCommitMayHaveOccurred': False, 'nginxRestored': False,
            'newFilesRetained': [str(ASSETS), str(CONF)], 'existingAccountsReset': False, 'remoteAiOrPaymentCalled': False}
        touched = False
        try:
            write_new(BACKUP / 'site-before.conf', old[str(SITE)][0], 0o600); journal(record)
            ASSETS.mkdir(mode=0o755); ASSETS.chmod(0o755)
            for name, raw in values.items(): write_new(ASSETS / name, raw, 0o644)
            write_new(CONF, asset_config(assets['files']), 0o644)
            for p in (MAIN, SITE): require(read_file(p, 65536, True)[0] == old[str(p)][0], 'WARDROBE_ACTIVE_GENERATION')
            record['phase'] = 'nginx'; touched = True; replace(SITE, changed, old[str(SITE)][1])
            run(['/usr/sbin/nginx', '-t', '-c', str(MAIN)]); run(['/usr/bin/systemctl', 'reload', 'nginx.service'])
            record['phase'] = 'asset-verification'; verify_assets(assets['files'])
            require(database_container(prefix, 'app-db') == app and database_container(prefix, 'identity-db') == identity, 'WARDROBE_CONTAINER_CHANGED')
            record['phase'] = 'sql'; record['databaseCommitMayHaveOccurred'] = True; journal(record)
            psql(prefix, app, DB, 'postgres', sql, account, transaction=True)
            record.update({'status': 'wardrobe-imported', 'phase': 'complete', 'databaseCommitConfirmed': True,
                'assetCount': 9, 'catalogCounts': catalog['counts'], 'loopbackAssetsVerified': True}); journal(record)
        except BaseException as error:
            if touched:
                try:
                    require(read_file(SITE, 65536, True)[0] in (old[str(SITE)][0], changed), 'WARDROBE_ROLLBACK_DRIFT')
                    require(read_file(BACKUP / 'site-before.conf', 65536, True)[0] == old[str(SITE)][0], 'WARDROBE_BACKUP_DRIFT')
                    replace(SITE, old[str(SITE)][0], old[str(SITE)][1]); run(['/usr/sbin/nginx', '-t', '-c', str(MAIN)])
                    run(['/usr/bin/systemctl', 'reload', 'nginx.service']); record['nginxRestored'] = True
                except Exception: record['rollbackNeedsOperator'] = True
            record['status'] = 'failed-partial-review-required'
            try: journal(record)
            except Exception: record['receiptWriteFailed'] = True
            error.import_receipt = record
            raise
        return record

if __name__ == '__main__':
    try:
        require(len(sys.argv) == 2 and sys.argv[1] in ('--import', '--check'), 'WARDROBE_ARGUMENTS')
        print(json.dumps(execute(sys.argv[1] == '--check'), separators=(',', ':')))
    except (Exception, KeyboardInterrupt) as error:
        code = str(error) if isinstance(error, RuntimeError) and re.fullmatch('WARDROBE_[A-Z_]+', str(error)) else 'WARDROBE_OPERATION_FAILED'
        result = {'status': 'wardrobe-import-failed', 'code': code, 'executionId': ID, 'inspectReceipt': str(BACKUP / 'receipt.json'),
                  'automaticDatabaseDeletion': False, 'existingServicesStopped': False}
        if hasattr(error, 'directory'): result['directory'] = error.directory
        if hasattr(error, 'import_receipt'): result['partialState'] = error.import_receipt
        print(json.dumps(result, separators=(',', ':'))); sys.exit(1)
